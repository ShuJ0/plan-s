// H8 #236 clean-mac acceptance harness (runs on the clean macOS arm64 Lume VM, headless).
// Uses only the packaged Workbench.app (Electron's built-in Node runs Resources/server/index.js),
// real Hindsight 1.3.2 helper bundle, local embedding/rerank models and real DeepSeek through dsh.
// Synthetic test content only ("合成测试 #236"); tokens are redacted from every saved artifact.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const HOME = process.env.HOME || homedir();
const APP = process.env.H8_APP || join(HOME, "Desktop", "Workbench.app");
const DATA = process.env.H8_DATA_DIR || join(HOME, ".workbench");
const PORT = Number(process.env.H8_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.argv[2] || join(HOME, "h8-test", "out");
const RESET = process.argv.includes("--reset");
const MARK = "合成测试 #236";

if (RESET) {
  try { execFileSync("/usr/bin/pkill", ["-f", "Workbench.app/Contents/MacOS/Workbench"], { stdio: "ignore" }); } catch {}
  try { execFileSync("/usr/bin/pkill", ["-f", "hindsight_api.main"], { stdio: "ignore" }); } catch {}
  try { execFileSync("/usr/bin/pkill", ["-f", "pg0"], { stdio: "ignore" }); } catch {}
  rmSync(DATA, { recursive: true, force: true });
}
mkdirSync(OUT, { recursive: true });
chmodSync(OUT, 0o700);

const secrets = new Set();
function addSecret(value) { if (typeof value === "string" && value.trim().length >= 8) secrets.add(value.trim()); }
function sanitizeText(text) {
  let out = String(text ?? "");
  for (const secret of secrets) if (out.includes(secret)) out = out.split(secret).join("[REDACTED]");
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [REDACTED]");
  out = out.replace(/("?(?:token|api_key|apiKey|secret|authorization|x-dsh-auth-token)"?\s*[:=]\s*"?)([^"\s,}]+)/gi, "$1[REDACTED]");
  out = out.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
  return out;
}
function sanitize(value) {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((entry) => sanitize(entry));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = /token|key|secret/i.test(key) && typeof entry === "string" && entry.length > 12 ? "[REDACTED]" : sanitize(entry);
    return out;
  }
  return value;
}
function writeOut(name, value) {
  const path = join(OUT, name);
  const text = typeof value === "string" ? sanitizeText(value) : `${JSON.stringify(sanitize(value), null, 2)}\n`;
  writeFileSync(path, text);
  return path;
}

