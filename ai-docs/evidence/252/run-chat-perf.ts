// #252 H9 red-line probe on the same machine, real data copy, real DeepSeek dsh and real Hindsight:
// old tag memory-v0-file-engine packaged app baseline vs fixed new-main packaged app healthy, paired interleaved;
// dead / hanging helper and gateway-off / hanging gateway modes; first frame (prompt -> first update), engine
// total, client wall, reply success, errors and explicit tool probes.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { dryRunMigration } from "../../../workbench/server/memory/migration/plan.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const realCopy = resolve(argValue("real-copy", "/tmp/omb-237-final-copy"));
const outPath = resolve(argValue("out", join(HERE, "raw", "final-chat-perf.json")));
const ROUNDS_MAIN = Number(argValue("rounds", "200"));
const ROUNDS_DEAD_HELPER = Number(argValue("dead-helper-rounds", "50"));
const ROUNDS_HANG_HELPER = Number(argValue("hang-helper-rounds", "50"));
const ROUNDS_DEAD_GATEWAY = Number(argValue("gateway-off-rounds", "50"));
const ROUNDS_HANG_GATEWAY = Number(argValue("hang-gateway-rounds", "50"));
const OLD_SERVER_ENTRY = resolve(argValue("old-server-entry", ""));
const NEW_SERVER_ENTRY = resolve(argValue("new-server-entry", ""));
const RUNTIME_BIN = resolve(argValue("runtime-bin", process.execPath));
const OLD_RUNTIME_BIN = resolve(argValue("old-runtime-bin", RUNTIME_BIN));
const RUNTIME_IS_ELECTRON = /Workbench\.app\/Contents\/MacOS\/Workbench$/.test(RUNTIME_BIN) || argValue("electron-run-as-node", "") === "1";
if (!existsSync(OLD_SERVER_ENTRY) || !existsSync(NEW_SERVER_ENTRY)) throw new Error("missing --old-server-entry / --new-server-entry packaged server bundles");
if (!existsSync(RUNTIME_BIN)) throw new Error(`missing runtime binary: ${RUNTIME_BIN}`);
const MESSAGE = "请只回复 OK 两个字";
const dshCli = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
const secrets = new Set<string>();
const addSecret = (value: string | undefined | null) => { if (value && value.trim()) secrets.add(value.trim()); };
const sanitize = (text: string) => { let out = text; for (const secret of secrets) out = out.split(secret).join("[redacted]"); out = out.replace(/\/Users\/shu\/\.workbench\/workspaces\/[0-9a-f-]+/g, "[workspace-id]"); return out; };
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
function argValue(name: string, fallback: string): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { const a = server.address(); const port = typeof a === "object" && a ? a.port : 0; server.close(() => resolvePort(port)); });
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

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes);
if (grant) addSecret(grant);
for (const homePath of grantHomes) {
  try { for (const m of readFileSync(join(homePath, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(m[1]); } catch {}
}
const root = mkdtempSync(join(tmpdir(), "omb-237-chat-"));
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(root, "hf");
mkdirSync(hfHome, { recursive: true });
const siblingPython = join(dirname(bin), "python");
let pg0Bin = process.env.PG0_BIN;
if (!pg0Bin && existsSync(siblingPython)) {
  try { pg0Bin = execFileSync(siblingPython, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8" }).trim(); } catch {}
}
if (!pg0Bin) pg0Bin = "pg0";

const result: Record<string, unknown> = {
  ranAt: new Date().toISOString(), mock: false,
  commit: (() => { try { return execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return "unknown"; } })(),
  engine: "DeepSeek Harness dsh via Workbench deepseekAgent ACP driver (real DeepSeek model call)",
  model: "deepseek-account/deepseek-flash", message: MESSAGE,
  data: "real H3 backup copy: old packed app reads a real bot workspace through memory-v0-file-engine; healthy/degraded new packed app imports real bot + user-owner banks into real Hindsight 1.3.2 (ONNX/64 rerank)",
  packagedApp: { oldServerEntry: OLD_SERVER_ENTRY, newServerEntry: NEW_SERVER_ENTRY, oldRuntimeBin: OLD_RUNTIME_BIN, newRuntimeBin: RUNTIME_BIN, electronRunAsNode: RUNTIME_IS_ELECTRON, oldTag: "memory-v0-file-engine" },
  method: "same machine/model/message; baseline(old tag packed app, file engine) vs healthy(fixed new-main packed app + real Hindsight 1.3.2 ONNX/64 max_concurrent=2) paired interleaved order alternates; auto-consolidation disabled on all stacks; drain async chat retain + wait Hindsight pending_operations=0 after healthy turns (pending_consolidation backlog ignored because auto-consolidation is off); all rounds incl cold first round included; dead/hanging helper and gateway-off/hanging gateway measured as separate modes",
  rounds: { baseline: ROUNDS_MAIN, healthy: ROUNDS_MAIN, deadHelper: ROUNDS_DEAD_HELPER, hangHelper: ROUNDS_HANG_HELPER, gatewayOff: ROUNDS_DEAD_GATEWAY, hangGateway: ROUNDS_HANG_GATEWAY },
  modes: [] as unknown[], error: null as string | null,
};

interface HindsightStack {
  baseUrl: string; token: string; port: number; pgPort: number; pgName: string; hHome: string; child: ReturnType<typeof spawn>; gateway: { close(): Promise<void> } | null;
  close(): Promise<void>;
}
async function startHindsightStack(name: string, opts: { llmBaseUrl?: string; llmApiKey?: string; ownGateway?: boolean } = {}): Promise<HindsightStack> {
  const stackRoot = join(root, `stack-${name}`);
  const hHome = join(stackRoot, "home");
  mkdirSync(hHome, { recursive: true });
  const port = await freePort(), pgPort = await freePort();
  const pgName = `h9237_${name}`;
  const hf = process.env.HINDSIGHT_HF_HOME ?? join(stackRoot, "hf");
  mkdirSync(hf, { recursive: true });
  execFileSync(pg0Bin, ["start", "--name", pgName, "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight", "-c", "listen_addresses=127.0.0.1"], { env: { ...process.env, HOME: hHome }, encoding: "utf8", timeout: 120_000 });
  let gateway: HindsightStack["gateway"] = null;
  let llmBaseUrl = opts.llmBaseUrl ?? "";
  let llmApiKey = opts.llmApiKey ?? "not-used";
  if (opts.ownGateway) {
    const gw = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} });
    addSecret(gw.token);
    gateway = gw;
    llmBaseUrl = gw.baseUrl;
    llmApiKey = gw.token;
  }
  const token = `h9-chat-${name}-token-${Math.random().toString(36).slice(2)}`;
  addSecret(token);
  const baseUrl = `http://127.0.0.1:${port}`;
  const hEnv: Record<string, string | undefined> = {
    ...process.env, HOME: hHome, HF_HOME: hf, HF_HUB_DISABLE_XET: "1", HUGGINGFACE_HUB_CACHE: join(hf, "hub"),
    HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(port), HINDSIGHT_API_DATABASE_URL: `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`,
    HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: llmBaseUrl, HINDSIGHT_API_LLM_API_KEY: llmApiKey,
    HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "8", HINDSIGHT_API_LLM_MAX_RETRIES: "0",
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "onnx", HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS: "64", HINDSIGHT_API_RERANKER_ONNX_MAX_CONCURRENT: "2",
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true", HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION: "false",
    HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
  };
  for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) delete hEnv[k];
  hEnv.NO_PROXY = "*";
  hEnv.HF_ENDPOINT = "https://hf-mirror.com";
  const child = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: ["ignore", "ignore", "ignore"] });
  await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`Hindsight stack ${name} exited ${child.exitCode}`);
    try { const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return r.status === 200 ? true : null; } catch { return null; }
  }, 900_000, `Hindsight ${name} health`, 1000);
  return {
    baseUrl, token, port, pgPort, pgName, hHome, child, gateway,
    async close() {
      if (child.exitCode === null) { child.kill("SIGTERM"); for (let i = 0; i < 15 && child.exitCode === null; i += 1) await new Promise((d) => setTimeout(d, 400)); if (child.exitCode === null) child.kill("SIGKILL"); }
      if (gateway) await gateway.close();
      try {
        const install = join(hHome, ".pg0", "installation");
        if (existsSync(install)) {
          const version = readdirSync(install)[0];
          if (version) {
            const dataDir = join(hHome, ".pg0", "instances", pgName, "data");
            if (existsSync(dataDir)) execFileSync(join(install, version, "bin", "pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" });
          }
        }
      } catch {}
    },
  };
}
function startHangServer(name: string): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer((_req, _res) => { /* accept and never respond */ });
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      const port = typeof a === "object" && a ? a.port : 0;
      resolveListen({
        port,
        async close() { try { server.closeAllConnections?.(); } catch {} await new Promise<void>((done) => server.close(() => done())); },
      });
    });
  });
}
async function importRealDataInto(stack: HindsightStack, opts: { botId?: string; userBank?: string } = {}): Promise<{ botId: string; imported: Array<{ bank: string; from: string; docs: number; facts: number; status: string }> }> {
  const dryOut = join(root, "dry-run");
  if (!existsSync(join(dryOut, "manifest.json"))) {
    dryRunMigration({ dataDir: realCopy, outDir: dryOut, label: "h9-chat-real", generatedAt: "2026-12-16T13:30:00.000Z" });
  }
  const migration = dryRunMigration({ dataDir: realCopy, outDir: dryOut, label: "h9-chat-real", generatedAt: "2026-12-16T13:30:00.000Z" }).migration;
  const srcBanks = migration.manifest.banks.filter((b) => b.layer === "bot" || b.bank === "user-owner");
  const chosenBot = srcBanks.find((b) => b.layer === "bot")!;
  const userSrc = migration.manifest.banks.find((b) => b.bank === "user-owner")!;
  const client = createHindsightClient({ baseUrl: stack.baseUrl, token: stack.token, timeoutMs: 90_000 });
  const imported: Array<{ bank: string; from: string; docs: number; facts: number; status: string }> = [];
  const doImport = async (sourceBank: string, targetBank: string, label: "real bot bank" | "real user-owner bank") => {
    await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(targetBank)}`, { method: "PUT", headers: { authorization: `Bearer ${stack.token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记本人确认或自己验证的事实。", observations_mission: "只记本人确认或自己验证的事实。", reflect_mission: "只依据记忆回答。" }) });
    const archive = migration.archives.get(sourceBank)!.bytes;
    const submitted = await client.importTransfer(targetBank, archive, { documentConflict: "skip" });
    const op = await waitFor(async () => {
      const r = await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(targetBank)}/operations/${encodeURIComponent(submitted.operationId)}`, { headers: { authorization: `Bearer ${stack.token}` } });
      if (!r.ok) return null;
      const j = await r.json() as { status?: string };
      return ["completed", "failed", "cancelled"].includes(String(j.status ?? "")) ? j : null;
    }, 240_000, `import ${targetBank}`, 500);
    const meta = ((op as { result_metadata?: Record<string, number> }).result_metadata ?? {}) as Record<string, number>;
    imported.push({ bank: targetBank, from: label, docs: meta.documents_imported ?? 0, facts: meta.facts_imported ?? 0, status: String((op as { status?: string }).status ?? "") });
  };
  const botId = opts.botId ?? "h9-chat-bot";
  await doImport(chosenBot.bank, `mem-${botId}`, "real bot bank");
  await doImport(userSrc.bank, opts.userBank ?? "user-owner", "real user-owner bank");
  return { botId, imported };
}

interface WorkbenchServer { mode: string; url: string; bot: { id: string; threadId: string }; api(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>; logText(): string; close(): Promise<void>; }
const liveServers: WorkbenchServer[] = [];
interface ServerOpts { oldBaseline?: boolean; oldRoot?: string }
async function launchServer(mode: string, hindsightEnv: Record<string, string>, label = mode, opts: ServerOpts = {}): Promise<WorkbenchServer & { dataDir?: string }> {
  const modeRoot = opts.oldRoot ?? join(root, `mode-${label}`);
  const tempHome = join(modeRoot, "home");
  const tempDataDir = join(modeRoot, "data");
  const temp = join(modeRoot, "tmp");
  mkdirSync(join(tempHome, ".dsh", "profiles"), { recursive: true });
  mkdirSync(temp, { recursive: true });
  mkdirSync(tempDataDir, { recursive: true });
  copyFileSync(join(realDshHome, ".credentials.yaml"), join(tempHome, ".dsh", ".credentials.yaml"));
  cpSync(join(realDshHome, "profiles", "acp"), join(tempHome, ".dsh", "profiles", "acp"), { recursive: true });
  if (!existsSync(join(tempDataDir, "config.json"))) writeFileSync(join(tempDataDir, "config.json"), JSON.stringify({ features: { smartSetupChoices: false }, instances: { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: dshCli } } } }, null, 2));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env: Record<string, string | undefined> = {
    HOME: tempHome, DSH_HOME: join(tempHome, ".dsh"), OMB_DATA_DIR: tempDataDir, OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1),
    OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1", TMPDIR: temp, TMP: temp, TEMP: temp,
    PATH: process.env.PATH, LANG: process.env.LANG || "en_US.UTF-8", LC_ALL: process.env.LC_ALL || "en_US.UTF-8", TZ: process.env.TZ || "Asia/Shanghai",
    ...(opts.oldBaseline ? { OMB_HINDSIGHT_HELPER_DISABLE: "1" } : {}),
    ...(RUNTIME_IS_ELECTRON ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    ...hindsightEnv,
  };
  const logPath = join(modeRoot, "server.log");
  const logFd = openSync(logPath, "a", 0o600);
  const entry = opts.oldBaseline ? OLD_SERVER_ENTRY : NEW_SERVER_ENTRY;
  const nodeArgs = RUNTIME_IS_ELECTRON ? [entry] : [entry.endsWith(".ts") ? "--experimental-strip-types" : null, entry].filter((x): x is string => Boolean(x));
  const runtimeBin = opts.oldBaseline ? OLD_RUNTIME_BIN : RUNTIME_BIN;
  const child = spawn(runtimeBin, nodeArgs, { cwd: dirname(entry), env, stdio: ["ignore", logFd, logFd] });
  closeSync(logFd);
  const logText = () => { try { return readFileSync(logPath, "utf8"); } catch { return ""; } };
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(url + path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), origin: url }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let json: unknown; try { json = JSON.parse(text); } catch { json = text; }
    return { status: response.status, body: json as Record<string, unknown> };
  };
  try {
    await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`${label} server exited ${child.exitCode}: ${logText().slice(-1000)}`); })() : (await api("GET", "/api/health")).status === 200, 60_000, `${label} health`, 200);
    await waitFor(async () => Number(((await api("GET", "/api/health/engines")).body as { engines?: number }).engines ?? 0) >= 1, 90_000, `${label} engines`, 300);
    const bots = (await api("GET", "/api/bots")).body.bots as Array<{ id: string; threadId: string }>;
    const bot = bots[0]!;
    const patched = await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: "deepseek", model: "deepseek-account/deepseek-flash" } });
    if (patched.status !== 200) throw new Error(`patch model failed: ${patched.status}`);
    const server: WorkbenchServer & { dataDir?: string } = { mode: label, url, bot, api, logText, dataDir: tempDataDir, async close() { child.kill("SIGTERM"); await new Promise((done) => setTimeout(done, 1200)); try { child.kill("SIGKILL"); } catch {} } };
    liveServers.push(server);
    return server;
  } catch (error) { child.kill("SIGKILL"); throw error; }
}

interface TurnSample { run: number; wallMs: number | null; promptToFirstUpdateMs: number | null; totalMs: number | null; replyText: string; replyOk: boolean; replyReceived?: boolean; error?: string }
const stateByServer = new Map<WorkbenchServer, { runs: TurnSample[]; firstRunMemoryLogs: string[] }>();
async function oneTurn(server: WorkbenchServer, i: number): Promise<TurnSample> {
  const beforeLogLength = server.logText().length;
  const before = (await server.api("GET", `/api/threads/${server.bot.threadId}/messages?limit=1000`)).body.messages as Array<{ id?: string; role: string; kind: string }>;
  const priorBotIds = new Set(before.filter((m) => m.role === "bot" && m.kind === "text").map((m) => String(m.id ?? "")));
  const started = Date.now();
  try {
    const sent = await server.api("POST", `/api/bots/${server.bot.id}/messages`, { text: MESSAGE });
    if (sent.status !== 202) throw new Error(`send failed: ${sent.status}`);
    const messages = await waitFor(async () => {
      const all = (await server.api("GET", `/api/threads/${server.bot.threadId}/messages?limit=1000`)).body.messages as Array<{ id?: string; role: string; kind: string; text?: string }>;
      return all.some((m) => m.role === "bot" && m.kind === "text" && !priorBotIds.has(String(m.id ?? ""))) ? all : null;
    }, 180_000, `${server.mode} reply ${i}`, 100);
    const wallMs = Date.now() - started;
    const reply = messages.filter((m) => m.role === "bot" && m.kind === "text" && !priorBotIds.has(String(m.id ?? ""))).at(-1);
    const perfLines = server.logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[perf] engine turn"));
    const parsePerf = (key: string) => { const line = perfLines.at(-1) ?? ""; const match = new RegExp(`${key}\\s+(\\d+)\\s+ms`).exec(line); return match ? Number(match[1]) : null; };
    if (i === 1) {
      const state = stateByServer.get(server)!;
      state.firstRunMemoryLogs = server.logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[memory]")).map(sanitize).slice(0, 10);
    }
    const replyText = reply?.text ?? "";
  return { run: i, wallMs, promptToFirstUpdateMs: parsePerf("prompt to first update"), totalMs: parsePerf("total"), replyText, replyOk: replyText === "OK", replyReceived: replyText.trim().length > 0 };
  } catch (error) {
    return { run: i, wallMs: null, promptToFirstUpdateMs: null, totalMs: null, replyText: "", replyOk: false, error: sanitize(error instanceof Error ? error.message : String(error)) };
  }
}
async function waitHindsightIdle(stack: HindsightStack, botId: string, timeoutMs = 45_000): Promise<boolean> {
  const banks = [`mem-${botId}`, "user-owner"];
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    let idle = true;
    for (const bank of banks) {
      try {
        const r = await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/stats?refresh=true`, { headers: { authorization: `Bearer ${stack.token}` }, signal: AbortSignal.timeout(5000) });
        if (!r.ok) { idle = false; continue; }
        const data = await r.json() as { pending_operations?: number; pending_consolidation?: number };
        // Auto-consolidation is disabled for this deterministic per-turn probe; imported facts leave
        // pending_consolidation as a static backlog that never drains. Only in-flight operations matter here.
        if (Number(data.pending_operations ?? 0) > 0) idle = false;
      } catch { idle = false; }
    }
    if (idle) return true;
    await new Promise((done) => setTimeout(done, 200));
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
  } catch { return false; }
}
function memoryLogCounts(server: WorkbenchServer): { lines: number; errors: number; timeouts: number; disabled: number; recallInjectOk: number; recallInjectDeduped: number; recallInjectInjected: number; recallInjectSkipped: number } {
  const lines = server.logText().split("\n").filter((line) => line.includes("[memory]"));
  const injectLines = lines.filter((line) => line.includes("op=recall_inject"));
  const sum = (key: string) => injectLines.reduce((total, line) => { const match = new RegExp(`${key}=(\\d+)`).exec(line); return total + (match ? Number(match[1]) : 0); }, 0);
  return {
    lines: lines.length,
    errors: lines.filter((line) => line.includes("decision=error")).length,
    timeouts: lines.filter((line) => line.includes("decision=timeout") || line.includes("decision=partial_timeout")).length,
    disabled: lines.filter((line) => line.includes("reason=disabled")).length,
    recallInjectOk: injectLines.filter((line) => line.includes("decision=ok")).length,
    recallInjectDeduped: injectLines.filter((line) => line.includes("decision=deduped")).length,
    recallInjectInjected: sum("injected"),
    recallInjectSkipped: sum("skipped"),
  };
}
async function probeMemoryTools(baseUrl: string, token: string, timeoutMs: number) {
  const dataDir = mkdtempSync(join(root, "tool-probe-"));
  const runtime = createMemoryRuntime({
    dataDir,
    host: { team: { id: "h9-probe" }, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: "probe-bot", memoryEnabled: true }],
    hindsight: { baseUrl, token, autoRecallTimeoutMs: timeoutMs, requestTimeoutMs: timeoutMs },
    now: () => new Date(),
    log: () => {},
  });
  const ctx = { botId: "probe-bot", threadId: "probe-thread" };
  const results: Record<string, { ok: boolean; ms: number; error: string }> = {};
  const calls: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
    ["remember", () => runtime.remember({ content: "synthetic unavailable probe" }, ctx)],
    ["recall", () => runtime.recall({ query: "synthetic unavailable probe" }, ctx)],
    ["reflect", () => runtime.reflect({ query: "synthetic unavailable probe" }, ctx)],
    ["forget", () => runtime.forget({ about: "synthetic unavailable probe" }, ctx)],
    ["session_search", () => runtime.sessionSearch({ query: "synthetic unavailable probe" }, ctx)],
  ];
  for (const [name, call] of calls) {
    const started = Date.now();
    const value = await call();
    results[name] = { ok: value.ok, ms: Date.now() - started, error: sanitize(value.error ?? "") };
  }
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
  return { timeoutMs, results, allExplicitlyUnavailable: Object.values(results).every((row) => !row.ok && row.error.includes("Hindsight memory is unavailable")) };
}
function buildMode(mode: string, state: { runs: TurnSample[]; firstRunMemoryLogs: string[] }) {
  const runs = state.runs;
  const errors = runs.map((r) => r.error).filter((e): e is string => Boolean(e));
  return {
    mode, rounds: runs.length, samples: runs.length,
    replyOkCount: runs.filter((r) => r.replyOk).length,
    replyReceivedCount: runs.filter((r) => r.replyReceived ?? Boolean(r.replyText.trim())).length,
    replyReceivedRate: runs.length ? runs.filter((r) => r.replyReceived ?? Boolean(r.replyText.trim())).length / runs.length : 0,
    replySuccessRate: runs.length ? runs.filter((r) => r.replyOk).length / runs.length : 0,
    errorRate: runs.length ? errors.length / runs.length : 0,
    errors,
    stats: {
      promptToFirstUpdateMs: summarize(runs.map((r) => r.promptToFirstUpdateMs)),
      totalMs: summarize(runs.map((r) => r.totalMs)),
      wallMs: summarize(runs.map((r) => r.wallMs)),
    },
    firstRun: runs[0] ?? null,
    firstRunMemoryLogs: state.firstRunMemoryLogs,
    runs,
  };
}

