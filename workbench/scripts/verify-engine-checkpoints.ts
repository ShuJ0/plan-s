#!/usr/bin/env -S node --experimental-strip-types
// Real-engine four-checkpoint verification.
// Drives the real Workbench server with an isolated data dir for each round and records:
//   起手 (session.started) / 首字 (first content.delta or tool item.started)
//   中途工具调用 (>=1 successful item.completed tool) / 收尾落盘 (result file + persisted message)
// Usage:
//   node --experimental-strip-types scripts/verify-engine-checkpoints.ts --engine deepseek --rounds 10 --out /tmp/193.json
//   OMB_193_OPENAI_KEY_FILE=/path/to/key node --experimental-strip-types scripts/verify-engine-checkpoints.ts \
//     --engine openai-compat --key-file "$OMB_193_OPENAI_KEY_FILE" --out /tmp/193-openai.json
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  CHECKPOINT_IDS, CHECKPOINT_LABELS, evaluateEngineRound,
  type CheckpointVerdict, type RecordedTurnEvent, type RoundFailure,
} from "./testing/engine-checkpoints.ts";
import { waitForEnginesSettled } from "../server/testing/engine-settle.ts";
import { freePortBlock } from "../server/testing/ports.ts";

const WORKBENCH_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_ENTRY = join(WORKBENCH_ROOT, "server", "index.ts");
const CHECKPOINT_MCP = join(WORKBENCH_ROOT, "scripts", "testing", "checkpoint-mcp-server.mjs");
const ENGINES = ["deepseek", "claude", "codex", "openai-compat"] as const;
type EngineId = (typeof ENGINES)[number];
const INSTANCE_ID: Record<EngineId, string> = {
  deepseek: "deepseek",
  claude: "claude",
  codex: "codex",
  "openai-compat": "openaiCompat",
};
const ENGINE_LABEL: Record<EngineId, string> = {
  deepseek: "DeepSeek ACP",
  claude: "Claude Agent",
  codex: "Codex",
  "openai-compat": "OpenAI-compatible",
};
const EXPECTED_REPLY = "CHECKPOINT_DONE";
const EXPECTED_FILE_CONTENT = "CHECKPOINT_OK";
const PROMPT = "Use the checkpoint tool write_checkpoint_result to write the result file containing exactly CHECKPOINT_OK, then reply with exactly CHECKPOINT_DONE.";

const { values } = parseArgs({
  options: {
    engine: { type: "string", default: "all" },
    rounds: { type: "string" },
    out: { type: "string" },
    "key-file": { type: "string" },
    "openai-url": { type: "string", default: "https://api.deepseek.com/v1" },
    "openai-model": { type: "string", default: "deepseek-flash" },
    "timeout-ms": { type: "string", default: "120000" },
    "claude-cli": { type: "string", default: "claude" },
    "codex-cli": { type: "string", default: "codex" },
    "dsh-home": { type: "string" },
    "keep-temp": { type: "boolean", default: false },
  },
  strict: true,
});

const selectedEngines: EngineId[] = values.engine === "all"
  ? [...ENGINES]
  : ENGINES.filter((engine) => engine === values.engine);
if (!selectedEngines.length) throw new Error(`unknown --engine ${values.engine}; use one of: all, ${ENGINES.join(", ")}`);
const roundsArg = values.rounds === undefined ? undefined : Number.parseInt(values.rounds, 10);
if (roundsArg !== undefined && (!Number.isInteger(roundsArg) || roundsArg < 1 || roundsArg > 20)) throw new Error("--rounds must be 1..20");
const timeoutMs = Number.parseInt(values["timeout-ms"], 10);
if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) throw new Error("--timeout-ms must be >= 1000");

const OPENAI_URL = values["openai-url"]!;
const OPENAI_MODEL = values["openai-model"]!;
const CLAUDE_CLI = values["claude-cli"]!;
const CODEX_CLI = values["codex-cli"]!;
const REAL_DSH_HOME = values["dsh-home"]?.trim() || process.env.DSH_HOME?.trim() || join(homedir(), ".dsh");
const KEEP_TEMP = values["keep-temp"] === true;
const OUT_PATH = values.out;

const openAiKey = (() => {
  const keyFile = values["key-file"]?.trim() || process.env.OMB_193_OPENAI_KEY_FILE?.trim();
  if (keyFile) {
    try { return readFileSync(keyFile, "utf8").trim(); } catch { return ""; }
  }
  return process.env.OMB_193_OPENAI_KEY?.trim() || "";
})();
const secrets = openAiKey ? [openAiKey] : [];

