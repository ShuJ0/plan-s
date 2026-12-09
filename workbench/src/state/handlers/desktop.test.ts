import { describe, expect, it, vi } from "vitest";

import type { ServerFrame } from "../../../shared/wire";
import type { AppState } from "../store";
import { createDesktopFrameHandlers } from "./desktop";

const screen = (botId = "b"): ServerFrame => ({ kind: "screen", botId, threadId: "t", png: "" });
const computer = (botId = "b"): ServerFrame => ({ kind: "computer", botId, state: "waking", place: "cloud" });
const control = (botId = "b"): ServerFrame => ({ kind: "computer-control", botId, held: true, helpReason: "why" });
const idle = (): AppState => ({ computerStarts: {}, computerControl: {} }) as AppState;

describe("desktop frame handlers", () => {
  it("clears the start line once a screen arrives for a computer that was starting", () => {
    const rawDispatch = vi.fn();
    const handlers = createDesktopFrameHandlers({ rawDispatch, state: () => ({ ...idle(), computerStarts: { b: { state: "waking" } } }) });

    expect(handlers.handle(screen())).toBe(true);
    expect(rawDispatch).toHaveBeenCalledWith({ type: "computerStart", botId: "b", start: null });
  });

  it("does not touch the start line for a computer that was not starting", () => {
    const rawDispatch = vi.fn();
    const handlers = createDesktopFrameHandlers({ rawDispatch, state: idle });

    expect(handlers.handle(screen())).toBe(true);
    expect(rawDispatch).not.toHaveBeenCalled();
  });

  it("records where a starting computer lives", () => {
    const rawDispatch = vi.fn();
    createDesktopFrameHandlers({ rawDispatch, state: idle }).handle(computer());

    expect(rawDispatch).toHaveBeenCalledWith({ type: "computerStart", botId: "b", start: { state: "waking", place: "cloud" } });
  });

  it("records a control lease and its help reason", () => {
    const rawDispatch = vi.fn();
    createDesktopFrameHandlers({ rawDispatch, state: idle }).handle(control());

    expect(rawDispatch).toHaveBeenCalledWith({
      type: "computerControl",
      botId: "b",
      held: true,
      helpReason: "why",
      help: null,
    });
  });

  it("leaves frames of other domains to the provider", () => {
    const rawDispatch = vi.fn();
    const handlers = createDesktopFrameHandlers({ rawDispatch, state: idle });

    expect(handlers.handle({ kind: "data", sheet: {} } as ServerFrame)).toBe(false);
    expect(rawDispatch).not.toHaveBeenCalled();
  });
});
