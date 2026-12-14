// Pure reduction of one recorded turn into the four engine checkpoints:
// session started, first token or tool call, at least one successful tool call,
// and the result persisted (result file + saved assistant message).
export const CHECKPOINT_IDS = ["session", "first_output", "tool_call", "persist"] as const;
export type CheckpointId = (typeof CHECKPOINT_IDS)[number];

export const CHECKPOINT_LABELS: Record<CheckpointId, string> = {
  session: "起手（session 建立）",
  first_output: "首字（首个 token/工具调用）",
  tool_call: "中途工具调用（至少 1 次）",
  persist: "收尾落盘（结果文件 + 消息）",
};

export interface RuntimeEventSnapshot {
  receivedAt: number;
  type: string;
  itemType?: string;
  ok?: boolean;
  delta?: string;
  streamKind?: string;
  message?: string;
  stopReason?: string | null;
  setup?: boolean;
}

export interface MessageSnapshot {
  receivedAt: number;
  role?: string;
  kind?: string;
  text?: string;
  at?: number;
}

export type RecordedTurnEvent =
  | { kind: "runtime"; receivedAt: number; event: RuntimeEventSnapshot }
  | { kind: "message"; receivedAt: number; message: MessageSnapshot };

export interface RoundFacts {
  sendAt: number;
  events: RecordedTurnEvent[];
  persistedReplyAt: number | null;
  persistedReplyText: string | null;
  resultFileMtimeMs: number | null;
  resultFileContent: string | null;
  expectedReply: string;
  expectedFileContent: string;
  timedOut: boolean;
  endedAt: number;
  transportError?: { code: string; message: string } | null;
}

export interface CheckpointVerdict {
  id: CheckpointId;
  label: string;
  pass: boolean;
  msFromSend: number | null;
  detail: string;
}

export interface RoundFailure {
  checkpoint: CheckpointId;
  errorCode: string;
  errorMessage: string;
  lastEvent: RecordedTurnEvent | null;
}

export interface RoundEvaluation {
  pass: boolean;
  wallTimeMs: number;
  checkpoints: CheckpointVerdict[];
  failure: RoundFailure | null;
  lastEvent: RecordedTurnEvent | null;
}

function classifyRuntimeError(message: string, setup?: boolean): string {
  if (/\b401\b|unauthori[sz]ed|invalid api key|not logged in|login required|sign in again/i.test(message)) return "auth_401";
  if (/\b403\b|forbidden/i.test(message)) return "auth_403";
  if (/\b429\b|rate limit|too many requests/i.test(message)) return "rate_limit_429";
  if (/timed? ?out|timeout/i.test(message)) return "timeout";
  if (setup) return "runtime.setup";
  return "runtime.error";
}

function lastRecordedEvent(events: RecordedTurnEvent[]): RecordedTurnEvent | null {
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index]!.kind === "runtime") return events[index]!;
  }
  return events.length ? events[events.length - 1]! : null;
}

