import { describe, expect, it } from "vitest";

import type { AppConfig } from "../config.ts";
import type { AutoVmClaimSlot } from "../auto-vm-claims.ts";
import { poolLocalVmTarget, type LocalVmTarget } from "../container-computer.ts";
import type { LocalComputerConnection } from "../local-computer.ts";
import type { LocalVmBackend, LocalVmStatus } from "../local-vm-backend.ts";
import { LocalVmLease } from "../local-vm-lease.ts";
import { LocalVmSeatPool } from "../local-vm-seat-pool.ts";
import type { BotRecord } from "../store.ts";
import type { TurnOwner } from "../turn-resources.ts";
import type { TeamComputerRecord } from "../team-computers.ts";
import {
  DIRECT_TURN, mountTurnPlace, planTurnPlace, ROOM_MEMBER_TURN, type FrameCapture, type TurnPlaceEdge, type TurnPlaceFacts, type TurnPlaceRequest,
} from "./turn-place.ts";
import { createComputerMounts, type ComputerMountDeps, type MountState } from "./turn-place-mounts.ts";

const INTEGRATION = { command: "node", args: ["computer"], env: {} };
const HOST_CONNECTION: LocalComputerConnection = { command: "cua", args: [], env: {}, platform: "darwin", scope: "local-computer" };
const CAPTURE: FrameCapture = async () => ({ png: "frame", format: "png" });
const TARGET: LocalVmTarget = { key: "pool:0", containerName: "vm-0", workspaceDir: "/tmp/vm-0", viewerPort: null, label: "0" };
const STATUS = { ready: true, runtime: "docker", container: "running", managed: true, imageMatches: true, network: "loopback", security: "hardened", backend: "container", idleStoppable: true } as unknown as LocalVmStatus;
const STOPPED = {
  ready: false, runtime: "docker", daemonUp: true, image: true, container: "stopped", managed: true,
  imageMatches: true, network: "loopback", security: "hardened", persistence: "durable", backend: "container", idleStoppable: true,
} as unknown as LocalVmStatus;
const noStatus = async () => { throw new Error("the runtime is not answering"); };
const TEAM: TeamComputerRecord = { id: "00000000-0000-4000-8000-000000000000", name: "Team box", section: null, createdAt: 1 };
const OWNER: TurnOwner = { threadId: "thread-1", generation: "gen-1" };

type Captured = {
  vps: Array<{ start: boolean; onClaimed: (capture: FrameCapture) => void; onRejected?: (failure: string) => void }>;
  host: Array<{ providerSupportsLocal: boolean; onRejected: (failure: string, error?: unknown) => void; askNow: () => boolean; journal: boolean | "desk" | undefined }>;
  team: Array<{ canMount: boolean; onClaimed: (capture: FrameCapture) => void; onRejected: (failure: string, error?: unknown) => void }>;
  cloud: Array<{ source: string | undefined; existingOnly: boolean }>;
  started: number;
  ended: number;
  stopped: number;
  releasedThreads: number;
  control: unknown[];
  releaseOne: string[];
  recordPlace: Array<[string, string, string | null]>;
  pins: string[];
  claimed: FrameCapture[];
  rejected: Array<[string, unknown?]>;
  frames: string[];
  mcp: Array<{ target: LocalVmTarget; status: LocalVmStatus; deskJournal: boolean | undefined }>;
};

/** The one seam a mount reads: a fake backend that records the calls this test asserts on. */
function backendFor(log: Captured, overrides: Partial<LocalVmBackend> = {}): LocalVmBackend {
  return {
    status: async () => STATUS,
    act: async () => STATUS,
    frame: async (target) => { log.frames.push(target.key); return { png: "frame", format: "png" }; },
    lastStatus: () => null,
    computerMcp: (status, _control, target, deskJournal) => {
      log.mcp.push({ target, status, deskJournal });
      return INTEGRATION;
    },
    mayStopWhenIdle: (status) => status.idleStoppable,
    ...overrides,
  };
}

/** The mount's deps, the calls it made, and the tables a test inspects behind the state functions. */
type MountRig = {
  deps: ComputerMountDeps;
  log: Captured;
  claims: Map<string, AutoVmClaimSlot>;
  threadTargets: Map<string, LocalVmTarget>;
  activeThreads: Map<string, string>;
  seen: Set<string>;
  lifecycleBusy: Set<string>;
  computerResources: Map<string, { owner: TurnOwner; resource: string }>;
  resourceOwners: Map<string, TurnOwner>;
  generations: Map<string, string>;
};

