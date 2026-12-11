// How a turn chooses where it works, as data: the pair of runners differ only in these values. The planner
// turns a policy plus synchronous facts into an ordered chain of attempts; the edge executes them through the
// ComputerMounts port.
import type { RoutineRunTrigger } from "../../shared/routines.ts";
import type { PlaceSource } from "../../shared/place-view.ts";
import type { Surface } from "../../shared/wire.ts";
import type { SendTurnInput } from "../contracts.ts";
import type { LocalVmTarget } from "../container-computer.ts";
import type { ComputerKind } from "../managed-policy.ts";
import type { BotRecord } from "../store.ts";
import type { TurnOwner } from "../turn-resources.ts";
import { pinSource, type ComputerWant, type SurfacePlan } from "../surface.ts";
import type { TeamComputerRecord } from "../team-computers.ts";
import { vpsStartsForTurn } from "../vps-hints.ts";

export type TurnEnd =
  | "settled"
  | "provider_failed"
  | "dispatch_failed"
  | "cancelled"
  | "timed_out"
  | "stalled"
  | "parked"
  | "failed"
  | "spend_capped"
  | "busy"
  | "unavailable";

export type TurnPlacePolicy = {
  readonly kind: "direct" | "room-member";
  /** With no chosen destination, walk the Works on order, or mount nothing. */
  readonly fallback: "works-on" | "never";
  /** Pin the conversation to the place this turn used. */
  readonly pin: "auto" | "never";
  /** Ends that keep the mounted computer's lease until the caller settles it. */
  readonly keepLeaseOn: readonly TurnEnd[];
  /** How a rejected claim is handled. The hook itself stays with the caller. */
  readonly rejectedClaim: "report-and-interrupt" | "record-for-outcome";
  /** Who owns the turn's settlement. Declared here, executed by the callers. */
  readonly settlement: {
    readonly completed: "fold" | "runner";
    readonly failedStart: "runner" | "room-outcome";
  };
};

export const DIRECT_TURN: TurnPlacePolicy = {
  kind: "direct",
  fallback: "works-on",
  pin: "auto",
  keepLeaseOn: [],
  rejectedClaim: "report-and-interrupt",
  settlement: { completed: "fold", failedStart: "runner" },
};

export const ROOM_MEMBER_TURN: TurnPlacePolicy = {
  kind: "room-member",
  fallback: "never",
  pin: "never",
  keepLeaseOn: ["timed_out", "stalled"],
  rejectedClaim: "record-for-outcome",
  settlement: { completed: "runner", failedStart: "room-outcome" },
};

export type AttemptFailure = "fail" | "next" | "skip";
export type PlaceWhy = "chosen" | "works-on";

type AttemptBase = { readonly why: PlaceWhy; readonly onFailure: AttemptFailure };

export type TurnPlaceAttempt =
  | (AttemptBase & { readonly mount: "team"; readonly computer: TeamComputerRecord })
  | (AttemptBase & { readonly mount: "cloud"; readonly source: PlaceSource; readonly existingOnly: boolean })
  | (AttemptBase & { readonly mount: "vps"; readonly start: boolean })
  | (AttemptBase & { readonly mount: "vm"; readonly lazy: boolean })
  | (AttemptBase & { readonly mount: "host"; readonly guard?: "host-not-barred" });

export type TurnPlaceFacts = {
  readonly surface: SurfacePlan;
  readonly bot: Pick<BotRecord, "id" | "name" | "computer" | "cloudBackend" | "autoStartVps">;
  readonly task: { readonly surface?: Surface; readonly surfaceSource?: "user" | "auto" } | undefined;
  readonly teamComputer: TeamComputerRecord | undefined;
  /** Admission already refused a computer this turn. */
  readonly skipped: string | undefined;
  /** A Team incidents report: a place that cannot mount is skipped, not fatal. */
  readonly incident: boolean;
  readonly runOnCloud: boolean;
  readonly automation: RoutineRunTrigger | undefined;
  readonly cloud: { readonly configured: boolean; readonly canWork: boolean };
  readonly vps: { readonly autoAllowed: boolean };
  readonly provider: { readonly computerMcp: boolean; readonly localSupported: boolean };
  readonly host: { readonly connected: boolean; readonly eligible: boolean };
  readonly handoff: { readonly ownCloud: boolean; readonly ownCloudUnavailable: boolean };
};

