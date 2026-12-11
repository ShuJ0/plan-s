import { describe, expect, it } from "vitest";

import type { BotRecord } from "../store.ts";
import type { LocalVmTarget } from "../container-computer.ts";
import type { TurnOwner } from "../turn-resources.ts";
import {
  computerKindOf, DIRECT_TURN, leaseStillHeld, mountTurnPlace, planTurnPlace, releaseTurnPlace, ROOM_MEMBER_TURN, thrownRejection, VPS_REJECTION_LABEL,
  type ComputerMounts, type FrameCapture, type MountOutcome, type PlacedTurn, type TurnLease, type TurnPlaceEdge, type TurnPlaceFacts,
  type TurnPlaceRequest,
} from "./turn-place.ts";

const INTEGRATION = { command: "node", args: ["computer"], env: {} };
const CAPTURE: FrameCapture = async () => ({ png: "frame", format: "png" });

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
const chosen = (computer: "cloud" | "vm" | "local") =>
  planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer } }));

const lease = (overrides: Partial<TurnLease> = {}): TurnLease => ({
  mount: "host", botId: "bot-1", threadId: "thread-1", generation: "gen-1", localVm: undefined, ...overrides,
});

const mounted = (mount: TurnLease["mount"], extra: Partial<Extract<MountOutcome, { mounted: true }>> = {}): MountOutcome =>
  ({ mounted: true, kind: mount, integration: INTEGRATION, lease: lease({ mount }), ...extra });

const leaseFacts = (targets: Map<string, LocalVmTarget> = new Map(), owners: Map<string, TurnOwner> = new Map()) => ({
  threadTarget: (threadId: string) => targets.get(threadId),
  resourceOwner: (threadId: string) => owners.get(threadId),
});

type EdgeLog = {
  readonly edge: TurnPlaceEdge;
  readonly skipped: unknown[];
  readonly pins: string[];
  readonly rejected: Array<[string, string, unknown?]>;
};

function edgeWith(overrides: Partial<TurnPlaceEdge> = {}): EdgeLog {
  const skipped: unknown[] = [];
  const pins: string[] = [];
  const rejected: Array<[string, string, unknown?]> = [];
  const edge: TurnPlaceEdge = {
    bot: { id: "bot-1", name: "Ada", color: "#123456" } as unknown as BotRecord,
    owner: { threadId: "thread-1", generation: "gen-1" },
    placeSource: undefined,
    automation: undefined,
    isCurrent: () => true,
    isSetupCurrent: () => true,
    setupCancelled: (message) => new Error(message),
    claimed: () => {},
    rejected: (label, failure, error) => { rejected.push([label, failure, error]); },
    skipped: async (error) => { skipped.push(error); },
    pinAllowedNow: () => true,
    claimPending: () => false,
    pin: (surface) => { pins.push(surface); },
    approvalFullNow: () => false,
    wantJournal: false,
    teamCanMount: true,
    localComputerAllowed: true,
    mountsComputerMcp: true,
    vmUnsupported: () => new Error("this model cannot use the Local VM"),
    failureKind: () => "unavailable",
    ...overrides,
  };
  return { edge, skipped, pins, rejected };
}

type Step = MountOutcome | Error | ((request: TurnPlaceRequest) => MountOutcome | Error);
type ScriptedMounts = ComputerMounts & { calls: string[]; released: TurnLease[] };

