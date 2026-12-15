// H5 #233: real DeepSeek chat turn in an isolated Workbench fixture while the Hindsight helper and
// local gateway are stopped (with OMB_HINDSIGHT_URL/TOKEN configured to the dead port): verifies
// first token and reply do not depend on them and the memory degradation decisions are logged.
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const workbench = join(repoRoot, "workbench");
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, "degradation-chat.json");
const deadPorts = (process.env.DEAD_PORTS ?? "").split(",").map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0);
const dshCli = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
const root = mkdtempSync(join(tmpdir(), "omb-232-degrade-"));
const tempHome = join(root, "home");
const tempDataDir = join(root, "data");
const temp = join(root, "tmp");
mkdirSync(join(tempHome, ".dsh", "profiles"), { recursive: true });
mkdirSync(temp, { recursive: true });
mkdirSync(tempDataDir, { recursive: true });
const credentials = join(realDshHome, ".credentials.yaml");
if (!existsSync(credentials)) throw new Error(`no DeepSeek credentials at ${credentials}; cannot run a real model probe`);
copyFileSync(credentials, join(tempHome, ".dsh", ".credentials.yaml"));
cpSync(join(realDshHome, "profiles", "acp"), join(tempHome, ".dsh", "profiles", "acp"), { recursive: true });
writeFileSync(join(tempDataDir, "config.json"), JSON.stringify({
  features: { smartSetupChoices: false },
  instances: { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: dshCli } } },
}, null, 2));

