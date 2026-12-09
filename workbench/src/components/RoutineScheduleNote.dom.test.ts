// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = vi.hoisted(() => ({ state: {} as { config?: { cloudHome?: boolean } | null }, dispatch: vi.fn() }));
vi.mock("@/state/store", () => ({ useStore: () => store }));

const { RoutineScheduleNote } = await import("./RoutineScheduleNote");

let host: HTMLDivElement;
let root: Root;
const note = () => host.querySelector("[data-routine-schedule-note]");

beforeEach(() => {
  store.dispatch.mockReset();
  store.state = {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("says My Cloud runs the routine when it is the home", () => {
  vi.stubGlobal("ogb", { remoteClient: { active: false } });
  store.state = { config: { cloudHome: true } };
  act(() => root.render(createElement(RoutineScheduleNote)));
  expect(note()?.getAttribute("data-routine-schedule-note")).toBe("cloud");
  expect(note()?.textContent).not.toBe("");
});

it("says this computer runs it when this is a local desktop", () => {
  vi.stubGlobal("ogb", { remoteClient: { active: false } });
  store.state = { config: {} };
  act(() => root.render(createElement(RoutineScheduleNote)));
  expect(note()?.getAttribute("data-routine-schedule-note")).toBe("local");
});

it("says the server runs it in a browser", () => {
  vi.stubGlobal("ogb", undefined);
  store.state = { config: {} };
  act(() => root.render(createElement(RoutineScheduleNote)));
  expect(note()?.getAttribute("data-routine-schedule-note")).toBe("server");
});