export type TurnPlacePlan = {
  readonly policy: TurnPlacePolicy;
  readonly wants: ComputerWant;
  readonly cloudBackend: "box" | "vps";
  /** Where a chosen place came from; undefined when no place was chosen. */
  readonly placeSource: PlaceSource | undefined;
  /** The ComputerKind a caller checks for a place refusal; null when no place was chosen. */
  readonly wantedKind: ComputerKind | null;
  readonly attempts: readonly TurnPlaceAttempt[];
  /** True when this turn may pin at plan time; the mount edge re-reads the live Works on setting before writing. */
  readonly pin: boolean;
  /** How the caller treats a planned place's refusal: an ordinary turn fails it, an incident skips it. */
  readonly onRefusal: "fail" | "skip";
};

/** What an automatic pin reads: the live bot's Works on, the task, and anything that named this turn's place. */
export type AutoPinFacts = {
  readonly botComputer: BotRecord["computer"];
  readonly teamComputer: boolean;
  readonly runOnCloud: boolean;
  readonly pinned: boolean;
  readonly skipped: boolean;
  readonly ownCloudUnavailable: boolean;
  readonly task: { readonly surfaceSource?: "user" | "auto" } | undefined;
};

/** An automatic mount may move the conversation's pin only while the conversation still follows Auto; the planner reads
 * this at plan time and the runner re-reads it live, so the same rule answers both. */
export function autoPinAllowed(facts: AutoPinFacts): boolean {
  return facts.botComputer === undefined && !facts.teamComputer && !facts.runOnCloud && !facts.pinned && !facts.skipped &&
    !facts.ownCloudUnavailable && facts.task !== undefined && facts.task.surfaceSource !== "user";
}

export function planTurnPlace(policy: TurnPlacePolicy, facts: TurnPlaceFacts): TurnPlacePlan {
  const team = facts.skipped ? undefined : facts.teamComputer;
  const wants: ComputerWant = facts.skipped ? "off" : facts.handoff.ownCloud ? "cloud" : facts.surface.computer;
  const cloudBackend = team || facts.runOnCloud || facts.bot.cloudBackend !== "vps" ? "box" : "vps";
  const chosen = !team && wants !== undefined && wants !== "off";
  const namedSource: PlaceSource = policy.kind === "room-member"
    ? "room"
    : facts.runOnCloud
      ? "routine"
      : facts.surface.pinned
        ? pinSource(facts.surface.pinned, facts.task, facts.bot.computer)
        : "works-on";
  const placeSource = chosen ? namedSource : undefined;
  /** Only a chosen place can skip: an Auto attempt that mounts nothing lets the next place be tried. */
  const onRefusal: AttemptFailure = facts.incident ? "skip" : "fail";
  const attempts: TurnPlaceAttempt[] = [];
  if (team) {
    attempts.push({ mount: "team", computer: team, why: "chosen", onFailure: onRefusal });
  } else if (wants === "vm") {
    attempts.push({ mount: "vm", why: "chosen", onFailure: onRefusal, lazy: false });
  } else if (wants === "local") {
    attempts.push({ mount: "host", why: "chosen", onFailure: onRefusal });
  } else if (wants === "cloud") {
    if (cloudBackend === "vps") {
      attempts.push({ mount: "vps", why: "chosen", onFailure: onRefusal, start: true });
    } else {
      attempts.push({ mount: "cloud", why: "chosen", onFailure: onRefusal, source: namedSource, existingOnly: facts.handoff.ownCloud });
    }
  } else if (wants === undefined && policy.fallback === "works-on") {
    const onFailure: AttemptFailure = "next";
    if (cloudBackend === "vps" && facts.vps.autoAllowed && facts.cloud.canWork) {
      attempts.push({
        mount: "vps", why: "works-on", onFailure,
        start: vpsStartsForTurn({ wants, autoStartVps: facts.bot.autoStartVps, automationSource: facts.automation }),
      });
    }
    if (facts.provider.computerMcp) attempts.push({ mount: "vm", why: "works-on", onFailure, lazy: true });
    if (facts.host.eligible && facts.host.connected && !(cloudBackend === "vps" && facts.automation !== undefined)) {
      attempts.push({ mount: "host", why: "works-on", onFailure, guard: "host-not-barred" });
    }
  }
  const wantedKind: ComputerKind | null = team ? "box"
    : wants === "vm" ? "localVm"
      : wants === "local" ? "thisComputer"
        : wants === "cloud" ? (cloudBackend === "vps" ? "vps" : "box")
          : null;
  const pin = policy.pin === "auto" && autoPinAllowed({
    botComputer: facts.bot.computer,
    teamComputer: Boolean(facts.teamComputer),
    runOnCloud: facts.runOnCloud,
    pinned: Boolean(facts.surface.pinned),
    skipped: Boolean(facts.skipped),
    ownCloudUnavailable: facts.handoff.ownCloudUnavailable,
    task: facts.task,
  });
  return { policy, wants, cloudBackend, placeSource, wantedKind, attempts, pin, onRefusal };
}

