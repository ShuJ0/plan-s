// @vitest-environment happy-dom
// The one "loads a lot" line in simple Bot settings: shown only when the server says the bot is heavy.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ api: vi.fn(), heavy: [] as boolean[] }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  api: (...args: unknown[]) => fixture.api(...args),
  useStore: () => ({ dispatch: vi.fn() }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, readAdvancedMode: () => false, setAdvancedMode: vi.fn() }));

const { HeavyBotRow } = await import("./HeavyBotRow");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const bot = (patch: Partial<Bot> = {}): Bot => ({
  id: "scout", threadId: "thread-scout", name: "Scout", title: "", description: "", soul: "",
  notifications: true, color: "green", unread: false, messages: [], modelSelection: { instanceId: "claude", model: "sonnet" }, ...patch,
});
const render = async (patch?: Partial<Bot>) => { await act(async () => root.render(createElement(HeavyBotRow, { bot: bot(patch) }))); };

beforeEach(() => {
  fixture.heavy = [];
  fixture.api.mockReset();
  fixture.api.mockImplementation(async () => ({ heavy: fixture.heavy.shift() ?? false }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("stays out of the way while the bot is light", async () => {
  fixture.heavy = [false];
  await render();
  expect(fixture.api).toHaveBeenCalledWith("/api/bots/scout/system-prompt");
  expect(host.querySelector("[data-panel-row=heavy]")).toBeNull();
});

it("says the bot loads a lot and shows no legacy tidy action", async () => {
  fixture.heavy = [true];
  await render();
  expect(host.querySelector("[data-panel-row=heavy]")?.textContent).toContain("This bot loads a lot every turn.");
  expect(host.querySelector("[data-panel-action=tidy-memory]")).toBeNull();
});

it("asks nothing when memory is off", async () => {
  fixture.heavy = [true];
  await render({ memoryEnabled: false });
  expect(fixture.api).not.toHaveBeenCalled();
  expect(host.querySelector("[data-panel-row=heavy]")).toBeNull();
});