function depsWith(
  overrides: Partial<ComputerMountDeps> = {},
  captured: Partial<Captured> = {},
  backendOverrides: Partial<LocalVmBackend> = {},
): MountRig {
  const log: Captured = {
    vps: [], host: [], team: [], cloud: [], started: 0, ended: 0, stopped: 0, releasedThreads: 0, control: [], releaseOne: [], recordPlace: [], pins: [], claimed: [], rejected: [], frames: [], mcp: [],
    ...captured,
  };
  const leases = new Map<string, LocalVmLease>();
  const leaseOf = (target: LocalVmTarget) => {
    let lease = leases.get(target.key);
    if (!lease) { lease = new LocalVmLease(60_000); leases.set(target.key, lease); }
    return lease;
  };
  const claims = new Map<string, AutoVmClaimSlot>();
  const threadTargets = new Map<string, LocalVmTarget>();
  const activeThreads = new Map<string, string>();
  const seen = new Set([TARGET.key]);
  const lifecycleBusy = new Set<string>();
  const computerResources = new Map<string, { owner: TurnOwner; resource: string }>();
  const resourceOwners = new Map<string, TurnOwner>([["thread-1", OWNER]]);
  const generations = new Map<string, string>([["thread-1", "gen-1"]]);
  const state: MountState = {
    threadTarget: (threadId) => threadTargets.get(threadId),
    setThreadTarget: (threadId, target) => { threadTargets.set(threadId, target); },
    clearThreadTarget: (threadId) => { threadTargets.delete(threadId); },
    activeThread: (targetKey) => activeThreads.get(targetKey),
    setActiveThread: (targetKey, threadId) => { activeThreads.set(targetKey, threadId); },
    clearActiveThread: (targetKey) => { activeThreads.delete(targetKey); },
    seenTarget: (targetKey) => seen.has(targetKey),
    lifecycleBusy: (targetKey) => lifecycleBusy.has(targetKey),
    resourceOwner: (threadId) => resourceOwners.get(threadId),
    computerResource: (threadId) => computerResources.get(threadId),
    clearComputerResource: (threadId) => { computerResources.delete(threadId); },
    generation: (threadId) => generations.get(threadId),
    setClaim: (threadId, slot) => { claims.set(threadId, slot); },
  };
  const deps: ComputerMountDeps = {
    approvalBus: { store: {} as never },
    bindTurnComputer: async () => {},
    burgerDesk: { enabled: () => false } as unknown as ComputerMountDeps["burgerDesk"],
    cfg: {} as AppConfig,
    controlIntegration: (_botId: string, _threadId: string, _generation: string, machine?: unknown) => {
      log.control.push(machine);
      return { url: "http://127.0.0.1:1", token: "token" };
    },
    hostConnection: () => HOST_CONNECTION,
    localVmIdleFor: () => ({ touch: () => {} }) as unknown as ReturnType<ComputerMountDeps["localVmIdleFor"]>,
    localVmImageBusy: () => false,
    localVmLeaseFor: leaseOf,
    localVmModeChangeBusy: () => false,
    localVmOwnerBusy: () => true,
    localVmPoolSeatHolder: () => null,
    localVmSeatPool: new LocalVmSeatPool(() => 1),
    localVmBackend: backendFor(log, backendOverrides),
    localVmTargetForThread: () => TARGET,
    localVmUpdates: { observe: () => false, kick: () => "", pending: () => false, describe: (_target, status) => status, waitFor: async () => {}, sweep: async () => {} },
    mountBotCloudComputer: () => INTEGRATION,
    mountBotVps: async (_bot, _owner, opts) => {
      log.vps.push(opts);
      return { problem: "no VPS", reachable: false, outdated: false };
    },
    mountHostComputer: async (_owner, _botId, providerSupportsLocal, onRejected, askNow = () => false, journal) => {
      log.host.push({ providerSupportsLocal, onRejected, askNow, journal });
      return HOST_CONNECTION;
    },
    mountTeamCloudComputer: (_computer, _botId, _owner, canMount, opts) => {
      log.team.push({ canMount, onClaimed: opts.onClaimed, onRejected: opts.onRejected });
      return INTEGRATION;
    },
    readyLocalVmForTurn: async () => STATUS,
    recordTurnPlace: (botId, threadId, place) => { log.recordPlace.push([botId, threadId, place]); },
    releaseLocalVmThread: () => { log.releasedThreads += 1; },
    state,
    stopScreenPoller: () => { log.stopped += 1; },
    turnResources: { releaseOne: (_resource: string) => { log.releaseOne.push(_resource); } } as unknown as ComputerMountDeps["turnResources"],
    vpsThreadEnded: () => { log.ended += 1; },
    vpsThreadStarted: () => { log.started += 1; },
    waitForLocalVmUpdate: async () => {},
    ...overrides,
  };
  return { deps, log, claims, threadTargets, activeThreads, seen, lifecycleBusy, computerResources, resourceOwners, generations };
}

