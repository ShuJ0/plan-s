// Local Hindsight runtime helper (H8 #236): supervises the bundled Python runtime
// (hindsight-api 1.3.2 + pg0 embedded PostgreSQL + local embedding/rerank models),
// puts a loopback-only bearer-token auth proxy in front of it, and exposes a small
// state machine for Workbench (start / health / stop / auto-restart / export / reset).
//
// Security: the helper bearer token and the LLM gateway token live only in memory
// (and the helper bearer token is persisted by the caller next to baseUrl in
// Workbench config). Neither token is ever written to helper logs or Hindsight config.
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createNetServer } from "node:net";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { startHindsightLlmGateway, type GatewayUpstream, type RunningGateway } from "./llm-gateway.ts";

type Env = Record<string, string | undefined>;

export interface HindsightHelperManifest {
  schemaVersion: number;
  helperVersion: string;
  hindsightVersion: string;
  pythonVersion?: string;
  uvVersion?: string;
  pg0Version?: string;
  arch?: string;
  models?: string[];
  builtAt?: string;
}

export interface HindsightHelperLayout {
  kind: "bundle" | "dev";
  root: string;
  manifest: HindsightHelperManifest;
  /** Bundle layout: standalone python binary + site-packages directory. */
  python?: string;
  siteDir?: string;
  /** Dev layout: an existing hindsight-api entry point (H4 venv / uvx). */
  hindsightBin?: string;
  pg0Bin: string;
  /** Bundled model cache (copied into the data dir on first start) or dev cache dir. */
  modelsDir?: string;
}

export type HindsightHelperState = "stopped" | "starting" | "ready" | "restarting" | "error" | "not-installed";

export interface HindsightHelperStatus {
  mode: "local" | "remote" | "off";
  state: HindsightHelperState;
  helperInstalled: boolean;
  helperKind?: "bundle" | "dev";
  helperVersion?: string;
  hindsightVersion?: string;
  dataDir?: string;
  baseUrl?: string;
  tokenConfigured: boolean;
  desiredRunning: boolean;
  apiReady: boolean;
  gatewayReady: boolean;
  gatewayError?: string;
  pid?: number;
  startupMs?: number;
  lastHealthLatencyMs?: number;
  lastHealthAt?: string;
  readyAt?: string;
  lastError?: string;
  restartCount: number;
  crashCount: number;
  autoRestart: boolean;
  logPath?: string;
  versionChanged?: string;
  privacy: string;
}

export interface HindsightHelperOptions {
  /** Workbench data dir (the helper keeps everything under `<dataDir>/hindsight/`). */
  dataDir: string;
  env?: Env;
  resourcesPath?: string;
  log?: (line: string) => void;
  /** Persist baseUrl + bearer token (+ mode local) in Workbench config; never called with the LLM key. */
  persistEndpoint?: (endpoint: { mode: "local"; baseUrl: string; token: string }) => void;
  existingBaseUrl?: string;
  existingToken?: string;
  gatewayUpstream?: () => GatewayUpstream;
  llmModel?: string;
  healthTimeoutMs?: number;
  autoRestart?: boolean;
  maxRestartsPerWindow?: number;
  restartWindowMs?: number;
  /** Test seam: override the health probe fetch. */
  fetchImpl?: typeof fetch;
}