const redact = (text: string): string => {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join("[redacted]");
  return out;
};
const truncate = (text: string, max = 600): string => text.length > max ? `${text.slice(0, max)}…` : text;

interface EngineRunSummary {
  engine: EngineId;
  label: string;
  instanceId: string;
  requiredRounds: number;
  attemptedRounds: number;
  passedRounds: number;
  status: "pass" | "fail" | "blocked";
  blocker: { code: string; message: string; engineSnapshot?: unknown } | null;
  checkpoints: Record<string, { pass: number; fail: number; medianMs: number | null; maxMs: number | null }>;
  rounds: RoundRecord[];
  rerunCommand: string;
}

interface RoundRecord {
  engine: EngineId;
  round: number;
  status: "pass" | "fail" | "blocked";
  wallTimeMs: number | null;
  coldStartMs: number | null;
  checkpoints: CheckpointVerdict[];
  failure: RoundFailure | null;
  lastEvent: { kind: string; receivedAt: number; frame?: unknown } | null;
  timeline: Array<Record<string, unknown>>;
  turn: {
    requestedModel?: string;
    usedModel?: string | null;
    fallbackNotice?: string | null;
    sessionId?: string | null;
    messageId?: string | null;
    replyMatchedToken?: boolean;
  };
  file: { present: boolean; content: string | null; bytes: number | null };
  message: { persisted: boolean; text: string | null; at: number | null; turnSucceeded?: boolean };
  blocker?: { code: string; message: string; engineSnapshot?: unknown };
  serverLogTail?: string;
  rerunCommand: string;
}

function rerunCommand(engine: EngineId): string {
  const parts = [
    "cd workbench",
    "node --experimental-strip-types scripts/verify-engine-checkpoints.ts",
    `--engine ${engine}`,
    "--rounds 1",
  ];
  if (engine === "openai-compat") {
    parts.push(`--key-file "$OMB_193_OPENAI_KEY_FILE"`, `--openai-url ${OPENAI_URL}`, `--openai-model ${OPENAI_MODEL}`);
  }
  if (engine === "deepseek") parts.push(`--dsh-home ${JSON.stringify(REAL_DSH_HOME)}`);
  if (engine === "claude" && CLAUDE_CLI !== "claude") parts.push(`--claude-cli ${JSON.stringify(CLAUDE_CLI)}`);
  if (engine === "codex" && CODEX_CLI !== "codex") parts.push(`--codex-cli ${JSON.stringify(CODEX_CLI)}`);
  parts.push(`--out /tmp/193-${engine}-rerun.json`);
  return parts.join(" ");
}

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

async function api(base: string, method: string, path: string, body?: unknown): Promise<any> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: base },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  if (!response.ok) throw new HttpError(response.status, truncate(redact(text), 1000));
  return parsed;
}

interface TimedFrame { receivedAt: number; frame: any }
interface TimedStream {
  frames: TimedFrame[];
  until(predicate: (frame: any) => boolean, timeout: number): Promise<TimedFrame>;
  close(): void;
}

async function openTimedStream(url: string): Promise<TimedStream> {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { accept: "text/event-stream" }, signal: controller.signal });
  if (!response.ok || !response.body) {
    controller.abort();
    throw new Error(`SSE connect failed: ${response.status}`);
  }
  const frames: TimedFrame[] = [];
  const waiters: Array<{ predicate: (frame: any) => boolean; resolve: (entry: TimedFrame) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];
  let closed = false;
  const failWaiters = (error: Error) => {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (!closed) { closed = true; failWaiters(new Error("SSE stream closed before a matching frame arrived")); }
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const dataLine = block.split("\n").find((line) => line.startsWith("data: "));
          if (!dataLine) continue;
          let frame: unknown;
          try { frame = JSON.parse(dataLine.slice(6)); } catch { continue; }
          const entry = { receivedAt: Date.now(), frame };
          frames.push(entry);
          for (let i = waiters.length - 1; i >= 0; i--) {
            if (!waiters[i]!.predicate(frame)) continue;
            const waiter = waiters.splice(i, 1)[0]!;
            clearTimeout(waiter.timer);
            waiter.resolve(entry);
          }
        }
      }
    } catch (error) {
      if (!closed) { closed = true; failWaiters(error instanceof Error ? error : new Error(String(error))); }
    }
  })();
  return {
    frames,
    until(predicate, timeout) {
      const seen = frames.find((entry) => predicate(entry.frame));
      if (seen) return Promise.resolve(seen);
      if (closed) return Promise.reject(new Error("SSE stream closed before a matching frame arrived"));
      return new Promise((resolvePromise, rejectPromise) => {
        const waiter = {
          predicate,
          resolve: resolvePromise,
          reject: rejectPromise,
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index !== -1) waiters.splice(index, 1);
            rejectPromise(new Error(`no matching SSE frame within ${timeout}ms`));
          }, timeout),
        };
        waiters.push(waiter);
      });
    },
    close() {
      if (closed) return;
      closed = true;
      failWaiters(new Error("SSE stream closed"));
      controller.abort();
    },
  };
}

