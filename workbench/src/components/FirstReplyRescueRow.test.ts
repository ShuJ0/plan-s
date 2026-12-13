// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetAiSwitch, useAiSwitch } from "@/lib/ai-switch";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { forgetStops } from "@/lib/stop-turn";
import { runtimeFrameAction, StoreContext, type Bot, type InstanceInfo, type Message } from "@/state/store";
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { FirstReplyRescue } from "../../shared/first-reply-rescue";
import { PERSON_STOPPED_TURN_NAME, STOPPED_TURN_NAME } from "../../shared/client-cancel";
import { CancelledTurnRow } from "./CancelledTurnRow";
import { StatusActivityRow } from "./StatusActivityRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = 50_000;
/** The turn started 20 s before the notice row was posted. */
const START = AT - 20_000;
const rescue: FirstReplyRescue = { botId: "bot-1", threadId: "thread-1", turnId: "turn-1", startedAt: START, requestMessageId: "ask-1", instanceId: "opencodeGo", ai: "OpenCode" };
const row = (payload: FirstReplyRescue = rescue): Message => ({
  id: "m-1", at: AT, role: "bot", kind: "activity", turnId: payload.turnId,
  tool: { name: payload.settled ? "notice: OpenCode answered after a slow start." : "notice: Maus is still working with OpenCode.", ok: true, rescue: payload },
} as Message);
const bot = (busy: boolean, turnStartedAt = START): Bot => ({
  id: "bot-1", threadId: "thread-1", name: "Maus", title: "", description: "", notifications: true, color: "green", unread: false, busy,
  messages: [{ id: "ask-1", at: 1, role: "user", kind: "text", text: "Plan my week" }],
  modelSelection: { instanceId: "opencodeGo", model: "free" }, tasks: [{ threadId: "thread-1", title: "Chat", createdAt: 1, busy, ...(busy ? { turnStartedAt } : {}) }],
} as unknown as Bot);
const engine = { instanceId: "opencodeGo", displayName: "OpenCode", driverKind: "opencodeGo", models: { default: "free", options: [] } } as unknown as InstanceInfo;
const frame = (type: string, turnId: string) => ({ eventId: `e-${turnId}`, provider: "fake", threadId: "thread-1", turnId, createdAt: "", type, ok: true }) as unknown as RuntimeEvent;

let host: HTMLDivElement;
let root: Root;
let dispatch: ReturnType<typeof vi.fn>;
const opened = { header: vi.fn(), panel: vi.fn() };
let headerBot: Bot | null = null;

/** The pickers this chat could draw; Switch AI must reach exactly one of them. */
function Pickers() {
  headerBot = useAiSwitch({ bot: bot(true), threadId: "thread-1", contained: false, dispatch: vi.fn(), setOpen: opened.header }).bot;
  useAiSwitch({ bot: bot(true), threadId: "thread-1", contained: true, dispatch: vi.fn(), setOpen: opened.panel });
  return null;
}
function render(message: Message, options: { busy?: boolean; turnStartedAt?: number; groups?: unknown[] } = {}) {
  const value = { state: { bots: [bot(options.busy ?? true, options.turnStartedAt)], instances: [engine], groups: options.groups ?? [] }, dispatch } as never;
  act(() => root.render(createElement(StoreContext.Provider, { value }, createElement(Pickers), createElement(StatusActivityRow, { message }))));
}
const button = (label: string) => Array.from(host.querySelectorAll("button")).find((candidate) => candidate.textContent === label);
/** The row is mounted at 20 s; this moves the fake clock (and the shared one-second tick) to a later point. */
const atSeconds = (seconds: number) => {
  vi.setSystemTime(START + seconds * 1000 - 1_000);
  act(() => { vi.advanceTimersByTime(1_000); });
};
const renderAt = (seconds: number, message = row(), options: { busy?: boolean; turnStartedAt?: number; groups?: unknown[] } = {}) => {
  vi.setSystemTime(START + seconds * 1000);
  render(message, options);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  dispatch = vi.fn();
  opened.header.mockReset();
  opened.panel.mockReset();
  forgetStops();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  document.body.innerHTML = "";
  setAdvancedMode(false);
  setLocale("en");
  delete (window as { ogb?: unknown }).ogb;
  resetAiSwitch();
});