export interface HindsightHelper {
  readonly baseUrl: string;
  readonly token: string;
  readonly dataDir: string;
  readonly helperRoot: string;
  prepare(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  exportData(): Promise<{ path: string; bytes: number; createdAt: string }>;
  resetData(): Promise<void>;
  status(mode?: "local" | "remote" | "off"): HindsightHelperStatus;
  logs(lines?: number): { path: string; lines: string[] };
  close(): Promise<void>;
}

export const HINDSIGHT_HELPER_PRIVACY = "Memory stays on this computer under ~/.workbench/hindsight (the embedded PostgreSQL data, the local embedding/rerank models and helper logs). Nothing is sent to plan-s. Hindsight calls only the model you configured in Workbench, through a loopback-only gateway on this machine. Export archives the local data; Delete removes it from this computer.";

const PG_INSTANCE_NAME = "workbench";
const PG_USER = "hindsight";
const PG_PASSWORD = "hindsight";
const PG_DATABASE = "hindsight";

function envOf(options: HindsightHelperOptions): Env {
  return options.env ?? process.env;
}

function defaultResourcesPath(env: Env): string | undefined {
  if (env.OMB_RESOURCES_PATH) return env.OMB_RESOURCES_PATH;
  const candidate = (process as unknown as { resourcesPath?: string }).resourcesPath;
  return typeof candidate === "string" && candidate ? candidate : undefined;
}

function moduleDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function findPythonIn(root: string): string | undefined {
  const pythonRoot = join(root, "python");
  if (!existsSync(pythonRoot)) return undefined;
  try {
    for (const entry of readdirSync(pythonRoot)) {
      for (const name of ["python3.12", "python3"]) {
        const candidate = join(pythonRoot, entry, "bin", name);
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readManifest(root: string): HindsightHelperManifest | null {
  try {
    const parsed = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as Partial<HindsightHelperManifest>;
    if (!parsed || parsed.schemaVersion !== 1 || typeof parsed.helperVersion !== "string" || typeof parsed.hindsightVersion !== "string") return null;
    return parsed as HindsightHelperManifest;
  } catch {
    return null;
  }
}

function findPg0ViaPython(python: string): string | null {
  if (!existsSync(python)) return null;
  try {
    const path = execFileSync(python, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8", timeout: 10_000 }).trim();
    return path && existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/** Finds the bundled helper (Resources/hindsight-helper or dist-native) or a dev hindsight-api binary. */
export function resolveHindsightHelperLayout(env: Env = process.env, resourcesPath?: string): HindsightHelperLayout | null {
  if (env.OMB_HINDSIGHT_HELPER_DISABLE === "1") return null;
  const bundleAt = (root: string): HindsightHelperLayout | null => {
    const manifest = readManifest(root);
    if (!manifest) return null;
    const python = findPythonIn(root);
    const siteDir = join(root, "site");
    const pg0Bin = join(siteDir, "pg0", "bin", "pg0");
    if (!python || !existsSync(siteDir) || !existsSync(pg0Bin)) return null;
    const modelsDir = existsSync(join(root, "models")) ? join(root, "models") : undefined;
    return { kind: "bundle", root, manifest, python, siteDir, pg0Bin, ...(modelsDir ? { modelsDir } : {}) };
  };
  const devBin = env.HINDSIGHT_API_BIN?.trim();
  const devLayout = (): HindsightHelperLayout | null => {
    if (!devBin || !existsSync(devBin)) return null;
    const binDir = dirname(devBin);
    const siblingPython = join(binDir, "python");
    const pg0Bin = env.PG0_BIN?.trim() || findPg0ViaPython(siblingPython) || "pg0";
    return {
      kind: "dev",
      root: binDir,
      hindsightBin: devBin,
      manifest: {
        schemaVersion: 1,
        helperVersion: "dev",
        hindsightVersion: "1.3.2",
        ...(env.HINDSIGHT_HF_HOME ? { models: [env.HINDSIGHT_HF_HOME] } : {}),
      },
      pg0Bin,
      ...(env.HINDSIGHT_HF_HOME ? { modelsDir: env.HINDSIGHT_HF_HOME } : {}),
    };
  };
  if (env.OMB_HINDSIGHT_HELPER_DIR) {
    return bundleAt(resolve(env.OMB_HINDSIGHT_HELPER_DIR));
  }
  // Explicit dev binary (H4 venv / uvx) wins over the bundled tree for local fallback.
  if (env.HINDSIGHT_API_BIN) return devLayout();
  const candidates: string[] = [];
  const res = resourcesPath ?? defaultResourcesPath(env);
  if (res) candidates.push(join(res, "hindsight-helper"));
  const here = moduleDir();
  const platformArch = `${process.platform}-${process.arch}`;
  candidates.push(
    resolve(here, "..", "..", "dist-native", "hindsight", platformArch),
    resolve(here, "..", "dist-native", "hindsight", platformArch),
    resolve(process.cwd(), "dist-native", "hindsight", platformArch),
  );
  for (const root of candidates) {
    const found = bundleAt(root);
    if (found) return found;
  }
  return devLayout();
}

function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 8 && out.includes(secret)) out = out.split(secret).join("[REDACTED]");
  // Strip terminal colour/control sequences from Hindsight startup banners before writing logs.
  out = out.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g"), "");
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [REDACTED]");
  out = out.replace(/("?(?:token|api_key|apiKey|secret|authorization|x-dsh-auth-token|password)"?\s*[:=]\s*"?)([^"\s,}]+)/gi, "$1[REDACTED]");
  return out;
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") { server.close(); reject(new Error("no free loopback port")); return; }
      const port = address.port;
      server.close(() => resolvePort(port));
    });
  });
}

