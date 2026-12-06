import { useSyncExternalStore } from "react";

import type { CanvasApi } from "./canvas-proto/api";

let current: CanvasApi | null = null;
let currentKey = "";
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** What the panel draws while the canvas is open: the cards it offers and the one being edited. Panning and zooming
 * repaint the canvas every frame, so the panel only hears about the parts it shows. */
function keyOf(api: CanvasApi | null): string {
  return api ? JSON.stringify([api.bot.id, api.selectedId, api.selectedDef?.key ?? "", api.selectedValues]) : "";
}

export function publishCanvasApi(api: CanvasApi | null): void {
  current = api;
  const key = keyOf(api);
  if (key === currentKey) return;
  currentKey = key;
  emit();
}

export function useCanvasApi(): CanvasApi | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
