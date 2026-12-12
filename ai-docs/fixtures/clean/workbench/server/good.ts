/**
 * A public contract: the driver interface the preload bridge exposes.
 * Kept because a reader outside this file depends on it.
 */
export interface DriverHandle {
  /** The OS process id, when the driver started one. */
  pid: number | null;
}

export function stopDriver(handle: DriverHandle): boolean {
  if (handle.pid === null) return false;
  return true;
}
