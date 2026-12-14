// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Action, AppState, Bot, InstanceInfo, Message } from "@/state/store";
import { setLocale } from "@/lib/i18n";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: vi.fn() }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = new Date(2026, 9, 10, 9, 0).getTime();
const messages: Message[] = [
  { id: "u1", role: "user", kind: "text", text: "Make the weekly page", at, parentId: null },
  { id: "a1", role: "bot", kind: "app", at: at + 1, parentId: "u1", text: "[App] Weekly spend\nTotal this week: $27.75",
    app: { v: 1, source: "html", title: "Weekly spend", doc: "d0", rev: 0, bytes: 900, border: true, network: { connect: [], resources: [] } } },
  { id: "progress", role: "bot", kind: "text", at: at + 2, parentId: "a1", text: "Thoughts in progress", turnId: "t1" },
  { id: "u2", role: "user", kind: "text", text: "Give me the key points", at: at + 3, parentId: "progress" },
  { id: "m2", role: "bot", kind: "text", at: at + 4, parentId: "u2", text: "Key points\nDecide by Friday.\nSend the recap.", turnId: "t2", turnTerminal: true },
];
const bot: Bot = {
  id: "pepper", threadId: "pepper-thread", name: "Pepper", title: "", description: "", color: "green",
  notifications: false, unread: false, busy: false, messages, activeLeafId: "m2",
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "pepper-thread", title: "Chat", createdAt: 1, approvalMode: "ask" }],
};

let host: HTMLDivElement;
let root: Root;
let dispatch: Mock<(action: Action) => void>;
let calls: Array<{ path: string; method: string; body?: string }>;

const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const button = (selector: string, within: ParentNode = host) => within.querySelector<HTMLButtonElement>(selector)!;

async function render() {
  const state: AppState = {
    ...initialState, connected: true, selectedId: bot.id, bots: [bot],
    instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available", authenticated: true }, models: { default: "m", options: [{ id: "m", label: "Model" }] } } as InstanceInfo],
    instancesLoaded: true,
    config: { features: {} } as AppState["config"],
  };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => { root.render(createElement(BotEditorStore, { value, children: createElement(ChatView, { bot }) })); });
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setLocale("en");
  dispatch = vi.fn<(action: Action) => void>();
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const url = new URL(input, "http://omb.test");
    const method = init?.method ?? "GET";
    calls.push({ path: url.pathname + url.search, method, ...(init?.body ? { body: init.body } : {}) });
    if (url.pathname === "/api/bots/pepper/methods/draft" && method === "POST") {
      return json(201, { draft: { id: "draft-12345678", name: "weekly-spend", handle: "skill:weekly-spend", preview: "---", status: "pending" } });
    }
    if (url.pathname.endsWith("/confirm") && method === "POST") return json(201, { skill: { name: "weekly-spend" }, handle: "skill:weekly-spend" });
    if (url.pathname.endsWith("/app")) return new Promise<Response>(() => {});
    return json(404, { error: "not here" });
  }));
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

describe("result cards in the conversation", () => {
  it("wraps a page result and a finished text result, hides the inner page footer, and wires the three main actions", async () => {
    await render();
    const cards = [...host.querySelectorAll<HTMLElement>("[data-result-card]")];
    expect(cards.map((card) => card.dataset.resultCard)).toEqual(["page", "text"]);
    const page = host.querySelector<HTMLElement>('[data-result-card="page"]')!;
    expect(page.querySelector("[data-result-name]")!.textContent).toBe("Weekly spend");
    expect(page.querySelector("[data-result-summary]")!.textContent).toBe("Made a page: Weekly spend");
    expect(page.querySelector("[data-page-footer]")).toBeNull();
    expect([...page.querySelectorAll("[data-result-primary]")].map((node) => node.textContent?.trim())).toEqual(["Open", "Save as method", "Run again"]);
    expect(host.querySelector('[data-result-card="text"] [data-result-name]')!.textContent).toBe("Key points");
    expect(cards.some((card) => (card.textContent ?? "").includes("Thoughts in progress"))).toBe(false);

    await act(async () => button("[data-result-more-toggle]", page).click());
    expect(page.querySelector("[data-result-more]")!.textContent).toContain("Save as one file");
    await act(async () => button("[data-result-open]", page).click());
    expect(button("[data-result-open]", page).textContent).toContain("Close");

    await act(async () => button("[data-result-save-method]", page).click());
    await settle();
    expect(calls).toContainEqual({ path: "/api/bots/pepper/methods/draft", method: "POST", body: JSON.stringify({ text: messages[1]!.text, title: "Weekly spend" }) });
    const draft = page.querySelector<HTMLElement>("[data-result-method-draft]")!;
    expect(draft.dataset.proposedName).toBe("weekly-spend");
    expect(draft.querySelectorAll("button")).toHaveLength(2);
    await act(async () => button("[data-result-method-confirm]", draft).click());
    await settle();
    expect(page.querySelector("[data-result-note]")!.textContent).toBe("Saved to Methods");

    const text = host.querySelector<HTMLElement>('[data-result-card="text"]')!;
    await act(async () => button("[data-result-run-again]", text).click());
    expect(dispatch).toHaveBeenCalledWith({ type: "send", botId: "pepper", threadId: "pepper-thread", text: "Give me the key points" });
    await act(async () => button("[data-result-open]", text).click());
    expect(document.querySelector("[data-result-reader]")!.textContent).toContain("Decide by Friday.");
    const all = cards.map((card) => card.textContent ?? "").join(" ");
    expect(all).not.toMatch(/工作流|节点|端口|连线|workflow|canvas|routine|provider|token/i);
  });
});