const port = await new Promise((resolvePort) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const assigned = server.address().port;
    server.close(() => resolvePort(assigned));
  });
});
const url = `http://127.0.0.1:${port}`;
const logPath = join(root, "server.log");
const logFd = openSync(logPath, "a", 0o600);
const env = {
  HOME: tempHome,
  DSH_HOME: join(tempHome, ".dsh"),
  OMB_DATA_DIR: tempDataDir,
  OMB_PORT: String(port),
  OMB_WEBHOOK_PORT: String(port + 1),
  OMB_DISABLE_ANNOUNCEMENTS: "1",
  OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
  TMPDIR: temp,
  TMP: temp,
  TEMP: temp,
  PATH: process.env.PATH,
  LANG: process.env.LANG || "en_US.UTF-8",
  LC_ALL: process.env.LC_ALL || "en_US.UTF-8",
  TZ: process.env.TZ || "Asia/Shanghai",
  ...(process.env.OMB_HINDSIGHT_URL ? { OMB_HINDSIGHT_URL: process.env.OMB_HINDSIGHT_URL } : {}),
  ...(process.env.OMB_HINDSIGHT_TOKEN ? { OMB_HINDSIGHT_TOKEN: process.env.OMB_HINDSIGHT_TOKEN } : {}),
  ...(process.env.OMB_HINDSIGHT_AUTORECALL_TIMEOUT_MS ? { OMB_HINDSIGHT_AUTORECALL_TIMEOUT_MS: process.env.OMB_HINDSIGHT_AUTORECALL_TIMEOUT_MS } : {}),
};
const child = spawn(process.execPath, ["--experimental-strip-types", "server/index.ts"], { cwd: workbench, env, stdio: ["ignore", logFd, logFd] });
closeSync(logFd);
const logText = () => { try { return readFileSync(logPath, "utf8"); } catch { return ""; } };
const wait = async (fn, ms, label) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}\n${logText().slice(-3000)}`);
    try { const value = await fn(); if (value) return value; } catch {}
    await new Promise((done) => setTimeout(done, 400));
  }
  throw new Error(`timeout waiting for ${label}`);
};
const api = async (method, path, body) => {
  const response = await fetch(url + path, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), origin: url },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: response.status, body: json };
};
const result = {
  meta: {
    ranAt: new Date().toISOString(),
    commit: (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return "unknown"; } })(),
    mock: false,
    engine: "DeepSeek Harness dsh 0.3.0-rc.2 via Workbench deepseekAgent ACP driver (real model call)",
    model: "deepseek-account/deepseek-flash",
    isolation: "temporary HOME/DSH_HOME/OMB_DATA_DIR; real credentials copied in, never printed; temp dir removed",
    deadDependencyProbes: [],
    runs: [],
    error: null,
    hindsightConfiguredForProbe: Boolean(process.env.OMB_HINDSIGHT_URL && process.env.OMB_HINDSIGHT_TOKEN),
    hindsightUrlSet: Boolean(process.env.OMB_HINDSIGHT_URL),
    memoryDegradationLogs: [],
  },
};
try {
  for (const deadPort of deadPorts) {
    for (const [label, deadUrl] of [["hindsight", `http://127.0.0.1:${deadPort}/health`], ["gateway", `http://127.0.0.1:${deadPort}/v1/chat/completions`]]) {
      try {
        const response = await fetch(deadUrl, { signal: AbortSignal.timeout(1500) });
        result.meta.deadDependencyProbes.push({ dependency: label, url: deadUrl, reachable: true, status: response.status });
      } catch (error) {
        result.meta.deadDependencyProbes.push({ dependency: label, url: deadUrl, reachable: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  await wait(async () => (await api("GET", "/api/health")).status === 200, 30_000, "health");
  await wait(async () => (await api("GET", "/api/health/engines")).body?.engines >= 1, 60_000, "engines");
  const seeded = (await api("GET", "/api/bots")).body.bots[0];
  const patched = await api("PATCH", `/api/bots/${seeded.id}`, { modelSelection: { instanceId: "deepseek", model: "deepseek-account/deepseek-flash" } });
  if (patched.status !== 200) throw new Error(`patch model failed: ${patched.status}`);
  for (let i = 1; i <= 3; i += 1) {
    const beforeLogLength = logText().length;
    const before = (await api("GET", `/api/threads/${seeded.threadId}/messages?limit=100`)).body.messages;
    const priorReplies = before.filter((m) => m.role === "bot" && m.kind === "text").length;
    const started = Date.now();
    const sent = await api("POST", `/api/bots/${seeded.id}/messages`, { text: "只回复 OK" });
    if (sent.status !== 202) throw new Error(`send failed: ${sent.status} ${JSON.stringify(sent.body)}`);
    const messages = await wait(async () => {
      const all = (await api("GET", `/api/threads/${seeded.threadId}/messages?limit=100`)).body.messages;
      const replies = all.filter((m) => m.role === "bot" && m.kind === "text");
      return replies.length > priorReplies ? all : null;
    }, 180_000, `reply ${i}`);
    const wallMs = Date.now() - started;
    const reply = messages.filter((m) => m.role === "bot" && m.kind === "text").at(-1);
    const perfLines = logText().slice(beforeLogLength).split("\n").filter((line) => line.includes("[perf] engine turn"));
    const parsePerf = (key) => {
      const line = perfLines.at(-1) ?? "";
      const match = new RegExp(`${key}\\s+(\\d+)\\s+ms`).exec(line);
      return match ? Number(match[1]) : null;
    };
    result.meta.runs.push({
      run: i,
      wallMs,
      promptToFirstUpdateMs: parsePerf("prompt to first update"),
      totalMs: parsePerf("total"),
      replyText: reply?.text ?? "",
      perfLines,
    });
    result.meta.memoryDegradationLogs = logText().split("\n").filter((line) => line.includes("[memory]")).slice(-20);
  }
} catch (error) {
  result.meta.error = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  await new Promise((done) => setTimeout(done, 2000));
  try { child.kill("SIGKILL"); } catch {}
  writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
  rmSync(root, { recursive: true, force: true });
  console.log(JSON.stringify({ outPath, error: result.meta.error, runs: result.meta.runs, probes: result.meta.deadDependencyProbes, memoryLogs: result.meta.memoryDegradationLogs }, null, 2));
}