function seedOldFileWorkspace(dataDir: string, botId: string): { filesCopied: number; memoryDirFiles: number } {
  const wsRoot = join(realCopy, "workspaces");
  const ids = readdirSync(wsRoot).filter((x) => existsSync(join(wsRoot, x, "MEMORY.md")));
  const countFiles = (id: string) => { let n = 0; const walk = (d: string) => { try { for (const name of readdirSync(d)) { const f = join(d, name); try { if (statSync(f).isDirectory()) walk(f); else n += 1; } catch {} } } catch {} }; walk(join(wsRoot, id, "memory")); return n; };
  ids.sort((a, b) => countFiles(b) - countFiles(a));
  const realWs = ids[0]!;
  const target = join(dataDir, "workspaces", botId);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true, mode: 0o700 });
  cpSync(join(wsRoot, realWs, "MEMORY.md"), join(target, "MEMORY.md"));
  cpSync(join(wsRoot, realWs, "memory"), join(target, "memory"), { recursive: true });
  for (const name of ["profile-learned.json", "memory-journal"]) { try { cpSync(join(realCopy, name), join(dataDir, name), { recursive: true }); } catch {} }
  const memoryDirFiles = countFiles(realWs);
  return { filesCopied: memoryDirFiles + 1, memoryDirFiles };
}

