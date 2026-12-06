import { useSyncExternalStore } from "react";

let openBotId: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Opens the capability canvas for a bot; the canvas covers the conversation and the panels beside it. */
export function openCanvas(botId: string): void {
  openBotId = botId;
  emit();
}

export function closeCanvas(): void {
  openBotId = null;
  emit();
}

export function useCanvasBotId(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openBotId,
    () => openBotId,
  );
}
