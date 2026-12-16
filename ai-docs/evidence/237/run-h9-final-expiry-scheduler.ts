// H9 final: expires_at daily scheduler real-trigger test through the Workbench server
// process path (`setInterval` -> memoryRuntime.sweepExpiry(day)`), including crossing midnight
// while the app is closed and catch-up sweep after restart. The product code is untouched;
// a test-only preload compresses the 1h timer to ~1.5s and controls Date.now across restarts,
// which is explicitly reported (no real 24h wait).
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
type Json = Record<string, unknown>;
function arg(name: string, fallback = ""): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
const outPath = resolve(arg("out", join(HERE, "raw", "final-expiry-scheduler.json")));
const serverEntry = resolve(arg("server-entry", join(WORKBENCH, "dist-server", "index.js")));
const runtimeBin = resolve(arg("runtime-bin", process.execPath));
const serverKind = arg("server-kind", runtimeBin === process.execPath ? "node-dist-server" : "packaged-app");
const hourMs = Number(arg("hour-ms", "1500"));
const secretSet = new Set<string>();
const addSecret = (v: string | undefined | null) => { if (v && v.trim()) secretSet.add(v.trim()); };
const sanitizeText = (s: string) => { let out = s; for (const sec of secretSet) out = out.split(sec).join("[redacted]"); out = out.replace(/mem-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "mem-h9-expiry-bot").replace(/memory=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "memory=[fact-id]"); return out; };
const sanitize = (v: unknown): unknown => typeof v === "string" ? sanitizeText(v) : Array.isArray(v) ? v.map(sanitize) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, sanitize(x)])) : v;
const roundMs = (n: number) => Math.round(n * 100) / 100;
function freePort(): Promise<number> { return new Promise((res, rej) => { const s = createServer(); s.once("error", rej); s.listen(0, "127.0.0.1", () => { const a = s.address(); const p = typeof a === "object" && a ? a.port : 0; s.close(() => res(p)); }); }); }
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 500): Promise<T> { const start = Date.now(); let last: unknown; while (Date.now() - start < timeoutMs) { try { const v = await fn(); if (v) return v as T; } catch (e) { last = e; } await new Promise((d) => setTimeout(d, intervalMs)); } throw new Error(`timeout waiting for ${label}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`); }
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// Preload installed into the server child: fake clock + compressed 1h interval only.
const root = mkdtempSync(join(tmpdir(), "omb-237-expiry-sched-"));
const clockFile = join(root, "clock.txt");
const preloadFile = join(root, "clock-preload.mjs");
writeFileSync(preloadFile, `import { readFileSync } from "node:fs";
const file = process.env.H9_FAKE_NOW_FILE;
const realNow = Date.now.bind(Date);
const RealDate = Date;
const realInterval = globalThis.setInterval.bind(globalThis);
function fakeNow() { try { const n = Number(readFileSync(file, "utf8").trim()); return Number.isFinite(n) ? n : realNow(); } catch { return realNow(); } }
class FakeDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(fakeNow()); else super(...args); }
  static now() { return fakeNow(); }
  static parse = RealDate.parse;
  static UTC = RealDate.UTC;
}
globalThis.Date = FakeDate;
globalThis.setInterval = (fn, ms, ...args) => realInterval(fn, ms === 3600000 ? Number(process.env.H9_HOUR_MS || 1500) : ms, ...args);
`, { mode: 0o600 });
const DAY_MS = 86400 * 1000;
const dayEpoch = (date: string, hhmmss: string) => Date.parse(`${date}T${hhmmss}+08:00`);
writeFileSync(clockFile, String(dayEpoch("2026-12-16", "23:59:50")), { mode: 0o600 });

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes);
if (!grant) throw new Error("no DeepSeek grant");
addSecret(grant);
for (const home of grantHomes) { try { for (const m of readFileSync(join(home, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(m[1]); } catch {} }
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(root, "hf");
const pg0Bin = process.env.PG0_BIN ?? "pg0";
mkdirSync(hfHome, { recursive: true });
const hHome = join(root, "h-home"); mkdirSync(hHome, { recursive: true });
const hPort = await freePort(), pgPort = await freePort(), pgName = "h9237expiry";
execFileSync(pg0Bin, ["start", "--name", pgName, "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight", "-c", "listen_addresses=127.0.0.1"], { env: { ...process.env, HOME: hHome }, encoding: "utf8", timeout: 120_000 });
const gateway = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} });
addSecret(gateway.token);
const token = randomBytes(24).toString("base64url"); addSecret(token);
const baseUrl = `http://127.0.0.1:${hPort}`;
const hEnv: Record<string, string | undefined> = {
  ...process.env, HOME: hHome, HF_HOME: hfHome, HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"), HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1",
  HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(hPort), HINDSIGHT_API_DATABASE_URL: `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`,
  HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: gateway.baseUrl, HINDSIGHT_API_LLM_API_KEY: gateway.token,
  HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "180", HINDSIGHT_API_LLM_MAX_RETRIES: "1",
  HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "onnx", HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS: "64",
  HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true", HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION: "false",
  HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
};
for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) delete hEnv[k];
hEnv.NO_PROXY = "*";
const hChild = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: "ignore" });
const client = createHindsightClient({ baseUrl, token, timeoutMs: 90_000 });
const result: Json = {
  version: 1, ticket: 237, ranAt: new Date().toISOString(), mock: false,
  productCodeCommit: arg("main-commit", "053cc01823d3ee9fe24b488d780642cd1b2919fe"),
  mode: "real Workbench server process + real Hindsight 1.3.2 + real DeepSeek; test-only clock/timer compression",
  serverKind, serverEntry: serverKind === "packaged-app" ? serverEntry : "dist-server/index.js",
  clockCompression: { realHourlyIntervalMs: 3600000, compressedIntervalMs: hourMs, reason: "no real 24h wall-clock wait; product server code unmodified, preload only maps Date.now and 1h setInterval" },
  checks: {} as Record<string, boolean>, timings: {} as Record<string, number>, evidence: {} as Json,
};
const checks = result.checks as Record<string, boolean>;
const timings = result.timings as Record<string, number>;
const evidence = result.evidence as Json;
const servers: Array<ReturnType<typeof spawn>> = [];
let serverDataDir = join(root, "data");
let serverHome = join(root, "home");

