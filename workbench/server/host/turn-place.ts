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
  const onRefusal = facts.incident ? "skip" : "fail";
  const failure = (chosenPlace: boolean): AttemptFailure => facts.incident ? "skip" : chosenPlace ? "fail" : "next";
  const attempts: TurnPlaceAttempt[] = [];
  if (team) {
    attempts.push({ mount: "team", computer: team, why: "chosen", onFailure: failure(true) });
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
    const onFailure = failure(false);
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
  const pin = policy.pin === "auto" && wants === undefined && !team && !facts.runOnCloud && !facts.surface.pinned &&
    !facts.skipped && !facts.handoff.ownCloudUnavailable && facts.task !== undefined && facts.task.surfaceSource !== "user";
  return { policy, wants, cloudBackend, placeSource, wantedKind, attempts, pin, onRefusal };
}

export type PlaceFailureKind = "unavailable" | "parked" | "cancelled";

/** The edge classifies a rejected attempt by identity, then follows this action. Only an unavailable place follows the
 * attempt's own onFailure; a parked or cancelled turn is rethrown unchanged, so it can never become a fallback. */
export function attemptFailureAction(attempt: TurnPlaceAttempt, failure: PlaceFailureKind): AttemptFailure {
  return failure === "unavailable" ? attempt.onFailure : "fail";
}

export type MountedKind = "team" | "host" | "vps" | "cloud" | "vm";

export type ComputerIntegration = NonNullable<NonNullable<SendTurnInput["integrations"]>["localComputer"]>;

export type FrameCapture = () => Promise<{ png: string; format: string }>;

/** One turn's hold on a mounted computer. The Local VM names the target it claimed; the other computers release
 * their thread's screen and VPS record. */
export type TurnLease = {
  readonly mount: MountedKind;
  readonly botId: string;
  readonly threadId: string;
  readonly generation: string;
  readonly localVm: LocalVmTarget | undefined;
};

export type MountOutcome =
  | { readonly mounted: true; readonly kind: MountedKind; readonly integration: ComputerIntegration | undefined; readonly lease: TurnLease }
  | { readonly mounted: false; readonly problem: string };

/** The turn facts an adapter needs; the edge passes them through unchanged. `isSetupCurrent` is stricter than
 * `isCurrent`: readiness may attach only a desktop the turn still owns. */
export type TurnPlaceRequest = {
  readonly bot: BotRecord;
  readonly owner: TurnOwner;
  readonly isCurrent: () => boolean;
  readonly isSetupCurrent: () => boolean;
  readonly setupCancelled: (message: string) => Error;
  readonly claimed: (capture: FrameCapture) => void;
  readonly onRejected: (failure: string, error?: unknown) => void;
  readonly teamCanMount: boolean;
  readonly localComputerAllowed: boolean;
  readonly mountsComputerMcp: boolean;
  readonly vmUnsupported: () => Error;
  readonly hostBarred: () => boolean;
  readonly failureKind: (error: unknown) => PlaceFailureKind;
};

/** The one edge between a planned place and the five computers a turn can mount. */
export interface ComputerMounts {
  mount(attempt: TurnPlaceAttempt, request: TurnPlaceRequest): Promise<MountOutcome>;
  release(lease: TurnLease): void;
}

export type PlacedTurn = {
  readonly kind: MountedKind | null;
  readonly integration: ComputerIntegration | undefined;
  /** The Local VM this turn leased, for the workspace its skills come from. */
  readonly vmTarget: LocalVmTarget | undefined;
  /** Why an incident turn mounted nothing; its words are that turn's note. */
  readonly skipped: string | undefined;
  /** Ends that keep the mounted computer's lease for the caller to settle. */
  keepsLease(end: TurnEnd): boolean;
  release(): void;
};

/** A lease releases nothing once a newer turn holds the Local VM target or the thread's turn resources: only what
 * this turn still holds is its own to release. */
export function leaseStillHeld(
  lease: TurnLease,
  facts: {
    readonly threadTargets: ReadonlyMap<string, LocalVmTarget>;
    readonly resourceOwners: ReadonlyMap<string, TurnOwner>;
  },
): boolean {
  if (lease.localVm) return facts.threadTargets.get(lease.threadId) === lease.localVm;
  const owner = facts.resourceOwners.get(lease.threadId);
  return !owner || owner.generation === lease.generation;
}

/** Executes the planned attempts in order. A named place never falls back, an unavailable fallback follows its own
 * `onFailure`, and a parked or cancelled turn keeps its own error: identity is the rule, not the words. */
export async function mountTurnPlace(
  plan: TurnPlacePlan,
  mounts: ComputerMounts,
  request: TurnPlaceRequest,
): Promise<PlacedTurn> {
  const placed = (kind: MountedKind | null, integration: ComputerIntegration | undefined, lease: TurnLease | undefined, skipped?: string): PlacedTurn => {
    let released = false;
    return {
      kind,
      integration,
      vmTarget: lease?.localVm,
      skipped,
      keepsLease: (end) => plan.policy.keepLeaseOn.includes(end),
      release() {
        if (released) return;
        released = true;
        if (lease) mounts.release(lease);
      },
    };
  };
  let skipped: string | undefined;
  for (const attempt of plan.attempts) {
    if (attempt.mount === "host" && attempt.guard === "host-not-barred" && request.hostBarred()) continue;
    let outcome: MountOutcome;
    try {
      outcome = await mounts.mount(attempt, request);
    } catch (error) {
      const action = attemptFailureAction(attempt, request.failureKind(error));
      if (action === "fail") throw error;
      if (action === "skip") {
        skipped = error instanceof Error ? error.message : String(error);
        break;
      }
      continue;
    }
    if (outcome.mounted) return placed(outcome.kind, outcome.integration, outcome.lease);
    const action = attemptFailureAction(attempt, "unavailable");
    if (action === "fail") throw new Error(outcome.problem);
    if (action === "skip") {
      skipped = outcome.problem;
      break;
    }
  }
  return placed(null, undefined, undefined, skipped);
}
