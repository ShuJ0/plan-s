import { afterEach, describe, expect, it, vi } from "vitest";
import { ComputerIdleTimer } from "./computer-idle.ts";
import { perBotLocalVmTarget } from "./container-computer.ts";
import type { LocalVmStatus } from "./local-vm-backend.ts";
import { stopIdleLocalVm } from "./local-vm-idle-stop.ts";

afterEach(() => vi.useRealTimers());

const RUNNING = { container: "running", managed: true, idleStoppable: true } as LocalVmStatus;
const mayStopWhenIdle = (status: LocalVmStatus) => status.idleStoppable;

describe("stopping an idle private desktop", () => {
  it("keeps one bot's desktop running and resumes its idle timer after turning the setting off", async () => {
    vi.useFakeTimers();
    const first = perBotLocalVmTarget("coordinator");
    const second = perBotLocalVmTarget("worker");
    const preferences = new Map([[first.botId, true], [second.botId, false]]);
    const stopped: string[] = [];
    const timer = (target: typeof first) => {
      const keepRunning = () => preferences.get(target.botId) === true;
      return new ComputerIdleTimer(1_000, keepRunning, () => stopIdleLocalVm({
        keepRunning,
        status: async () => RUNNING,
        mayStopWhenIdle,
        stop: async () => { stopped.push(target.botId!); return {}; },
        record: () => {},
      }));
    };
    const coordinator = timer(first), worker = timer(second);
    coordinator.touch(); worker.touch();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(stopped).toEqual(["worker"]);
    preferences.set(first.botId, false);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(stopped).toEqual(["worker", "coordinator"]);
    coordinator.cancel(); worker.cancel();
  });

  it("checks the bot's current preference after awaiting desktop status", async () => {
    let keepRunning = false;
    let finishStatus!: (status: LocalVmStatus) => void;
    const status = new Promise<LocalVmStatus>((resolve) => { finishStatus = resolve; });
    const stop = vi.fn(async () => ({ stopped_at: "now" }));
    const record = vi.fn();
    const pending = stopIdleLocalVm({ keepRunning: () => keepRunning, status: () => status, mayStopWhenIdle, stop, record });
    keepRunning = true;
    finishStatus(RUNNING);
    expect(await pending).toBe("busy");
    expect(stop).not.toHaveBeenCalled();
    keepRunning = false;
    await stopIdleLocalVm({ keepRunning: () => keepRunning, status: async () => RUNNING, mayStopWhenIdle, stop, record });
    expect(stop).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith("now");
  });

  it("stops only a desktop its backend says the idle timeout may stop", async () => {
    const stop = vi.fn(async () => ({ stopped_at: "now" }));
    const record = vi.fn();
    const idlePredicate = vi.fn((status: LocalVmStatus) => status.idleStoppable);
    const deps = (idleStoppable: boolean) => ({
      keepRunning: () => false,
      status: async () => ({ ...RUNNING, idleStoppable }),
      mayStopWhenIdle: idlePredicate,
      stop,
      record,
    });

    await stopIdleLocalVm(deps(false));
    expect(stop).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(idlePredicate).toHaveBeenLastCalledWith(expect.objectContaining({ container: "running", idleStoppable: false }));

    await stopIdleLocalVm(deps(true));
    expect(stop).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith("now");
  });

  it("leaves a desktop that is not running alone however the backend answers the predicate", async () => {
    const stop = vi.fn(async () => ({ stopped_at: "now" }));
    const record = vi.fn();
    const mayStop = vi.fn(() => true);
    await stopIdleLocalVm({
      keepRunning: () => false,
      status: async () => ({ ...RUNNING, container: "stopped", idleStoppable: true }),
      mayStopWhenIdle: mayStop,
      stop,
      record,
    });
    expect(stop).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});
