import { describe, expect, it, vi } from "vitest";

import type { BotRecord } from "../store.ts";
import {
  DIRECT_TURN, leaseStillHeld, mountTurnPlace, planTurnPlace, ROOM_MEMBER_TURN,
  type ComputerMounts, type MountOutcome, type TurnLease, type TurnPlaceFacts, type TurnPlaceRequest,
} from "./turn-place.ts";

const INTEGRATION = { command: "node", args: ["computer"], env: {} };

const BASE: TurnPlaceFacts = {
  surface: { computer: undefined, browser: false, pinned: null, note: "" },
  bot: { id: "bot-1", name: "Ada", computer: undefined, cloudBackend: "vps", autoStartVps: false },
  task: { surfaceSource: "auto" },
  teamComputer: undefined,
  skipped: undefined,
  incident: false,
  runOnCloud: false,
  automation: undefined,
  cloud: { configured: true, canWork: true },
  vps: { autoAllowed: true },
  provider: { computerMcp: true, localSupported: true },
  host: { connected: true, eligible: true },
  handoff: { ownCloud: false, ownCloudUnavailable: false },
};

const facts = (overrides: Partial<TurnPlaceFacts> = {}): TurnPlaceFacts => ({ ...BASE, ...overrides });
const auto = () => planTurnPlace(DIRECT_TURN, facts());

const lease = (overrides: Partial<TurnLease> = {}): TurnLease => ({
  mount: "host", botId: "bot-1", threadId: "thread-1", generation: "gen-1", localVm: undefined, ...overrides,
});

const mounted = (mount: TurnLease["mount"]): MountOutcome => ({ mounted: true, kind: mount, integration: INTEGRATION, lease: lease({ mount }) });

const request = (overrides: Partial<TurnPlaceRequest> = {}): TurnPlaceRequest => ({
  bot: { id: "bot-1", name: "Ada", color: "#123456" } as unknown as BotRecord,
  owner: { threadId: "thread-1", generation: "gen-1" },
  isCurrent: () => true,
  isSetupCurrent: () => true,
  setupCancelled: (message) => new Error(message),
  claimed: () => {},
  onRejected: () => {},
  teamCanMount: true,
  localComputerAllowed: true,
  mountsComputerMcp: true,
  vmUnsupported: () => new Error("this model cannot use the Local VM"),
  hostBarred: () => false,
  failureKind: () => "unavailable",
  ...overrides,
});

type Step = MountOutcome | Error | ((request: TurnPlaceRequest) => MountOutcome | Error);
type ScriptedMounts = ComputerMounts & { calls: string[]; released: TurnLease[] };