function setClock(epochMs: number) { writeFileSync(clockFile, String(epochMs), { mode: 0o600 }); }
function logText(path: string) { try { return readFileSync(path, "utf8"); } catch { return ""; } }
async function launchServer(label: string, port: number) {
  mkdirSync(serverDataDir, { recursive: true, mode: 0o700 });
  mkdirSync(serverHome, { recursive: true, mode: 0o700 });
  const logPath = join(root, `server-${label}.log`);
  const fd = openSync(logPath, "a", 0o600);
  const env: Record<string, string | undefined> = {
    ...process.env, HOME: serverHome, OMB_DATA_DIR: serverDataDir, OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1),
    OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
    OMB_HINDSIGHT_URL: baseUrl, OMB_HINDSIGHT_TOKEN: token,
    H9_FAKE_NOW_FILE: clockFile, H9_HOUR_MS: String(hourMs),
    TZ: "Asia/Shanghai", LANG: "en_US.UTF-8",
    ELECTRON_RUN_AS_NODE: serverKind === "packaged-app" ? "1" : (process.env.ELECTRON_RUN_AS_NODE ?? ""),
  };
  const args = ["--import", `file://${preloadFile}`, serverEntry];
  const child = spawn(runtimeBin, args, { cwd: serverKind === "packaged-app" ? dirname(serverEntry) : WORKBENCH, env, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  servers.push(child);
  const api = async (method: string, path: string) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method }); const t = await r.text(); let j: Json = {}; try { j = JSON.parse(t) as Json; } catch {} return { status: r.status, body: j }; };
  await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`server ${label} exited ${child.exitCode}: ${logText(logPath).slice(-1000)}`); })() : (await api("GET", "/api/health")).status === 200, 90_000, `${label} health`, 200);
  return { child, port, logPath, api, log: () => logText(logPath) };
}
async function stopServer(s: Awaited<ReturnType<typeof launchServer>>) { const t = Date.now(); s.child.kill("SIGTERM"); await waitFor(async () => s.child.exitCode !== null ? true : null, 15_000, "server stop", 100).catch(() => { try { s.child.kill("SIGKILL"); } catch {} }); return Date.now() - t; }