export type PlaceFailureKind = "unavailable" | "parked" | "cancelled";

/** An attempt that threw: a parked or cancelled turn keeps its own error, and an Auto attempt's rejection ends the walk
 * — its adapter is the one that returns an outcome when another place may still be tried. */
export function thrownRejection(attempt: TurnPlaceAttempt, failure: PlaceFailureKind): AttemptFailure {
  if (attempt.why === "works-on" || failure !== "unavailable") return "fail";
  return attempt.onFailure;
}

/** An attempt that returned no computer: only an Auto attempt walks on; a chosen place follows its own policy. */
export function returnedRejection(attempt: TurnPlaceAttempt): AttemptFailure {
  return attempt.why === "works-on" ? "next" : attempt.onFailure;
}

export type MountedKind = "team" | "host" | "vps" | "cloud" | "vm";

export type ComputerIntegration = NonNullable<NonNullable<SendTurnInput["integrations"]>["localComputer"]>;

export type FrameCapture = () => Promise<{ png: string; format: string }>;

/** The kind the runners' prompts and place records keep: a team or cloud box is "box", this computer is "local". */
export function computerKindOf(mounted: MountedKind | null): "box" | "vps" | "vm" | "local" | null {
  return mounted === "team" || mounted === "cloud" ? "box" : mounted === "host" ? "local" : mounted;
}

/** One turn's hold on a mounted computer. The Local VM names the target it claimed; the other computers release
 * their thread's screen and VPS record. */
export type TurnLease = {
  readonly mount: MountedKind;
  readonly botId: string;
  readonly threadId: string;
  readonly generation: string;
  readonly localVm: LocalVmTarget | undefined;
};

/** What a fallback learned on its way to the place that mounted: the caller composes the words it shows. */
export type MountNotes = {
  /** Why the VPS attempt mounted nothing; `outdated` also bars this computer as a fallback. */
  readonly vps: { readonly problem: string; readonly reachable: boolean | undefined; readonly outdated: boolean } | undefined;
  /** The note for a Local VM that updates; it also bars this computer as a fallback. */
  readonly vmUpdate: string | undefined;
};

export type MountOutcome =
  | { readonly mounted: true; readonly kind: MountedKind; readonly integration: ComputerIntegration | undefined; readonly lease: TurnLease; readonly capture?: FrameCapture }
  | { readonly mounted: false; readonly problem: string; readonly reachable?: boolean; readonly outdated?: boolean; readonly vmUpdate?: string };

/** The turn facts an adapter needs, with the attempt's own label and the policy's live pin already bound.
 * `isSetupCurrent` is stricter than `isCurrent`: readiness may attach only a desktop the turn still owns. */
