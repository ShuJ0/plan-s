// @vitest-environment happy-dom
// The canvas is a read-only preview in Advanced mode and absent in Simple mode. These tests hold both entries to that,
// so no mode offers a canvas it cannot reach and no entry promises a run.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ advanced: false }));
vi.mock("@/lib/interface-mode", () => ({
  useAdvancedMode: () => fixture.advanced,
  readAdvancedMode: () => fixture.advanced,
  setAdvancedMode: vi.fn(),
}));

const { CanvasHeaderButton, CanvasSectionRow } = await import("./CanvasEntry");
const { closeCanvas } = await import("@/lib/canvas-open");
const { setLocale } = await import("@/lib/i18n");

const bot: Bot = {
  id: "scout", threadId: "thread-scout", name: "Scout", title: "Researcher", description: "", soul: "",
  notifications: true, color: "green", unread: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
};

let host: HTMLDivElement;
let root: Root;
const render = () =>
  flushSync(() => root.render(createElement("div", null,
    createElement(CanvasSectionRow, { bot }),
    createElement(CanvasHeaderButton, { bot }),
  )));

beforeEach(() => {
  fixture.advanced = false;
  closeCanvas();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  setLocale("en");
  closeCanvas();
  flushSync(() => root.unmount());
  host.remove();
});

describe("the canvas entry", () => {
  it("is absent in Simple mode: no panel row and no header button", () => {
    render();
    expect(host.querySelector('[data-panel-card="canvas"]')).toBeNull();
    expect(host.querySelector("[data-panel-canvas]")).toBeNull();
    expect(host.textContent).not.toContain("预览步骤");
  });

  it("is named 预览步骤（不执行） in Advanced mode, in the row and the header button", () => {
    setLocale("zh");
    fixture.advanced = true;
    render();
    expect(host.querySelector('[data-panel-card="canvas"]')?.textContent).toContain("预览步骤（不执行）");
    const button = host.querySelector("[data-panel-canvas]");
    expect(button?.getAttribute("aria-label")).toBe("预览步骤（不执行）");
    expect(button?.getAttribute("title")).toBe("预览步骤（不执行）");
    // Nothing the entry shows may promise a run.
    expect(host.textContent).not.toMatch(/运行|完成|Run/);
  });

  it("opens and closes the canvas from the header button", () => {
    fixture.advanced = true;
    render();
    const button = host.querySelector<HTMLElement>("[data-panel-canvas]")!;
    flushSync(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(button.getAttribute("aria-pressed")).toBe("true");
    flushSync(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });
});