function startServer(dataDir: string, env: NodeJS.ProcessEnv): { child: ChildProcess; log: () => string } {
  const child = spawn(process.execPath, ["--experimental-strip-types", SERVER_ENTRY], {
    cwd: WORKBENCH_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  const append = (chunk: Buffer) => {
    if (log.length < 60_000) log += chunk.toString("utf8");
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  return { child, log: () => redact(log) };
}

async function stopServer(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  const deadline = Date.now() + 5_000;
  while (child.exitCode === null && Date.now() < deadline) await sleep(100);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function baseEnvironment(root: string, dataDir: string, port: number, engine: EngineId): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("OMB_") || key.startsWith("OPENMAUSBOT_") || key.startsWith("DSH_")) continue;
    if (["DEEPSEEK_API_KEY", "OPENAI_COMPAT_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"].includes(key)) continue;
    clean[key] = value;
  }
  const temp = join(root, "tmp");
  mkdirSync(temp, { recursive: true });
  return {
    ...clean,
    HOME: process.env.HOME || homedir(),
    USERPROFILE: process.env.USERPROFILE || process.env.HOME || homedir(),
    TMPDIR: temp,
    TMP: temp,
    TEMP: temp,
    OMB_DATA_DIR: dataDir,
    OMB_PORT: String(port),
    OMB_WEBHOOK_PORT: String(port + 1),
    OMB_AGENTS_TOOL_BRIDGE: "0",
    OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
    OMB_DISABLE_ANNOUNCEMENTS: "1",
    PATH: [
      dirname(process.execPath),
      "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin",
      "/usr/local/bin",
      "/opt/homebrew/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ].join(delimiter),
    ...(engine === "deepseek" ? { DSH_HOME: join(root, "dsh-home") } : {}),
  };
}

function writeRoundConfig(engine: EngineId, dataDir: string, resultFile: string): void {
  const common = {
    language: "en",
    features: { smartSetupChoices: false },
    mcpServers: {
      checkpoint: { command: process.execPath, args: [CHECKPOINT_MCP, resultFile] },
    },
  };
  const config: Record<string, unknown> = { ...common };
  if (engine === "deepseek") {
    config.instances = { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: "dsh", fullAuto: true } } };
  } else if (engine === "claude") {
    config.instances = { claude: { driver: "claudeAgent", displayName: "Claude", config: { cli: CLAUDE_CLI } } };
  } else if (engine === "codex") {
    config.instances = { codex: { driver: "codex", displayName: "Codex", config: { cli: CODEX_CLI } } };
  } else {
    config.instances = { openaiCompat: { driver: "openai-compat" } };
    config.openaiCompat = { key: openAiKey, url: OPENAI_URL, model: OPENAI_MODEL };
  }
  writeFileSync(join(dataDir, "config.json"), JSON.stringify(config, null, 2));
}

function prepareDshHome(root: string): void {
  const target = join(root, "dsh-home");
  mkdirSync(target, { recursive: true });
  for (const name of ["profiles", ".credentials.yaml"]) {
    const source = join(REAL_DSH_HOME, name);
    if (!existsSync(source)) continue;
    if (name === "profiles") {
      const acp = join(source, "acp");
      if (existsSync(acp)) cpSync(acp, join(target, "profiles", "acp"), { recursive: true, force: true });
    } else {
      cpSync(source, join(target, name), { force: true });
    }
  }
}

