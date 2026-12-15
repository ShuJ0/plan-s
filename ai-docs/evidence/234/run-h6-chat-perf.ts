// H6 #234 real DeepSeek chat turn latency probe on one isolated Hindsight 1.3.2 stack:
// 200 paired/interleaved turns baseline (no Hindsight) vs healthy Hindsight (live helper) + 3 dead-helper turns.
// Same machine/fixture/model/message; async chat retain is drained after each healthy turn so it cannot bleed into
// the opposite mode's measurement; all rounds including the first cold round stay in the stats.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const outPath = process.argv[2] && !process.argv[2]!.startsWith("--") ? resolve(process.argv[2]!) : join(HERE, "raw", "chat-perf.json");
const argValue = (name: string, fallback: number): number => { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback; };
const ROUNDS_MAIN = argValue("rounds", 200);
const ROUNDS_DEAD = argValue("dead-rounds", 3);
const MARK = "（合成测试 #234）";
const MESSAGE = "请只回复 OK 两个字";
const dshCli = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
const secrets = new Set<string>();
const addSecret = (value: string | undefined | null) => { if (value && value.trim()) secrets.add(value.trim()); };
const sanitize = (text: string) => { let out = text; for (const secret of secrets) out = out.split(secret).join("[redacted]"); return out; };
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 500): Promise<T> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try { const value = await fn(); if (value) return value as T; } catch (error) { lastError = error; }
    await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error(`timeout waiting for ${label}${lastError ? `: ${lastError instanceof Error ? lastError.message : String(lastError)}` : ""}`);
}
const roundMs = (v: number) => Math.round(v * 100) / 100;
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
interface Stats { samples: number; nulls: number; p50Ms: number | null; p95Ms: number | null; p99Ms: number | null; maxMs: number | null; meanMs: number | null }
function summarize(values: Array<number | null>): Stats {
  const good = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!good.length) return { samples: 0, nulls: values.length, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null, meanMs: null };
  return {
    samples: good.length, nulls: values.length - good.length,
    p50Ms: roundMs(percentile(good, 0.5)), p95Ms: roundMs(percentile(good, 0.95)), p99Ms: roundMs(percentile(good, 0.99)),
    maxMs: roundMs(good[good.length - 1]!), meanMs: roundMs(good.reduce((a, b) => a + b, 0) / good.length),
  };
}

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes);
if (grant) addSecret(grant);
for (const homePath of grantHomes) {
  try { for (const match of readFileSync(join(homePath, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(match[1]); } catch {}
}

const root = mkdtempSync(join(tmpdir(), "omb-234-chat-"));
const hPort = await freePort();
const pgPort = await freePort();
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const siblingPython = join(dirname(bin), "python");
let pg0Bin = process.env.PG0_BIN;
if (!pg0Bin && existsSync(siblingPython)) {
  try { pg0Bin = execFileSync(siblingPython, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8" }).trim(); } catch {}
}
if (!pg0Bin) pg0Bin = "pg0";
const hHome = join(root, "hhome");
mkdirSync(hHome, { recursive: true });
execFileSync(pg0Bin, ["start", "--name", "h6234chat", "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight"], { env: { ...process.env, HOME: hHome }, encoding: "utf8", timeout: 120_000 });
const gateway = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} });
addSecret(gateway.token);
const token = "h6-chat-local-token";
addSecret(token);
const baseUrl = `http://127.0.0.1:${hPort}`;
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(root, "hf");
mkdirSync(hfHome, { recursive: true });
const hEnv: Record<string, string | undefined> = {
  ...process.env, HOME: hHome, HF_HOME: hfHome, HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"),
  HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(hPort),
  HINDSIGHT_API_DATABASE_URL: `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`,
  HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: gateway.baseUrl, HINDSIGHT_API_LLM_API_KEY: gateway.token,
  HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "180", HINDSIGHT_API_LLM_MAX_RETRIES: "1",
  HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "local",
  HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true",
  HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
};
const hindsight = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: ["ignore", "ignore", "ignore"] });
let hExited: string | null = null;
hindsight.on("exit", (code, signal) => { hExited = `${code}/${signal}`; });

