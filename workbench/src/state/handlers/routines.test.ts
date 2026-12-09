// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createRoutineHandlers } from "./routines";
import type { HandlerContext } from "./types";

const context: HandlerContext = { leafBeforeEdit: null, executionBotsBeforeAction: [] };

function deps() {
  return {
    rawDispatch: vi.fn(),
    showError: vi.fn(),
    waitForExecutionSettings: vi.fn().mockResolvedValue(undefined),
  };
}

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

afterEach(() => { vi.unstubAllGlobals(); });

describe("routine action handlers", () => {
  it("registers exactly the routine actions that talk to the server", () => {
    expect(Object.keys(createRoutineHandlers(deps())).sort()).toEqual([
      "cancelRoutineRun",
      "createRoutine",
      "deleteRoutine",
      "markAllRoutineRunsSeen",
      "markRoutineRunSeen",
      "runRoutine",
      "updateRoutine",
    ]);
  });

  it("patches the served routine into the store", async () => {
    const routine = { id: "r1" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer({ routine })));
    const dispatch = deps();
    createRoutineHandlers(dispatch).updateRoutine!({ type: "updateRoutine", routineId: "r1", patch: { name: "Morning" } }, context);
    await vi.waitFor(() => expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "routinePatched", routine }));
    expect(fetch).toHaveBeenCalledWith("/api/routines/r1", expect.objectContaining({ method: "PATCH" }));
  });

  it("waits for the conversation's settings before starting a run, then reports started and settled", async () => {
    const run = { id: "run1" };
    const fetchMock = vi.fn().mockResolvedValue(answer({ run }));
    vi.stubGlobal("fetch", fetchMock);
    const dispatch = deps();
    const onStarted = vi.fn(), onSettled = vi.fn(), onError = vi.fn();
    createRoutineHandlers(dispatch).runRoutine!(
      { type: "runRoutine", routineId: "r1", onStarted, onSettled, onError },
      { ...context, executionBotsBeforeAction: [] },
    );
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(dispatch.waitForExecutionSettings.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]!);
    expect(onStarted).toHaveBeenCalledWith(run);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a failed run to the action's own error handler", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "nope" }), { status: 500 })));
    const dispatch = deps();
    const onError = vi.fn(), onSettled = vi.fn();
    createRoutineHandlers(dispatch).runRoutine!({ type: "runRoutine", routineId: "r1", onError, onSettled }, context);
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(dispatch.showError).not.toHaveBeenCalled();
  });
});