function scripted(script: Record<string, Step>): ScriptedMounts {
  const calls: string[] = [];
  const released: TurnLease[] = [];
  return {
    calls,
    released,
    async mount(attempt, request) {
      calls.push(attempt.mount);
      const step = script[attempt.mount];
      if (step === undefined) throw new Error(`unscripted mount: ${attempt.mount}`);
      const outcome = typeof step === "function" ? step(request) : step;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    release(held) { released.push(held); },
  };
}

describe("mounting a planned place", () => {
  it("mounts in plan order and stops at the first computer", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "no VPS" }, vm: mounted("vm"), host: mounted("host") });
    const placed = await mountTurnPlace(auto(), mounts, edgeWith().edge);
    expect(mounts.calls).toEqual(["vps", "vm"]);
    expect(placed.kind).toBe("vm");
    expect(placed.integration).toEqual(INTEGRATION);
    expect(placed.capture).toBeNull();
    expect(mounts.released).toEqual([]);
  });

  it("records the VPS's words and lets the next place mount", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "the VPS is unreachable", reachable: false }, vm: mounted("vm") });
    const placed = await mountTurnPlace(auto(), mounts, edgeWith().edge);
    expect(placed.kind).toBe("vm");
    expect(placed.notes.vps).toEqual({ problem: "the VPS is unreachable", reachable: false, outdated: false });
    expect(placed.notes.vmUpdate).toBeUndefined();
  });

  it("stops before this computer when an outdated VPS failed first", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "old desktop", reachable: true, outdated: true }, vm: mounted("vm") });
    const placed = await mountTurnPlace(auto(), mounts, edgeWith().edge);
    expect(mounts.calls).toEqual(["vps", "vm"]);
    expect(placed.kind).toBe("vm");
  });

  it("stops before this computer when a Local VM asked for an update", async () => {
    const updating: MountOutcome = { mounted: false, problem: "updating", vmUpdate: " This desktop is being updated." };
    const mounts = scripted({ vps: { mounted: false, problem: "no VPS" }, vm: updating, host: mounted("host") });
    const placed = await mountTurnPlace(auto(), mounts, edgeWith().edge);
    expect(mounts.calls).toEqual(["vps", "vm"]);
    expect(placed.kind).toBeNull();
    expect(placed.notes.vmUpdate).toBe(" This desktop is being updated.");
  });

  it("mounts nothing when the plan has no attempts", async () => {
    const placed = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts()), scripted({}), edgeWith().edge);
    expect(placed.kind).toBeNull();
    expect(placed.integration).toBeUndefined();
    expect(placed.notes).toEqual({ vps: undefined, vmUpdate: undefined });
  });

  it("carries the Local VM target and preview capture the mount leased", async () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/workspace", viewerPort: null, label: "VM" };
    const held = lease({ mount: "vm", localVm: target });
    const mounts = scripted({ vm: { mounted: true, kind: "vm", integration: INTEGRATION, lease: held, capture: CAPTURE } });
    const placed = await mountTurnPlace(chosen("vm"), mounts, edgeWith().edge);
    expect(placed.vmTarget).toBe(target);
    expect(placed.capture).toBe(CAPTURE);
  });
});