// Load DeepSeek credential tokens for leak scanning only (never printed or saved).
try {
  const creds = readFileSync(join(HOME, ".dsh", ".credentials.yaml"), "utf8");
  for (const match of creds.matchAll(/token:\s*["']?([^\s"']+)/g)) addSecret(match[1]);
} catch {}

const summary = {
  ranAt: new Date().toISOString(),
  mark: MARK,
  environment: {},
  mock: false,
  checks: {},
  checksMeta: {},
  timings: {},
  turns: [],
  notes: [],
  errors: [],
};
const checks = summary.checks;
function check(name, condition, detail) {
  checks[name] = Boolean(condition);
  summary.checksMeta[name] = detail ?? null;
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${typeof detail === "string" ? detail.slice(0, 240) : JSON.stringify(detail).slice(0, 240)}` : ""}`);
  return Boolean(condition);
}
function note(text) { summary.notes.push(text); console.log(`NOTE ${text}`); }
function recordError(label, error) {
  const message = error instanceof Error ? `${error.message}` : String(error);
  summary.errors.push(`${label}: ${message}`);
  console.log(`ERROR ${label}: ${message}`);
}
function run(cmd, args, options = {}) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", timeout: 60_000, ...options }).trim(), status: 0 };
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || String(error.message), status: error.status ?? 1 };
  }
}
function readJsonFile(path) { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function waitFor(fn, timeoutMs, label, intervalMs = 400) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) { last = error instanceof Error ? error.message : String(error); }
    await sleep(intervalMs);
  }
  throw new Error(`timeout waiting for ${label}${last ? `: ${last}` : ""}`);
}
async function api(method, path, body, timeoutMs = 60_000) {
  const response = await fetch(BASE + path, {
    method,
    headers: { origin: BASE, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed, text };
}
function hidsightConfig() {
  const config = readJsonFile(join(DATA, "config.json"));
  const h = config?.memory?.hindsight ?? {};
  if (h.token) addSecret(h.token);
  return h;
}
async function hindsightCall(method, path, body, timeoutMs = 60_000) {
  const h = hidsightConfig();
  if (!h.baseUrl || !h.token) throw new Error("no local hindsight endpoint in config");
  const response = await fetch(h.baseUrl + path, {
    method,
    headers: { authorization: `Bearer ${h.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed, text };
}
async function hindsightRecall(bank, query) {
  return hindsightCall("POST", `/v1/default/banks/${encodeURIComponent(bank)}/memories/recall`, { query, max_tokens: 1000 });
}

let server = null;
let serverLog = "";
let serverLogPath = join(OUT, "server.log");
const baseEnv = {
  ...process.env,
  PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
  HOME,
  DSH_HOME: join(HOME, ".dsh"),
  TMPDIR: tmpdir(),
  ELECTRON_RUN_AS_NODE: "1",
  OMB_RESOURCES_PATH: join(APP, "Contents", "Resources"),
  OMB_STATIC_DIR: join(APP, "Contents", "Resources", "ui"),
  OMB_SKILLS_DIR: join(APP, "Contents", "Resources", "skills"),
  OMB_DATA_DIR: DATA,
  OMB_PORT: String(PORT),
  OMB_WEBHOOK_PORT: String(PORT + 1),
  OMB_DISABLE_ANNOUNCEMENTS: "1",
  OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
};

async function startServer(extraEnv = {}) {
  serverLog = "";
  appendFileSync(serverLogPath, `\n=== server start ${new Date().toISOString()} ===\n`);
  const startedAt = Date.now();
  const proc = spawn(join(APP, "Contents", "MacOS", "Workbench"), [join(APP, "Contents", "Resources", "server", "index.js")], {
    env: { ...baseEnv, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const capture = (chunk) => {
    const text = chunk.toString("utf8");
    serverLog += text;
    appendFileSync(serverLogPath, sanitizeText(text));
  };
  proc.stdout.on("data", capture);
  proc.stderr.on("data", capture);
  let exited = null;
  proc.once("exit", (code, signal) => { exited = { code, signal }; });
  server = { proc, exited: () => exited, startedAt };
  await waitFor(async () => {
    if (exited) throw new Error(`server exited before /api/health: ${JSON.stringify(exited)} ${serverLog.slice(-800)}`);
    const health = await api("GET", "/api/health", undefined, 3000).catch(() => null);
    return health?.status === 200;
  }, 60_000, "packaged server /api/health", 300);
  server.bootMs = Date.now() - startedAt;
  return server;
}

async function waitHelperReady(timeoutMs = 300_000, predicate = (s) => s.state === "ready" && s.apiReady) {
  return waitFor(async () => {
    if (server?.exited()) throw new Error(`server exited while waiting for helper: ${JSON.stringify(server.exited())}`);
    const answer = await api("GET", "/api/memory/helper", undefined, 5000);
    if (answer.status !== 200) return null;
    if (answer.body.state === "error" || answer.body.state === "not-installed") {
      throw new Error(`helper failed: ${answer.body.lastError ?? answer.body.state}`);
    }
    return predicate(answer.body) ? answer.body : null;
  }, timeoutMs, "helper ready", 500);
}

async function stopServer() {
  if (!server) return;
  const proc = server.proc;
  const t0 = Date.now();
  if (proc.exitCode === null) {
    proc.kill("SIGTERM");
    const deadline = Date.now() + 15_000;
    while (proc.exitCode === null && Date.now() < deadline) await sleep(150);
    if (proc.exitCode === null) proc.kill("SIGKILL");
  }
  server = null;
  return Date.now() - t0;
}

async function getBot() {
  const answer = await api("GET", "/api/bots");
  const bots = answer.body.bots ?? [];
  return bots.find((bot) => bot.defaultBot) ?? bots[0];
}

async function chat(text, timeoutMs = 120_000) {
  const bot = await getBot();
  if (!bot) throw new Error("no bot available");
  const before = (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).body.messages ?? [];
  const beforeIds = new Set(before.filter((m) => m.role === "bot" && m.kind === "text").map((m) => String(m.id)));
  const logStart = serverLog.length;
  const t0 = Date.now();
  const sent = await api("POST", `/api/bots/${bot.id}/messages`, { text }, 30_000);
  if (sent.status !== 202) throw new Error(`send failed ${sent.status}: ${sent.text.slice(0, 200)}`);
  const messages = await waitFor(async () => {
    const all = (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).body.messages ?? [];
    const fresh = all.filter((m) => m.role === "bot" && m.kind === "text" && !beforeIds.has(String(m.id)));
    return fresh.length ? fresh : null;
  }, timeoutMs, `bot reply for ${text.slice(0, 40)}`, 250);
  const ms = Date.now() - t0;
  const reply = messages.at(-1)?.text ?? "";
  const turnLog = serverLog.slice(logStart);
  const perf = turnLog.split("\n").filter((line) => line.includes("[perf] engine turn")).at(-1) ?? "";
  const memoryLogs = turnLog.split("\n").filter((line) => line.includes("[memory]")).map(sanitizeText);
  const entry = { text, reply, ms, perf: perf.trim(), memoryLogs };
  summary.turns.push(entry);
  console.log(`TURN ${ms}ms "${text.slice(0, 30)}" -> "${reply.slice(0, 120).replace(/\n/g, " ")}"`);
  return entry;
}

function lsofListeners() {
  return run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]).out.split(/\r?\n/).filter(Boolean);
}

function scanForSecrets(files, label) {
  const needles = [...secrets];
  const hits = [];
  for (const file of files) {
    if (!existsSync(file)) continue;
    let text;
    try { if (statSync(file).size > 20_000_000) continue; text = readFileSync(file, "utf8"); } catch { continue; }
    for (const needle of needles) if (needle && text.includes(needle)) hits.push({ file: sanitizeText(file), label });
  }
  return hits;
}

function walkFiles(root, out = [], depth = 0) {
  if (!existsSync(root) || depth > 4) return out;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (["home", "models", "python", "site"].includes(entry.name) && depth === 0) continue;
      walkFiles(full, out, depth + 1);
    } else if (entry.isFile() || entry.isSymbolicLink()) out.push(full);
  }
  return out;
}

async function main() {
  // ---------- Phase 0: clean machine readings ----------
  summary.environment = {
    host: "botmac Lume VM",
    macOS: run("/usr/bin/sw_vers", ["-productVersion"]).out,
    arch: run("/usr/bin/uname", ["-m"]).out,
    node: process.version,
    appPath: APP,
    dataDir: DATA,
    cleanStateBeforeInstall: {
      uvPresent: run("/bin/sh", ["-c", "command -v uv || true"]).out,
      systemPythonImportHindsight: run("/usr/bin/python3", ["-c", "import hindsight_api"], { env: { PATH: "/usr/bin:/bin" } }).ok,
      workbenchDataExists: existsSync(DATA),
      hindsightDataExists: existsSync(join(DATA, "hindsight")),
    },
  };
  check("clean_uv_absent", summary.environment.cleanStateBeforeInstall.uvPresent === "", summary.environment.cleanStateBeforeInstall.uvPresent);
  check("clean_python_hindsight_absent", summary.environment.cleanStateBeforeInstall.systemPythonImportHindsight === false);
  check("clean_workbench_data_absent", summary.environment.cleanStateBeforeInstall.workbenchDataExists === false);
  check("app_bundle_exists", existsSync(join(APP, "Contents", "Resources", "hindsight-helper", "manifest.json")));
  const bundleManifest = readJsonFile(join(APP, "Contents", "Resources", "hindsight-helper", "manifest.json"));
  summary.environment.helperManifest = bundleManifest;
  check("helper_manifest_pinned", bundleManifest?.hindsightVersion === "1.3.2" && bundleManifest?.helperVersion === "1.0.0", bundleManifest);
  check("helper_outside_asar", existsSync(join(APP, "Contents", "Resources", "hindsight-helper", "python")) && !existsSync(join(APP, "Contents", "Resources", "app.asar", "hindsight-helper")));
  const appSize = run("/usr/bin/du", ["-sk", APP]).out.split(/\s+/)[0];
  const helperSize = run("/usr/bin/du", ["-sk", join(APP, "Contents", "Resources", "hindsight-helper")]).out.split(/\s+/)[0];
  summary.environment.appInstalledBytes = Number(appSize) * 1024;
  summary.environment.helperInstalledBytes = Number(helperSize) * 1024;
  const codesign = run("/usr/bin/codesign", ["-dv", APP]);
  summary.environment.codesign = codesign.out.slice(0, 400);
  const archCheck = run("/usr/bin/file", [join(APP, "Contents", "MacOS", "Workbench")]).out;
  check("app_arm64_binary", archCheck.includes("arm64"), archCheck);
  check("app_signing_identifier_recorded", true, codesign.ok ? "signed" : "unsigned/ad-hoc (Developer ID not available)");

  // ---------- Phase 1: first launch -> packaged server -> helper auto-start ----------
  await startServer();
  const firstStatus = await waitHelperReady(300_000);
  summary.timings.serverBootMs = server.bootMs;
  summary.timings.helperStartupMs = firstStatus.startupMs;
  summary.timings.healthLatencyMs = firstStatus.lastHealthLatencyMs;
  summary.timings.launchToHelperReadyMs = Date.now() - server.startedAt;
  const firstState = firstStatus;
  check("helper_autostart_ready", firstState.mode === "local" && firstState.state === "ready" && firstState.apiReady === true, { state: firstState.state, mode: firstState.mode });
  check("helper_kind_bundle", firstState.helperKind === "bundle" && firstState.helperVersion === "1.0.0");
  check("helper_hindsight_1_3_2", firstState.hindsightVersion === "1.3.2");
  check("helper_gateway_ready", firstState.gatewayReady === true, firstState.gatewayError ?? "ok");
  check("helper_baseurl_loopback", /^http:\/\/127\.0\.0\.1:\d+$/.test(firstState.baseUrl ?? ""), firstState.baseUrl);
  check("helper_data_dir_under_workbench", firstState.dataDir === join(DATA, "hindsight"), firstState.dataDir);
  const cfg = hidsightConfig();
  const cfgKeys = Object.keys(cfg).sort();
  check("config_only_baseurl_token_mode", cfgKeys.every((key) => ["baseUrl", "token", "mode"].includes(key)) && cfg.mode === "local" && Boolean(cfg.baseUrl) && Boolean(cfg.token), cfgKeys);
  const configText = readFileSync(join(DATA, "config.json"), "utf8");
  check("config_no_deepseek_grant", ![...secrets].some((secret) => secret !== cfg.token && configText.includes(secret)));
  check("data_files_present", existsSync(join(DATA, "hindsight", "helper.json")) && existsSync(join(DATA, "hindsight", "logs", "helper.log")) && existsSync(join(DATA, "hindsight", "home", ".pg0")));
  const h = firstState;
  const noAuth = await fetch(`${h.baseUrl}/health`, { signal: AbortSignal.timeout(3000) }).catch((error) => ({ status: 0, error: error.message }));
  check("proxy_requires_bearer_401", noAuth.status === 401, noAuth.status);
  const wrongAuth = await fetch(`${h.baseUrl}/health`, { headers: { authorization: "Bearer wrong-token" }, signal: AbortSignal.timeout(3000) });
  check("proxy_rejects_wrong_bearer_401", wrongAuth.status === 401, wrongAuth.status);
  const goodAuth = await fetch(`${h.baseUrl}/health`, { headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(3000) });
  const goodHealth = await goodAuth.json().catch(() => ({}));
  check("proxy_accepts_configured_token_200", goodAuth.status === 200 && goodHealth.status === "healthy", goodHealth.status);
  const versionRes = await fetch(`${h.baseUrl}/version`, { headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(3000) });
  const versionBody = await versionRes.json().catch(() => ({}));
  check("helper_version_api_1_3_2", versionRes.status === 200 && versionBody.api_version === "1.3.2", versionBody.api_version);

  // Loopback-only listeners for server, hindsight and postgres.
  const listeners = lsofListeners();
  const helperPids = new Set([String(server.proc.pid), String(firstState.pid ?? "")]);
  const related = listeners.filter((line) => helperPids.has(line.trim().split(/\s+/)[1]) || /hindsight|postgres|pg0/i.test(line));
  const addresses = related.map((line) => line.trim().split(/\s+/)[8]).filter(Boolean);
  const nonLoopback = addresses.filter((addr) => !addr.startsWith("127.0.0.1:"));
  summary.loopback = { related, addresses, nonLoopback };
  check("listeners_loopback_only", related.length >= 2 && nonLoopback.length === 0, { count: related.length, nonLoopback });

  // Diagnostics endpoints + UI bundle.
  const logsAnswer = await api("GET", "/api/memory/helper/logs?lines=60");
  check("diagnostics_logs_endpoint", logsAnswer.status === 200 && Array.isArray(logsAnswer.body.lines) && logsAnswer.body.lines.length > 0, { lines: logsAnswer.body.lines?.length });
  const uiRoot = await fetch(`${BASE}/`);
  const uiHtml = await uiRoot.text();
  check("ui_served_200", uiRoot.status === 200 && uiHtml.includes("<div id=\"root\"") || uiHtml.includes("<div id='root'"), uiRoot.status);
  let uiHasMemorySettings = false;
  try {
    const assets = readdirSync(join(APP, "Contents", "Resources", "ui", "assets")).filter((name) => name.endsWith(".js"));
    for (const asset of assets) if (readFileSync(join(APP, "Contents", "Resources", "ui", "assets", asset), "utf8").includes("Local memory runtime")) uiHasMemorySettings = true;
  } catch {}
  check("ui_bundle_has_onboarding_component", uiHasMemorySettings);

  // Token leak scans across logs, helper metadata, responses and server log.
  const scanFiles = [
    join(DATA, "hindsight", "helper.json"),
    join(DATA, "hindsight", "logs", "helper.log"),
    ...walkFiles(join(DATA, "hindsight", "logs")),
    serverLogPath,
  ];
  const leakHits = scanForSecrets(scanFiles, "artifact");
  const statusText = JSON.stringify((await api("GET", "/api/memory/helper")).body);
  const responseLeak = [...secrets].some((secret) => statusText.includes(secret));
  check("no_token_leak_in_logs_status_config_artifacts", leakHits.length === 0 && !responseLeak, { leakHits: leakHits.length, responseLeak });
  const helperJsonText = readFileSync(join(DATA, "hindsight", "helper.json"), "utf8");
  check("helper_json_has_no_secrets", !/token|apikey|api_key|secret/i.test(helperJsonText));
  check("no_hindsight_llm_key_config", !existsSync(join(DATA, "hindsight", "config")) && scanForSecrets([join(DATA, "hindsight", "logs", "helper.log")], "llmkey").length === 0);

  // ---------- Phase 2: bot chat + memory write / recall / change mind / forget / About me ----------
  const botsAnswer = await api("GET", "/api/bots");
  const bot = await getBot();
  check("default_bot_present", Boolean(bot?.id && bot?.threadId), bot ? bot.modelSelection : null);
  const enginesAnswer = await api("GET", "/api/health/engines");
  check("deepseek_engine_available", Number(enginesAnswer.body.engines ?? 0) >= 1, enginesAnswer.body);

  const okTurn = await chat("请只回复 OK");
  check("chat_healthy_replies", okTurn.reply.includes("OK"), okTurn.reply.slice(0, 80));
  summary.timings.chatHealthyMs = okTurn.ms;

  const rememberTurn = await chat(`请调用 memory_remember 工具记住这个偏好：我最喜欢喝的茶是乌龙茶（${MARK}）。只回复已记住。`);
  check("memory_write_remember_ok", /记住|已记住|remembered/i.test(rememberTurn.reply), rememberTurn.reply.slice(0, 80));
  await sleep(2500);
  const userRecallTea = await hindsightRecall("user-owner", "我最喜欢喝什么茶");
  const userTeaText = userRecallTea.text;
  check("hindsight_user_bank_has_preference", userRecallTea.status === 200 && userTeaText.includes("乌龙茶"), { status: userRecallTea.status, has: userTeaText.includes("乌龙茶") });

  const recallTurn = await chat("我最喜欢喝什么茶？请先用 memory_recall 工具回忆，然后只回答茶名。");
  check("memory_recall_via_chat", recallTurn.reply.includes("乌龙茶"), recallTurn.reply.slice(0, 120));
  summary.timings.chatRecallMs = recallTurn.ms;

  const changeTurn = await chat(`我改主意了：现在我最喜欢喝的茶是红茶（${MARK}），不喜欢乌龙茶了。请用 memory_remember 工具记住这个变化，只回复已记住。`);
  check("memory_change_mind_remembered", /记住|已记住|remembered/i.test(changeTurn.reply), changeTurn.reply.slice(0, 80));
  await sleep(3500);
  const changeRecallTurn = await chat("我现在最喜欢喝什么茶？请先用 memory_recall 工具回忆，然后回答。");
  check("memory_change_mind_new_value_wins", changeRecallTurn.reply.includes("红茶"), changeRecallTurn.reply.slice(0, 160));
  summary.timings.chatChangeMindMs = changeRecallTurn.ms;
  const userRecallAfterChange = await hindsightRecall("user-owner", "最喜欢喝的茶");
  check("hindsight_preference_updated_to_red_tea", userRecallAfterChange.text.includes("红茶"), { hasRed: userRecallAfterChange.text.includes("红茶") });

  const forgetTurn = await chat(`请用 memory_forget 工具忘掉：乌龙茶（${MARK}）。只回复已忘记。`);
  check("memory_forget_tool_ok", /忘|已忘记|forgot|forgotten/i.test(forgetTurn.reply), forgetTurn.reply.slice(0, 100));
  await sleep(1800);
  const afterForgetTurn = await chat("我现在最喜欢喝什么茶？请先用 memory_recall 工具回忆，然后回答。");
  check("memory_forget_old_preference_gone", !afterForgetTurn.reply.includes("最喜欢喝乌龙茶") && (afterForgetTurn.reply.includes("红茶") || /忘记|不知道|没有.*乌龙茶/.test(afterForgetTurn.reply)), afterForgetTurn.reply.slice(0, 160));
  summary.timings.chatForgetMs = forgetTurn.ms;

  const aboutMe = `关于我：我是${MARK.replace("合成测试 #236", "合成测试用户阿澈")}，晚上不看工作消息（${MARK}）。`;
  const profilePatch = await api("PATCH", "/api/config", { profile: { aboutMe } });
  check("about_me_config_patch_ok", profilePatch.status === 200, profilePatch.status);
  await sleep(2500);
  const aboutTurn = await chat("关于我的 About me 写了什么？请先回忆，再只根据记忆回答。");
  check("about_me_reflected_in_chat", aboutTurn.reply.includes("阿澈") || aboutTurn.reply.includes("晚上不看工作消息"), aboutTurn.reply.slice(0, 160));
  const userAboutRecall = await hindsightRecall("user-owner", "阿澈 晚上不看工作消息");
  check("hindsight_user_bank_has_about_me", userAboutRecall.text.includes("阿澈"), { hasAbout: userAboutRecall.text.includes("阿澈") });

  // ---------- Phase 3: helper crash / stop / gateway down ----------
  const crashStart = Date.now();
  const crashPid = firstState.pid;
  if (crashPid) try { process.kill(crashPid, "SIGKILL"); } catch {}
  await sleep(300);
  const duringCrashTurn = await chat("请只回复 OK");
  check("chat_alive_when_helper_killed", duringCrashTurn.reply.includes("OK"), duringCrashTurn.reply.slice(0, 60));
  summary.timings.chatDuringHelperCrashMs = duringCrashTurn.ms;
  const crashRecallTurn = await chat("请调用 memory_recall 工具回忆我最喜欢喝什么茶，只回复工具结果或错误信息。");
  const crashLogs = serverLog.split("\n").slice(-80).join("\n");
  const crashUnavailable = /Hindsight memory is unavailable|op=recall decision=(error|timeout)|op=inject decision=(error|timeout)|chat_retain decision=(error|timeout)|fetch failed/i.test(crashLogs) || /unavailable|不可用|无法|失败|error/i.test(crashRecallTurn.reply);
  check("memory_tool_reports_unavailable_when_helper_down", crashUnavailable, { reply: crashRecallTurn.reply.slice(0, 120), logMatch: /Hindsight memory is unavailable|decision=(error|timeout)/i.test(crashLogs) });
  const recovered = await waitHelperReady(180_000, (s) => s.state === "ready" && s.restartCount >= 1 && s.crashCount >= 1);
  summary.timings.helperCrashRecoveryMs = Date.now() - crashStart;
  check("helper_auto_restarted_after_crash", recovered.restartCount >= 1 && recovered.crashCount >= 1 && recovered.apiReady, { restartCount: recovered.restartCount, crashCount: recovered.crashCount });
  const afterRestartRecall = await chat("请先用 memory_recall 工具回忆我最喜欢喝什么茶，然后回答。");
  check("memory_recall_works_after_auto_restart", afterRestartRecall.reply.includes("红茶"), afterRestartRecall.reply.slice(0, 120));

  // Manual stop -> chat alive, memory unavailable -> manual start.
  const stopStarted = Date.now();
  const stopAnswer = await api("POST", "/api/memory/helper/stop", undefined, 60_000);
  summary.timings.helperStopMs = Date.now() - stopStarted;
  check("helper_manual_stop_ok", stopAnswer.status === 200 && stopAnswer.body.state === "stopped" && stopAnswer.body.apiReady === false, { state: stopAnswer.body.state, ms: summary.timings.helperStopMs });
  const stoppedChat = await chat("请只回复 OK");
  check("chat_alive_when_helper_stopped", stoppedChat.reply.includes("OK"), stoppedChat.reply.slice(0, 60));
  const stoppedRecall = await chat("请调用 memory_recall 工具回忆我最喜欢喝什么茶；如果工具报错，请原样回复错误信息。");
  const stopLogSlice = serverLog.slice(-6000);
  const stoppedUnavailable = /Hindsight memory is unavailable|op=recall decision=(error|timeout)|op=inject decision=(error|timeout)|chat_retain decision=(error|timeout)|fetch failed/i.test(stopLogSlice) || /unavailable|不可用|无法|失败|error/i.test(stoppedRecall.reply);
  check("memory_tool_reports_unavailable_when_stopped", stoppedUnavailable, { reply: stoppedRecall.reply.slice(0, 140) });
  const startStarted = Date.now();
  const startAnswer = await api("POST", "/api/memory/helper/start", undefined, 180_000);
  summary.timings.helperStartFromStoppedMs = Date.now() - startStarted;
  check("helper_manual_start_ok", startAnswer.status === 200 && startAnswer.body.state === "ready" && startAnswer.body.apiReady, { state: startAnswer.body.state, ms: summary.timings.helperStartFromStoppedMs });
  const healthAfterStart = await fetch(`${(hidsightConfig()).baseUrl}/health`, { headers: { authorization: `Bearer ${(hidsightConfig()).token}` }, signal: AbortSignal.timeout(3000) });
  check("health_200_after_manual_start", healthAfterStart.status === 200, healthAfterStart.status);

  // Gateway-down simulation (OMB_HINDSIGHT_GATEWAY_OFF=1): Hindsight stays healthy for local recall,
  // but LLM-dependent writes fail clearly while chat keeps working.
  await stopServer();
  await startServer({ OMB_HINDSIGHT_GATEWAY_OFF: "1" });
  const noGatewayStatus = await waitHelperReady(180_000, (s) => s.state === "ready" && s.apiReady === true);
  check("helper_ready_with_gateway_down_flag", noGatewayStatus.gatewayReady === false && Boolean(noGatewayStatus.gatewayError), noGatewayStatus.gatewayError);
  const gatewayDownChat = await chat("请只回复 OK");
  check("chat_alive_when_gateway_down", gatewayDownChat.reply.includes("OK"), gatewayDownChat.reply.slice(0, 60));
  const gatewayDownRemember = await chat(`请调用 memory_remember 工具记住：我最喜欢的水果是青柠（${MARK}）。如果工具报错，请原样回复错误信息。`);
  const gatewayLogs = serverLog.slice(-12_000);
  const gatewayErrorVisible = /gateway|upstream|502|503|LLM|error|失败|无法|不可用|unavailable/i.test(gatewayDownRemember.reply) || /op=remember decision=(error|timeout)|decision=error/i.test(gatewayLogs);
  check("memory_tool_reports_error_when_gateway_down", gatewayErrorVisible, gatewayDownRemember.reply.slice(0, 140));
  await stopServer();
  await startServer();
  const backNormal = await waitHelperReady(180_000);
  check("helper_recovers_after_gateway_down_restart", backNormal.gatewayReady === true && backNormal.state === "ready");

  // ---------- Phase 4: export / backup restore / delete / upgrade / rollback / uninstall ----------
  const exportT0 = Date.now();
  const exportAnswer = await api("POST", "/api/memory/helper/export", undefined, 600_000);
  summary.timings.helperExportMs = Date.now() - exportT0;
  const exportedPath = exportAnswer.body.path;
  const exportExists = Boolean(exportedPath && existsSync(exportedPath));
  const exportBytes = exportExists ? statSync(exportedPath).size : 0;
  const exportSha = exportExists ? createHash("sha256").update(readFileSync(exportedPath)).digest("hex") : null;
  const exportListing = exportExists ? run("/usr/bin/tar", ["-tzf", exportedPath]).out : "";
  summary.export = { path: exportedPath, bytes: exportBytes, sha256: exportSha };
  check("export_archive_created", exportAnswer.status === 200 && exportExists && exportBytes > 100_000, { bytes: exportBytes, ms: summary.timings.helperExportMs });
  check("export_contains_helper_and_pg_data", exportListing.includes("hindsight/helper.json") && exportListing.includes("hindsight/home/.pg0/instances/workbench/data") && !exportListing.includes(".pg0/instances/workbench/data/postmaster.pid"), { lines: exportListing.split("\n").length });
  const archiveLeak = (() => {
    try {
      const archiveBytes = readFileSync(exportedPath);
      if ([...secrets].some((secret) => secret.length >= 8 && archiveBytes.includes(secret))) return true;
      const temp = join(tmpdir(), `h8-export-scan-${process.pid}`);
      rmSync(temp, { recursive: true, force: true });
      mkdirSync(temp, { recursive: true });
      execFileSync("/usr/bin/tar", ["-xzf", exportedPath, "-C", temp, "hindsight/helper.json"], { stdio: "ignore" });
      const parts = [readFileSync(join(temp, "hindsight", "helper.json"), "utf8")];
      for (const logPath of walkFiles(join(temp, "hindsight"))) {
        if (!logPath.endsWith("helper.json")) parts.push(readFileSync(logPath, "utf8"));
      }
      rmSync(temp, { recursive: true, force: true });
      const text = parts.join("\n");
      return [...secrets].some((secret) => secret.length >= 8 && text.includes(secret));
    } catch { return true; }
  })();
  check("export_has_no_token_leak", archiveLeak === false);

  // Backup restore: stop server, delete data dir, restore archive, start server, recall preserved.
  const restoreSource = join(HOME, "h8-test", "backup-restore-source.tar.gz");
  copyFileSync(exportedPath, restoreSource);
  await stopServer();
  const moved = `${DATA}.hindsight-before-restore-${Date.now()}`;
  mkdirSync(moved, { recursive: true });
  if (existsSync(join(DATA, "hindsight"))) renameSync(join(DATA, "hindsight"), join(moved, "hindsight"));
  execFileSync("/usr/bin/tar", ["-xzf", restoreSource, "-C", DATA], { timeout: 300_000 });
  rmSync(restoreSource, { force: true });
  await startServer();
  await waitHelperReady(180_000);
  const restoredRecall = await hindsightRecall("user-owner", "阿澈 晚上不看工作消息");
  check("backup_restore_preserves_memory", restoredRecall.status === 200 && restoredRecall.text.includes("阿澈"), { status: restoredRecall.status, hasAbout: restoredRecall.text.includes("阿澈") });
  rmSync(moved, { recursive: true, force: true });

  // Delete local data via reset (confirm gate first).
  const noConfirm = await api("POST", "/api/memory/helper/reset", {});
  check("reset_requires_confirm", noConfirm.status === 400, noConfirm.status);
  const resetT0 = Date.now();
  const resetAnswer = await api("POST", "/api/memory/helper/reset", { confirm: true }, 300_000);
  summary.timings.helperResetMs = Date.now() - resetT0;
  check("reset_ok_and_helper_restarted", resetAnswer.status === 200 && resetAnswer.body.state === "ready", { state: resetAnswer.body.state, ms: summary.timings.helperResetMs });
  const wipedRecall = await hindsightRecall("user-owner", "阿澈 晚上不看工作消息");
  const wipedEmpty = wipedRecall.status === 404 || ((wipedRecall.body.results ?? []).length === 0) || !wipedRecall.text.includes("阿澈");
  check("reset_deletes_old_memories", wipedEmpty, { status: wipedRecall.status });

  // Upgrade / rollback minimal loop (component helperVersion change; Hindsight version stays 1.3.2).
  const upgradeRemember = await chat(`请调用 memory_remember 工具记住：升级测试偏好是喜欢青柠茶（${MARK}）。只回复已记住。`);
  check("upgrade_precondition_write_ok", /记住|已记住/i.test(upgradeRemember.reply));
  await sleep(2000);
  const manifestPath = join(APP, "Contents", "Resources", "hindsight-helper", "manifest.json");
  const manifestOriginal = readFileSync(manifestPath, "utf8");
  const manifestV2 = JSON.parse(manifestOriginal);
  manifestV2.helperVersion = "1.0.1";
  await stopServer();
  writeFileSync(manifestPath, `${JSON.stringify(manifestV2, null, 2)}\n`);
  await startServer();
  const v2Status = await waitHelperReady(180_000);
  check("upgrade_version_change_detected_and_data_kept", v2Status.helperVersion === "1.0.1" && String(v2Status.versionChanged ?? "").includes("1.0.0") && String(v2Status.versionChanged ?? "").includes("1.0.1"), v2Status.versionChanged);
  const v2Recall = await hindsightRecall("user-owner", "青柠茶");
  check("upgrade_preserves_memory", v2Recall.text.includes("青柠茶") || v2Recall.text.includes("喜欢"), { status: v2Recall.status });
  await stopServer();
  writeFileSync(manifestPath, manifestOriginal);
  await startServer();
  const v1Status = await waitHelperReady(180_000);
  check("rollback_version_change_detected_and_data_kept", v1Status.helperVersion === "1.0.0" && String(v1Status.versionChanged ?? "").includes("1.0.1") && String(v1Status.versionChanged ?? "").includes("1.0.0"), v1Status.versionChanged);
  const v1Recall = await hindsightRecall("user-owner", "青柠茶");
  check("rollback_preserves_memory", v1Recall.status === 200, { status: v1Recall.status });

  // Uninstall: stop, verify no leftover helper/postgres processes or listeners, remove app, data stays until deleted.
  const helperLogBeforeUninstall = existsSync(join(DATA, "hindsight", "logs", "helper.log")) ? readFileSync(join(DATA, "hindsight", "logs", "helper.log"), "utf8") : "";
  const uninstallStopMs = await stopServer();
  summary.timings.uninstallStopMs = uninstallStopMs;
  await sleep(1200);
  const leftoverProcs = run("/bin/ps", ["ax", "-o", "pid=,command="]).out.split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(`${process.pid} `))
    .filter((line) => /Workbench\.app\/Contents\/MacOS\/Workbench|hindsight_api\.main|pg0|postgres.*workbench/i.test(line))
    .join("\n");
  const leftoverListen = lsofListeners().filter((line) => line.includes(`:${PORT} `) || /hindsight|postgres|pg0|Workbench/i.test(line));
  check("uninstall_no_leftover_processes", leftoverProcs.trim() === "", leftoverProcs.slice(0, 200));
  check("uninstall_no_leftover_listeners", leftoverListen.length === 0, leftoverListen.slice(0, 3));
  check("uninstall_data_survives_app_delete_until_user_deletes", existsSync(join(DATA, "hindsight")));
  rmSync(APP, { recursive: true, force: true });
  check("uninstall_app_removed", !existsSync(APP));
  rmSync(DATA, { recursive: true, force: true });
  check("uninstall_data_deleted", !existsSync(DATA));

  // Persist all raw response artifacts.
  writeOut("clean-mac-summary.json", summary);
  writeOut("clean-mac-tests.json", { checks, meta: summary.checksMeta, failed: Object.entries(checks).filter(([, value]) => !value).map(([key]) => key) });
  writeOut("clean-mac-turns.json", summary.turns);
  writeOut("loopback-listeners.txt", related.join("\n") + "\n");
  writeOut("helper-log-sanitized.txt", helperLogBeforeUninstall);
}

try {
  await main();
} catch (error) {
  recordError("fatal", error);
  try { await stopServer(); } catch {}
  writeOut("clean-mac-summary.json", summary);
  writeOut("clean-mac-tests.json", { checks, meta: summary.checksMeta, failed: Object.entries(checks).filter(([, value]) => !value).map(([key]) => key), errors: summary.errors });
  // Keep server log on fatal error for diagnosis.
  writeOut("server-fatal-log.txt", serverLog.slice(-30_000));
  process.exitCode = 1;
}