const stacks: HindsightStack[] = [];
try {
  // Healthy Hindsight stack (real DeepSeek gateway) for baseline vs healthy pair + helper-down modes.
  const healthyStack = await startHindsightStack("healthy", { ownGateway: true });
  stacks.push(healthyStack);
  const oldRoot = join(root, "mode-baseline");
  const baselineProbe = await launchServer("baseline", {}, "baseline", { oldBaseline: true, oldRoot });
  const baselineSeed = seedOldFileWorkspace(baselineProbe.dataDir!, baselineProbe.bot.id);
  const baselineThreadId = baselineProbe.bot.threadId;
  await baselineProbe.close(); liveServers.splice(0, liveServers.length);
  const baseline = await launchServer("baseline", {}, "baseline", { oldBaseline: true, oldRoot });
  result.baselineSetup = { oldTag: "memory-v0-file-engine", serverEntryKind: "old tag packaged app Resources/server/index.js", realWorkspaceSeed: baselineSeed, botIdAlias: "old-chat-bot", threadPreserved: Boolean(baselineThreadId) };
  const healthy = await launchServer("healthy", { OMB_HINDSIGHT_URL: healthyStack.baseUrl, OMB_HINDSIGHT_TOKEN: healthyStack.token }, "healthy");
  const realImport = await importRealDataInto(healthyStack, { botId: healthy.bot.id, userBank: "user-owner" });
  // Ensure Core memory page for the healthy bot so memoryPrompt reads the real Core Page + real user docs path.
  const coreRuntime = createMemoryRuntime({
    dataDir: join(root, "core-page-runtime"),
    host: { team: { id: "h9-chat" }, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: healthy.bot.id, memoryEnabled: true }],
    hindsight: { baseUrl: healthyStack.baseUrl, token: healthyStack.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 },
    now: () => new Date(),
    log: () => {},
  });
  let corePageMs: number | null = null;
  try {
    const pageStarted = Date.now();
    const page = await coreRuntime.ensureCorePage(`mem-${healthy.bot.id}`, { refresh: true });
    corePageMs = Date.now() - pageStarted;
    result.corePage = { pageId: page?.pageId ?? null, ms: corePageMs };
  } catch (error) { result.corePageError = sanitize(error instanceof Error ? error.message : String(error)); }
  const initialIdleOk = await waitHindsightIdle(healthyStack, healthy.bot.id, 120_000);
  result.realImport = { ...realImport, initialIdleOk };
  stateByServer.set(baseline, { runs: [], firstRunMemoryLogs: [] });
  stateByServer.set(healthy, { runs: [], firstRunMemoryLogs: [] });
  const drainFailures: number[] = [];
  const idleWaitFailures: number[] = [];
  for (let i = 1; i <= ROUNDS_MAIN; i += 1) {
    if (i % 2 === 1) {
      stateByServer.get(baseline)!.runs.push(await oneTurn(baseline, i));
      const healthyLogStart = healthy.logText().length;
      stateByServer.get(healthy)!.runs.push(await oneTurn(healthy, i));
      if (!(await drainHealthyRetain(healthy, healthyLogStart))) drainFailures.push(i);
      if (!(await waitHindsightIdle(healthyStack, healthy.bot.id, 15_000))) idleWaitFailures.push(i);
    } else {
      const healthyLogStart = healthy.logText().length;
      stateByServer.get(healthy)!.runs.push(await oneTurn(healthy, i));
      if (!(await drainHealthyRetain(healthy, healthyLogStart))) drainFailures.push(i);
      if (!(await waitHindsightIdle(healthyStack, healthy.bot.id, 15_000))) idleWaitFailures.push(i);
      stateByServer.get(baseline)!.runs.push(await oneTurn(baseline, i));
    }
  }
  const healthyMemoryLogs = memoryLogCounts(healthy);
  await baseline.close(); await healthy.close();
  liveServers.splice(0, liveServers.length);

  // Dead helper mode.
  const deadPort = await freePort();
  const deadHelper = await launchServer("dead-helper", { OMB_HINDSIGHT_URL: `http://127.0.0.1:${deadPort}`, OMB_HINDSIGHT_TOKEN: "dead-probe-token" }, "dead-helper");
  stateByServer.set(deadHelper, { runs: [], firstRunMemoryLogs: [] });
  for (let i = 1; i <= ROUNDS_DEAD_HELPER; i += 1) stateByServer.get(deadHelper)!.runs.push(await oneTurn(deadHelper, i));
  const deadHelperMemoryLogs = memoryLogCounts(deadHelper);
  const deadHelperTools = await probeMemoryTools(`http://127.0.0.1:${deadPort}`, "dead-probe-token", 500);
  await deadHelper.close(); liveServers.splice(0, liveServers.length);

  // Hanging helper mode (TCP accept, never respond -> runtime 2.5s timeout).
  const hangHelperServer = await startHangServer("helper");
  const hangHelper = await launchServer("hang-helper", { OMB_HINDSIGHT_URL: `http://127.0.0.1:${hangHelperServer.port}`, OMB_HINDSIGHT_TOKEN: "hang-probe-token" }, "hang-helper");
  stateByServer.set(hangHelper, { runs: [], firstRunMemoryLogs: [] });
  for (let i = 1; i <= ROUNDS_HANG_HELPER; i += 1) stateByServer.get(hangHelper)!.runs.push(await oneTurn(hangHelper, i));
  const hangHelperMemoryLogs = memoryLogCounts(hangHelper);
  const hangHelperTools = await probeMemoryTools(`http://127.0.0.1:${hangHelperServer.port}`, "hang-probe-token", 500);
  await hangHelper.close(); liveServers.splice(0, liveServers.length);
  await hangHelperServer.close();

  // Gateway-off mode: Hindsight healthy for reads, LLM gateway not running (LLM base URL loopback dead port).
  const deadGwPort = await freePort();
  const deadGwStack = await startHindsightStack("dead-gw", { llmBaseUrl: `http://127.0.0.1:${deadGwPort}/v1`, llmApiKey: "dead-gateway-key" });
  stacks.push(deadGwStack);
  const deadGwServer = await launchServer("gateway-off", { OMB_HINDSIGHT_URL: deadGwStack.baseUrl, OMB_HINDSIGHT_TOKEN: deadGwStack.token }, "gateway-off");
  const gatewayOffImport = await importRealDataInto(deadGwStack, { botId: deadGwServer.bot.id, userBank: "user-owner" });
  stateByServer.set(deadGwServer, { runs: [], firstRunMemoryLogs: [] });
  for (let i = 1; i <= ROUNDS_DEAD_GATEWAY; i += 1) stateByServer.get(deadGwServer)!.runs.push(await oneTurn(deadGwServer, i));
  const deadGwMemoryLogs = memoryLogCounts(deadGwServer);
  await deadGwServer.close(); liveServers.splice(0, liveServers.length);
  await deadGwStack.close();

  // Hanging LLM gateway mode: Hindsight reads healthy, LLM calls hang.
  const hangGwServer = await startHangServer("gateway");
  const hangGwStack = await startHindsightStack("hang-gw", { llmBaseUrl: `http://127.0.0.1:${hangGwServer.port}/v1`, llmApiKey: "hang-gateway-key" });
  stacks.push(hangGwStack);
  const hangGwWorkbench = await launchServer("hang-gateway", { OMB_HINDSIGHT_URL: hangGwStack.baseUrl, OMB_HINDSIGHT_TOKEN: hangGwStack.token }, "hang-gateway");
  const hangGwImport = await importRealDataInto(hangGwStack, { botId: hangGwWorkbench.bot.id, userBank: "user-owner" });
  stateByServer.set(hangGwWorkbench, { runs: [], firstRunMemoryLogs: [] });
  for (let i = 1; i <= ROUNDS_HANG_GATEWAY; i += 1) stateByServer.get(hangGwWorkbench)!.runs.push(await oneTurn(hangGwWorkbench, i));
  const hangGwMemoryLogs = memoryLogCounts(hangGwWorkbench);
  await hangGwWorkbench.close(); liveServers.splice(0, liveServers.length);
  await hangGwStack.close();
  await hangGwServer.close();

  const modes = {
    baseline: buildMode("baseline", stateByServer.get(baseline)!),
    healthy: buildMode("healthy", stateByServer.get(healthy)!),
    deadHelper: buildMode("dead-helper", stateByServer.get(deadHelper)!),
    hangHelper: buildMode("hang-helper", stateByServer.get(hangHelper)!),
    gatewayOff: buildMode("gateway-off", stateByServer.get(deadGwServer)!),
    hangGateway: buildMode("hang-gateway", stateByServer.get(hangGwWorkbench)!),
  };
  modes.baseline.memoryLogs = memoryLogCounts(baseline) as never;
  modes.healthy.memoryLogs = healthyMemoryLogs as never;
  modes.deadHelper.memoryLogs = deadHelperMemoryLogs as never;
  modes.hangHelper.memoryLogs = hangHelperMemoryLogs as never;
  modes.gatewayOff.memoryLogs = deadGwMemoryLogs as never;
  modes.hangGateway.memoryLogs = hangGwMemoryLogs as never;
  result.modes = Object.values(modes);
  result.imports = { healthy: realImport, gatewayOff: gatewayOffImport, hangGateway: hangGwImport };
  try { result.realBackup = JSON.parse(readFileSync(join(HERE, "raw", "final-real-backup.json"), "utf8")); } catch {}
  result.memoryTools = { deadHelper: deadHelperTools, hangHelper: hangHelperTools };
  const deltaGate = (baseP95: number, otherP95: number) => {
    const absDeltaMs = roundMs(otherP95 - baseP95);
    const pctDelta = roundMs(((otherP95 - baseP95) / baseP95) * 100);
    return { baseP95Ms: baseP95, otherP95Ms: otherP95, absDeltaMs, pctDelta, pass: pctDelta <= 10 && absDeltaMs <= 150 };
  };
  const gateForBaseline = (key: "promptToFirstUpdateMs" | "totalMs" | "wallMs") => deltaGate(modes.baseline.stats[key].p95Ms!, modes.healthy.stats[key].p95Ms!);
  const degradedReplyOk = (m: typeof modes.baseline) => m.runs.length > 0 && (m.replyReceivedCount ?? m.replyOkCount) === m.runs.length && m.errors.length === 0;
  const degradedGates: Record<string, unknown> = {};
  for (const [name, m] of Object.entries({ deadHelper: modes.deadHelper, hangHelper: modes.hangHelper, gatewayOff: modes.gatewayOff, hangGateway: modes.hangGateway })) {
    const ff = deltaGate(modes.healthy.stats.promptToFirstUpdateMs.p95Ms!, m.stats.promptToFirstUpdateMs.p95Ms!);
    const total = deltaGate(modes.healthy.stats.totalMs.p95Ms!, m.stats.totalMs.p95Ms!);
    const wall = deltaGate(modes.healthy.stats.wallMs.p95Ms!, m.stats.wallMs.p95Ms!);
    degradedGates[name] = { replyReceived: degradedReplyOk(m), replyReceivedRate: m.runs.length ? (m.replyReceivedCount ?? m.replyOkCount) / m.runs.length : 0, strictOkCount: m.replyOkCount, strictOkAll: m.replyOkCount === m.runs.length, errorRate: m.runs.length ? m.errors.length / m.runs.length : 0, firstFrame: ff, total, wall, pass: degradedReplyOk(m) && ff.pass && total.pass && wall.pass && m.runs.length >= 50 };
  }
  result.performanceGate = {
    rule: "n>=200 paired interleaved old-tag-file-engine baseline vs new-main-healthy; each fault mode n>=50; p95 delta vs base <=10% and <=150ms absolute on firstFrame, engine total and client wall; reply success 100%; all rounds incl cold first round included",
    firstFrame: gateForBaseline("promptToFirstUpdateMs"),
    total: gateForBaseline("totalMs"),
    wall: gateForBaseline("wallMs"),
    drainFailureCount: drainFailures.length,
    hindsightIdleWaitFailureCount: idleWaitFailures.length,
    healthyErrorFree: modes.healthy.replyOkCount === ROUNDS_MAIN && modes.healthy.errors.length === 0,
    baselineErrorFree: modes.baseline.replyOkCount === ROUNDS_MAIN && modes.baseline.errors.length === 0,
    degradedGates,
    memoryToolsExplicitlyUnavailable: { deadHelper: deadHelperTools.allExplicitlyUnavailable, hangHelper: hangHelperTools.allExplicitlyUnavailable },
    allPass: gateForBaseline("promptToFirstUpdateMs").pass && gateForBaseline("totalMs").pass && gateForBaseline("wallMs").pass &&
      modes.healthy.replyOkCount === ROUNDS_MAIN && modes.baseline.replyOkCount === ROUNDS_MAIN &&
      deadHelperTools.allExplicitlyUnavailable && hangHelperTools.allExplicitlyUnavailable &&
      Object.values(degradedGates).every((g) => (g as { pass: boolean }).pass),
  };
} catch (error) {
  result.error = sanitize(error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  process.exitCode = 1;
} finally {
  for (const server of liveServers.reverse()) { try { await server.close(); } catch {} }
  for (const stack of stacks.reverse()) { try { await stack.close(); } catch {} }
  const text = sanitize(JSON.stringify(result, null, 2)) + "\n";
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, text, { mode: 0o600 });
  try { rmSync(root, { recursive: true, force: true }); } catch {}
  const summary = {
    error: result.error, rounds: result.rounds, corePage: result.corePage, initialIdleOk: result.realImport ? (result.realImport as { initialIdleOk?: boolean }).initialIdleOk : null,
    performanceGate: result.performanceGate,
    modes: (result.modes as Array<Record<string, unknown>>).map((m) => ({ mode: m.mode, rounds: m.rounds, replyOkCount: m.replyOkCount, errors: m.errors, stats: m.stats, memoryLogs: m.memoryLogs })),
  };
  console.log(sanitize(JSON.stringify(summary, null, 2)).slice(0, 16000));
  if (result.error) console.error(result.error);
}