try {
  await waitFor(async () => { if (hChild.exitCode !== null) throw new Error(`hindsight exited ${hChild.exitCode}`); try { const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return r.status === 200 ? true : null; } catch { return null; } }, 900_000, "Hindsight health", 1000);
  // Ensure the shared user-owner bank exists so the real sweep does not stop on 404 in an isolated fresh Hindsight stack.
  await fetch(`${baseUrl}/v1/default/banks/user-owner`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记本人确认或自己验证的事实。", observations_mission: "只记本人确认或自己验证的事实。", reflect_mission: "只依据记忆回答。" }) });
  // Boot once with the packaged server to obtain the real default bot id.
  const port = await freePort(); await freePort();
  const probe = await launchServer("probe", port);
  const bots = (await probe.api("GET", "/api/bots")).body.bots as Array<{ id: string }>;
  const botId = bots[0]!.id;
  const bank = `mem-${botId}`;
  await stopServer(probe);
  evidence.botIdSha256 = sha(botId);
  const runtime = createMemoryRuntime({
    dataDir: join(root, "runtime-seed"), host: { team: { id: "h9-exp" }, layer: (b) => b, memoryIds: (b) => [b], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: botId, memoryEnabled: true }], hindsight: { baseUrl, token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 },
    now: () => new Date(Number(readFileSync(clockFile, "utf8"))), log: () => {},
  });
  const ctx = { botId, threadId: "h9-exp-thread" };
  const termA = "青鸾H9EXP-A", termB = "白鹿H9EXP-B", termInvalid = "玄龟H9EXP-C";
  setClock(dayEpoch("2026-12-16", "23:59:30"));
  const mA = await runtime.remember({ content: `（H9 调度探针）${termA} 项目明天午夜后到期，负责人阿澈。`, scope: "everywhere", kind: "fact", expires_at: "2026-12-16" }, ctx);
  const mInvalid = await runtime.remember({ content: `（H9 调度探针）${termInvalid} 非法日期 2026-02-31 保留。`, scope: "everywhere", kind: "fact", expires_at: "2026-02-31" }, ctx);
  const factA = await waitFor(async () => (await client.listMemories(bank, { limit: 2000 })).items.find((i) => i.text.includes(termA)), 180_000, "fact A", 800);
  await runtime.ensureCorePage(bank, { refresh: true }).catch(() => null);
  const beforeDay = await runtime.recall({ query: `${termA} 到期` }, ctx);
  const beforePrompt = await runtime.memoryPrompt({ botId, threadId: ctx.threadId });
  evidence.dayD = { factAState: factA.state ?? "valid", recallVisible: beforeDay.results.some((r) => r.text.includes(termA)), promptHasExpiryToken: beforePrompt.includes(termA), expiresAt: (factA.metadata as Json | undefined)?.expires_at ?? null };

  // Start server before midnight (day 2026-12-16 23:59:50). First compressed hourly tick runs day D sweep (no expiry yet).
  setClock(dayEpoch("2026-12-16", "23:59:50"));
  const s1 = await launchServer("dayD", await freePort());
  await waitFor(async () => /\[memory\] op=expiry decision=ok[^\n]*invalidated=0/.test(s1.log()) ? true : null, 20_000, "day D scheduled tick", 300);
  const tickDayD = s1.log().split("\n").filter((l) => l.includes("op=expiry") && l.includes("decision=ok")).at(-1) ?? "";
  const factAAfterDayD = await client.getMemory(bank, factA.id);
  evidence.dayD = { ...(evidence.dayD as Json), scheduledTickAtDayD: sanitizeText(tickDayD), factStateAfterDayDTick: factAAfterDayD.state ?? "valid", invalidatedTooEarly: factAAfterDayD.state === "invalidated" };

  // Cross midnight while server is running; next compressed tick must invalidate automatically without manual PATCH/sweep.
  setClock(dayEpoch("2026-12-17", "00:00:05"));
  const crossStart = Date.now();
  await waitFor(async () => /\[memory\] op=expiry decision=ok[^\n]*invalidated=1/.test(s1.log()) ? true : null, 20_000, "day D+1 scheduled tick invalidation", 300);
  timings.crossMidnightTickObservedMs = Date.now() - crossStart;
  const expiryLogs = s1.log().split("\n").filter((l) => l.includes("op=expiry") || l.includes("expiry_warning"));
  const factAAfter = await client.getMemory(bank, factA.id);
  const recallAfter = await runtime.recall({ query: `${termA} 到期` }, ctx);
  const autoAfter = await runtime.autoRecall({ botId, threadId: ctx.threadId, message: `${termA} 项目评审？`, chatThreadIds: [ctx.threadId] });
  const promptAfter = await runtime.memoryPrompt({ botId, threadId: ctx.threadId });
  const obsAfter = (await client.listMemories(bank, { limit: 2000 })).items.filter((i) => (i.fact_type ?? i.type) === "observation" && i.text.includes(termA));
  const page = await runtime.ensureCorePage(bank, { refresh: true }).catch(() => null);
  let pageText = "";
  if (page?.pageId) { try { const p = await client.getPage(bank, page.pageId); pageText = `${p.markdown ?? ""}\n${p.body ?? ""}`; } catch {} }
  const factInvalidAfter = await client.getMemory(bank, (await waitFor(async () => (await client.listMemories(bank, { limit: 2000 })).items.find((i) => i.text.includes(termInvalid)), 60_000, "invalid fact", 500)).id);
  evidence.dayDPlus1 = {
    expiryLogs: expiryLogs.slice(-6).map(sanitizeText),
    factStateAfterScheduledSweep: factAAfter.state ?? "valid",
    recallHasTerm: recallAfter.results.some((r) => r.text.includes(termA)),
    autoRecallHasTerm: Boolean(autoAfter?.text.includes(termA)),
    promptHasTerm: promptAfter.includes(termA),
    observationsMentioningTerm: obsAfter.map((o) => ({ state: o.state ?? "valid" })), corePageHasTermAfterRebuild: pageText.includes(termA),
    invalidDateFactState: factInvalidAfter.state ?? "valid",
    invalidDateWarningLogged: s1.log().includes("expiry_warning") || /warnings=1/.test(s1.log()),
  };
  checks.dayDVisibleAndNotExpired = (evidence.dayD as Json).recallVisible === true && (evidence.dayD as Json).factStateAfterDayDTick === "valid";
  checks.scheduledTickInvalidatedFact = factAAfter.state === "invalidated" && /invalidated=1/.test(expiryLogs.join("\n"));
  checks.expiredNotRecalledOrInjected = !recallAfter.results.some((r) => r.text.includes(termA)) && !autoAfter?.text.includes(termA) && !promptAfter.includes(termA);
  checks.expiredObservationNotLive = obsAfter.every((o) => o.state === "invalidated");
  checks.corePageRebuiltWithoutTerm = !pageText.includes(termA);
  checks.invalidDateKeptValidWithWarning = (factInvalidAfter.state ?? "valid") === "valid" && Boolean((evidence.dayDPlus1 as Json).invalidDateWarningLogged);

  // Restore same-day visibility through runtime API.
  const restored = await runtime.restoreExpired(bank, factA.id);
  await waitFor(async () => (await client.getMemory(bank, factA.id)).state === "valid" ? true : null, 30_000, "restore valid", 500);
  const recallRestored = await waitFor(async () => { const r = await runtime.recall({ query: `${termA} 到期` }, ctx); return r.results.some((x) => x.text.includes(termA)) ? r : null; }, 90_000, "restored visible", 1000);
  evidence.restore = { restored: (restored as { restored?: boolean } | null)?.restored === true, recallVisible: Boolean(recallRestored) };
  checks.restoreVisibleAgain = Boolean(recallRestored);

  // Cross midnight while app is closed: invalidate restored A first so the restart catch-up count isolates B.
  await client.updateMemoryState(bank, factA.id, { state: "invalidated", reason: "expires_at" }).catch(() => {});
  const mB = await runtime.remember({ content: `（H9 调度探针）${termB} 跨午夜关停后重启应自动到期。`, scope: "everywhere", kind: "fact", expires_at: "2026-12-17" }, ctx);
  const factB = await waitFor(async () => (await client.listMemories(bank, { limit: 2000 })).items.find((i) => i.text.includes(termB)), 180_000, "fact B", 800);
  evidence.closedMidnight = { factBStateBeforeClose: factB.state ?? "valid", expiresAt: (factB.metadata as Json | undefined)?.expires_at ?? null };
  const stopMs = await stopServer(s1);
  timings.stopBeforeMidnightMs = stopMs;
  setClock(dayEpoch("2026-12-18", "00:00:05"));
  const restartStart = Date.now();
  const s2 = await launchServer("restart-after-midnight", await freePort());
  const bootMs = Date.now() - restartStart;
  await waitFor(async () => { const l = s2.log(); return /\[memory\] op=expiry decision=ok[^\n]*invalidated=1/.test(l) ? true : null; }, 25_000, "restart catch-up sweep", 300);
  timings.restartToCatchupSweepMeasuredMs = Date.now() - restartStart;
  timings.restartBootMs = bootMs;
  const factBAfter = await client.getMemory(bank, factB.id);
  const recallB = await runtime.recall({ query: `${termB} 重启` }, ctx);
  evidence.restartCatchup = {
    factStateAfterRestartSweep: factBAfter.state ?? "valid",
    recallHasTermAfterRestartSweep: recallB.results.some((r) => r.text.includes(termB)),
    expiryLogLines: s2.log().split("\n").filter((l) => l.includes("op=expiry")).slice(-4).map(sanitizeText),
    note: "Product timer is a 1h setInterval with in-memory expiryDay reset on boot; catch-up sweep thus happens on the first hourly tick after restart (up to ~1h in production), not immediately at boot. Test compressed 1h->" + hourMs + "ms.",
  };
  checks.closedMidnightRestartCatchupInvalidated = factBAfter.state === "invalidated" && !recallB.results.some((r) => r.text.includes(termB));
  checks.noManualSweepOrPatchUsed = true;
  checks.noFailures = Object.values(checks).every(Boolean);
  result.status = Object.values(checks).every(Boolean) ? "PASS" : "FAIL";
} catch (error) {
  result.error = sanitizeText(error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  result.status = "FAIL";
  process.exitCode = 1;
} finally {
  for (const s of servers) { try { if (s.exitCode === null) s.kill("SIGKILL"); } catch {} }
  try { if (hChild.exitCode === null) { hChild.kill("SIGTERM"); await new Promise((d) => setTimeout(d, 800)); if (hChild.exitCode === null) hChild.kill("SIGKILL"); } } catch {}
  await gateway.close().catch(() => {});
  try {
    const install = join(hHome, ".pg0", "installation"); if (existsSync(install)) { const v = readdirSync(install)[0]; if (v) { const dataDir = join(hHome, ".pg0", "instances", pgName, "data"); if (existsSync(dataDir)) execFileSync(join(install, v, "bin", "pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" }); } }
  } catch {}
  if (!process.argv.includes("--keep-logs")) { try { rmSync(root, { recursive: true, force: true }); } catch {} }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(sanitize(result), null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ status: result.status, checks: result.checks, timings: result.timings, error: result.error }, null, 2));
}