describe("first-reply rescue row", () => {
  it("says who is waiting on which AI and how long, as a quiet notice, with no switch at 20 s", () => {
    renderAt(20);
    expect(host.textContent).toContain("Maus is still working (20s so far).");
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button("Switch AI")).toBeUndefined();
    expect(button("Keep waiting")).toBeDefined();
    expect(button("Connect your subscription")).toBeDefined();
  });

  it.each([
    [20, "Maus is still working (20s so far).", false],
    [40, "Maus is still working (40s so far).", false],
    [89, "Maus is still working (89s so far).", false],
    [90, "Maus is still working (90s so far).", true],
  ])("at the fake clock's %i s point: %s, switch shown: %s", (seconds, line, showsSwitch) => {
    renderAt(seconds);
    expect(host.textContent).toContain(line);
    expect(Boolean(button("Switch AI"))).toBe(showsSwitch);
    expect(button("Keep waiting")).toBeDefined();
  });

  it("turns 89 s into 90 s on the live clock, and only then adds Switch AI as the secondary action", () => {
    renderAt(89);
    expect(host.textContent).toContain("89s so far");
    expect(button("Switch AI")).toBeUndefined();
    atSeconds(90);
    expect(host.textContent).toContain("90s so far");
    expect(button("Switch AI")).toBeDefined();
    expect(button("Keep waiting")).toBeDefined();
  });

  it("in Chinese, says 仍在处理（已 N 秒） with 换一个 AI only after 90 s", () => {
    setLocale("zh");
    renderAt(40);
    expect(host.textContent).toContain("Maus 仍在处理（已 40 秒）。");
    expect(host.textContent).not.toContain("切换 AI");
    expect(button("换一个 AI")).toBeUndefined();
    atSeconds(89);
    expect(button("换一个 AI")).toBeUndefined();
    atSeconds(90);
    expect(host.textContent).toContain("Maus 仍在处理（已 90 秒）。");
    expect(button("换一个 AI")).toBeDefined();
    expect(button("继续等待")).toBeDefined();
  });

  it("does not flash an error or offer a switch when a task finishes inside 40 s", () => {
    renderAt(20);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    atSeconds(39);
    expect(host.textContent).toContain("39s so far");
    expect(button("Switch AI")).toBeUndefined();
    vi.setSystemTime(START + 40_000);
    render(row({ ...rescue, settled: true }));
    expect(host.textContent).toBe("");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button("Switch AI")).toBeUndefined();
  });

  it("keeps waiting, without stopping the turn, when the primary action is pressed", () => {
    renderAt(90);
    act(() => button("Keep waiting")!.click());
    expect(host.textContent).toBe("");
    expect(dispatch).not.toHaveBeenCalled();
    expect(opened.header).not.toHaveBeenCalled();
    expect(opened.panel).not.toHaveBeenCalled();
    expect(headerBot!.busy).toBe(true);
  });

  it("goes away once the AI starts answering", () => {
    render(row({ ...rescue, settled: true }));
    expect(host.textContent).toBe("");
  });

  it("tells an ended turn's notice as history", () => {
    render(row({ ...rescue, over: true }));
    expect(host.textContent).toBe("Maus didn't hear back from OpenCode.");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it.each([
    ["the chat is idle again", () => render(row(), { busy: false })],
    ["the live frames name another turn", () => { runtimeFrameAction(frame("turn.started", "turn-2")); render(row()); }],
    ["the running turn started after it", () => render(row(), { turnStartedAt: AT + 1 })],
  ])("keeps no live buttons once %s", (_label, show) => {
    show();
    expect(host.textContent).toContain("Maus is still working (20s so far).");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("opens Settings at the AI providers for Connect your subscription", () => {
    renderAt(20);
    act(() => button("Connect your subscription")!.click());
    expect(dispatch.mock.calls).toEqual([[{ type: "toggleAppSettings", open: true, section: "engines" }]]);
  });

  it("in Simple mode, opens the bot panel's picker for this turn, and leaves the turn running", () => {
    setAdvancedMode(false);
    renderAt(90);
    act(() => button("Switch AI")!.click());
    expect(dispatch.mock.calls).toEqual([[expect.objectContaining({ type: "toggleSettings", open: true, section: "model", botId: "bot-1" })]]);
    expect(opened.panel).toHaveBeenCalledWith(true);
    expect(opened.header).not.toHaveBeenCalled();
  });

  it("in Advanced mode, opens the header's model chip for this turn, and leaves the turn running", () => {
    setAdvancedMode(true);
    renderAt(90);
    act(() => button("Switch AI")!.click());
    expect(dispatch).not.toHaveBeenCalled();
    expect(opened.header).toHaveBeenCalledWith(true);
    expect(opened.panel).not.toHaveBeenCalled();
  });

  it("hands the picker back to the running turn once the row's own turn is over", () => {
    setAdvancedMode(true);
    renderAt(90);
    act(() => button("Switch AI")!.click());
    expect(headerBot!.busy).toBe(false);
    render(row({ ...rescue, over: true }));
    expect(headerBot!.busy).toBe(true);
  });

  it.each([
    ["a remote client in Advanced mode, whose header has no model chip", () => {
      setAdvancedMode(true);
      (window as { ogb?: unknown }).ogb = { remoteClient: { active: true } };
      renderAt(90);
    }],
    ["a room, whose header has no model chip", () => renderAt(90, row({ ...rescue, groupId: "room-1" }), { groups: [{ id: "room-1", busyBotId: "bot-1", turnStartedAt: AT - 1 }] })],
  ])("offers no Switch AI for %s", (_label, show) => {
    show();
    expect(button("Switch AI")).toBeUndefined();
    expect(button("Connect your subscription")).toBeDefined();
  });
});

describe("stopped row", () => {
  it("tells the person they stopped it, in plain grey words", () => {
    act(() => root.render(createElement(CancelledTurnRow, { name: PERSON_STOPPED_TURN_NAME })));
    expect(host.textContent).toBe("You stopped this.");
    act(() => root.render(createElement(CancelledTurnRow, { name: STOPPED_TURN_NAME })));
    expect(host.textContent).toBe("Stopped");
  });
});

describe("a notice that signing in fixes", () => {
  const notice = (name: string, setup?: true): Message => ({ id: "m-2", at: AT, role: "bot", kind: "activity", tool: { name, ok: true, ...(setup ? { setup } : {}) } } as Message);

  it("offers Sign in, which opens the AI settings; other notices offer nothing", () => {
    render(notice("notice: Claude is signed out on the Cloud. Sign in again in Settings → AI to keep using it.", true));
    expect(host.textContent).toContain("Claude is signed out on the Cloud. Sign in again in Settings → AI to keep using it.");
    act(() => button("Sign in")!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "engines" });
    render(notice("notice: continuing on Codex while Claude is signed out"));
    expect(button("Sign in")).toBeUndefined();
  });
});