describe("the mounted place's failure policy", () => {
  it("keeps a parked turn's own error and never falls back", async () => {
    const parked = Object.assign(new Error("waiting for the computer"), { name: "ComputerWaitParked" });
    const mounts = scripted({ vps: parked });
    await expect(mountTurnPlace(auto(), mounts, edgeWith({ failureKind: (error) => error === parked ? "parked" : "unavailable" }).edge))
      .rejects.toBe(parked);
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("keeps a cancelled turn's own error and never falls back", async () => {
    const cancelled = Object.assign(new Error("turn stopped"), { name: "DirectTurnSetupCancelled" });
    const mounts = scripted({ vps: cancelled });
    await expect(mountTurnPlace(auto(), mounts, edgeWith({ failureKind: (error) => error === cancelled ? "cancelled" : "unavailable" }).edge))
      .rejects.toBe(cancelled);
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("ends an Auto walk on a rejection instead of trying the next place", async () => {
    const failure = new Error("the VPS could not be reached");
    const mounts = scripted({ vps: failure, vm: mounted("vm") });
    await expect(mountTurnPlace(auto(), mounts, edgeWith().edge)).rejects.toBe(failure);
    expect(mounts.calls).toEqual(["vps"]);
  });

  it("stops a chosen place instead of trying a fallback", async () => {
    const failure = new Error("the Local VM is not ready");
    const plan = chosen("vm");
    const mixed = { ...plan, attempts: [...plan.attempts, ...auto().attempts] };
    const mounts = scripted({ vm: failure });
    await expect(mountTurnPlace(mixed, mounts, edgeWith().edge)).rejects.toBe(failure);
    expect(mounts.calls).toEqual(["vm"]);
  });

  it("fails a chosen place that reports no computer", async () => {
    const mounts = scripted({ vps: { mounted: false, problem: "the VPS computer could not be created or reached" } });
    await expect(mountTurnPlace(chosen("cloud"), mounts, edgeWith().edge)).rejects.toThrow("the VPS computer could not be created or reached");
  });

  it("sends an incident turn's chosen failure to the caller's hook and mounts nothing", async () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ incident: true, surface: { ...BASE.surface, computer: "vm" } }));
    const failure = new Error("the Local VM is not ready");
    const log = edgeWith();
    const mounts = scripted({ vm: failure });
    const placed = await mountTurnPlace(plan, mounts, log.edge);
    expect(placed.kind).toBeNull();
    expect(log.skipped).toEqual([failure]);
    expect(mounts.calls).toEqual(["vm"]);
  });

  it("treats a chosen incident attempt that mounted nothing through the same hook", async () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ incident: true, surface: { ...BASE.surface, computer: "cloud" } }));
    const log = edgeWith();
    const placed = await mountTurnPlace(plan, scripted({ vps: { mounted: false, problem: "no VPS" } }), log.edge);
    expect(placed.kind).toBeNull();
    expect(log.skipped).toHaveLength(1);
    expect((log.skipped[0] as Error).message).toBe("no VPS");
  });

  it("sends a rejected claim to the caller under the mount's own label", async () => {
    const log = edgeWith();
    const mounts = scripted({
      host: (request) => {
        request.onRejected("this computer is busy", new Error("busy"));
        return mounted("host");
      },
    });
    const placed = await mountTurnPlace(chosen("local"), mounts, log.edge);
    expect(log.rejected).toEqual([["this computer", "this computer is busy", expect.any(Error)]]);
    expect(placed.kind).toBe("host");
    expect(mounts.calls).toEqual(["host"]);
  });

  it("labels the Local VM's own rejections", async () => {
    const log = edgeWith();
    const mounts = scripted({
      vm: (request) => {
        request.onRejected("the desktop is busy");
        return mounted("vm");
      },
    });
    await mountTurnPlace(chosen("vm"), mounts, log.edge);
    expect(log.rejected[0][0]).toBe("the Local VM");
  });

  it("names the policy action a rejected or empty attempt follows", () => {
    const autoAttempt = auto().attempts[0];
    expect(thrownRejection(autoAttempt, "unavailable")).toBe("fail");
    expect(thrownRejection(autoAttempt, "parked")).toBe("fail");
    const incidentChosen = planTurnPlace(DIRECT_TURN, facts({ incident: true, surface: { ...BASE.surface, computer: "vm" } })).attempts[0];
    expect(thrownRejection(incidentChosen, "unavailable")).toBe("skip");
    expect(thrownRejection(incidentChosen, "cancelled")).toBe("fail");
  });

  it("hands the VPS its own rejection hook only when the caller has one", async () => {
    const seen: Array<((failure: string, error?: unknown) => void) | undefined> = [];
    const mounts: ComputerMounts = {
      async mount(attempt, request) {
        if (attempt.mount === "vps") seen.push(request.vpsRejected);
        return attempt.mount === "vps" ? mounted("vps") : { mounted: false, problem: "nothing here" };
      },
      release() {},
    };
    const rejections: string[] = [];
    const hook = (failure: string) => { rejections.push(failure); };
    await mountTurnPlace(chosen("cloud"), mounts, edgeWith({ vpsRejected: hook }).edge);
    expect(seen).toEqual([hook]);
    await mountTurnPlace(chosen("cloud"), mounts, edgeWith().edge);
    expect(seen).toEqual([hook, undefined]);
    seen[0]?.("busy");
    expect(rejections).toEqual(["busy"]);
    expect(VPS_REJECTION_LABEL).toBe("the VPS computer");
  });
});

describe("the mounted turn's pin", () => {
  it("pins the place this turn worked only while the live gate allows it", async () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/w", viewerPort: null, label: "VM" };
    const mounts = scripted({ vps: { mounted: false, problem: "no VPS" }, vm: { mounted: true, kind: "vm", integration: INTEGRATION, lease: lease({ mount: "vm", localVm: target }) } });
    let allowed = false;
    let pending = false;
    const log = edgeWith({ pinAllowedNow: () => allowed, claimPending: () => pending });
    const placed = await mountTurnPlace(auto(), mounts, log.edge);
    placed.pin("vm");
    expect(log.pins).toEqual([]);
    allowed = true;
    placed.pin(null);
    expect(log.pins).toEqual([]);
    pending = true;
    placed.pin("vm");
    expect(log.pins).toEqual([]);
    pending = false;
    placed.pin("vm");
    expect(log.pins).toEqual(["vm"]);
  });

  it("never pins a room member, even when the live gate would allow it", async () => {
    const mounts = scripted({ vm: mounted("vm") });
    const log = edgeWith();
    const plan = planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const placed = await mountTurnPlace(plan, mounts, log.edge);
    placed.pin("vm");
    expect(placed.notes).toEqual({ vps: undefined, vmUpdate: undefined });
    expect(log.pins).toEqual([]);
  });

  it("binds the policy's pin and the live gate to the mount's own pin hook", async () => {
    let allowed = true;
    const log = edgeWith({ pinAllowedNow: () => allowed });
    const plan = auto();
    const mounts = scripted({
      vps: (request) => {
        request.pin("cloud");
        return mounted("vps");
      },
    });
    await mountTurnPlace(plan, mounts, log.edge);
    expect(log.pins).toEqual(["cloud"]);
    allowed = false;
    const blocked = scripted({
      vps: (request) => {
        request.pin("cloud");
        return mounted("vps");
      },
    });
    await mountTurnPlace(plan, blocked, log.edge);
    expect(log.pins).toEqual(["cloud"]);
  });
});