function scripted(script: Record<string, Step>): ScriptedMounts {
  const calls: string[] = [];
  const released: TurnLease[] = [];
  return {
    calls,
    released,
    async mount(attempt, turn) {
      calls.push(attempt.mount);
      const step = script[attempt.mount];
      if (step === undefined) throw new Error(`unscripted mount: ${attempt.mount}`);
      const outcome = typeof step === "function" ? step(turn) : step;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    release(held) { released.push(held); },
  };
}

describe("mounting a planned place", () => {
  it("mounts in plan order and stops at the first computer", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "no VPS" }, vm: mounted("vm"), host: mounted("host") });
    const placed = await mountTurnPlace(auto(), mounts, request());
    expect(mounts.calls).toEqual(["vps", "vm"]);
    expect(placed.kind).toBe("vm");
    expect(placed.integration).toEqual(INTEGRATION);
    expect(mounts.released).toEqual([]);
  });

  it("stops before this computer when an earlier fallback bars it", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "no VPS" }, vm: { mounted: false, problem: "no VM" } });
    const placed = await mountTurnPlace(auto(), mounts, request({ hostBarred: () => true }));
    expect(mounts.calls).toEqual(["vps", "vm"]);
    expect(placed.kind).toBeNull();
  });

  it("keeps a parked turn's own error and never falls back", async () => {
    const parked = Object.assign(new Error("waiting for the computer"), { name: "ComputerWaitParked" });
    const mounts = scripted({ vps: parked });
    const plan = auto();
    expect(plan.attempts[0].onFailure).toBe("next");
    await expect(mountTurnPlace(plan, mounts, request({ failureKind: (error) => error === parked ? "parked" : "unavailable" })))
      .rejects.toBe(parked);
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("keeps a cancelled turn's own error and never falls back", async () => {
    const cancelled = Object.assign(new Error("turn stopped"), { name: "DirectTurnSetupCancelled" });
    const mounts = scripted({ vps: cancelled });
    await expect(mountTurnPlace(auto(), mounts, request({ failureKind: (error) => error === cancelled ? "cancelled" : "unavailable" })))
      .rejects.toBe(cancelled);
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("stops a named place instead of trying a fallback", async () => {
    const failure = new Error("the Local VM is not ready");
    const chosen = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const plan = { ...chosen, attempts: [...chosen.attempts, ...auto().attempts] };
    const mounts = scripted({ vm: failure });
    await expect(mountTurnPlace(plan, mounts, request())).rejects.toBe(failure);
    expect(mounts.calls).toEqual(["vm"]);
  });

  it("fails a named place that reports no computer", async () => {
    const chosen = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "cloud" } }));
    const mounts = scripted({ vps: { mounted: false, problem: "the VPS computer could not be created or reached" } });
    await expect(mountTurnPlace(chosen, mounts, request())).rejects.toThrow("the VPS computer could not be created or reached");
  });

  it("skips the computer on an incident turn, keeping the cause", async () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ incident: true }));
    const mounts = scripted({ vps: new Error("the VPS is unreachable") });
    const placed = await mountTurnPlace(plan, mounts, request());
    expect(placed.kind).toBeNull();
    expect(placed.integration).toBeUndefined();
    expect(placed.skipped).toBe("the VPS is unreachable");
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("sends a rejected claim to the caller's hook without starting another mount", async () => {
    const rejected = vi.fn();
    const chosen = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "local" } }));
    const plan = { ...chosen, attempts: [...chosen.attempts, ...auto().attempts] };
    const mounts = scripted({
      host: (turn) => {
        turn.onRejected("this computer is busy", new Error("busy"));
        return mounted("host");
      },
    });
    const placed = await mountTurnPlace(plan, mounts, request({ onRejected: rejected }));
    expect(rejected).toHaveBeenCalledWith("this computer is busy", expect.any(Error));
    expect(placed.kind).toBe("host");
    expect(mounts.calls).toEqual(["host"]);
  });

  it("carries the Local VM target the mount leased", async () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/workspace", viewerPort: null, label: "VM" };
    const held = lease({ mount: "vm", localVm: target });
    const mounts = scripted({ vm: { mounted: true, kind: "vm", integration: INTEGRATION, lease: held } });
    const plan = planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const placed = await mountTurnPlace(plan, mounts, request());
    expect(placed.vmTarget).toBe(target);
  });

  it("mounts nothing when the plan has no attempts", async () => {
    const placed = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts()), scripted({}), request());
    expect(placed.kind).toBeNull();
    expect(placed.integration).toBeUndefined();
    expect(placed.skipped).toBeUndefined();
  });
});

describe("the mounted turn's lease", () => {
  it("keeps the room turn's lease on a timeout or stall, and releases it only when asked", async () => {
    const held = lease({ mount: "vm" });
    const mounts = scripted({ vm: { mounted: true, kind: "vm", integration: INTEGRATION, lease: held } });
    const plan = planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const placed = await mountTurnPlace(plan, mounts, request());
    expect(placed.keepsLease("timed_out")).toBe(true);
    expect(placed.keepsLease("stalled")).toBe(true);
    expect(placed.keepsLease("settled")).toBe(false);
    expect(placed.keepsLease("cancelled")).toBe(false);
    expect(mounts.released).toEqual([]);
    expect(placed.release()).toBeUndefined();
    expect(mounts.released).toEqual([held]);
    placed.release();
    expect(mounts.released).toEqual([held]);
  });

  it("keeps no lease for a direct turn", async () => {
    const mounts = scripted({ vm: mounted("vm") });
    const plan = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const placed = await mountTurnPlace(plan, mounts, request());
    expect(placed.keepsLease("timed_out")).toBe(false);
    expect(placed.keepsLease("stalled")).toBe(false);
  });

  it("releases a Local VM target only while the thread still holds it", () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/w", viewerPort: null, label: "VM" };
    const held = lease({ mount: "vm", localVm: target });
    expect(leaseStillHeld(held, { threadTargets: new Map([["thread-1", target]]), resourceOwners: new Map() })).toBe(true);
    expect(leaseStillHeld(held, { threadTargets: new Map([["thread-1", { ...target }]]), resourceOwners: new Map() })).toBe(false);
    expect(leaseStillHeld(held, { threadTargets: new Map(), resourceOwners: new Map() })).toBe(false);
  });

  it("releases a screen or VPS record only while no newer turn owns the thread", () => {
    const held = lease({ mount: "vps" });
    const newer = { threadId: "thread-1", generation: "gen-2" };
    expect(leaseStillHeld(held, { threadTargets: new Map(), resourceOwners: new Map() })).toBe(true);
    expect(leaseStillHeld(held, { threadTargets: new Map(), resourceOwners: new Map([["thread-1", { threadId: "thread-1", generation: "gen-1" }]]) })).toBe(true);
    expect(leaseStillHeld(held, { threadTargets: new Map(), resourceOwners: new Map([["thread-1", newer]]) })).toBe(false);
  });
});