const result: Record<string, unknown> = {
  ranAt: new Date().toISOString(),
  commit: (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(); } catch { return "unknown"; } })(),
  mock: false,
  engine: "DeepSeek Harness dsh via Workbench deepseekAgent ACP driver (real DeepSeek model call)",
  model: "deepseek-account/deepseek-flash",
  message: MESSAGE,
  isolation: "temporary HOME/DSH_HOME/OMB_DATA_DIR + isolated Hindsight/pg0; real credentials copied in, never printed; cleaned after",
  rounds: { baseline: ROUNDS_MAIN, healthy: ROUNDS_MAIN, dead: ROUNDS_DEAD },
  method: "interleaved baseline/healthy turns on two isolated Workbench servers sharing one Hindsight stack; order alternates each round; after each healthy turn its async chat retain and Hindsight background consolidation are drained before the next turn so both modes measure one turn from an idle stack; all rounds including first cold round stay in stats",
  modes: [] as unknown[],
  error: null as string | null,
};

interface WorkbenchServer {
  mode: string;
  url: string;
  bot: { id: string; threadId: string };
  api(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  logText(): string;
  close(): Promise<void>;
}
const liveServers: WorkbenchServer[] = [];

async function launchServer(mode: string, hindsightEnv: Record<string, string>): Promise<WorkbenchServer> {
  const modeRoot = join(root, `mode-${mode}`);
  const tempHome = join(modeRoot, "home");
  const tempDataDir = join(modeRoot, "data");
  const temp = join(modeRoot, "tmp");
  mkdirSync(join(tempHome, ".dsh", "profiles"), { recursive: true });
  mkdirSync(temp, { recursive: true });
  mkdirSync(tempDataDir, { recursive: true });
  copyFileSync(join(realDshHome, ".credentials.yaml"), join(tempHome, ".dsh", ".credentials.yaml"));
  cpSync(join(realDshHome, "profiles", "acp"), join(tempHome, ".dsh", "profiles", "acp"), { recursive: true });
  writeFileSync(join(tempDataDir, "config.json"), JSON.stringify({
    features: { smartSetupChoices: false },
    instances: { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: dshCli } } },
  }, null, 2));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env: Record<string, string | undefined> = {
    HOME: tempHome, DSH_HOME: join(tempHome, ".dsh"), OMB_DATA_DIR: tempDataDir, OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1),
    OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1", TMPDIR: temp, TMP: temp, TEMP: temp,
    PATH: process.env.PATH, LANG: process.env.LANG || "en_US.UTF-8", LC_ALL: process.env.LC_ALL || "en_US.UTF-8", TZ: process.env.TZ || "Asia/Shanghai",
    ...hindsightEnv,
  };
  const logPath = join(modeRoot, "server.log");
  const logFd = openSync(logPath, "a", 0o600);
  const child = spawn(process.execPath, ["--experimental-strip-types", "server/index.ts"], { cwd: WORKBENCH, env, stdio: ["ignore", logFd, logFd] });
  closeSync(logFd);
  const logText = () => { try { return readFileSync(logPath, "utf8"); } catch { return ""; } };
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), origin: url }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: response.status, body: json as Record<string, unknown> };
  };
  try {
    await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`${mode} server exited ${child.exitCode}: ${logText().slice(-2000)}`); })() : (await api("GET", "/api/health")).status === 200, 40_000, `${mode} health`, 200);
    await waitFor(async () => Number(((await api("GET", "/api/health/engines")).body as { engines?: number }).engines ?? 0) >= 1, 60_000, `${mode} engines`, 300);
    const bots = (await api("GET", "/api/bots")).body.bots as Array<{ id: string; threadId: string }>;
    const bot = bots[0]!;
    const patched = await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: "deepseek", model: "deepseek-account/deepseek-flash" } });
    if (patched.status !== 200) throw new Error(`patch model failed: ${patched.status} ${JSON.stringify(patched.body)}`);
    const server: WorkbenchServer = { mode, url, bot, api, logText, async close() { child.kill("SIGTERM"); await new Promise((done) => setTimeout(done, 1200)); try { child.kill("SIGKILL"); } catch {} } };
    liveServers.push(server);
    return server;
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