function blockedRound(engine: EngineId, round: number, code: string, message: string, engineSnapshot?: unknown): RoundRecord {
  return {
    engine,
    round,
    status: "blocked",
    wallTimeMs: null,
    coldStartMs: null,
    checkpoints: [],
    failure: null,
    lastEvent: null,
    timeline: [],
    turn: {},
    file: { present: false, content: null, bytes: null },
    message: { persisted: false, text: null, at: null },
    blocker: { code, message, ...(engineSnapshot === undefined ? {} : { engineSnapshot }) },
    rerunCommand: rerunCommand(engine),
  };
}

function failureRoundFromError(engine: EngineId, round: number, error: unknown, startedAt: number, logTail = ""): RoundRecord {
  const message = redact(error instanceof Error ? error.message : String(error));
  const httpStatus = error instanceof HttpError ? error.status : null;
  const code = httpStatus !== null ? `http_${httpStatus}` : "verifier_error";
  const evaluation = evaluateEngineRound({
    sendAt: startedAt,
    events: [],
    persistedReplyAt: null,
    persistedReplyText: null,
    resultFileMtimeMs: null,
    resultFileContent: null,
    expectedReply: EXPECTED_REPLY,
    expectedFileContent: EXPECTED_FILE_CONTENT,
    timedOut: false,
    endedAt: Date.now(),
    transportError: { code, message },
  });
  return {
    engine,
    round,
    status: "fail",
    wallTimeMs: evaluation.wallTimeMs,
    coldStartMs: null,
    checkpoints: evaluation.checkpoints,
    failure: evaluation.failure,
    lastEvent: evaluation.lastEvent ? { kind: "event", receivedAt: evaluation.lastEvent.receivedAt, frame: evaluation.lastEvent } : null,
    timeline: [],
    turn: {},
    file: { present: false, content: null, bytes: null },
    message: { persisted: false, text: null, at: null },
    ...(logTail ? { serverLogTail: truncate(redact(logTail), 3000) } : {}),
    rerunCommand: rerunCommand(engine),
  };
}

function frameSummary(entry: TimedFrame): Record<string, unknown> {
  const frame = entry.frame;
  if (frame?.kind === "runtime" && frame.event) {
    const event = frame.event;
    return {
      at: entry.receivedAt,
      kind: "runtime",
      type: event.type,
      ...(event.itemType ? { itemType: event.itemType } : {}),
      ...(event.ok !== undefined ? { ok: event.ok } : {}),
      ...(event.title ? { title: truncate(String(event.title), 120) } : {}),
      ...(event.delta ? { delta: truncate(String(event.delta), 80) } : {}),
      ...(event.message ? { message: truncate(redact(String(event.message)), 300) } : {}),
      ...(event.stopReason !== undefined ? { stopReason: event.stopReason } : {}),
    };
  }
  if (frame?.kind === "message" && frame.message) {
    return {
      at: entry.receivedAt,
      kind: "message",
      role: frame.message.role,
      messageKind: frame.message.kind,
      text: truncate(redact(String(frame.message.text ?? "")), 100),
    };
  }
  return { at: entry.receivedAt, kind: frame?.kind ?? "unknown" };
}

