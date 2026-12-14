import { describe, expect, it } from "vitest";
import { evaluateEngineRound, summarizeCheckpointMs, type RecordedTurnEvent } from "./engine-checkpoints.ts";

const sendAt = 10_000;
const runtime = (receivedAt: number, event: Record<string, unknown>): RecordedTurnEvent =>
  ({ kind: "runtime", receivedAt, event: { receivedAt, type: "turn.started", ...event } as never });
const message = (receivedAt: number, text: string, at = receivedAt): RecordedTurnEvent =>
  ({ kind: "message", receivedAt, message: { role: "bot", kind: "text", text, at } });

const passingEvents: RecordedTurnEvent[] = [
  runtime(10_100, { type: "turn.started" }),
  runtime(10_200, { type: "session.started" }),
  runtime(10_400, { type: "content.delta", streamKind: "assistant_text", delta: "OK" }),
  runtime(10_450, { type: "item.started", itemType: "tool", title: "checkpoint" }),
  runtime(10_500, { type: "item.completed", itemType: "tool", ok: true }),
  runtime(10_600, { type: "turn.completed", ok: true, stopReason: "end_turn" }),
  message(10_610, "CHECKPOINT_DONE"),
];

const baseFacts = {
  sendAt,
  events: passingEvents,
  persistedReplyAt: 10_610,
  persistedReplyText: "CHECKPOINT_DONE",
  resultFileMtimeMs: 10_505,
  resultFileContent: "CHECKPOINT_OK",
  expectedReply: "CHECKPOINT_DONE",
  expectedFileContent: "CHECKPOINT_OK",
  timedOut: false,
  endedAt: 10_610,
};