async function rawHealthOp(bank: string, opId?: string | null): Promise<void> {
  if (!opId) return;
  await waitFor(async () => {
    const r = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/operations/${encodeURIComponent(opId)}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) return false;
    const data = await r.json() as { status?: string };
    if (data.status === "completed") return true;
    if (data.status === "failed" || data.status === "cancelled") throw new Error(`page op ${data.status}`);
    return false;
  }, 120_000, "healthy seed page op", 500);
}
async function seedHealthy(botId: string): Promise<void> {
  const client = createHindsightClient({ baseUrl, token, timeoutMs: 30_000 });
  const bank = `mem-${botId}`;
  for (const target of [bank, "user-owner"]) {
    await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(target)}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记合成测试中确认的事实。", observations_mission: "只记合成测试中确认的事实。", reflect_mission: "只依据记忆回答。" }) });
  }
  await client.retain(bank, { items: [{ content: `${MARK}我最喜欢喝的茶是乌龙茶。`, document_id: "perf:tea", tags: ["scope:bot"], observation_scopes: [["scope:bot"]], metadata: { source: "h6-chat-perf" }, timestamp: new Date().toISOString() }] });
  await client.retain("user-owner", { items: [{ content: `${MARK}关于我：偏好简洁回答，先给结论。`, document_id: "about-me", tags: ["scope:user"], observation_scopes: [["scope:user"]], metadata: { kind: "profile-document", source: "h6-chat-perf" }, update_mode: "replace" }] });
  await waitFor(async () => { try { const doc = await client.getDocument("user-owner", "about-me"); return doc.original_text?.includes("偏好简洁回答") ? doc : null; } catch { return null; } }, 30_000, "healthy seed about-me");
  await waitFor(async () => { const listed = await client.listMemories(bank, { documentId: "perf:tea", limit: 10 }); return listed.items.length ? listed : null; }, 60_000, "healthy seed bot fact");
  const pageSubmit = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/pages`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "Core memory", source_query: "Summarize the durable facts, preferences and decisions that matter for future work in at most 6 short bullet points (under 500 characters total). No preamble, no table, no secrets.", tags: ["scope:bot"], max_tokens: 2000 }),
  });
  const pageBody = await pageSubmit.json() as { page_id?: string; mental_model_id?: string; operation_id?: string };
  await rawHealthOp(bank, pageBody.operation_id);
  if (pageBody.mental_model_id) {
    const refresh = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/mental-models/${encodeURIComponent(pageBody.mental_model_id)}/refresh`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ mode: "full" }) });
    const refreshBody = await refresh.json() as { operation_id?: string };
    await rawHealthOp(bank, refreshBody.operation_id);
  }
}

interface TurnSample { run: number; wallMs: number | null; promptToFirstUpdateMs: number | null; totalMs: number | null; replyText: string; replyOk: boolean; error?: string }
const idleByServer = new Map<WorkbenchServer, { replyOkCount: number; errors: string[]; firstRunMemoryLogs: string[]; runs: TurnSample[] }>();

