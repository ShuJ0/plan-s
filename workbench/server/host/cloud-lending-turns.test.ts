// A server with no Cloud home lends no computer: every lending question is answered "no Cloud here" and nothing is
// refused, so a turn is never held back waiting on a Cloud that will not answer. The stand-in asks the store nothing.
import { describe, expect, it, vi } from "vitest";

import { createCloudLendingTurns } from "./cloud-lending-turns.ts";

function standIn() {
  const deps = {
    directRequest: vi.fn(() => ({ person: "p:ada" })),
    threadStarter: vi.fn(() => "p:ada"),
    ownerStartedRun: vi.fn(() => true),
    memoryChangedBySomeoneElse: vi.fn(() => true),
    routineRefused: vi.fn(),
    handedSince: vi.fn(() => true),
  };
  const turns = createCloudLendingTurns(deps);
  const asked = () => Object.values(deps).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
  return { turns, deps, asked };
}

describe("the lending gates of a server with no Cloud home", () => {
  it("opens every gate: no refusal, no notice, no Cloud authority over the turn", () => {
    const { turns } = standIn();
    const capability = { threadId: "thread-1", botId: "bot-1", generation: "g1" };
    expect(turns.cloudLendingRefusal(capability)).toBeNull();
    expect(turns.cloudLendingRefusalNotice(capability)).toBeNull();
    expect(turns.cloudLendingRefusalForBot(capability)).toBeNull();
    expect(turns.cloudLendingRefusalForBot(capability, true)).toBeNull();
    expect(turns.handsOnLending(capability)).toBe(false);
    expect(turns.cloudBotOpened("thread-1")).toBe(false);
    expect(turns.cloudLendingView({ threadId: "thread-1" })).toBe(false);
    expect(turns.cloudReportFromOthers({ id: "m1" })).toBe(false);
  });

  it("names no Cloud starter and no Cloud turn, so a handoff is never attributed to one", () => {
    const { turns } = standIn();
    expect(turns.checkBackOwnerLine({ threadId: "thread-1" })).toBeUndefined();
    expect(turns.cloudLendingTurn({ threadId: "thread-1" })).toEqual({});
    expect(turns.cloudThreadStarters("thread-1")).toEqual([]);
    expect(turns.roomRun("g1")).toBeUndefined();
  });

  it("records nothing: handing over and room turns leave the Cloud bookkeeping untouched", () => {
    const { turns } = standIn();
    expect(turns.handedInUnproven("thread-1")).toBeUndefined();
    expect(turns.roomTurnStarted("g1", { interactionId: "i1" })).toBeUndefined();
    expect(turns.roomTurnEnded({ interactionId: "i1" })).toBeUndefined();
  });

  it("asks the store nothing: it is a stand-in, not a reader of turns, routines or lending memory", () => {
    const { turns, asked } = standIn();
    turns.checkBackOwnerLine({});
    turns.cloudLendingTurn({});
    turns.cloudLendingRefusalNotice({});
    turns.cloudLendingRefusalForBot({});
    turns.cloudLendingRefusal({});
    turns.cloudThreadStarters("thread-1");
    turns.cloudBotOpened("thread-1");
    turns.cloudLendingView({ threadId: "thread-1" });
    turns.cloudReportFromOthers({});
    turns.handsOnLending({});
    turns.handedInUnproven("thread-1");
    turns.roomTurnStarted("g1", {});
    turns.roomTurnEnded({});
    turns.roomRun("g1");
    expect(asked()).toBe(0);
  });
});
