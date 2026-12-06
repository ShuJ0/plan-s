// @vitest-environment happy-dom
// The one list ("This computer and My Cloud together") needs an electron bridge this build does not ship (#14), so
// every read of it says "no other place" (src/lib/places-together.ts, src/lib/one-list-sidebar.ts). The sidebar must
// then be exactly what it was without the feature: this page's own bots in their own departments, no row of another
// place, no place mark, no department named after one.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

const mode = vi.hoisted(() => ({ advanced: false }));
vi.mock("@/lib/interface-mode", async (original) => ({
  ...await original<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => mode.advanced,
}));
vi.mock("@/lib/thread-preferences", async (original) => ({
  ...await original<typeof import("@/lib/thread-preferences")>(), useShowThreads: () => mode.advanced,
}));
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: false, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));

const { Sidebar } = await import("./Sidebar");
const { BotEditorStore, initialState } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { resetPlacesTogetherForTest } = await import("@/lib/places-together");
const { resetPlaceRowsForTest } = await import("@/lib/place-rows");

const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), threadId: `${id}-t`, title: "", description: "", color: "green", unread: false,
  notifications: true, messages: [], modelSelection: { instanceId: "test", model: "test" },
  tasks: [{ threadId: `${id}-t`, title: "Chat", createdAt: 1 }], ...extra,
});
const dispatch = vi.fn();
let host: HTMLDivElement, root: Root;
const tree = (bots: Bot[]) => createElement(BotEditorStore, {
  value: { state: { ...initialState, connected: true, bots, selectedId: bots[0]!.id, hydrated: true as const }, dispatch,
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} },
  children: createElement(Sidebar, { open: true, onClose: () => {} }),
});
const render = async (bots: Bot[]) => { await act(async () => root.render(tree(bots))); await act(async () => { await Promise.resolve(); }); };
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-bot-row]")].map((row) => row.dataset.sidebarBotRow);
const sections = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-section-id]")].map((section) => section.dataset.sidebarSectionId);
const OWN = [bot("mausbot", { chiefOfStaff: true }), bot("git"), bot("ledger")];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  dispatch.mockReset();
  localStorage.clear();
  setLocale("en");
  mode.advanced = false;
  resetPlacesTogetherForTest();
  resetPlaceRowsForTest();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("draws this page's own bots in the list, with no department of another place", async () => {
  await render(OWN);
  expect(rows()).toEqual(expect.arrayContaining(["mausbot", "git", "ledger"]));
  expect(sections().filter((id) => /^section:(cloud|computer|s[0-9a-f]|My Cloud)/u.test(id ?? ""))).toEqual([]);
  expect(host.textContent).not.toContain("My Cloud");
});

it("marks no row with a place: there is only this computer", async () => {
  await render(OWN);
  expect(host.querySelectorAll("[data-bot-place], [data-bot-place-badge]")).toHaveLength(0);
});

it("keeps the rows this page's own on re-render, drawing each bot once", async () => {
  await render(OWN);
  const first = rows();
  await render(OWN);
  expect(rows()).toEqual(first);
  expect(new Set(rows()).size).toBe(rows().length);
});
