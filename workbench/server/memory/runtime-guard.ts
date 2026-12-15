import type { MemoryRuntime } from "./runtime.ts";
export function isHindsightRuntime(value: unknown): value is MemoryRuntime {
  return Boolean(value && typeof value === "object" && typeof (value as { status?: unknown }).status === "function");
}
