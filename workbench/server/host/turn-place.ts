// How a turn chooses where it works, as data: the pair of runners differ only in these values. The planner below
// turns a policy plus synchronous facts into an ordered chain of attempts; executing them is another module's job.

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
