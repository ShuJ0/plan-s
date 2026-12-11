// How a turn chooses where it works, as data: the pair of runners differ only in these values. The planner
// turns a policy plus synchronous facts into an ordered chain of attempts; executing them is another module's job.
import type { RoutineRunTrigger } from "../../shared/routines.ts";
import type { PlaceSource } from "../../shared/place-view.ts";
import type { Surface } from "../../shared/wire.ts";
import type { ComputerKind } from "../managed-policy.ts";
import type { BotRecord } from "../store.ts";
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
  | "failed";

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
