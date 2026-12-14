// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Action, AppState, Bot, InstanceInfo } from "@/state/store";
import { setDraft } from "@/lib/drafts";
import { setLocale, t } from "@/lib/i18n";
import { DEFAULT_START_TASK, SAMPLE_START_TASKS } from "@/lib/start-tasks";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot: Bot = {
  id: "pepper", threadId: "pepper-thread", name: "Pepper", title: "", description: "", color: "green",
  notifications: false, unread: false, busy: false, messages: [], activeLeafId: null,
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "pepper-thread", title: "Chat", createdAt: 1, approvalMode: "ask" }],
};
const draftId = `bot:${bot.id}:${bot.threadId}`;
let host: HTMLDivElement;
let root: Root;
let dispatch: Mock<(action: Action) => void>;
let requests: Mock<() => Promise<Response>>;

async function render() {
  const state: AppState = {
    ...initialState, connected: true, selectedId: bot.id, bots: [bot],
    instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available", authenticated: true }, models: { default: "m", options: [{ id: "m", label: "Model" }] } } as InstanceInfo],
    instancesLoaded: true,
    config: { features: {} } as AppState["config"],
  };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => {
    root.render(createElement(BotEditorStore, { value, children: createElement(ChatView, { bot }) }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const sendButton = () => host.querySelector<HTMLButtonElement>("[data-composer-send]");
const sentActions = () => (dispatch.mock.calls as unknown as Array<[Action]>).map((call) => call[0]);
const requestedUrls = () => (requests.mock.calls as unknown as Array<[unknown]>).map((call) => String(call[0]));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setDraft(localStorage, draftId, "");
  setLocale("en");
  dispatch = vi.fn<(action: Action) => void>();
  requests = vi.fn<() => Promise<Response>>(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", requests);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("starting from an empty conversation", () => {
  it("has no blank composer, fills the whole default sentence in one click, and can send it without any routine call", async () => {
    await render();
    expect(host.querySelector("[data-empty-chat]")).not.toBeNull();
    expect(host.querySelectorAll("[data-default-task]")).toHaveLength(1);
    expect(host.querySelectorAll("[data-sample-task]")).toHaveLength(3);
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector('[data-tour="composer"]')).toBeNull();
    expect(host.textContent).not.toContain("What should I type?");

    act(() => host.querySelector<HTMLButtonElement>("[data-default-task]")!.click());
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea).not.toBeNull();
    expect(textarea.value).toBe(t(DEFAULT_START_TASK.promptKey));
    expect(sendButton()).not.toBeNull();
    expect(sendButton()!.disabled).toBe(false);

    act(() => sendButton()!.click());
    const sent = sentActions().find((action) => action.type === "send");
    expect(sent).toMatchObject({ type: "send", botId: bot.id, threadId: bot.threadId, text: t(DEFAULT_START_TASK.promptKey) });
    expect(requestedUrls().some((url) => url.includes("/api/routines"))).toBe(false);
  });

  it("opens a sample, takes an edited parameter into the composer, and sends it", async () => {
    await render();
    const sample = SAMPLE_START_TASKS[0]!;
    act(() => host.querySelector<HTMLButtonElement>(`[data-sample-task="${sample.id}"]`)!.click());
    const form = host.querySelector<HTMLFormElement>(`[data-sample-editor="${sample.id}"]`)!;
    const input = form.querySelector<HTMLInputElement>('[data-param="recipient"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "Lin");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => form.querySelector<HTMLButtonElement>("[data-sample-submit]")!.click());
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toContain("Lin");
    expect(textarea.value).toBe(t(sample.promptKey, Object.fromEntries(sample.fields.map((field) => [field.id, field.id === "recipient" ? "Lin" : t(field.defaultValueKey)]))));
    const filled = textarea.value;
    act(() => sendButton()!.click());
    const sent = sentActions().find((action) => action.type === "send");
    expect(sent?.text).toBe(filled);
    expect(requestedUrls().some((url) => url.includes("/api/routines"))).toBe(false);
  });
});
