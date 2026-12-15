// H6 #234 real DeepSeek chat turn latency probe: isolated Workbench server + isolated Hindsight 1.3.2.
// Runs the same 3 user turns in three modes: baseline (no Hindsight configured), healthy Hindsight (live helper),
// and dead helper (OMB_HINDSIGHT_URL at a closed port). Measures first update + total wall and confirms replies.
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
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(HERE, "raw", "chat-perf.json");
const MARK = "（合成测试 #234）";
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
  message: "请只回复 OK 两个字",
  isolation: "temporary HOME/DSH_HOME/OMB_DATA_DIR + isolated Hindsight/pg0; real credentials copied in, never printed; cleaned after",
  modes: [] as unknown[],
  error: null as string | null,
};

async function runWorkbenchMode(mode: "baseline" | "healthy" | "dead", hindsightEnv: Record<string, string>): Promise<unknown> {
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
    await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`server exited ${child.exitCode}: ${logText().slice(-2000)}`); })() : (await api("GET", "/api/health")).status === 200, 40_000, `${mode} health`);
    await waitFor(async () => {
      const health = await api("GET", "/api/health/engines");
      return Number((health.body as { engines?: number }).engines ?? 0) >= 1;
    }, 60_000, `${mode} engines`);
    const bots = (await api("GET", "/api/bots")).body.bots as Array<{ id: string; threadId: string }>;
    const bot = bots[0]!;
    const patched = await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { instanceId: "deepseek", model: "deepseek-account/deepseek-flash" } });
    if (patched.status !== 200) throw new Error(`patch model failed: ${patched.status} ${JSON.stringify(patched.body)}`);
    if (mode === "healthy") {
      const client = createHindsightClient({ baseUrl, token, timeoutMs: 30_000 });
      for (const bank of [`mem-${bot.id}`, "user-owner"]) {
        await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bank)}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记合成测试中确认的事实。", observations_mission: "只记合成测试中确认的事实。", reflect_mission: "只依据记忆回答。" }) });
      }
      await client.retain(`mem-${bot.id}`, { items: [{ content: `${MARK}我最喜欢喝的茶是乌龙茶。`, document_id: "perf:tea", tags: ["scope:bot"], observation_scopes: [["scope:bot"]], metadata: { botId: bot.id, threadId: bot.threadId, source: "h6-chat-perf" }, timestamp: new Date().toISOString() }] });
      await client.retain("user-owner", { items: [{ content: `${MARK}关于我：偏好简洁回答，先给结论。`, document_id: "about-me", tags: ["scope:user"], observation_scopes: [["scope:user"]], metadata: { kind: "profile-document", source: "h6-chat-perf" }, update_mode: "replace" }] });
      await waitFor(async () => {
        try { const doc = await client.getDocument("user-owner", "about-me"); return doc.original_text?.includes("偏好简洁回答") ? doc : null; } catch { return null; }
      }, 30_000, "healthy seed about-me");
      await waitFor(async () => { const listed = await client.listMemories(`mem-${bot.id}`, { documentId: "perf:tea", limit: 10 }); return listed.items.length ? listed : null; }, 60_000, "healthy seed bot fact");
    }
    const runs: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 3; i += 1) {
      const beforeLogLength = logText().length;
      const before = (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).body.messages as Array<{ role: string; kind: string }>;
      const priorReplies = before.filter((m) => m.role === "bot" && m.kind === "text").length;
      const started = Date.now();
      const sent = await api("POST", `/api/bots/${bot.id}/messages`, { text: "请只回复 OK 两个字" });
      if (sent.status !== 202) throw new Error(`send failed: ${sent.status} ${JSON.stringify(sent.body)}`);
      const messages = await waitFor(async () => {
        const all = (await api("GET", `/api/threads/${bot.threadId}/messages?limit=100`)).body.messages as Array<{ role: string; kind: string; text?: string }>;
        const replies = all.filter((m) => m.role === "bot" && m.kind === "text");
        return replies.length > priorReplies ? all : null;
      }, 180_000, `${mode} reply ${i}`);
      const wallMs = Date.now() - started;
      const reply = messages.filter((m) => m.role === "bot" && m.kind === "text").at(-1);
      const perfLines = logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[perf] engine turn"));
      const parsePerf = (key: string) => { const line = perfLines.at(-1) ?? ""; const match = new RegExp(`${key}\\s+(\\d+)\\s+ms`).exec(line); return match ? Number(match[1]) : null; };
      const memoryLines = logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[memory]")).map(sanitize);
      runs.push({ run: i, wallMs, promptToFirstUpdateMs: parsePerf("prompt to first update"), totalMs: parsePerf("total"), replyText: reply?.text ?? "", memoryLogCount: memoryLines.length, memoryLogsSample: memoryLines.slice(0, 6) });
    }
    return { mode, runs, serverLogTail: mode === "healthy" ? undefined : undefined };
  } finally {
    child.kill("SIGTERM");
    await new Promise((done) => setTimeout(done, 2000));
    try { child.kill("SIGKILL"); } catch {}
  }
}

try {
  await waitFor(async () => {
    if (hExited) throw new Error(`hindsight exited ${hExited}`);
    try { const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return response.status === 200 ? true : null; } catch { return null; }
  }, 900_000, "Hindsight health", 1000);
  (result.modes as unknown[]).push(await runWorkbenchMode("baseline", {}));
  (result.modes as unknown[]).push(await runWorkbenchMode("healthy", { OMB_HINDSIGHT_URL: baseUrl, OMB_HINDSIGHT_TOKEN: token }));
  const deadPort = await freePort();
  (result.modes as unknown[]).push(await runWorkbenchMode("dead", { OMB_HINDSIGHT_URL: `http://127.0.0.1:${deadPort}`, OMB_HINDSIGHT_TOKEN: "dead-probe-token" }));
} catch (error) {
  result.error = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  process.exitCode = 1;
} finally {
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
  console.log(text.slice(0, 8000));
  if (result.error) console.error(result.error);
}