export function evaluateEngineRound(input: RoundFacts): RoundEvaluation {
  const runtime = input.events
    .filter((entry): entry is Extract<RecordedTurnEvent, { kind: "runtime" }> => entry.kind === "runtime")
    .map((entry) => entry.event)
    .sort((a, b) => a.receivedAt - b.receivedAt);
  const completed = [...runtime].reverse().find((event) => event.type === "turn.completed");
  const errorEvent = [...runtime].reverse().find((event) => event.type === "runtime.error");
  const elapsed = (at: number) => Math.max(0, at - input.sendAt);

  const sessionEvent = runtime.find((event) => event.type === "session.started");
  const sessionPass = sessionEvent !== undefined;

  const firstOutput = runtime.find((event) =>
    (event.type === "content.delta" && event.streamKind !== "reasoning_text"
      && typeof event.delta === "string" && event.delta.length > 0)
    || (event.type === "item.started" && event.itemType === "tool"));
  const firstOutputPass = firstOutput !== undefined;
  const firstOutputVia = firstOutput === undefined ? "" : firstOutput.type === "content.delta" ? "content.delta" : "item.started:tool";

  const startedTools = runtime.filter((event) => event.type === "item.started" && event.itemType === "tool");
  const completedTools = runtime.filter((event) => event.type === "item.completed" && event.itemType === "tool");
  const succeededTool = completedTools.find((event) => event.ok === true);
  const toolPass = succeededTool !== undefined;
  const toolCompletedCount = completedTools.filter((event) => event.ok === true).length;

  const replyText = input.persistedReplyText?.trim() ?? "";
  const replyOk = input.persistedReplyAt !== null && replyText.length > 0;
  const replyMatchedToken = input.expectedReply ? replyText.includes(input.expectedReply) : replyText.length > 0;
  const fileOk = input.resultFileContent !== null
    && input.resultFileContent.trim() === input.expectedFileContent.trim();
  const persistPass = replyOk && replyMatchedToken && fileOk;
  const persistMs = persistPass && input.persistedReplyAt !== null
    ? elapsed(input.persistedReplyAt)
    : null;
  const persistedDetail = [
    replyOk ? `message persisted (${replyText.length} chars${replyMatchedToken ? ", token matched" : ", token did not match"})` : "message not persisted",
    fileOk
      ? `result file matched (${input.resultFileContent!.trim().length} chars)`
      : input.resultFileContent === null
        ? "result file missing"
        : "result file content mismatch",
  ].join("; ");

  const checkpoints: CheckpointVerdict[] = [
    {
      id: "session",
      label: CHECKPOINT_LABELS.session,
      pass: sessionPass,
      msFromSend: sessionEvent ? elapsed(sessionEvent.receivedAt) : null,
      detail: sessionPass ? `session.started (${sessionEvent!.type})` : "no session.started event",
    },
    {
      id: "first_output",
      label: CHECKPOINT_LABELS.first_output,
      pass: firstOutputPass,
      msFromSend: firstOutput ? elapsed(firstOutput.receivedAt) : null,
      detail: firstOutputPass ? `observed via ${firstOutputVia}` : "no assistant content.delta or tool item.started event",
    },
    {
      id: "tool_call",
      label: CHECKPOINT_LABELS.tool_call,
      pass: toolPass,
      msFromSend: succeededTool ? elapsed(succeededTool.receivedAt) : null,
      detail: toolPass
        ? `successful tool call(s): ${toolCompletedCount}; started: ${startedTools.length}`
        : `no successful item.completed tool event (started: ${startedTools.length}, completed: ${completedTools.length})`,
    },
    {
      id: "persist",
      label: CHECKPOINT_LABELS.persist,
      pass: persistPass,
      msFromSend: persistMs,
      detail: persistedDetail,
    },
  ];

  const failed = checkpoints.find((checkpoint) => !checkpoint.pass);
  const endedAt = Math.max(input.endedAt, input.sendAt);
  const lastEvent = lastRecordedEvent(input.events);
  let failure: RoundFailure | null = null;
  if (failed) {
    let errorCode: string;
    let errorMessage: string;
    if (input.transportError) {
      errorCode = input.transportError.code;
      errorMessage = input.transportError.message;
    } else if (input.timedOut) {
      errorCode = "timeout";
      errorMessage = `turn.completed not observed before timeout (last event: ${lastEvent?.kind === "runtime" ? lastEvent.event.type : lastEvent?.kind ?? "none"})`;
    } else if (errorEvent) {
      errorMessage = errorEvent.message ?? "runtime.error";
      errorCode = classifyRuntimeError(errorMessage, errorEvent.setup);
    } else if (completed && completed.ok === false) {
      errorCode = `stop_reason:${completed.stopReason ?? "failed"}`;
      errorMessage = `turn.completed ok=false (stopReason=${completed.stopReason ?? "null"})`;
    } else if (failed.id === "session") {
      errorCode = "missing_session_started";
      errorMessage = failed.detail;
    } else if (failed.id === "first_output") {
      errorCode = "missing_first_output";
      errorMessage = failed.detail;
    } else if (failed.id === "tool_call") {
      errorCode = "missing_tool_call";
      errorMessage = failed.detail;
    } else if (!replyOk && !fileOk) {
      errorCode = "missing_persisted_message_and_file";
      errorMessage = persistedDetail;
    } else if (!fileOk) {
      errorCode = "missing_result_file";
      errorMessage = persistedDetail;
    } else if (!replyOk) {
      errorCode = "missing_persisted_message";
      errorMessage = persistedDetail;
    } else {
      errorCode = "persisted_message_token_mismatch";
      errorMessage = persistedDetail;
    }
    failure = { checkpoint: failed.id, errorCode, errorMessage, lastEvent };
  }

  return {
    pass: failed === undefined,
    wallTimeMs: Math.max(0, endedAt - input.sendAt),
    checkpoints,
    failure,
    lastEvent,
  };
}

export function medianOrNull(values: number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

export function summarizeCheckpointMs(rounds: Array<{ checkpoints: CheckpointVerdict[] }>): Record<CheckpointId, { median: number | null; max: number | null }> {
  const out = {} as Record<CheckpointId, { median: number | null; max: number | null }>;
  for (const id of CHECKPOINT_IDS) {
    const values = rounds.flatMap((round) => {
      const verdict = round.checkpoints.find((checkpoint) => checkpoint.id === id);
      return verdict?.pass && verdict.msFromSend !== null ? [verdict.msFromSend] : [];
    });
    out[id] = { median: medianOrNull(values), max: values.length ? Math.max(...values) : null };
  }
  return out;
}