async function oneTurn(server: WorkbenchServer, i: number): Promise<TurnSample> {
  const beforeLogLength = server.logText().length;
  const before = (await server.api("GET", `/api/threads/${server.bot.threadId}/messages?limit=100`)).body.messages as Array<{ id?: string; role: string; kind: string }>;
  const priorBotIds = new Set(before.filter((m) => m.role === "bot" && m.kind === "text").map((m) => String(m.id ?? "")));
  const started = Date.now();
  try {
    const sent = await server.api("POST", `/api/bots/${server.bot.id}/messages`, { text: MESSAGE });
    if (sent.status !== 202) throw new Error(`send failed: ${sent.status} ${JSON.stringify(sent.body)}`);
    const messages = await waitFor(async () => {
      const all = (await server.api("GET", `/api/threads/${server.bot.threadId}/messages?limit=100`)).body.messages as Array<{ id?: string; role: string; kind: string; text?: string }>;
      return all.some((m) => m.role === "bot" && m.kind === "text" && !priorBotIds.has(String(m.id ?? ""))) ? all : null;
    }, 180_000, `${server.mode} reply ${i}`, 100);
    const wallMs = Date.now() - started;
    const reply = messages.filter((m) => m.role === "bot" && m.kind === "text" && !priorBotIds.has(String(m.id ?? ""))).at(-1) ?? messages.filter((m) => m.role === "bot" && m.kind === "text").at(-1);
    const perfLines = server.logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[perf] engine turn"));
    const parsePerf = (key: string) => { const line = perfLines.at(-1) ?? ""; const match = new RegExp(`${key}\\s+(\\d+)\\s+ms`).exec(line); return match ? Number(match[1]) : null; };
    if (i === 1) {
      const state = idleByServer.get(server)!;
      state.firstRunMemoryLogs = server.logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[memory]")).map(sanitize).slice(0, 8);
    }
    return { run: i, wallMs, promptToFirstUpdateMs: parsePerf("prompt to first update"), totalMs: parsePerf("total"), replyText: reply?.text ?? "", replyOk: reply?.text === "OK" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { run: i, wallMs: null, promptToFirstUpdateMs: null, totalMs: null, replyText: "", replyOk: false, error: message };
  }
}


async function waitHindsightIdle(server: WorkbenchServer, timeoutMs = 20_000): Promise<boolean> {
  const banks = [`mem-${server.bot.id}`, "user-owner"];
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    let idle = true;
    for (const bank of banks) {
      try {
        const r = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/stats?refresh=true`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
        if (!r.ok) { idle = false; continue; }
        const data = await r.json() as { pending_operations?: number; pending_consolidation?: number };
        if (Number(data.pending_operations ?? 0) > 0 || Number(data.pending_consolidation ?? 0) > 0) idle = false;
      } catch { idle = false; }
    }
    if (idle) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

async function drainHealthyRetain(server: WorkbenchServer, fromLength: number, timeoutMs = 20_000): Promise<boolean> {
  try {
    await waitFor(() => {
      const lines = server.logText().slice(fromLength).split("\n");
      return lines.some((line) => line.includes("op=chat_retain") && /decision=(ok|error|skipped|timeout)/.test(line));
    }, timeoutMs, "healthy chat retain drain", 50);
    return true;
  } catch {
    return false;
  }
}

try {
  await waitFor(async () => {
    if (hExited) throw new Error(`hindsight exited ${hExited}`);
    try { const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return response.status === 200 ? true : null; } catch { return null; }
  }, 900_000, "Hindsight health", 1000);
  const baseline = await launchServer("baseline", {});
  const healthy = await launchServer("healthy", { OMB_HINDSIGHT_URL: baseUrl, OMB_HINDSIGHT_TOKEN: token });
  await seedHealthy(healthy.bot.id);
  idleByServer.set(baseline, { replyOkCount: 0, errors: [], firstRunMemoryLogs: [], runs: [] });
  idleByServer.set(healthy, { replyOkCount: 0, errors: [], firstRunMemoryLogs: [], runs: [] });
  const drainFailures: number[] = [];
  const idleWaitFailures: number[] = [];
  const baselineState = () => idleByServer.get(baseline)!;
  const healthyState = () => idleByServer.get(healthy)!;
  for (let i = 1; i <= ROUNDS_MAIN; i += 1) {
    if (i % 2 === 1) {
      baselineState().runs.push(await oneTurn(baseline, i));
      const healthyLogStart = healthy.logText().length;
      const hs = await oneTurn(healthy, i);
      healthyState().runs.push(hs);
      if (!(await drainHealthyRetain(healthy, healthyLogStart))) drainFailures.push(i);
      if (!(await waitHindsightIdle(healthy))) idleWaitFailures.push(i);
    } else {
      const healthyLogStart = healthy.logText().length;
      const hs = await oneTurn(healthy, i);
      healthyState().runs.push(hs);
      if (!(await drainHealthyRetain(healthy, healthyLogStart))) drainFailures.push(i);
      if (!(await waitHindsightIdle(healthy))) idleWaitFailures.push(i);
      baselineState().runs.push(await oneTurn(baseline, i));
    }
  }
  await baseline.close();
  await healthy.close();
  // Remove closed servers so finally does not close them again.
  liveServers.splice(0, liveServers.length);

  const deadPort = await freePort();
  const dead = await launchServer("dead", { OMB_HINDSIGHT_URL: `http://127.0.0.1:${deadPort}`, OMB_HINDSIGHT_TOKEN: "dead-probe-token" });
  idleByServer.set(dead, { replyOkCount: 0, errors: [], firstRunMemoryLogs: [], runs: [] });
  for (let i = 1; i <= ROUNDS_DEAD; i += 1) idleByServer.get(dead)!.runs.push(await oneTurn(dead, i));
  await dead.close();
  liveServers.splice(0, liveServers.length);

  const buildMode = (mode: WorkbenchServer, state: { runs: TurnSample[]; firstRunMemoryLogs: string[] }) => {
    const runs = state.runs;
    const errors = runs.map((r) => r.error).filter((e): e is string => Boolean(e));
    const replyOkCount = runs.filter((r) => r.replyOk).length;
    const stats = {
      promptToFirstUpdateMs: summarize(runs.map((r) => r.promptToFirstUpdateMs)),
      totalMs: summarize(runs.map((r) => r.totalMs)),
      wallMs: summarize(runs.map((r) => r.wallMs)),
    };
    return { mode: mode.mode, rounds: runs.length, samples: runs.length, replyOkCount, errors, stats, firstRun: runs[0] ?? null, firstRunMemoryLogs: state.firstRunMemoryLogs, runs };
  };
  const baseMode = buildMode(baseline, baselineState());
  const healthyMode = buildMode(healthy, healthyState());
  const deadMode = buildMode(dead, idleByServer.get(dead)!);
  (result.modes as unknown[]).push(baseMode, healthyMode, deadMode);
  const gateFor = (key: "promptToFirstUpdateMs" | "totalMs" | "wallMs") => {
    const baselineP95 = baseMode.stats[key].p95Ms!;
    const healthyP95 = healthyMode.stats[key].p95Ms!;
    const absDeltaMs = roundMs(healthyP95 - baselineP95);
    const pctDelta = roundMs(((healthyP95 - baselineP95) / baselineP95) * 100);
    return { metric: key, baselineP95Ms: baselineP95, healthyP95Ms: healthyP95, absDeltaMs, pctDelta, pass: pctDelta <= 10 && absDeltaMs <= 150 };
  };
  result.performanceGate = {
    rule: "200 paired interleaved rounds per mode, same machine/fixture/model/message; async chat retain drained after each healthy turn; all rounds including first cold round included in stats; p95 degradation must be <=10% and <=150ms absolute",
    firstToken: gateFor("promptToFirstUpdateMs"),
    total: gateFor("totalMs"),
    wall: gateFor("wallMs"),
    drainFailureCount: drainFailures.length,
    hindsightIdleWaitFailureCount: idleWaitFailures.length,
    deadHelperOk: deadMode.runs.length >= 3 && deadMode.runs.every((run) => run.replyOk),
    healthyErrorFree: healthyMode.errors.length === 0 && healthyMode.replyOkCount === ROUNDS_MAIN,
    baselineErrorFree: baseMode.errors.length === 0 && baseMode.replyOkCount === ROUNDS_MAIN,
  };
} catch (error) {
  result.error = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  process.exitCode = 1;
} finally {
  for (const server of liveServers.reverse()) { try { await server.close(); } catch {} }
  hindsight.kill("SIGTERM");
  await new Promise((done) => setTimeout(done, 1500));
  if (hindsight.exitCode === null) hindsight.kill("SIGKILL");
  await gateway.close();
  try {
    const install = join(hHome, ".pg0", "installation");
    if (existsSync(install)) {
      const version = readdirSync(install)[0];
      if (version) execFileSync(join(install, version, "bin", "pg_ctl"), ["-D", join(hHome, ".pg0", "instances", "h6234chat", "data"), "-m", "immediate", "stop"], { stdio: "ignore" });
    }
  } catch {}
  const text = sanitize(JSON.stringify(result, null, 2)) + "\n";
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, text, { mode: 0o600 });
  rmSync(root, { recursive: true, force: true });
  console.log(sanitize(JSON.stringify({ error: result.error, rounds: result.rounds, method: result.method, performanceGate: result.performanceGate, modes: (result.modes as Array<Record<string, unknown>>).map((m) => ({ mode: m.mode, rounds: m.rounds, samples: m.samples, replyOkCount: m.replyOkCount, errors: m.errors, stats: m.stats, firstRun: m.firstRun })) }, null, 2)).slice(0, 12000));
  if (result.error) console.error(result.error);
}
