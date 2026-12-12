import type { LocalVmStatus } from "./local-vm-backend.ts";

export async function stopIdleLocalVm(deps: {
  keepRunning(): boolean;
  status(): Promise<LocalVmStatus>;
  mayStopWhenIdle(status: LocalVmStatus): boolean;
  stop(): Promise<{ stopped_at?: string | null }>;
  record(stoppedAt: string | null | undefined): void;
}): Promise<void | "busy"> {
  const status = await deps.status();
  if (deps.keepRunning()) return "busy";
  if (status.container === "running" && deps.mayStopWhenIdle(status)) {
    const stopped = await deps.stop();
    deps.record(stopped.stopped_at);
  }
}
