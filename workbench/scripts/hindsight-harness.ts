// Local Hindsight 1.3.2 dev harness: embedded pg0 + loopback daemon. Used by hindsight-dev and hindsight-smoke.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { dirname, join, resolve } from "node:path";

export const HINDSIGHT_API_VERSION = "1.3.2";
export const EMBEDDINGS_LOCAL_MODEL = "BAAI/bge-small-en-v1.5";
export const RERANKER_LOCAL_MODEL = "hindsight-ai/hs-rerank-1";

export interface HindsightPaths {
  dataDir: string;
  homeDir: string;
  modelDir: string;
  logDir: string;
  tmpDir: string;
  logFile: string;
}

export function hindsightPaths(dataDir: string): HindsightPaths {
  const root = resolve(dataDir);
  const paths = {
    dataDir: root,
    homeDir: join(root, "home"),
    modelDir: join(root, "models"),
    logDir: join(root, "logs"),
    tmpDir: join(root, "tmp"),
    logFile: join(root, "logs", "hindsight.log"),
  };
  for (const dir of [root, paths.homeDir, paths.modelDir, paths.logDir, paths.tmpDir]) mkdirSync(dir, { recursive: true });
  return paths;
}

export function findFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        rejectPort(new Error("failed to allocate a loopback port"));
        return;
      }
      const port = address.port;
      probe.close(() => resolvePort(port));
    });
  });
}

function waitForTcp(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolveReady, rejectReady) => {
    const tryOnce = () => {
      const socket = createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolveReady();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() >= deadline) rejectReady(new Error(`port ${port} did not open within ${timeoutMs}ms`));
        else setTimeout(tryOnce, 150);
      });
    };
    tryOnce();
  });
}

export async function waitForHealth(baseUrl: string, timeoutMs: number, isAlive: () => boolean): Promise<{ status: number; body: string; elapsedMs: number }> {
  const started = performance.now();
  const deadline = Date.now() + timeoutMs;
  let last = "no response";
  while (Date.now() < deadline) {
    if (!isAlive()) throw new Error(`Hindsight exited before becoming healthy (${last})`);
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) });
      const body = await response.text();
      if (response.status === 200) return { status: 200, body, elapsedMs: Math.round(performance.now() - started) };
      last = `HTTP ${response.status}: ${body.slice(0, 200)}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 350));
  }
  throw new Error(`Hindsight did not answer /health 200 within ${timeoutMs}ms (${last})`);
}

export interface EmbeddedPg {
  port: number;
  databaseUrl: string;
  startedMs: number;
  startLog: string;
  stop(): Promise<void>;
}

export interface EmbeddedPgOptions {
  paths: HindsightPaths;
  pythonBin: string;
  baseEnv?: Record<string, string | undefined>;
}

function pg0Environment(paths: HindsightPaths, baseEnv: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return { ...baseEnv, HOME: paths.homeDir, TMPDIR: paths.tmpDir, PG0_PASSWORD: "hindsight" };
}

export function findPg0Binary(pythonBin: string, env: NodeJS.ProcessEnv): string {
  const found = spawnSync(pythonBin, ["-c", "import pg0; print(pg0._find_pg0())"], { env, encoding: "utf8" });
  const path = found.status === 0 ? found.stdout.trim().split(/\r?\n/).pop() ?? "" : "";
  if (!path || !existsSync(path)) throw new Error(`pg0 binary not found via ${pythonBin}: ${found.stderr || found.stdout}`);
  return path;
}

/** Starts pg0's embedded PostgreSQL directly; Hindsight then gets a postgresql:// URL instead of relying on pg0's own liveness probe. */
export async function startEmbeddedPg(options: EmbeddedPgOptions): Promise<EmbeddedPg> {
  const { paths } = options;
  const env = pg0Environment(paths, options.baseEnv ?? process.env);
  const pg0 = findPg0Binary(options.pythonBin, env);
  const port = await findFreePort();
  const started = performance.now();
  const result = spawnSync(
    pg0,
    ["start", "--name", "hindsight", "--username", "hindsight", "--password", "hindsight", "--database", "hindsight", "--port", String(port)],
    { env, encoding: "utf8", timeout: 90_000 },
  );
  const startLog = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0) throw new Error(`pg0 start failed (${result.status ?? result.signal}): ${startLog.slice(-1200)}`);
  await waitForTcp(port, 20_000);
  const startedMs = Math.round(performance.now() - started);
  const instanceDir = join(paths.homeDir, ".pg0", "instances", "hindsight", "data");
  const installationRoot = join(paths.homeDir, ".pg0", "installation");
  const stop = async () => {
    let pgCtl: string | null = null;
    try {
      for (const version of readdirSync(installationRoot)) {
        const candidate = join(installationRoot, version, "bin", "pg_ctl");
        if (existsSync(candidate)) pgCtl = candidate;
      }
    } catch {
      pgCtl = null;
    }
    if (pgCtl && existsSync(join(instanceDir, "postmaster.pid"))) {
      const stopped = spawnSync(pgCtl, ["-D", instanceDir, "stop", "-m", "fast", "-w"], { env, encoding: "utf8", timeout: 20_000 });
      if (stopped.status === 0) return;
    }
    try {
      const pid = Number.parseInt(readFileSync(join(instanceDir, "postmaster.pid"), "utf8").split(/\r?\n/)[0] ?? "", 10);
      if (Number.isInteger(pid) && pid > 1) process.kill(pid, "SIGTERM");
    } catch {
      // Already stopped.
    }
  };
  return {
    port,
    databaseUrl: `postgresql://hindsight:hindsight@127.0.0.1:${port}/hindsight`,
    startedMs,
    startLog,
    stop,
  };
}

