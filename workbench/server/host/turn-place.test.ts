import { describe, expect, it } from "vitest";

import { DIRECT_TURN, ROOM_MEMBER_TURN } from "./turn-place.ts";

describe("turn place policies", () => {
  it("writes the direct turn's fallback, pin, lease, claim and settlement rules as data", () => {
    expect(DIRECT_TURN).toEqual({
      kind: "direct",
      fallback: "works-on",
      pin: "auto",
      keepLeaseOn: [],
      rejectedClaim: "report-and-interrupt",
      settlement: { completed: "fold", failedStart: "runner" },
    });
  });

  it("writes the room member turn's narrower rules as data", () => {
    expect(ROOM_MEMBER_TURN).toEqual({
      kind: "room-member",
      fallback: "never",
      pin: "never",
      keepLeaseOn: ["timed_out", "stalled"],
      rejectedClaim: "record-for-outcome",
      settlement: { completed: "runner", failedStart: "room-outcome" },
    });
  });
});
