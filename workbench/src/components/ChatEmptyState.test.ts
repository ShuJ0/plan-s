// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Bot } from "@/state/store";
import { getDraft, setDraft } from "@/lib/drafts";
import { setLocale, t } from "@/lib/i18n";
import { DEFAULT_START_TASK, SAMPLE_START_TASKS } from "@/lib/start-tasks";
import en from "@/locales/en.json";
import zh from "@/locales/zh.json";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn(),
}));
vi.mock("@/state/store-select", () => ({ useStoreDispatch: () => fixture.dispatch }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false }));
vi.mock("./Avatar", () => ({ BotAvatar: () => null }));
vi.mock("./RenameTitle", () => ({ RenameTitle: () => null }));

const { EmptyChat } = await import("./ChatEmptyState");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot: Bot = {
  id: "pepper", threadId: "pepper-thread", name: "Pepper", title: "", description: "",
  color: "green", notifications: false, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" },
};
const draftId = `bot:${bot.id}:${bot.threadId}`;
const BANNED = /\bcron\b|工作流|提示词|workflow|prompt|routine/i;

let host: HTMLDivElement;
let root: Root;
let onStart: Mock<() => void>;

const render = (locale: "en" | "zh" = "en") => {
  setLocale(locale);
  act(() => root.render(createElement(EmptyChat, { bot, onStart })));
};
const change = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
};

beforeEach(() => {
  localStorage.clear();
  setDraft(localStorage, draftId, "");
  fixture.dispatch.mockReset();
  onStart = vi.fn<() => void>();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLocale("en");
});

describe("the empty conversation start", () => {
  it("shows one default one-shot task and three editable samples, with no blank input box", () => {
    render("en");
    expect(DEFAULT_START_TASK.type).toBe("once");
    expect(SAMPLE_START_TASKS).toHaveLength(3);
    expect(SAMPLE_START_TASKS.every((sample) => sample.type === "once")).toBe(true);
    expect(host.querySelectorAll("[data-default-task]")).toHaveLength(1);
    expect(host.querySelectorAll("[data-sample-task]")).toHaveLength(3);
    expect(host.querySelectorAll("textarea, input")).toHaveLength(0);
    expect(host.textContent).toContain(t("start.default.prompt"));
    for (const blank of ["What should I type?", "Send a message to start the conversation.", "我该输入什么", "发送一条消息即可开始对话"]) {
      expect(host.textContent).not.toContain(blank);
    }
  });

  it("keeps cron, workflow and prompt wording out of every default and sample string in English and Chinese", () => {
    for (const catalog of [en, zh]) {
      const copy = Object.entries(catalog).filter(([key]) => key.startsWith("start."));
      expect(copy.length).toBeGreaterThan(20);
      for (const [key, value] of copy) expect(value, key).not.toMatch(BANNED);
    }
    for (const locale of ["en", "zh"] as const) {
      render(locale);
      expect(host.textContent).not.toMatch(BANNED);
      expect(host.textContent).not.toMatch(/每天|daily|9 点|9am/i);
      for (const sample of SAMPLE_START_TASKS) {
        act(() => host.querySelector<HTMLButtonElement>(`[data-sample-task="${sample.id}"]`)!.click());
        expect(host.textContent).not.toMatch(BANNED);
        act(() => host.querySelector<HTMLButtonElement>("[data-sample-back]")!.click());
      }
    }
  });

  it("puts the whole sentence in the draft on one click of the default task", () => {
    render("en");
    act(() => host.querySelector<HTMLButtonElement>("[data-default-task]")!.click());
    expect(onStart).toHaveBeenCalledOnce();
    expect(getDraft(localStorage, draftId)).toBe(t("start.default.prompt"));
  });

  it.each(SAMPLE_START_TASKS.map((sample) => [sample.id, sample] as const))("opens sample %s to change its parameters, then fills the edited sentence", (_id, sample) => {
    render("en");
    act(() => host.querySelector<HTMLButtonElement>(`[data-sample-task="${sample.id}"]`)!.click());
    expect(host.querySelector(`[data-sample-editor="${sample.id}"]`)).not.toBeNull();
    const form = host.querySelector<HTMLFormElement>(`[data-sample-editor="${sample.id}"]`)!;
    expect(form.querySelectorAll("[data-param]")).toHaveLength(sample.fields.length);
    const first = sample.fields[0]!;
    const input = form.querySelector<HTMLInputElement>(`[data-param="${first.id}"]`)!;
    expect(input.value).toBe(t(first.defaultValueKey));
    act(() => change(input, "a changed value"));
    expect(form.querySelector("[data-sample-preview]")!.textContent).toContain("a changed value");
    act(() => form.querySelector<HTMLButtonElement>("[data-sample-submit]")!.click());
    expect(onStart).toHaveBeenCalledOnce();
    expect(getDraft(localStorage, draftId)).toBe(t(sample.promptKey, { ...Object.fromEntries(sample.fields.map((field) => [field.id, t(field.defaultValueKey)])), [first.id]: "a changed value" }));
  });

  it("will not put an incomplete sample in the draft", () => {
    render("en");
    const sample = SAMPLE_START_TASKS[0]!;
    act(() => host.querySelector<HTMLButtonElement>(`[data-sample-task="${sample.id}"]`)!.click());
    const form = host.querySelector<HTMLFormElement>(`[data-sample-editor="${sample.id}"]`)!;
    const input = form.querySelector<HTMLInputElement>(`[data-param="${sample.fields[0]!.id}"]`)!;
    act(() => change(input, "   "));
    const submit = form.querySelector<HTMLButtonElement>("[data-sample-submit]")!;
    expect(submit.disabled).toBe(true);
    act(() => submit.click());
    expect(onStart).not.toHaveBeenCalled();
    expect(getDraft(localStorage, draftId)).toBe("");
  });

  it("renders the Chinese default task and sample editor with no blank input", () => {
    render("zh");
    expect(host.querySelectorAll("[data-sample-task]")).toHaveLength(3);
    expect(host.querySelectorAll("textarea, input")).toHaveLength(0);
    expect(host.textContent).toContain("把这周的对话整理成一页要点，现在就要。");
    act(() => host.querySelector<HTMLButtonElement>('[data-sample-task="day"]')!.click());
    expect(host.textContent).toContain("有空的时间");
    expect(host.querySelector<HTMLInputElement>('[data-param="day"]')!.value).toBe("明天");
  });
});