export interface HindsightDaemon {
  baseUrl: string;
  port: number;
  startedMs: number;
  health: { status: number; body: string; elapsedMs: number };
  logFile: string;
  child: ChildProcess;
  tailLog(lines?: number): string;
  stop(): Promise<void>;
}

export interface HindsightDaemonOptions {
  paths: HindsightPaths;
  hindsightBin: string;
  databaseUrl: string;
  gatewayBaseUrl: string;
  gatewayToken: string;
  model?: string;
  env?: Record<string, string | null | undefined>;
  startTimeoutMs?: number;
}

export async function startHindsightDaemon(options: HindsightDaemonOptions): Promise<HindsightDaemon> {
  const { paths } = options;
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const started = performance.now();
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const [name, value] of Object.entries(options.env ?? {})) {
    if (value === null || value === undefined) delete childEnv[name];
    else childEnv[name] = value;
  }
  Object.assign(childEnv, {
    HOME: paths.homeDir,
    TMPDIR: paths.tmpDir,
    HF_HOME: paths.modelDir,
    HINDSIGHT_API_HOST: "127.0.0.1",
    HINDSIGHT_API_PORT: String(port),
    HINDSIGHT_API_DATABASE_URL: options.databaseUrl,
    HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true",
    HINDSIGHT_API_ENABLE_DOCUMENT_IMPORT_API: "true",
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local",
    HINDSIGHT_API_RERANKER_PROVIDER: "local",
    HINDSIGHT_API_EMBEDDINGS_LOCAL_MODEL: EMBEDDINGS_LOCAL_MODEL,
    HINDSIGHT_API_RERANKER_LOCAL_MODEL: RERANKER_LOCAL_MODEL,
    HINDSIGHT_API_LLM_PROVIDER: "openai",
    HINDSIGHT_API_LLM_BASE_URL: options.gatewayBaseUrl,
    HINDSIGHT_API_LLM_API_KEY: options.gatewayToken,
    HINDSIGHT_API_LLM_MODEL: options.model ?? "deepseek-flash",
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000",
    HINDSIGHT_API_ACCESS_LOG: "false",
    HINDSIGHT_API_LOG_LEVEL: "info",
  });
  delete childEnv.HINDSIGHT_API_ENABLE_SESSIONS;
  const log = createWriteStream(paths.logFile, { flags: "w" });
  const child = spawn(options.hindsightBin, ["--host", "127.0.0.1", "--port", String(port), "--no-access-log"], {
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk) => log.write(chunk));
  child.stderr?.on("data", (chunk) => log.write(chunk));
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const tailLog = (lines = 30) => {
    try {
      return readFileSync(paths.logFile, "utf8").split(/\r?\n/).slice(-lines).join("\n");
    } catch {
      return "";
    }
  };
  let health: { status: number; body: string; elapsedMs: number };
  try {
    health = await waitForHealth(baseUrl, options.startTimeoutMs ?? 240_000, () => !exited);
  } catch (error) {
    child.kill("SIGTERM");
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n--- Hindsight log tail ---\n${tailLog(50)}`);
  }
  const startedMs = Math.round(performance.now() - started);
  const stop = async () => {
    log.end();
    if (exited) return;
    child.kill("SIGTERM");
    const finished = await new Promise<boolean>((resolveExit) => {
      const timer = setTimeout(() => resolveExit(false), 8000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolveExit(true);
      });
    });
    if (!finished) child.kill("SIGKILL");
  };
  return { baseUrl, port, startedMs, health, logFile: paths.logFile, child, tailLog, stop };
}

export interface HttpResult<T = unknown> {
  status: number;
  ok: boolean;
  json: T | null;
  text: string;
  latencyMs: number;
}

export async function httpJson<T = unknown>(
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  timeoutMs = 120_000,
): Promise<HttpResult<T>> {
  const started = performance.now();
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json: T | null = null;
  try {
    json = text ? (JSON.parse(text) as T) : null;
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json, text, latencyMs: Math.round(performance.now() - started) };
}

export interface OperationResult {
  operationId: string;
  status: string;
  elapsedMs: number;
  attempts: number;
  operation: Record<string, unknown> | null;
}

export async function pollOperation(
  baseUrl: string,
  bankId: string,
  operationId: string,
  timeoutMs = 240_000,
): Promise<OperationResult> {
  const started = performance.now();
  let attempts = 0;
  let last: Record<string, unknown> | null = null;
  while (performance.now() - started < timeoutMs) {
    attempts += 1;
    const result = await httpJson<Record<string, unknown>>(baseUrl, "GET", `/v1/default/banks/${encodeURIComponent(bankId)}/operations/${encodeURIComponent(operationId)}`, undefined, {}, 30_000);
    if (result.ok && result.json) {
      last = result.json;
      const status = String(result.json.status ?? "").toLowerCase();
      if (["completed", "succeeded", "done", "failed", "cancelled", "canceled"].includes(status)) {
        return { operationId, status, elapsedMs: Math.round(performance.now() - started), attempts, operation: last };
      }
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 300));
  }
  return { operationId, status: "timeout", elapsedMs: Math.round(performance.now() - started), attempts, operation: last };
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return sorted[index]!;
}

export function summarizeLatency(values: readonly number[]): { count: number; min: number; p50: number; p95: number; max: number; mean: number } {
  if (values.length === 0) return { count: 0, min: 0, p50: 0, p95: 0, max: 0, mean: 0 };
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    count: values.length,
    min: Math.min(...values),
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    max: Math.max(...values),
    mean: Math.round((total / values.length) * 10) / 10,
  };
}

export function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join("«redacted»");
  }
  return out;
}

export interface ZipEntry {
  name: string;
  data: Buffer;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal STORE-only ZIP writer for Hindsight's schema-v1 transfer archive. */
export function makeZip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const crc = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    locals.push(local, data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

export function pythonOf(hindsightBin: string): string {
  return join(dirname(resolve(hindsightBin)), "python");
}
