import type { AppState } from "@/state/store";
import { hasUsableEngine } from "../../shared/engine-ready";

/** The chat needs an engine, and this machine has none that can answer: the setup card and the send gate both read
 * this. A Cloud or a team runs on engines the server lends, so its own list is not the gate there; before the list has
 * loaded, or when it came back empty, there is nothing to judge yet. */
export function noUsableEngine(state: Pick<AppState, "instances" | "instancesLoaded" | "config">): boolean {
  if (state.config?.cloudHome || state.config?.team) return false;
  return state.instancesLoaded === true && state.instances.length > 0 && !hasUsableEngine(state.instances);
}