function bearerMatches(value: string | undefined, token: string): boolean {
  if (typeof value !== "string") return false;
  const got = Buffer.from(value, "utf8");
  const want = Buffer.from(`Bearer ${token}`, "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

function sanitizeTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function readTail(path: string, lines: number): string[] {
  if (!existsSync(path)) return [];
  try {
    const text = readFileSync(path, "utf8");
    return text.split(/\r?\n/).filter((line) => line !== "").slice(-Math.max(1, Math.min(lines, 500)));
  } catch {
    return [];
  }
}

interface HelperStateFile {
  schemaVersion: number;
  helperVersion?: string;
  hindsightVersion?: string;
  lastStartedAt?: string;
  lastHealthyAt?: string;
  lastHindsightPid?: number;
}

export function createHindsightHelper(options: HindsightHelperOptions): HindsightHelper {
  const env = envOf(options);
  const log = options.log ?? ((line: string) => console.log(line));
  const dataDir = join(options.dataDir, "hindsight");
  const homeDir = join(dataDir, "home");
  const logsDir = join(dataDir, "logs");
  const exportsDir = join(dataDir, "exports");
  const modelsDir = join(dataDir, "models");
  const stateFile = join(dataDir, "helper.json");
  const logPath = join(logsDir, "helper.log");
  const layout = resolveHindsightHelperLayout(env, options.resourcesPath);
  const effectiveModelsDir = layout?.kind === "dev" && layout.modelsDir ? layout.modelsDir : modelsDir;
  const helperRoot = layout?.root ?? "";
  const token = options.existingToken?.trim() || randomBytes(24).toString("base64url");
  const secrets: string[] = [token];
  const fetchImpl = options.fetchImpl ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const autoRestart = options.autoRestart !== false;
  const healthTimeoutMs = options.healthTimeoutMs ?? 300_000;
  const maxRestartsPerWindow = options.maxRestartsPerWindow ?? 5;
  const restartWindowMs = options.restartWindowMs ?? 10 * 60_000;

  let proxyServer: Server | null = null;
  let baseUrl = "";
  let state: HindsightHelperState = layout ? "stopped" : "not-installed";
  let desiredRunning = false;
  let targetPort: number | null = null;
  let gateway: RunningGateway | null = null;
  let gatewayReady = false;
  let gatewayError: string | undefined;
  let hindsightChild: ChildProcess | null = null;
  let startedAt = 0;
  let readyAt: string | undefined;
  let startupMs: number | undefined;
  let lastHealthLatencyMs: number | undefined;
  let lastHealthAt: string | undefined;
  let lastError: string | undefined;
  let restartCount = 0;
  let crashCount = 0;
  let restartTimes: number[] = [];
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let startPromise: Promise<void> | null = null;
  let stopping = false;
  let stderrRing: string[] = [];
  let versionChanged: string | undefined;
  let prepared = false;

  function appendLog(line: string): void {
    const clean = redact(line, secrets);
    try {
      mkdirSync(logsDir, { recursive: true, mode: 0o700 });
      appendFileSync(logPath, `${new Date().toISOString()} ${clean}\n`, { mode: 0o600 });
    } catch { /* logging must never break the helper */ }
    log(`[hindsight-helper] ${clean}`);
  }

  function readStateFile(): HelperStateFile | null {
    try {
      return JSON.parse(readFileSync(stateFile, "utf8")) as HelperStateFile;
    } catch {
      return null;
    }
  }

  function writeStateFile(nextVersion?: string): void {
    try {
      const previous = readStateFile();
      const version = nextVersion ?? previous?.helperVersion;
      const keep: HelperStateFile = {
        schemaVersion: 1,
        ...(version ? { helperVersion: version } : {}),
        ...(layout?.manifest.hindsightVersion ? { hindsightVersion: layout.manifest.hindsightVersion } : {}),
        ...(previous?.lastStartedAt ? { lastStartedAt: previous.lastStartedAt } : {}),
        ...(readyAt ? { lastHealthyAt: readyAt } : previous?.lastHealthyAt ? { lastHealthyAt: previous.lastHealthyAt } : {}),
        ...(hindsightChild?.pid ? { lastHindsightPid: hindsightChild.pid } : {}),
      };
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const temp = `${stateFile}.tmp-${process.pid}`;
      writeFileSync(temp, `${JSON.stringify(keep, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, stateFile);
      chmodSync(stateFile, 0o600);
    } catch { /* state file is diagnostic only */ }
  }

  function ensureDirs(): void {
    for (const dir of [dataDir, homeDir, logsDir, exportsDir]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  function handleProxied(req: IncomingMessage, res: ServerResponse): void {
    if (!bearerMatches(req.headers.authorization, token)) {
      const body = JSON.stringify({ error: "unauthorized" });
      res.writeHead(401, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    const port = targetPort;
    if (!port) {
      // Dropping the connection without headers makes Workbench's existing transport-error
      // degradation path report a clear "Hindsight memory is unavailable" instead of hanging.
      req.socket.destroy();
      return;
    }
    const headers: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const lower = key.toLowerCase();
      if (lower === "authorization" || lower === "host" || lower === "connection" || lower === "proxy-connection") continue;
      headers[lower] = value;
    }
    headers.host = `127.0.0.1:${port}`;
    const upstream = httpRequest({ hostname: "127.0.0.1", port, path: req.url ?? "/", method: req.method ?? "GET", headers }, (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
      upstreamRes.on("error", () => res.destroy());
    });
    upstream.on("error", () => {
      if (!res.headersSent) {
        const body = JSON.stringify({ error: "Hindsight runtime helper is unavailable" });
        res.writeHead(503, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
        res.end(body);
      } else {
        res.destroy();
      }
    });
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
  }

  function bindProxy(preferredPort?: number): Promise<number> {
    const server = createServer((req, res) => { handleProxied(req, res); });
    const tryListen = (port: number): Promise<number> => new Promise((resolvePort, reject) => {
      const onError = (error: NodeJS.ErrnoException) => { server.off("listening", onListening); reject(error); };
      const onListening = () => {
        server.off("error", onError);
        const address = server.address();
        if (!address || typeof address === "string") { server.close(); reject(new Error("helper auth proxy did not bind")); return; }
        resolvePort(address.port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });
    return (async () => {
      if (preferredPort && preferredPort > 0) {
        try { const port = await tryListen(preferredPort); proxyServer = server; return port; } catch { /* port moved on */ }
      }
      const port = await tryListen(0);
      proxyServer = server;
      return port;
    })();
  }

  async function prepare(): Promise<void> {
    if (prepared) return;
    prepared = true;
    ensureDirs();
    let preferredPort: number | undefined;
    if (options.existingBaseUrl) {
      try {
        const parsed = new URL(options.existingBaseUrl);
        if (parsed.hostname === "127.0.0.1" && parsed.port) preferredPort = Number(parsed.port);
      } catch { /* ignore malformed old value */ }
    }
    const port = await bindProxy(preferredPort);
    baseUrl = `http://127.0.0.1:${port}`;
    options.persistEndpoint?.({ mode: "local", baseUrl, token });
  }

  function hindsightEnv(pgPort: number, hPort: number, llm: { baseUrl: string; token: string } | null): Env {
    const model = options.llmModel?.trim() || "deepseek-flash";
    return {
      HOME: homeDir,
      PATH: env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
      TMPDIR: env.TMPDIR ?? "/tmp",
      LANG: env.LANG ?? "en_US.UTF-8",
      TZ: env.TZ ?? "Asia/Shanghai",
      PYTHONUNBUFFERED: "1",
      PYTHONNOUSERSITE: "1",
      TOKENIZERS_PARALLELISM: "false",
      PYTHONDONTWRITEBYTECODE: "1",
      ...(layout?.kind === "bundle" ? { PYTHONPATH: layout.siteDir } : {}),
      HF_HOME: effectiveModelsDir,
      HUGGINGFACE_HUB_CACHE: join(effectiveModelsDir, "hub"),
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      HINDSIGHT_API_HOST: "127.0.0.1",
      HINDSIGHT_API_PORT: String(hPort),
      HINDSIGHT_API_DATABASE_URL: `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${pgPort}/${PG_DATABASE}`,
      HINDSIGHT_API_LLM_PROVIDER: "openai",
      HINDSIGHT_API_LLM_BASE_URL: llm?.baseUrl ?? "http://127.0.0.1:9/v1",
      HINDSIGHT_API_LLM_API_KEY: llm?.token ?? "helper-gateway-disabled",
      HINDSIGHT_API_LLM_MODEL: model,
      HINDSIGHT_API_LLM_TIMEOUT: "180",
      HINDSIGHT_API_LLM_MAX_RETRIES: "1",
      HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local",
      HINDSIGHT_API_RERANKER_PROVIDER: "local",
      HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000",
      HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true",
      HINDSIGHT_API_ENABLE_BANK_LLM_HEALTH: llm ? "true" : "false",
      HINDSIGHT_API_ENABLE_DOCUMENT_EXPORT_API: "true",
      HINDSIGHT_API_LOG_LEVEL: "WARNING",
    };
  }

  function stageModels(): void {
    if (!layout?.modelsDir || layout.kind === "dev") return;
    const marker = join(modelsDir, "hub", ".h8-models-ready");
    if (existsSync(marker)) return;
    const source = join(layout.modelsDir, "hub");
    if (!existsSync(source)) return;
    const started = Date.now();
    mkdirSync(modelsDir, { recursive: true, mode: 0o700 });
    const staging = `${modelsDir}.staging-${process.pid}`;
    rmSync(staging, { recursive: true, force: true });
    cpSync(join(layout.modelsDir), staging, { recursive: true, verbatimSymlinks: true });
    rmSync(modelsDir, { recursive: true, force: true });
    renameSync(staging, modelsDir);
    mkdirSync(join(modelsDir, "hub"), { recursive: true });
    writeFileSync(marker, `${new Date().toISOString()}\n`);
    appendLog(`models staged from bundle in ${Date.now() - started}ms`);
  }

  function pgInstallDir(): string {
    return join(homeDir, ".pg0", "installation");
  }

  function pgDataDir(): string {
    return join(homeDir, ".pg0", "instances", PG_INSTANCE_NAME, "data");
  }

  function findPgCtl(): string | null {
    const install = pgInstallDir();
    if (!existsSync(install)) return null;
    try {
      for (const version of readdirSync(install)) {
        const candidate = join(install, version, "bin", "pg_ctl");
        if (existsSync(candidate)) return candidate;
      }
    } catch { /* ignore */ }
    return null;
  }

  function killPid(pid: number): void {
    try { process.kill(pid, "SIGTERM"); } catch { return; }
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      try { process.kill(pid, 0); } catch { return; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }

  async function stopPg(): Promise<void> {
    const data = pgDataDir();
    const pgCtl = findPgCtl();
    if (existsSync(data) && pgCtl) {
      for (const mode of ["fast", "immediate"]) {
        await new Promise<void>((resolveStop) => {
          execFile(pgCtl, ["-D", data, "-m", mode, "stop"], { timeout: 10_000, env: { HOME: homeDir, PATH: env.PATH ?? "/usr/bin:/bin" } }, () => resolveStop());
        });
        if (!existsSync(join(data, "postmaster.pid"))) return;
      }
    }
    const pidFile = join(data, "postmaster.pid");
    if (existsSync(pidFile)) {
      const raw = readFileSync(pidFile, "utf8").split(/\r?\n/)[0]?.trim();
      const pid = raw ? Number(raw) : NaN;
      if (Number.isInteger(pid) && pid > 1) killPid(pid);
      try { rmSync(pidFile, { force: true }); } catch { /* ignore */ }
    }
  }

  function stopStaleHindsight(): void {
    const previous = readStateFile()?.lastHindsightPid;
    if (typeof previous === "number" && previous > 1 && previous !== process.pid) {
      try { process.kill(previous, 0); killPid(previous); appendLog(`stopped stale hindsight pid=${previous}`); } catch { /* not running */ }
    }
  }

  async function startPg(): Promise<number> {
    if (!layout) throw new Error("Hindsight runtime helper is not installed");
    await stopPg();
    const pgPort = await freePort();
    const args = [
      "start", "--name", PG_INSTANCE_NAME, "--port", String(pgPort), "--username", PG_USER,
      "--database", PG_DATABASE, "-c", "listen_addresses=127.0.0.1",
    ];
    await new Promise<void>((resolveStart, rejectStart) => {
      execFile(layout.pg0Bin, args, {
        timeout: 180_000,
        env: {
          HOME: homeDir,
          PATH: env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
          TMPDIR: env.TMPDIR ?? "/tmp",
          LANG: env.LANG ?? "en_US.UTF-8",
          PG0_PASSWORD: PG_PASSWORD,
        },
      }, (error, stdout, stderr) => {
        const out = `${String(stdout ?? "")}${String(stderr ?? "")}`.trim();
        if (out) appendLog(`pg0: ${out.split(/\r?\n/).slice(-4).join(" | ")}`);
        if (error) rejectStart(new Error(`pg0 start failed: ${error.message}`));
        else resolveStart();
      });
    });
    appendLog(`pg0 started port=${pgPort}`);
    return pgPort;
  }

  function spawnHindsight(pgPort: number, hPort: number, llm: { baseUrl: string; token: string } | null): void {
    if (!layout) throw new Error("Hindsight runtime helper is not installed");
    const childEnv = hindsightEnv(pgPort, hPort, llm);
    const args = layout.kind === "bundle"
      ? ["-c", "import sys; from hindsight_api.main import main; sys.exit(main())"]
      : [];
    const file = layout.kind === "bundle" ? layout.python! : layout.hindsightBin!;
    const child = spawn(file, args, { cwd: layout.root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    hindsightChild = child;
    writeStateFile(layout.manifest.helperVersion);
    const capture = (stream: string) => (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const clean = redact(line, secrets);
        stderrRing.push(`${stream} ${clean}`);
        if (stderrRing.length > 120) stderrRing = stderrRing.slice(-120);
        appendLog(`${stream} ${clean}`);
      }
    };
    child.stdout?.on("data", capture("OUT"));
    child.stderr?.on("data", capture("ERR"));
    const name = layout.kind === "bundle" ? "hindsight-api" : layout.hindsightBin ?? "hindsight-api";
    appendLog(`started ${name} pid=${child.pid ?? "?"} port=${hPort}`);
    child.once("exit", (code, signal) => {
      if (hindsightChild === child) hindsightChild = null;
      targetPort = null;
      if (stopping || !desiredRunning) {
        appendLog(`hindsight exited code=${code ?? "null"} signal=${signal ?? "none"}`);
        return;
      }
      crashCount += 1;
      lastError = `hindsight exited unexpectedly (code=${code ?? "null"} signal=${signal ?? "none"})`;
      appendLog(lastError);
      if (state === "starting") return; // startOnce/health loop reports the failure; a manual/restart attempt retries
      void handleCrash();
    });
  }

  async function handleCrash(): Promise<void> {
    targetPort = null;
    await closeGateway();
    if (stopping || !desiredRunning) return;
    const now = Date.now();
    restartTimes = restartTimes.filter((at) => now - at < restartWindowMs);
    if (!autoRestart || restartTimes.length >= maxRestartsPerWindow) {
      state = "error";
      if (autoRestart && restartTimes.length >= maxRestartsPerWindow) lastError = `auto-restart limit reached (${maxRestartsPerWindow} crashes in ${Math.round(restartWindowMs / 60000)} min): ${lastError ?? ""}`;
      appendLog(`not restarting: ${lastError ?? "stopped"}`);
      return;
    }
    restartTimes.push(now);
    restartCount += 1;
    state = "restarting";
    const delay = Math.min(4000, 500 * restartTimes.length);
    appendLog(`auto-restart in ${delay}ms (restart #${restartCount})`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!desiredRunning) return;
      void startOnce(true).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        lastError = message;
        appendLog(`restart failed: ${message}`);
        void handleCrash();
      });
    }, delay);
    restartTimer.unref?.();
  }

  async function startGateway(): Promise<{ baseUrl: string; token: string } | null> {
    if (env.OMB_HINDSIGHT_GATEWAY_OFF === "1") {
      gatewayReady = false;
      gatewayError = "gateway disabled by OMB_HINDSIGHT_GATEWAY_OFF=1";
      appendLog("LLM gateway disabled (test/fault mode)");
      return null;
    }
    if (!options.gatewayUpstream) {
      gatewayReady = false;
      gatewayError = "no LLM gateway upstream configured";
      return null;
    }
    try {
      const running = await startHindsightLlmGateway({
        upstream: options.gatewayUpstream(),
        log: (line) => appendLog(line),
      });
      secrets.push(running.token);
      gateway = running;
      gatewayReady = true;
      gatewayError = undefined;
      appendLog(`LLM gateway listening port=${running.port}`);
      return { baseUrl: running.baseUrl, token: running.token };
    } catch (error) {
      gatewayReady = false;
      gatewayError = error instanceof Error ? error.message : String(error);
      appendLog(`LLM gateway failed: ${gatewayError}`);
      return null;
    }
  }

  async function closeGateway(): Promise<void> {
    gatewayReady = false;
    const current = gateway;
    gateway = null;
    if (current) {
      try { await current.close(); } catch { /* ignore */ }
    }
  }

  function startHealthTimer(hPort: number): void {
    if (healthTimer) clearInterval(healthTimer);
    healthTimer = setInterval(() => {
      if (!desiredRunning || state !== "ready") return;
      const probeStarted = Date.now();
      void fetchImpl(`http://127.0.0.1:${hPort}/health`, { signal: AbortSignal.timeout(3000) })
        .then((response) => {
          if (response.status === 200) {
            lastHealthLatencyMs = Date.now() - probeStarted;
            lastHealthAt = new Date().toISOString();
          } else {
            lastError = `health returned ${response.status}`;
          }
        })
        .catch((error: unknown) => {
          lastError = `health probe failed: ${error instanceof Error ? error.message : String(error)}`;
        });
    }, 15_000);
    healthTimer.unref?.();
  }

  async function startOnce(isRestart: boolean): Promise<void> {
    if (!layout) {
      state = "not-installed";
      lastError = "Hindsight runtime helper is not installed";
      return;
    }
    stopping = false;
    desiredRunning = true;
    state = "starting";
    lastError = undefined;
    startupMs = undefined;
    readyAt = undefined;
    startedAt = Date.now();
    startPromise = (async () => {
      ensureDirs();
      stageModels();
      const stateFile = readStateFile();
      if (stateFile?.helperVersion && stateFile.helperVersion !== layout.manifest.helperVersion) {
        versionChanged = `${stateFile.helperVersion} -> ${layout.manifest.helperVersion}`;
        appendLog(`helper version changed ${versionChanged}; data dir kept under ${dataDir}`);
      } else if (isRestart) {
        appendLog("restarting helper");
      } else {
        appendLog(`starting helper version=${layout.manifest.helperVersion} hindsight=${layout.manifest.hindsightVersion} kind=${layout.kind}`);
      }
      stopStaleHindsight();
      const llm = await startGateway();
      const pgPort = await startPg();
      const hPort = await freePort();
      spawnHindsight(pgPort, hPort, llm);
      appendLog(`waiting for health (port=${hPort})`);
      const deadline = Date.now() + healthTimeoutMs;
      let lastProbeError = "";
      while (Date.now() < deadline) {
        if (stopping || !desiredRunning) throw new Error("helper start cancelled");
        if (!hindsightChild) throw new Error(lastError ?? "hindsight exited before becoming healthy");
        try {
          const probeStarted = Date.now();
          const response = await fetchImpl(`http://127.0.0.1:${hPort}/health`, { signal: AbortSignal.timeout(3000) });
          const latency = Date.now() - probeStarted;
          if (response.status === 200) {
            const body = await response.json() as { status?: string };
            if (body.status === "healthy") {
              targetPort = hPort;
              state = "ready";
              readyAt = new Date().toISOString();
              startupMs = Date.now() - startedAt;
              lastHealthLatencyMs = latency;
              lastHealthAt = readyAt;
              restartTimes = [];
              writeStateFile(layout.manifest.helperVersion);
              appendLog(`healthy in ${startupMs}ms (health latency=${latency}ms)`);
              startHealthTimer(hPort);
              return;
            }
          }
        } catch (error) {
          lastProbeError = error instanceof Error ? error.message : String(error);
        }
        await new Promise((done) => setTimeout(done, 500));
      }
      throw new Error(`helper health timeout after ${healthTimeoutMs}ms${lastProbeError ? ` (${lastProbeError})` : ""}${stderrRing.length ? `: ${stderrRing.slice(-2).join(" | ")}` : ""}`);
    })();
    try {
      await startPromise;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lastError = message;
      targetPort = null;
      const child = hindsightChild;
      hindsightChild = null;
      if (child && child.exitCode === null) { try { child.kill("SIGKILL"); } catch { /* ignore */ } }
      if (desiredRunning && !isRestart) state = "error";
      appendLog(`start failed: ${message}`);
      throw error;
    } finally {
      startPromise = null;
    }
  }

  async function stop(): Promise<void> {
    stopping = true;
    desiredRunning = false;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
    targetPort = null;
    const child = hindsightChild;
    hindsightChild = null;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolveExit) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolveExit(); } };
        child.once("exit", finish);
        try { child.kill("SIGTERM"); } catch { finish(); }
        setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } }, 4000).unref?.();
        setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } finish(); }, 6000).unref?.();
      });
      appendLog("hindsight stopped");
    }
    await closeGateway();
    await stopPg();
    if (state !== "not-installed") state = "stopped";
    appendLog("helper stopped");
  }

  async function start(): Promise<void> {
    if (startPromise) return startPromise;
    if (!layout) {
      state = "not-installed";
      lastError = "Hindsight runtime helper is not installed";
      return;
    }
    if (state === "ready" && targetPort) return;
    await startOnce(false);
  }

  async function restart(): Promise<void> {
    await stop();
    await start();
  }

  async function exportData(): Promise<{ path: string; bytes: number; createdAt: string }> {
    if (!layout) throw new Error("Hindsight runtime helper is not installed");
    if (!existsSync(dataDir)) throw new Error("no Hindsight data directory to export");
    const wasRunning = desiredRunning;
    await stop();
    const createdAt = new Date().toISOString();
    const archive = join(exportsDir, `hindsight-${sanitizeTimestamp()}.tar.gz`);
    mkdirSync(exportsDir, { recursive: true, mode: 0o700 });
    await new Promise<void>((resolveTar, rejectTar) => {
      // Skip reproducible runtime assets (bundled models, pg0 binaries, earlier exports/logs):
      // the backup carries the database, helper metadata and privacy-relevant state.
      execFile("/usr/bin/tar", [
        "-czf", archive,
        "--exclude", "hindsight/models",
        "--exclude", "hindsight/home/.pg0/installation",
        "--exclude", "hindsight/exports",
        "--exclude", "hindsight/logs",
        "-C", options.dataDir, "hindsight",
      ], { timeout: 600_000 }, (error) => {
        if (error) rejectTar(new Error(`export archive failed: ${error.message}`));
        else resolveTar();
      });
    });
    const bytes = statSync(archive).size;
    appendLog(`exported data archive bytes=${bytes}`);
    if (wasRunning) await start();
    return { path: archive, bytes, createdAt };
  }

  async function resetData(): Promise<void> {
    await stop();
    rmSync(dataDir, { recursive: true, force: true });
    ensureDirs();
    appendLog("local Hindsight data deleted");
    await start();
  }

  function status(mode: "local" | "remote" | "off" = "local"): HindsightHelperStatus {
    return {
      mode,
      state,
      helperInstalled: Boolean(layout),
      ...(layout ? { helperKind: layout.kind, helperVersion: layout.manifest.helperVersion, hindsightVersion: layout.manifest.hindsightVersion, dataDir, logPath } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      tokenConfigured: Boolean(baseUrl && token),
      desiredRunning,
      apiReady: state === "ready" && targetPort !== null,
      gatewayReady,
      ...(gatewayError ? { gatewayError } : {}),
      ...(hindsightChild?.pid ? { pid: hindsightChild.pid } : {}),
      ...(startupMs !== undefined ? { startupMs } : {}),
      ...(lastHealthLatencyMs !== undefined ? { lastHealthLatencyMs } : {}),
      ...(lastHealthAt ? { lastHealthAt } : {}),
      ...(readyAt ? { readyAt } : {}),
      ...(lastError ? { lastError } : {}),
      restartCount,
      crashCount,
      autoRestart,
      ...(versionChanged ? { versionChanged } : {}),
      privacy: HINDSIGHT_HELPER_PRIVACY,
    };
  }

  function logs(lines = 120): { path: string; lines: string[] } {
    return { path: logPath, lines: readTail(logPath, lines) };
  }

  async function close(): Promise<void> {
    await stop();
    if (proxyServer) {
      await new Promise<void>((resolveClose) => {
        proxyServer!.closeAllConnections?.();
        proxyServer!.close(() => resolveClose());
      });
      proxyServer = null;
    }
  }

  return {
    get baseUrl() { return baseUrl; },
    token,
    dataDir,
    helperRoot,
    prepare,
    start,
    stop,
    restart,
    exportData,
    resetData,
    status,
    logs,
    close,
  };
}
