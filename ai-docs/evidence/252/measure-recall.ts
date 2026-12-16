// H9 #237 real-data chat turn latency/degradation probe on current main:
// baseline (no Hindsight) vs healthy (real Hindsight with real-data copy) interleaved,
// plus dead helper, hanging helper (2.5s timeout), dead LLM gateway, hanging LLM gateway.
// First frame (prompt -> first update), total, wall, reply success, errors; real DeepSeek dsh engine.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { dryRunMigration } from "../../../workbench/server/memory/migration/plan.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { memoryTagGroups } from "../../../workbench/server/memory/policy.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const realCopy = resolve(argValue("real-copy", "/tmp/omb-237-real-copy"));
const outPath = resolve(argValue("out", join(HERE, "raw", "chat-perf.json")));
const ROUNDS_MAIN = Number(argValue("rounds", "100"));
const ROUNDS_DEAD_HELPER = Number(argValue("dead-helper-rounds", "20"));
const ROUNDS_HANG_HELPER = Number(argValue("hang-helper-rounds", "5"));
const ROUNDS_DEAD_GATEWAY = Number(argValue("dead-gateway-rounds", "20"));
const ROUNDS_HANG_GATEWAY = Number(argValue("hang-gateway-rounds", "5"));
const MESSAGE = "请只回复 OK 两个字";
const dshCli = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
const secrets = new Set<string>();
const addSecret = (value: string | undefined | null) => { if (value && value.trim()) secrets.add(value.trim()); };
const sanitize = (text: string) => { let out = text; for (const secret of secrets) out = out.split(secret).join("[redacted]"); return out; };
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
  data: "real-data copy imported into healthy Hindsight bank (mem-<chat-bot-id>) + user-owner",
  method: "same machine/model/message; baseline/healthy paired interleaved order alternates; auto-consolidation disabled on all stacks; drain async chat retain + wait Hindsight pending_operations=0 after healthy turns (pending_consolidation backlog ignored because auto-consolidation is off); all rounds incl first cold round included; dead/hanging helper and dead/hanging gateway measured as separate modes",
  rounds: { baseline: ROUNDS_MAIN, healthy: ROUNDS_MAIN, deadHelper: ROUNDS_DEAD_HELPER, hangHelper: ROUNDS_HANG_HELPER, deadGateway: ROUNDS_DEAD_GATEWAY, hangGateway: ROUNDS_HANG_GATEWAY },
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
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: process.env.HINDSIGHT_API_EMBEDDINGS_PROVIDER ?? "local", HINDSIGHT_API_RERANKER_PROVIDER: process.env.HINDSIGHT_API_RERANKER_PROVIDER ?? "onnx", HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS: process.env.HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS ?? "64", HINDSIGHT_API_RERANKER_ONNX_MAX_CONCURRENT: process.env.HINDSIGHT_API_RERANKER_ONNX_MAX_CONCURRENT ?? "2",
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

const probeRoot = mkdtempSync(join(tmpdir(), "omb-252-recall-probe-"));
const stack = await startHindsightStack("probe", { ownGateway: true });
try {
  const imported = await importRealDataInto(stack, { botId: "h9-chat-bot" });
  const runtime = createMemoryRuntime({
    dataDir: join(probeRoot, "data"),
    host: { team: { id: "h9-probe" }, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: "h9-chat-bot", memoryEnabled: true }],
    hindsight: { baseUrl: stack.baseUrl, token: stack.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 },
    now: () => new Date(),
    log: () => {},
  });
  const query = "请只回复 OK 两个字";
  for (let i = 0; i < 3; i += 1) await runtime.autoRecall({ botId: "h9-chat-bot", threadId: "t-probe", message: query, chatThreadIds: ["t-probe"] });
  const samples: number[] = []; let failed = 0; let nonEmpty = 0; let fenced = 0;
  for (let i = 0; i < Number(argValue("calls", "20")); i += 1) {
    const t = Date.now();
    const r = await runtime.autoRecall({ botId: "h9-chat-bot", threadId: "t-probe", message: query, chatThreadIds: ["t-probe"] });
    samples.push(Date.now() - t);
    if (!r) failed += 1;
    else {
      if (r.text.trim()) nonEmpty += 1;
      if (r.text.includes("Recalled for this message") && r.text.includes("end of recalled passages")) fenced += 1;
    }
  }
  const promptSamples: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const t = Date.now();
    await runtime.memoryPrompt({ botId: "h9-chat-bot", threadId: "t-probe" });
    promptSamples.push(Date.now() - t);
  }
  let trace: unknown = null;
  let topIds: string[] = [];
  try {
    const traced = await runtime.client!.recall("mem-h9-chat-bot", {
      query, max_tokens: 1400, prefer_observations: true, query_timestamp: new Date().toISOString(),
      tag_groups: memoryTagGroups({ threadId: "t-probe", chatThreadIds: ["t-probe"] }),
      types: ["world", "experience", "observation"], trace: true,
    });
    trace = traced.trace ?? null;
    topIds = traced.results.map((r) => createHash("sha256").update(r.id).digest("hex").slice(0, 12));
  } catch (error) { trace = { error: error instanceof Error ? error.message : String(error) }; }
  const stats = { ...summarize(samples), nonEmpty, fenced, errorRate: samples.length ? failed / samples.length : 0 };
  console.log(JSON.stringify({ env: { HINDSIGHT_API_RERANKER_PROVIDER: "onnx", HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS: "64", HINDSIGHT_API_RERANKER_ONNX_MAX_CONCURRENT: "2" }, imported, stats, calls: samples.length, failed, memoryPrompt: summarize(promptSamples), metrics: runtime.status().metrics, topIds, trace }, null, 2));
} finally {
  await stack.close();
  try { rmSync(probeRoot, { recursive: true, force: true }); } catch {}
}