async function runRound(engine: EngineId, round: number): Promise<RoundRecord> {
  if (engine === "openai-compat" && !openAiKey) {
    return blockedRound(engine, round, "missing_key", "No OpenAI-compatible key: pass --key-file or set OMB_193_OPENAI_KEY_FILE/OMB_193_OPENAI_KEY.");
  }
  const root = mkdtempSync(join(tmpdir(), `omb-193-${engine}-r${round}-`));
  const dataDir = join(root, "data");
  mkdirSync(dataDir, { recursive: true });
  if (engine === "deepseek") prepareDshHome(root);
  const resultFile = join(root, "checkpoint-result.txt");
  writeRoundConfig(engine, dataDir, resultFile);

  let child: ChildProcess | undefined;
  let stream: TimedStream | undefined;
  let log = () => "";
  const roundStartedAt = Date.now();
  const result = (record: RoundRecord): RoundRecord => record;
  try {
    const port = await freePortBlock([0, 1]);
    const base = `http://127.0.0.1:${port}`;
    const env = baseEnvironment(root, dataDir, port, engine);
    const started = Date.now();
    const server = startServer(dataDir, env);
    child = server.child;
    log = server.log;
    let coldStartMs: number;
    const readyDeadline = Date.now() + 30_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`server exited before ready (${child.exitCode}): ${truncate(log(), 500)}`);
      try {
        const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) break;
      } catch { /* not listening yet */ }
      if (Date.now() > readyDeadline) throw new Error(`server readiness timed out: ${truncate(log(), 500)}`);
      await sleep(120);
    }
    coldStartMs = Date.now() - started;
    await waitForEnginesSettled(base, { timeoutMs: 45_000 });
    const instances = await api(base, "GET", "/api/instances");
    const instance = (instances.instances ?? []).find((entry: any) => entry.instanceId === INSTANCE_ID[engine]);
    if (!instance) throw new Error(`instance ${INSTANCE_ID[engine]} missing from /api/instances`);
    const snapshot = instance.snapshot ?? {};
    if (snapshot.state !== "available") {
      return result(blockedRound(engine, round, "engine_unavailable", String(snapshot.reason ?? `engine snapshot state is ${String(snapshot.state)}`), snapshot));
    }
    if (snapshot.authenticated === false) {
      return result(blockedRound(engine, round, "engine_not_authenticated", String(snapshot.reason ?? "engine is not authenticated"), snapshot));
    }

    const created = await api(base, "POST", "/api/bots", { name: `Checkpoint ${ENGINE_LABEL[engine]} r${round}` });
    const bot = created.bot;
    const threadId: string = bot.threadId;
    await api(base, "PATCH", `/api/bots/${bot.id}`, { approvalMode: "full", applyToAllThreads: true });
    const model = instance.models?.default ?? instance.models?.options?.[0]?.id;
    if (model) await api(base, "PATCH", `/api/bots/${bot.id}/model`, { instanceId: INSTANCE_ID[engine], model });

    stream = await openTimedStream(`${base}/api/events`);
    await stream.until((frame) => frame.kind === "hello", 1500).catch(() => undefined);
    const sendAt = Date.now();
    try {
      await api(base, "POST", `/api/bots/${bot.id}/messages`, { text: PROMPT });
    } catch (error) {
      const record = failureRoundFromError(engine, round, error, roundStartedAt, log());
      return result({ ...record, wallTimeMs: Date.now() - sendAt, coldStartMs });
    }

    let timedOut = false;
    let endedAt = sendAt;
    try {
      const completed = await stream.until(
        (frame) => frame.kind === "runtime" && frame.event?.threadId === threadId && frame.event?.type === "turn.completed",
        timeoutMs,
      );
      endedAt = completed.receivedAt;
    } catch {
      timedOut = true;
      endedAt = Date.now();
    }

    for (let attempt = 0; attempt < 80; attempt++) {
      try {
        const state = await api(base, "GET", "/api/bots?messages=0");
        const now = (state.bots ?? []).find((entry: any) => entry.id === bot.id);
        if (!now?.busy) break;
      } catch { /* keep polling */ }
      await sleep(150);
    }
    let persistedMessages: any[] = [];
    try {
      const body = await api(base, "GET", `/api/threads/${threadId}/messages?limit=100`);
      persistedMessages = body.messages ?? [];
    } catch { /* treat as missing */ }
    const botReply = [...persistedMessages].reverse().find((entry) =>
      entry.role === "bot" && entry.kind === "text"
      && typeof entry.text === "string" && entry.text.trim().length > 0
      && (typeof entry.at !== "number" || entry.at >= sendAt));
    const persistedReplyAt = typeof botReply?.at === "number" ? botReply.at : null;
    const persistedReplyText = typeof botReply?.text === "string" ? botReply.text : null;

    let resultFileContent: string | null = null;
    let resultFileMtimeMs: number | null = null;
    let resultBytes: number | null = null;
    if (existsSync(resultFile)) {
      const stat = statSync(resultFile);
      resultBytes = stat.size;
      resultFileMtimeMs = Math.floor(stat.mtimeMs);
      try { resultFileContent = readFileSync(resultFile, "utf8"); } catch { resultFileContent = null; }
    }

    const relevant = stream.frames.filter((entry) => {
      if (entry.receivedAt < sendAt - 50) return false;
      if (entry.frame?.kind === "runtime") return entry.frame.event?.threadId === threadId;
      if (entry.frame?.kind === "message") return entry.frame.threadId === threadId;
      return false;
    });
    const recorded: RecordedTurnEvent[] = relevant.map((entry) => {
      if (entry.frame.kind === "runtime") {
        const event = entry.frame.event;
        return {
          kind: "runtime",
          receivedAt: entry.receivedAt,
          event: {
            receivedAt: entry.receivedAt,
            type: event.type,
            ...(event.itemType ? { itemType: event.itemType } : {}),
            ...(event.ok !== undefined ? { ok: event.ok } : {}),
            ...(event.delta !== undefined ? { delta: event.delta } : {}),
            ...(event.streamKind !== undefined ? { streamKind: event.streamKind } : {}),
            ...(event.message !== undefined ? { message: event.message } : {}),
            ...(event.stopReason !== undefined ? { stopReason: event.stopReason } : {}),
            ...(event.setup !== undefined ? { setup: event.setup } : {}),
          },
        };
      }
      const message = entry.frame.message;
      return {
        kind: "message",
        receivedAt: entry.receivedAt,
        message: {
          receivedAt: entry.receivedAt,
          ...(message.role !== undefined ? { role: message.role } : {}),
          ...(message.kind !== undefined ? { kind: message.kind } : {}),
          ...(message.text !== undefined ? { text: message.text } : {}),
          ...(message.at !== undefined ? { at: message.at } : {}),
        },
      };
    });
    const evaluation = evaluateEngineRound({
      sendAt,
      events: recorded,
      persistedReplyAt,
      persistedReplyText,
      resultFileMtimeMs,
      resultFileContent,
      expectedReply: EXPECTED_REPLY,
      expectedFileContent: EXPECTED_FILE_CONTENT,
      timedOut,
      endedAt,
      transportError: null,
    });
    const runtimeEvents = relevant.filter((entry) => entry.frame?.kind === "runtime").map((entry) => entry.frame.event);
    const sessionEvent = runtimeEvents.find((event) => event?.type === "session.started");
    const noticeEvent = runtimeEvents.find((event) => event?.type === "runtime.notice");
    const lastRaw = [...relevant].reverse().find((entry) => entry.frame?.kind === "runtime") ?? relevant[relevant.length - 1] ?? null;
    const turnCompleted = runtimeEvents.find((event) => event?.type === "turn.completed");
    const record: RoundRecord = {
      engine,
      round,
      status: evaluation.pass ? "pass" : "fail",
      wallTimeMs: evaluation.wallTimeMs,
      coldStartMs,
      checkpoints: evaluation.checkpoints,
      failure: evaluation.failure,
      lastEvent: lastRaw
        ? {
            kind: lastRaw.frame?.kind ?? "unknown",
            receivedAt: lastRaw.receivedAt,
            frame: lastRaw.frame?.kind === "runtime"
              ? { ...lastRaw.frame, event: { ...lastRaw.frame.event, ...(lastRaw.frame.event?.message ? { message: truncate(redact(String(lastRaw.frame.event.message)), 500) } : {}) } }
              : lastRaw.frame,
          }
        : null,
      timeline: relevant.map(frameSummary),
      turn: {
        ...(model ? { requestedModel: model } : {}),
        ...(sessionEvent?.model !== undefined ? { usedModel: sessionEvent.model } : {}),
        ...(noticeEvent?.message ? { fallbackNotice: truncate(redact(String(noticeEvent.message)), 300) } : {}),
        ...(sessionEvent?.sessionId !== undefined ? { sessionId: sessionEvent.sessionId } : {}),
        ...(botReply?.id ? { messageId: botReply.id } : {}),
        ...(persistedReplyText !== null ? { replyMatchedToken: persistedReplyText.includes(EXPECTED_REPLY) } : {}),
      },
      file: { present: existsSync(resultFile), content: resultFileContent, bytes: resultBytes },
      message: {
        persisted: persistedReplyAt !== null && (persistedReplyText?.trim().length ?? 0) > 0,
        text: persistedReplyText,
        at: persistedReplyAt,
        ...(botReply?.turnSucceeded !== undefined ? { turnSucceeded: botReply.turnSucceeded } : {}),
      },
      rerunCommand: rerunCommand(engine),
    };
    if (!evaluation.pass) {
      record.lastEvent = {
        ...(record.lastEvent ?? { kind: "unknown", receivedAt: endedAt }),
        frame: {
          ...(record.lastEvent?.frame && typeof record.lastEvent.frame === "object" ? record.lastEvent.frame as object : {}),
          ...(turnCompleted ? { turnCompleted: { ok: turnCompleted.ok, stopReason: turnCompleted.stopReason } } : {}),
        },
      };
    }
    return result(record);
  } catch (error) {
    const record = failureRoundFromError(engine, round, error, roundStartedAt, log());
    return result({ ...record, coldStartMs: null });
  } finally {
    stream?.close();
    await stopServer(child);
    if (KEEP_TEMP) console.error(`kept temp dir: ${root}`);
    else {
      try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}

function summarizeRuns(runs: EngineRunSummary[]): void {
  for (const run of runs) {
    if (run.status === "blocked") {
      console.log(`${run.label}: BLOCKED — ${run.blocker?.code}: ${run.blocker?.message}`);
      continue;
    }
    const parts = CHECKPOINT_IDS.map((id) => {
      const entry = run.checkpoints[id]!;
      return `${CHECKPOINT_LABELS[id]} ${entry.pass}/${run.attemptedRounds}${entry.medianMs === null ? "" : ` (median ${entry.medianMs}ms, max ${entry.maxMs}ms)`}`;
    });
    console.log(`${run.label}: ${run.status.toUpperCase()} — ${run.passedRounds}/${run.requiredRounds} required rounds; ${parts.join("; ")}`);
  }
}

async function main(): Promise<void> {
  const runs: EngineRunSummary[] = [];
  for (const engine of selectedEngines) {
    const requiredRounds = roundsArg ?? (engine === "deepseek" ? 10 : 1);
    console.error(`[193] ${ENGINE_LABEL[engine]}: ${requiredRounds} round(s)`);
    const records: RoundRecord[] = [];
    for (let round = 1; round <= requiredRounds; round++) {
      const record = await runRound(engine, round);
      records.push(record);
      console.error(`[193] ${ENGINE_LABEL[engine]} r${round}: ${record.status}${record.wallTimeMs === null ? "" : ` ${record.wallTimeMs}ms`}${record.failure ? ` (${record.failure.checkpoint}: ${record.failure.errorCode})` : ""}`);
      if (record.status === "blocked") break;
    }
    const blocked = records.find((record) => record.status === "blocked");
    const passedRounds = records.filter((record) => record.status === "pass").length;
    const attemptedRounds = records.filter((record) => record.status !== "blocked").length;
    const status: EngineRunSummary["status"] = blocked
      ? "blocked"
      : passedRounds >= requiredRounds ? "pass" : "fail";
    const checkpointSummary: EngineRunSummary["checkpoints"] = {};
    for (const id of CHECKPOINT_IDS) {
      const verdicts = records.flatMap((record) => record.checkpoints.filter((checkpoint) => checkpoint.id === id));
      const passed = verdicts.filter((verdict) => verdict.pass).length;
      const times = verdicts.flatMap((verdict) => verdict.pass && verdict.msFromSend !== null ? [verdict.msFromSend] : []);
      const sorted = [...times].sort((a, b) => a - b);
      checkpointSummary[id] = {
        pass: passed,
        fail: verdicts.length - passed,
        medianMs: sorted.length ? (sorted.length % 2 ? sorted[Math.floor(sorted.length / 2)]! : Math.round((sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2)) : null,
        maxMs: sorted.length ? Math.max(...sorted) : null,
      };
    }
    const summary = {
      engine,
      label: ENGINE_LABEL[engine],
      instanceId: INSTANCE_ID[engine],
      requiredRounds,
      attemptedRounds,
      passedRounds,
      status,
      blocker: blocked?.blocker ?? null,
      checkpoints: checkpointSummary,
      rounds: records,
      rerunCommand: rerunCommand(engine),
    };
    runs.push(summary);
  }
  const environment = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    date: new Date().toISOString(),
    baseline: process.env.OMB_193_BASELINE ?? null,
    dshHomeSource: REAL_DSH_HOME.replace(homedir(), "~"),
    openaiUrl: OPENAI_URL,
    openaiModel: OPENAI_MODEL,
  };
  const report = { ticket: "193", environment, engines: runs };
  const json = redact(JSON.stringify(report, null, 2));
  if (OUT_PATH) {
    mkdirSync(dirname(OUT_PATH), { recursive: true });
    writeFileSync(OUT_PATH, `${json}\n`);
  }
  summarizeRuns(runs);
  const failed = runs.some((run) => run.status === "fail");
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(redact(error instanceof Error ? error.stack ?? error.message : String(error)));
  process.exitCode = 1;
});
