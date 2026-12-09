import { parseComputerHelp } from "@/lib/computer-control";
import type { ServerFrame } from "../../../shared/wire";
import type { Action, AppState } from "../store";

export interface DesktopFrameDeps {
  rawDispatch: (action: Action) => void;
  state: () => AppState;
}

export interface DesktopFrameHandlers {
  /** Applies a computer frame; false leaves it to the provider. */
  handle(frame: ServerFrame): boolean;
}

/** The stream's computer frames: the start line, the control lease and their help. */
export function createDesktopFrameHandlers(deps: DesktopFrameDeps): DesktopFrameHandlers {
  const { rawDispatch, state } = deps;
  return {
    handle(frame) {
      switch (frame.kind) {
        case "screen":
          if (state().computerStarts[frame.botId]) {
            rawDispatch({ type: "computerStart", botId: frame.botId, start: null });
          }
          return true;
        case "computer":
          rawDispatch({ type: "computerStart", botId: frame.botId,
            start: { state: frame.state, ...(frame.place ? { place: frame.place } : {}) } });
          return true;
        case "computer-control":
          rawDispatch({
            type: "computerControl",
            botId: frame.botId,
            held: frame.held === true,
            helpReason: typeof frame.helpReason === "string" ? frame.helpReason : null,
            help: parseComputerHelp(frame.help),
          });
          return true;
        default:
          return false;
      }
    },
  };
}