export type TurnPlaceRequest = {
  readonly bot: BotRecord;
  readonly owner: TurnOwner;
  readonly placeSource: PlaceSource | undefined;
  readonly automation: RoutineRunTrigger | undefined;
  readonly isCurrent: () => boolean;
  readonly isSetupCurrent: () => boolean;
  readonly setupCancelled: (message: string) => Error;
  readonly claimed: (capture: FrameCapture) => void;
  readonly onRejected: (failure: string, error?: unknown) => void;
  /** The VPS's own claim rejection, absent for a room turn that records the outcome instead. */
  readonly vpsRejected: ((failure: string, error?: unknown) => void) | undefined;
  readonly pin: (surface: Surface) => void;
  /** Which adapter's own mount details apply: the pair differ in how the Local VM is claimed. */
  readonly kind: TurnPlacePolicy["kind"];
  readonly approvalFullNow: () => boolean;
  readonly wantJournal: boolean | "desk" | undefined;
  readonly teamCanMount: boolean;
  readonly localComputerAllowed: boolean;
  readonly mountsComputerMcp: boolean;
  readonly vmUnsupported: () => Error;
  readonly failureKind: (error: unknown) => PlaceFailureKind;
};

/** The one edge between a planned place and the five computers a turn can mount. */
export interface ComputerMounts {
  mount(attempt: TurnPlaceAttempt, request: TurnPlaceRequest): Promise<MountOutcome>;
  release(lease: TurnLease): void;
}

/** The turn's hooks and live reads; mountTurnPlace binds them per attempt (its label, the policy's pin). */
export type TurnPlaceEdge = {
  readonly bot: BotRecord;
  readonly owner: TurnOwner;
  readonly placeSource: PlaceSource | undefined;
  readonly automation: RoutineRunTrigger | undefined;
  readonly isCurrent: () => boolean;
  readonly isSetupCurrent: () => boolean;
  readonly setupCancelled: (message: string) => Error;
  readonly claimed: (capture: FrameCapture) => void;
  readonly rejected: (label: string, failure: string, error?: unknown) => void;
  /** A VPS claim the turn cannot complete; a room turn leaves it out and records the outcome itself. */
  readonly vpsRejected?: (failure: string, error?: unknown) => void;
  /** A place failed on an incident turn: the caller records why, releases what it held, and the walk ends. */
  readonly skipped: (error: unknown) => Promise<void>;
  readonly pinAllowedNow: () => boolean;
  readonly claimPending: () => boolean;
  readonly pin: (surface: Surface) => void;
  readonly approvalFullNow: () => boolean;
  readonly wantJournal: boolean | "desk" | undefined;
  readonly teamCanMount: boolean;
  readonly localComputerAllowed: boolean;
  readonly mountsComputerMcp: boolean;
  readonly vmUnsupported: () => Error;
  readonly failureKind: (error: unknown) => PlaceFailureKind;
};

export type PlacedTurn = {
  readonly kind: MountedKind | null;
  readonly integration: ComputerIntegration | undefined;
  /** A Local VM preview this turn's claim made; null while a lazy claim waits for the first screen call. */
  readonly capture: FrameCapture | null;
  /** The Local VM this turn leased, for the workspace its skills come from. */
  readonly vmTarget: LocalVmTarget | undefined;
  readonly notes: MountNotes;
  /** Pins the place this turn worked once its browser is settled; a lazy claim this turn still holds pins itself. */
  pin(surface: Surface | null): void;
  /** Ends that keep the mounted computer's lease for the caller to settle. */
  keepsLease(end: TurnEnd): boolean;
  release(): void;
};

/** The one way a turn lets go of its computer: the mount's lease first, synchronously, then the resources the turn
 * claimed with it. A retained end is a caller that never calls this. */
export function releaseTurnPlace(placed: PlacedTurn | null | undefined, releaseTurn: () => void): void {
  placed?.release();
  releaseTurn();
}

/** A lease releases nothing once a newer turn holds the thread's turn resources, or the Local VM target it claimed:
 * only what this turn still holds is its own to release. */
export function leaseStillHeld(
  lease: TurnLease,
  facts: {
    readonly threadTarget: (threadId: string) => LocalVmTarget | undefined;
    readonly resourceOwner: (threadId: string) => TurnOwner | undefined;
  },
): boolean {
  const owner = facts.resourceOwner(lease.threadId);
  const stillThisTurn = !owner || owner.generation === lease.generation;
  if (lease.localVm) return stillThisTurn && facts.threadTarget(lease.threadId) === lease.localVm;
  return stillThisTurn;
}