const BOT = { id: "bot-1", name: "Ada", color: "#123456", computer: undefined, cloudBackend: "vps", autoStartVps: false } as unknown as BotRecord;

const BASE: TurnPlaceFacts = {
  surface: { computer: undefined, browser: false, pinned: null, note: "" },
  bot: BOT,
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
const plan = (overrides: Partial<TurnPlaceFacts> = {}) => planTurnPlace(DIRECT_TURN, facts(overrides));
const autoNoVps = () => plan({ cloud: { configured: true, canWork: false }, vps: { autoAllowed: false } });

function edgeWith(log: Captured, overrides: Partial<TurnPlaceEdge> = {}): TurnPlaceEdge {
  return {
    bot: BOT,
    owner: OWNER,
    placeSource: undefined,
    automation: undefined,
    isCurrent: () => true,
    isSetupCurrent: () => true,
    setupCancelled: (message) => new Error(message),
    claimed: (capture) => { log.claimed.push(capture); },
    rejected: (label, _failure, error) => { log.rejected.push([label, error]); },
    skipped: async () => {},
    pinAllowedNow: () => true,
    claimPending: () => false,
    pin: (surface) => { log.pins.push(surface); },
    approvalFullNow: () => false,
    wantJournal: false,
    teamCanMount: true,
    localComputerAllowed: true,
    mountsComputerMcp: true,
    vmUnsupported: () => new Error("this model cannot use the Local VM"),
    failureKind: () => "unavailable",
    ...overrides,
  };
}

describe("Auto's walk through the real mounts", () => {
  it("walks VPS, Local VM and this computer in order", async () => {
    const seen: string[] = [];
    const { deps, log } = depsWith({});
    const mounts = createComputerMounts(deps);
    const wrapping = {
      ...mounts,
      mount: async (attempt: Parameters<typeof mounts.mount>[0], request: TurnPlaceRequest) => {
        seen.push(attempt.mount);
        return mounts.mount(attempt, request);
      },
    };
    const placed = await mountTurnPlace(plan(), wrapping, edgeWith(log));
    expect(seen).toEqual(["vps", "vm"]);
    expect(log.started).toBe(1);
    expect(log.ended).toBe(1);
    expect(placed.kind).toBe("vm");
  });

  it("registers a lazy Local VM claim that leases on the first screen call", async () => {
    const { deps, log, claims, threadTargets } = depsWith({});
    const mounts = createComputerMounts(deps);
    const placed = await mountTurnPlace(autoNoVps(), mounts, edgeWith(log));
    expect(placed.kind).toBe("vm");
    expect(placed.vmTarget).toMatchObject({ key: TARGET.key });
    const slot = claims.get("thread-1");
    expect(slot).toMatchObject({ lazy: true, label: "the Local VM", localVm: true });
    expect(deps.localVmLeaseFor(TARGET).current(() => true)).toBeNull();
    await slot!.claim();
    expect(deps.localVmLeaseFor(TARGET).current(() => true)?.threadId).toBe("thread-1");
    expect(threadTargets.get("thread-1")).toMatchObject({ key: TARGET.key });
    expect(log.pins).toEqual(["vm"]);
    expect(log.claimed).toHaveLength(1);
  });

  it("uses this computer when the Local VM was never set up", async () => {
    const { deps, log, claims, seen } = depsWith({});
    seen.clear();
    const placed = await mountTurnPlace(autoNoVps(), createComputerMounts(deps), edgeWith(log, { approvalFullNow: () => true }));
    expect(placed.kind).toBe("host");
    expect(claims.get("thread-1")).toMatchObject({ lazy: true, label: "this computer" });
    await claims.get("thread-1")!.claim({});
    expect(log.pins).toEqual(["local"]);
    expect(log.recordPlace).toEqual([["bot-1", "thread-1", "local"]]);
  });

  it("mounts nothing for an unseen pool seat and lets this computer take the turn", async () => {
    const seat = poolLocalVmTarget(0);
    const { deps, log, seen } = depsWith({ cfg: { localVm: { mode: "pool" } } as AppConfig });
    seen.clear();
    const mounts = createComputerMounts(deps);
    const calls: string[] = [];
    const wrapping = {
      ...mounts,
      mount: async (attempt: Parameters<typeof mounts.mount>[0], request: TurnPlaceRequest) => {
        calls.push(attempt.mount);
        return mounts.mount(attempt, request);
      },
    };
    const placed = await mountTurnPlace(autoNoVps(), wrapping, edgeWith(log));
    expect(calls).toEqual(["vm", "host"]);
    expect(placed.kind).toBe("host");
    expect(deps.localVmLeaseFor(seat).current(() => true)).toBeNull();
  });

  it("stops this computer when the Local VM asked for an update", async () => {
    const { deps, log } = depsWith({
      localVmUpdates: { observe: () => true, kick: () => " This desktop is being updated.", pending: () => true, describe: (_target, status) => status, waitFor: async () => {}, sweep: async () => {} },
    });
    const calls: string[] = [];
    const mounts = createComputerMounts(deps);
    const wrapping = {
      ...mounts,
      mount: async (attempt: Parameters<typeof mounts.mount>[0], request: TurnPlaceRequest) => {
        calls.push(attempt.mount);
        return mounts.mount(attempt, request);
      },
    };
    const placed = await mountTurnPlace(autoNoVps(), wrapping, edgeWith(log));
    expect(calls).toEqual(["vm"]);
    expect(placed.kind).toBeNull();
    expect(placed.notes.vmUpdate).toBe(" This desktop is being updated.");
  });
});

describe("a chosen place", () => {
  it("claims a room member's Local VM eagerly, scoped to its target, and a direct turn's lazily", async () => {
    const chosenVm = { computer: "vm" as const, browser: false, pinned: null, note: "" };
    const room = depsWith();
    const roomPlaced = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: chosenVm })), createComputerMounts(room.deps), edgeWith(room.log));
    expect(roomPlaced.kind).toBe("vm");
    expect(room.deps.localVmLeaseFor(TARGET).current(() => true)?.threadId).toBe("thread-1");
    expect(room.claims.has("thread-1")).toBe(false);
    expect(room.log.control).toEqual([{ localVmTarget: expect.objectContaining({ key: TARGET.key }) }]);

    const direct = depsWith();
    const directPlaced = await mountTurnPlace(plan({ surface: chosenVm }), createComputerMounts(direct.deps), edgeWith(direct.log));
    expect(directPlaced.kind).toBe("vm");
    expect(direct.deps.localVmLeaseFor(TARGET).current(() => true)).toBeNull();
    expect(direct.claims.get("thread-1")).toMatchObject({ lazy: true, localVm: true });
    expect(direct.log.control).toEqual([undefined]);
  });

  it("attaches a Local VM nobody has seen yet, because the person named it", async () => {
    const { deps, log, claims, seen } = depsWith({});
    seen.clear();
    const placed = await mountTurnPlace(plan({ surface: { computer: "vm", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edgeWith(log));
    expect(placed.kind).toBe("vm");
    expect(claims.get("thread-1")).toMatchObject({ lazy: true, label: "the Local VM" });
  });

  it("wakes a stopped Lume VM for a chosen desktop and mounts its tools, without falling back", async () => {
    const stoppedLume = {
      ...STOPPED, backend: "lume", runtime: null, daemonUp: true, managed: false, image: false, imageMatches: false,
      network: "unknown", security: "unknown", persistence: "unknown", idleStoppable: false,
      problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    } as unknown as LocalVmStatus;
    const readyLume = {
      ...STATUS, backend: "lume", runtime: null, managed: false, image: false, imageMatches: false,
      network: "unknown", security: "unknown", persistence: "unknown", idleStoppable: true, container_name: TARGET.containerName,
    } as unknown as LocalVmStatus;
    const wakes: string[] = [];
    const { deps, log } = depsWith({}, {}, {
      status: async () => stoppedLume,
      act: ((action: string) => { wakes.push(action); return Promise.resolve(readyLume); }) as unknown as LocalVmBackend["act"],
    });
    deps.readyLocalVmForTurn = async (botId, target, isCurrent) =>
      deps.localVmBackend.act("start", target, { botId, isCurrent });

    const placed = await mountTurnPlace(
      plan({ surface: { computer: "vm", browser: false, pinned: null, note: "" } }),
      createComputerMounts(deps),
      edgeWith(log),
    );

    expect(placed.kind).toBe("vm");
    expect(wakes).toEqual(["start"]);
    expect(log.mcp).toHaveLength(1);
    expect(log.mcp[0]!.status.backend).toBe("lume");
    expect(deps.localVmLeaseFor(TARGET).current(() => true)?.threadId).toBe("thread-1");
  });

  it("fails without falling back when the chosen Local VM cannot be prepared", async () => {
    const { deps, log } = depsWith({
      readyLocalVmForTurn: async () => { throw new Error("this Local VM is not ready"); },
    }, {}, { status: noStatus });
    const calls: string[] = [];
    const mounts = createComputerMounts(deps);
    const wrapping = {
      ...mounts,
      mount: async (attempt: Parameters<typeof mounts.mount>[0], request: TurnPlaceRequest) => {
        calls.push(attempt.mount);
        return mounts.mount(attempt, request);
      },
    };
    const edge = edgeWith(log);
    await expect(mountTurnPlace(plan({ surface: { computer: "vm", browser: false, pinned: null, note: "" } }), wrapping, edge))
      .rejects.toThrow("this Local VM is not ready");
    expect(calls).toEqual(["vm"]);
  });

  it("passes this computer's ask-now and journal to the host mount", async () => {
    const { deps, log } = depsWith();
    const edge = edgeWith(log, { placeSource: "auto-pin", wantJournal: "desk", approvalFullNow: () => false });
    const placed = await mountTurnPlace(plan({ surface: { computer: "local", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edge);
    expect(placed.kind).toBe("host");
    const call = log.host[0];
    expect(call.providerSupportsLocal).toBe(true);
    expect(call.askNow()).toBe(true);
    expect(call.journal).toBe("desk");
  });

  it("never asks again for a place the person named", async () => {
    const { deps, log } = depsWith();
    const edge = edgeWith(log, { placeSource: "pin", wantJournal: false, approvalFullNow: () => false });
    await mountTurnPlace(plan({ surface: { computer: "local", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edge);
    expect(log.host[0].askNow()).toBe(false);
  });

  it("mounts the inherited team computer and nothing else", async () => {
    const { deps, log } = depsWith();
    const placed = await mountTurnPlace(plan({ teamComputer: TEAM }), createComputerMounts(deps), edgeWith(log));
    expect(placed.kind).toBe("team");
    expect(log.team).toHaveLength(1);
    expect(log.team[0].canMount).toBe(true);
    expect(log.host).toEqual([]);
    expect(log.pins).toEqual([]);
  });
});

describe("the VPS's notes", () => {
  it("records an unreachable VPS and lets the Local VM mount", async () => {
    const { deps, log } = depsWith();
    const placed = await mountTurnPlace(plan(), createComputerMounts(deps), edgeWith(log));
    expect(log.started).toBe(1);
    expect(log.ended).toBe(1);
    expect(placed.kind).toBe("vm");
    expect(placed.notes.vps).toEqual({ problem: "no VPS", reachable: false, outdated: false });
  });

  it("swallows an Auto VPS rejection into a note", async () => {
    const { deps, log } = depsWith({ mountBotVps: async () => { throw new Error("the VPS is unreachable"); } });
    const placed = await mountTurnPlace(plan(), createComputerMounts(deps), edgeWith(log));
    expect(placed.kind).toBe("vm");
    expect(placed.notes.vps).toEqual({ problem: "the VPS is unreachable", reachable: undefined, outdated: false });
    expect(log.ended).toBe(1);
  });

  it("keeps an outdated VPS note and bars this computer as a fallback", async () => {
    const { deps, log } = depsWith({ mountBotVps: async () => ({ problem: "old desktop", reachable: true, outdated: true }) });
    const calls: string[] = [];
    const mounts = createComputerMounts(deps);
    const wrapping = {
      ...mounts,
      mount: async (attempt: Parameters<typeof mounts.mount>[0], request: TurnPlaceRequest) => {
        calls.push(attempt.mount);
        return mounts.mount(attempt, request);
      },
    };
    const placed = await mountTurnPlace(plan({ provider: { computerMcp: false, localSupported: true } }), wrapping, edgeWith(log));
    expect(calls).toEqual(["vps"]);
    expect(placed.kind).toBeNull();
    expect(placed.notes.vps).toEqual({ problem: "old desktop", reachable: true, outdated: true });
  });

  it("rethrows a chosen VPS's rejection instead of noting it", async () => {
    const failure = new Error("the VPS could not be started");
    const { deps, log } = depsWith({ mountBotVps: async () => { throw failure; } });
    await expect(mountTurnPlace(plan({ surface: { computer: "cloud", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edgeWith(log)))
      .rejects.toBe(failure);
  });
});

describe("the VPS's claim rejection", () => {
  it("reports it through the direct turn's own hook and passes none for a room turn", async () => {
    const hooks: Array<((failure: string) => void) | undefined> = [];
    const mountBotVps: ComputerMountDeps["mountBotVps"] = async (_bot, _owner, opts) => {
      hooks.push(opts.onRejected);
      opts.onRejected?.("the desktop is busy");
      return { integration: { command: "node", args: [], env: {}, platform: "linux" } };
    };
    const reported: string[] = [];
    const direct = depsWith({ mountBotVps });
    const edge = edgeWith(direct.log, { vpsRejected: (failure) => { reported.push(failure); } });
    await mountTurnPlace(plan(), createComputerMounts(direct.deps), edge);
    expect(reported).toEqual(["the desktop is busy"]);

    const chosenCloud = { computer: "cloud" as const, browser: false, pinned: null, note: "" };
    const room = depsWith({ mountBotVps });
    await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: chosenCloud })), createComputerMounts(room.deps), edgeWith(room.log));
    expect(hooks).toEqual([edge.vpsRejected, undefined]);
  });
});

describe("pin timing", () => {
  it("pins the VPS where its own claim does, but only while the live gate allows it", async () => {
    let allowed = false;
    const { deps, log } = depsWith({ mountBotVps: async (_bot, _owner, opts) => { opts.onClaimed(CAPTURE); return { integration: { command: "node", args: [], env: {}, platform: "linux" as const } }; } });
    await mountTurnPlace(plan(), createComputerMounts(deps), edgeWith(log, { pinAllowedNow: () => allowed }));
    expect(log.pins).toEqual([]);
    allowed = true;
    await mountTurnPlace(plan(), createComputerMounts(deps), edgeWith(log, { pinAllowedNow: () => allowed }));
    expect(log.pins).toEqual(["cloud"]);
  });

  it("does not pin when a lazy claim of this turn still owns the pin", async () => {
    const { deps, log } = depsWith();
    const placed = await mountTurnPlace(plan(), createComputerMounts(deps), edgeWith(log, { claimPending: () => true }));
    placed.pin("cloud");
    expect(log.pins).toEqual([]);
  });
});

describe("the failed mount's resources", () => {
  it("drops the Local VM lease and the turn's claim before Auto moves on", async () => {
    const { deps, log, threadTargets } = depsWith({
      readyLocalVmForTurn: async () => { throw new Error("this Local VM is not ready"); },
      hostConnection: () => null,
    }, {}, { status: async () => STOPPED });
    const placed = await mountTurnPlace(autoNoVps(), createComputerMounts(deps), edgeWith(log));
    expect(placed.kind).toBeNull();
    expect(deps.localVmLeaseFor(TARGET).current(() => true)).toBeNull();
    expect(threadTargets.has("thread-1")).toBe(false);
    expect(log.releaseOne).toEqual([`computer:vm:${TARGET.key}`]);
    expect(log.releasedThreads).toBe(1);
  });

  it("drops the lease before a chosen Local VM's error reaches the caller", async () => {
    const { deps, log } = depsWith({
      readyLocalVmForTurn: async () => { throw new Error("this Local VM is not ready"); },
    }, {}, { status: noStatus });
    await expect(mountTurnPlace(plan({ surface: { computer: "vm", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edgeWith(log)))
      .rejects.toThrow("this Local VM is not ready");
    expect(deps.localVmLeaseFor(TARGET).current(() => true)).toBeNull();
    expect(log.releaseOne).toEqual([`computer:vm:${TARGET.key}`]);
  });
});

describe("giving the computer back", () => {
  const chosenCloud = { computer: "cloud" as const, browser: false, pinned: null, note: "" };
  const chosenVm = { computer: "vm" as const, browser: false, pinned: null, note: "" };
  const vpsMounted = async (_bot: unknown, _owner: unknown, opts: { onClaimed: (capture: FrameCapture) => void }) => {
    opts.onClaimed(CAPTURE);
    return { integration: { command: "node", args: [], env: {}, platform: "linux" as const } };
  };

  it("hands a VPS's screen and idle record back once, however often the turn asks", async () => {
    const { deps, log } = depsWith({ mountBotVps: vpsMounted as unknown as ComputerMountDeps["mountBotVps"] });
    const placed = await mountTurnPlace(plan({ surface: chosenCloud }), createComputerMounts(deps), edgeWith(log));
    expect(log.started).toBe(1);
    expect(placed.release()).toBeUndefined();
    expect(log.stopped).toBe(1);
    expect(log.ended).toBe(1);
    placed.release();
    expect(log.stopped).toBe(1);
    expect(log.ended).toBe(1);
  });

  it("leaves a lease the thread's newer turn now owns to that turn", async () => {
    const { deps, log, resourceOwners } = depsWith({ mountBotVps: vpsMounted as unknown as ComputerMountDeps["mountBotVps"] });
    const placed = await mountTurnPlace(plan({ surface: chosenCloud }), createComputerMounts(deps), edgeWith(log));
    resourceOwners.set("thread-1", { threadId: "thread-1", generation: "gen-2" });
    placed.release();
    expect(log.stopped).toBe(0);
    expect(log.ended).toBe(0);
  });

  it("drops the VPS record it took when a chosen VPS refuses to start", async () => {
    const { deps, log } = depsWith({ mountBotVps: async () => { throw new Error("the VPS could not be started"); } });
    await expect(mountTurnPlace(plan({ surface: chosenCloud }), createComputerMounts(deps), edgeWith(log)))
      .rejects.toThrow("the VPS could not be started");
    expect(log.started).toBe(1);
    expect(log.ended).toBe(1);
  });

  it("hands a Local VM thread back once, and only while the thread still holds that target", async () => {
    const room = depsWith();
    const placed = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: chosenVm })), createComputerMounts(room.deps), edgeWith(room.log));
    placed.release();
    expect(room.log.releasedThreads).toBe(1);
    placed.release();
    expect(room.log.releasedThreads).toBe(1);

    const moved = depsWith();
    const older = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: chosenVm })), createComputerMounts(moved.deps), edgeWith(moved.log));
    moved.threadTargets.set("thread-1", { ...TARGET });
    older.release();
    expect(moved.log.releasedThreads).toBe(0);
  });

  it("leaves a Local VM lease a newer turn now owns to that turn", async () => {
    const { deps, log, resourceOwners } = depsWith();
    const placed = await mountTurnPlace(planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: chosenVm })), createComputerMounts(deps), edgeWith(log));
    resourceOwners.set("thread-1", { threadId: "thread-1", generation: "gen-2" });
    placed.release();
    expect(log.releasedThreads).toBe(0);
  });

});

describe("the private desktop seam", () => {
  it("mounts a turn's private desktop through the backend alone, including its preview", async () => {
    const { deps, log } = depsWith({}, {}, { status: async () => ({ ...STATUS, ready: false }) });
    const placed = await mountTurnPlace(plan({ surface: { computer: "vm", browser: false, pinned: null, note: "" } }), createComputerMounts(deps), edgeWith(log));
    expect(placed.kind).toBe("vm");
    expect(placed.integration).toBe(INTEGRATION);
    expect(log.mcp).toHaveLength(1);
    expect(log.mcp[0]).toMatchObject({ target: expect.objectContaining({ key: TARGET.key }), status: expect.objectContaining({ backend: "container" }) });
    expect(await placed.capture!()).toEqual({ png: "frame", format: "png" });
    expect(log.frames).toEqual([TARGET.key]);
    expect(deps.localVmLeaseFor(TARGET).current(() => true)?.threadId).toBe("thread-1");
  });
});