describe("evaluateEngineRound", () => {
  it("passes all four checkpoints with cumulative times from send", () => {
    const result = evaluateEngineRound(baseFacts);
    expect(result.pass).toBe(true);
    expect(result.failure).toBeNull();
    expect(result.wallTimeMs).toBe(610);
    expect(result.checkpoints.map((checkpoint) => [checkpoint.id, checkpoint.pass, checkpoint.msFromSend])).toEqual([
      ["session", true, 200],
      ["first_output", true, 400],
      ["tool_call", true, 500],
      ["persist", true, 610],
    ]);
  });

  it("accepts a tool item.started as the first output when no token preceded it", () => {
    const events = [
      runtime(10_100, { type: "session.started" }),
      runtime(10_300, { type: "item.started", itemType: "tool", title: "checkpoint" }),
      runtime(10_400, { type: "item.completed", itemType: "tool", ok: true }),
      runtime(10_500, { type: "turn.completed", ok: true }),
    ];
    const result = evaluateEngineRound({ ...baseFacts, events });
    expect(result.pass).toBe(true);
    expect(result.checkpoints.find((checkpoint) => checkpoint.id === "first_output")).toMatchObject({
      pass: true, msFromSend: 300, detail: "observed via item.started:tool",
    });
  });

  it("ignores reasoning deltas and fails at first_output when no assistant output or tool event arrives", () => {
    const events = [
      runtime(10_100, { type: "session.started" }),
      runtime(10_200, { type: "content.delta", streamKind: "reasoning_text", delta: "thinking" }),
      runtime(10_300, { type: "turn.completed", ok: true }),
    ];
    const result = evaluateEngineRound({ ...baseFacts, events });
    expect(result.pass).toBe(false);
    expect(result.failure).toMatchObject({ checkpoint: "first_output", errorCode: "missing_first_output" });
    expect(result.lastEvent?.kind).toBe("runtime");
  });

  it("fails at session when session.started never arrives", () => {
    const events = [runtime(10_100, { type: "turn.started" }), runtime(10_200, { type: "turn.completed", ok: true })];
    const result = evaluateEngineRound({ ...baseFacts, events, persistedReplyAt: null, persistedReplyText: null, resultFileContent: null });
    expect(result.pass).toBe(false);
    expect(result.checkpoints[0]).toMatchObject({ id: "session", pass: false, msFromSend: null });
    expect(result.failure).toMatchObject({ checkpoint: "session", errorCode: "missing_session_started" });
  });

  it("fails at tool_call when a tool started but none succeeded", () => {
    const events = [
      runtime(10_100, { type: "session.started" }),
      runtime(10_200, { type: "content.delta", streamKind: "assistant_text", delta: "hi" }),
      runtime(10_300, { type: "item.started", itemType: "tool" }),
      runtime(10_400, { type: "item.completed", itemType: "tool", ok: false }),
      runtime(10_500, { type: "turn.completed", ok: true }),
    ];
    const result = evaluateEngineRound({ ...baseFacts, events });
    expect(result.pass).toBe(false);
    expect(result.failure).toMatchObject({ checkpoint: "tool_call", errorCode: "missing_tool_call" });
    expect(result.checkpoints[2]?.detail).toContain("started: 1, completed: 1");
  });

  it("fails promote persist to the missing artifact: result file vs persisted message", () => {
    const missingFile = evaluateEngineRound({ ...baseFacts, resultFileContent: null });
    expect(missingFile.pass).toBe(false);
    expect(missingFile.failure).toMatchObject({ checkpoint: "persist", errorCode: "missing_result_file" });
    const mismatchedFile = evaluateEngineRound({ ...baseFacts, resultFileContent: "WRONG" });
    expect(mismatchedFile.failure).toMatchObject({ checkpoint: "persist", errorCode: "missing_result_file" });
    const missingMessage = evaluateEngineRound({ ...baseFacts, persistedReplyAt: null, persistedReplyText: null });
    expect(missingMessage.failure).toMatchObject({ checkpoint: "persist", errorCode: "missing_persisted_message" });
    const wrongMessage = evaluateEngineRound({ ...baseFacts, persistedReplyText: "something else" });
    expect(wrongMessage.failure).toMatchObject({ checkpoint: "persist", errorCode: "persisted_message_token_mismatch" });
    const neither = evaluateEngineRound({ ...baseFacts, persistedReplyAt: null, persistedReplyText: null, resultFileContent: null });
    expect(neither.failure).toMatchObject({ checkpoint: "persist", errorCode: "missing_persisted_message_and_file" });
  });

  it("records timeout and the last event", () => {
    const events = [runtime(10_100, { type: "turn.started" }), runtime(10_200, { type: "session.started" })];
    const result = evaluateEngineRound({ ...baseFacts, events, timedOut: true, endedAt: 20_000, persistedReplyAt: null, persistedReplyText: null, resultFileContent: null });
    expect(result.failure).toMatchObject({ checkpoint: "first_output", errorCode: "timeout" });
    expect(result.wallTimeMs).toBe(10_000);
    expect(result.lastEvent).toMatchObject({ kind: "runtime", event: { type: "session.started" } });
  });

  it("classifies runtime.error as an error code and keeps the failed checkpoint", () => {
    const events = [
      runtime(10_100, { type: "session.started" }),
      runtime(10_200, { type: "runtime.error", message: "401 Unauthorized: invalid api key" }),
      runtime(10_300, { type: "turn.completed", ok: false, stopReason: "auth_required" }),
    ];
    const result = evaluateEngineRound({ ...baseFacts, events, persistedReplyAt: null, persistedReplyText: null, resultFileContent: null });
    expect(result.failure).toMatchObject({ checkpoint: "first_output", errorCode: "auth_401", errorMessage: "401 Unauthorized: invalid api key" });
  });

  it("uses a transport error code when the send never reached a turn", () => {
    const result = evaluateEngineRound({ ...baseFacts, events: [], endedAt: sendAt, transportError: { code: "http_400", message: "model not offered" }, persistedReplyAt: null, persistedReplyText: null, resultFileContent: null });
    expect(result.failure).toMatchObject({ checkpoint: "session", errorCode: "http_400", errorMessage: "model not offered" });
  });
});

describe("summarizeCheckpointMs", () => {
  it("takes median and max over passing rounds only", () => {
    const a = evaluateEngineRound(baseFacts);
    const b = evaluateEngineRound({
      ...baseFacts,
      events: passingEvents.map((entry) => entry.kind === "runtime"
        ? { ...entry, receivedAt: entry.receivedAt + 100, event: { ...entry.event, receivedAt: entry.event.receivedAt + 100 } }
        : { ...entry, receivedAt: entry.receivedAt + 100 }),
      persistedReplyAt: 10_710,
    });
    const summary = summarizeCheckpointMs([a, b]);
    expect(summary.session).toEqual({ median: 250, max: 300 });
    expect(summary.persist).toEqual({ median: 660, max: 710 });
  });
});