describe("the mounted turn's lease", () => {
  it("keeps the room turn's lease on a timeout or stall, and releases it only when asked", async () => {
    const held = lease({ mount: "vm" });
    const mounts = scripted({ vm: { mounted: true, kind: "vm", integration: INTEGRATION, lease: held } });
    const plan = planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    const placed = await mountTurnPlace(plan, mounts, edgeWith().edge);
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
    const placed = await mountTurnPlace(chosen("vm"), mounts, edgeWith().edge);
    expect(placed.keepsLease("timed_out")).toBe(false);
    expect(placed.keepsLease("stalled")).toBe(false);
  });

  it("releases a direct turn's lease on the first ask, and synchronously", async () => {
    const held = lease({ mount: "vps" });
    const mounts = scripted({ vps: { mounted: true, kind: "vps", integration: INTEGRATION, lease: held } });
    const placed = await mountTurnPlace(chosen("cloud"), mounts, edgeWith().edge);
    const order: string[] = [];
    const release = mounts.release;
    mounts.release = (given) => { order.push("release"); release(given); };
    placed.release();
    order.push("after");
    expect(order).toEqual(["release", "after"]);
    expect(mounts.released).toEqual([held]);
    placed.release();
    expect(mounts.released).toEqual([held]);
  });

  it("never calls the port for a turn that mounted nothing, however often it is released", async () => {
    const mounts = scripted({});
    const placed = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts()), mounts, edgeWith().edge);
    placed.release();
    placed.release();
    expect(mounts.released).toEqual([]);
  });

  it("releases a Local VM target only while the thread still holds it", () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/w", viewerPort: null, label: "VM" };
    const held = lease({ mount: "vm", localVm: target });
    expect(leaseStillHeld(held, leaseFacts(new Map([["thread-1", target]])))).toBe(true);
    expect(leaseStillHeld(held, leaseFacts(new Map([["thread-1", { ...target }]])))).toBe(false);
    expect(leaseStillHeld(held, leaseFacts())).toBe(false);
  });

  it("leaves a Local VM target alone once a newer turn owns the thread, even on the same target", () => {
    const target = { key: "pool:1", containerName: "vm", workspaceDir: "/w", viewerPort: null, label: "VM" };
    const held = lease({ mount: "vm", localVm: target });
    const newer = { threadId: "thread-1", generation: "gen-2" };
    expect(leaseStillHeld(held, leaseFacts(new Map([["thread-1", target]]), new Map([["thread-1", newer]])))).toBe(false);
    expect(leaseStillHeld(held, leaseFacts(new Map([["thread-1", target]]), new Map([["thread-1", { threadId: "thread-1", generation: "gen-1" }]])))).toBe(true);
  });

  it("releases a screen or VPS record only while no newer turn owns the thread", () => {
    const held = lease({ mount: "vps" });
    const newer = { threadId: "thread-1", generation: "gen-2" };
    expect(leaseStillHeld(held, leaseFacts())).toBe(true);
    expect(leaseStillHeld(held, leaseFacts(new Map(), new Map([["thread-1", { threadId: "thread-1", generation: "gen-1" }]])))).toBe(true);
    expect(leaseStillHeld(held, leaseFacts(new Map(), new Map([["thread-1", newer]])))).toBe(false);
  });
});

describe("the kind the runners keep", () => {
  it("maps a mounted kind to the prompt's kind", () => {
    expect(computerKindOf("team")).toBe("box");
    expect(computerKindOf("cloud")).toBe("box");
    expect(computerKindOf("vps")).toBe("vps");
    expect(computerKindOf("vm")).toBe("vm");
    expect(computerKindOf("host")).toBe("local");
    expect(computerKindOf(null)).toBeNull();
  });
});

describe("letting go of a mounted place", () => {
  it("releases the lease before the turn resources it was claimed with", () => {
    const order: string[] = [];
    const held = { release: () => order.push("lease") } as unknown as PlacedTurn;
    releaseTurnPlace(held, () => order.push("resources"));
    expect(order).toEqual(["lease", "resources"]);
  });

  it("releases only the turn resources when no computer mounted", () => {
    const order: string[] = [];
    releaseTurnPlace(null, () => order.push("resources"));
    expect(order).toEqual(["resources"]);
  });
});