const MOUNT_LABEL: Readonly<Record<TurnPlaceAttempt["mount"], string>> = {
  team: "the team's cloud computer",
  cloud: "the cloud computer",
  vps: "the VPS computer",
  vm: "the Local VM",
  host: "this computer",
};

/** The words a rejected VPS claim is reported under: a direct turn's own hook is labelled with them. */
export const VPS_REJECTION_LABEL = MOUNT_LABEL.vps;

/** Executes the planned attempts in order. A chosen place never falls back; an Auto attempt continues only from the
 * outcome that mounted nothing, and the notes it leaves can bar this computer later; a parked or cancelled turn
 * keeps its own error: identity is the rule, not the words. */
export async function mountTurnPlace(
  plan: TurnPlacePlan,
  mounts: ComputerMounts,
  edge: TurnPlaceEdge,
): Promise<PlacedTurn> {
  const notes: { vps: NonNullable<MountNotes["vps"]> | undefined; vmUpdate: string | undefined } = { vps: undefined, vmUpdate: undefined };
  const request = (attempt: TurnPlaceAttempt): TurnPlaceRequest => ({
    bot: edge.bot,
    owner: edge.owner,
    placeSource: edge.placeSource,
    automation: edge.automation,
    isCurrent: edge.isCurrent,
    isSetupCurrent: edge.isSetupCurrent,
    setupCancelled: edge.setupCancelled,
    claimed: edge.claimed,
    onRejected: (failure, error) => edge.rejected(MOUNT_LABEL[attempt.mount], failure, error),
    vpsRejected: edge.vpsRejected,
    pin: (surface) => { if (plan.pin && edge.pinAllowedNow()) edge.pin(surface); },
    kind: plan.policy.kind,
    approvalFullNow: edge.approvalFullNow,
    wantJournal: edge.wantJournal,
    teamCanMount: edge.teamCanMount,
    localComputerAllowed: edge.localComputerAllowed,
    mountsComputerMcp: edge.mountsComputerMcp,
    vmUnsupported: edge.vmUnsupported,
    failureKind: edge.failureKind,
  });
  const placed = (kind: MountedKind | null, integration: ComputerIntegration | undefined, lease: TurnLease | undefined, capture?: FrameCapture): PlacedTurn => {
    let released = false;
    return {
      kind,
      integration,
      capture: capture ?? null,
      vmTarget: lease?.localVm,
      notes,
      pin(surface) {
        if (!plan.pin || !edge.pinAllowedNow() || edge.claimPending() || !surface) return;
        edge.pin(surface);
      },
      keepsLease: (end) => plan.policy.keepLeaseOn.includes(end),
      release() {
        if (released) return;
        released = true;
        if (lease) mounts.release(lease);
      },
    };
  };
  for (const attempt of plan.attempts) {
    // An outdated VPS or a Local VM that updates stops this computer as a fallback; the planner already omitted it
    // for a VPS-backed unattended turn.
    if (attempt.mount === "host" && attempt.guard === "host-not-barred" && (notes.vps?.outdated === true || notes.vmUpdate !== undefined)) continue;
    let outcome: MountOutcome;
    try {
      outcome = await mounts.mount(attempt, request(attempt));
    } catch (error) {
      const action = thrownRejection(attempt, edge.failureKind(error));
      if (action === "fail") throw error;
      await edge.skipped(error);
      return placed(null, undefined, undefined);
    }
    if (outcome.mounted) return placed(outcome.kind, outcome.integration, outcome.lease, outcome.capture);
    const action = returnedRejection(attempt);
    if (action === "fail") throw new Error(outcome.problem);
    if (action === "skip") {
      await edge.skipped(new Error(outcome.problem));
      return placed(null, undefined, undefined);
    }
    if (attempt.mount === "vps") notes.vps = { problem: outcome.problem, reachable: outcome.reachable, outdated: outcome.outdated === true };
    if (attempt.mount === "vm" && outcome.vmUpdate !== undefined) notes.vmUpdate = outcome.vmUpdate;
  }
  return placed(null, undefined, undefined);
}
