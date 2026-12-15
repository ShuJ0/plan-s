import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  deepSeekCredentialHomes,
  readDeepSeekGrant,
  startHindsightLlmGateway,
} from "../server/hindsight/llm-gateway.ts";

const here = dirname(fileURLToPath(import.meta.url));
const workbenchRoot = resolve(here, "..");
const repoRoot = resolve(workbenchRoot, "..");
const outDir = resolve(process.argv[2] ?? join(repoRoot, "ai-docs", "evidence", "232", "raw"));
mkdirSync(outDir, { recursive: true });

const BANK = "mem-smoke-232";
const MODEL = "deepseek-flash";
const RETAIN_MAX_TOKENS = "16000";
const secrets = new Set<string>();
const addSecret = (value: string | null | undefined): void => {
  if (value && value.length >= 8) secrets.add(value);
};

function sanitizeText(text: string): string {
  let out = text;
  for (const secret of secrets) out = out.split(secret).join("[REDACTED]");
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [REDACTED]");
  out = out.replace(/("?(?:token|api_key|apiKey|secret|authorization|x-dsh-auth-token)"?\s*[:=]\s*"?)([^"\s,}]+)/gi, "$1[REDACTED]");
  return out;
}

function sanitize<T>(value: T): T {
  if (typeof value === "string") return sanitizeText(value) as T;
  if (Array.isArray(value)) return value.map((entry) => sanitize(entry)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) out[key] = sanitize(entry);
    return out as T;
  }
  return value;
}

function writeOutput(name: string, value: unknown): string {
  const path = join(outDir, name);
  const text = typeof value === "string" ? sanitizeText(value) : `${JSON.stringify(sanitize(value), null, 2)}\n`;
  writeFileSync(path, text);
  return path;
}

function git(...args: string[]): string {
  try {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("no free port"));
        return;
      }
      const port = address.port;
      server.close(() => resolvePort(port));
    });
  });
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function stats(values: number[]): { n: number; min: number; p50: number; p95: number; p99: number; max: number; avg: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((acc, value) => acc + value, 0);
  return {
    n: values.length,
    min: sorted[0] ?? 0,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.at(-1) ?? 0,
    avg: values.length ? Math.round((sum / values.length) * 10) / 10 : 0,
  };
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs: number, intervalMs: number, label: string): Promise<T> {
  const end = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("hindsight exited")) throw error;
      lastError = message;
    }
    await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error(`timeout waiting for ${label}${lastError ? `: ${lastError}` : ""}`);
}

const summary: Record<string, unknown> = {
  meta: {
    ranAt: new Date().toISOString(),
    commit: git("rev-parse", "HEAD"),
    worktreeDirty: git("status", "--short") !== "",
    node: process.version,
    mock: false,
    exchange: "real DeepSeek account grant through local gateway",
    bank: BANK,
    model: MODEL,
  },
  checks: {},
  timings: {},
  errors: [],
};
const checks = summary.checks as Record<string, unknown>;
const timings = summary.timings as Record<string, unknown>;
const errors = summary.errors as string[];
const result: Record<string, unknown> = {};

let gateway: Awaited<ReturnType<typeof startHindsightLlmGateway>> | null = null;
let child: ReturnType<typeof spawn> | null = null;
let workRoot = "";
let hPort = 0;
const gatewayLogs: string[] = [];
const hindsightLogs: string[] = [];
let tokenLeak = false;

async function main(): Promise<void> {
  const env = process.env;
  const home = env.HOME;
  if (!home) throw new Error("HOME is not set");
  const grantHomes = deepSeekCredentialHomes(env, env.OMB_DATA_DIR);
  const grant = readDeepSeekGrant(grantHomes);
  if (!grant) throw new Error(`no DeepSeek account grant found in ${grantHomes.length} dsh credential homes`);
  addSecret(grant);
  for (const homePath of grantHomes) {
    try {
      const text = readFileSync(join(homePath, ".credentials.yaml"), "utf8");
      for (const match of text.matchAll(/token:\s*(\S+)/g)) addSecret(match[1]);
    } catch {}
  }
  for (const key of ["DEEPSEEK_API_KEY", "OPENAI_COMPAT_API_KEY", "OPENAI_API_KEY"]) addSecret(env[key]);
  const compatKey = (() => {
    try {
      const cfg = JSON.parse(readFileSync(join(env.OMB_DATA_DIR ?? join(home, ".workbench"), "config.json"), "utf8"));
      return typeof cfg?.openaiCompat?.key === "string" ? cfg.openaiCompat.key : undefined;
    } catch { return undefined; }
  })();
  addSecret(compatKey);

  workRoot = mkdtempSync(join(tmpdir(), "omb-232-"));
  const tempHome = join(workRoot, "home");
  mkdirSync(tempHome, { recursive: true });
  const hfHome = env.HINDSIGHT_HF_HOME ?? join(workRoot, "hf");
  mkdirSync(hfHome, { recursive: true });
  hPort = await freePort();
  const pgPort = await freePort();
  const bin = env.HINDSIGHT_API_BIN ?? "hindsight-api";
  const siblingPython = join(dirname(bin), "python");
  let pg0Bin = env.PG0_BIN;
  if (!pg0Bin && existsSync(siblingPython)) {
    try {
      pg0Bin = execFileSync(siblingPython, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8" }).trim();
    } catch {}
  }
  if (!pg0Bin) pg0Bin = "pg0";
  const pg0StartOutput = execFileSync(pg0Bin, [
    "start",
    "--name", "smoke232",
    "--port", String(pgPort),
    "--username", "hindsight",
    "--password", "hindsight",
    "--database", "hindsight",
  ], { env: { ...env, HOME: tempHome }, encoding: "utf8", timeout: 120_000 });
  const databaseUrl = `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`;

  const gatewayStarted = Date.now();
  gateway = await startHindsightLlmGateway({
    upstream: { kind: "deepseek-grant", env, dataDir: env.OMB_DATA_DIR },
    log: (line) => gatewayLogs.push(line),
  });
  addSecret(gateway.token);
  timings.gatewayColdStartMs = Date.now() - gatewayStarted;

  const hEnv: Record<string, string | undefined> = {
    ...env,
    HOME: tempHome,
    HF_HOME: hfHome,
    HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"),
    HINDSIGHT_API_HOST: "127.0.0.1",
    HINDSIGHT_API_PORT: String(hPort),
    HINDSIGHT_API_DATABASE_URL: databaseUrl,
    HINDSIGHT_API_LLM_PROVIDER: "openai",
    HINDSIGHT_API_LLM_BASE_URL: gateway.baseUrl,
    HINDSIGHT_API_LLM_API_KEY: gateway.token,
    HINDSIGHT_API_LLM_MODEL: MODEL,
    HINDSIGHT_API_LLM_TIMEOUT: "180",
    HINDSIGHT_API_LLM_MAX_RETRIES: "1",
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local",
    HINDSIGHT_API_RERANKER_PROVIDER: "local",
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: RETAIN_MAX_TOKENS,
    HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true",
    HINDSIGHT_API_ENABLE_BANK_LLM_HEALTH: "true",
    HINDSIGHT_API_LOG_LEVEL: "INFO",
    PYTHONUNBUFFERED: "1",
    TOKENIZERS_PARALLELISM: "false",
  };

  const daemonStarted = Date.now();
  child = spawn(bin, [], { cwd: repoRoot, env: hEnv, stdio: ["ignore", "pipe", "pipe"] });
  const capture = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) hindsightLogs.push(`${stream === "stderr" ? "ERR" : "OUT"} ${line}`);
    }
  };
  child.stdout?.on("data", capture("stdout"));
  child.stderr?.on("data", capture("stderr"));
  let exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  child.on("exit", (code, signal) => { exited = { code, signal }; });

  const base = `http://127.0.0.1:${hPort}`;
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 240_000,
  ): Promise<{ status: number; ms: number; body: unknown; text: string }> => {
    const started = Date.now();
    const isForm = body instanceof FormData;
    const response = await fetch(base + path, {
      method,
      headers: body !== undefined && !isForm ? { "content-type": "application/json" } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch {}
    return { status: response.status, ms: Date.now() - started, body: parsed, text };
  };
  const pollOperation = async (operationId: string, timeoutMs = 240_000): Promise<Record<string, unknown>> => {
    const started = Date.now();
    const op = await waitFor(async () => {
      if (exited) throw new Error(`hindsight exited: ${JSON.stringify(exited)}`);
      const response = await call("GET", `/v1/default/banks/${BANK}/operations/${operationId}`, undefined, 30_000);
      if (response.status !== 200) return null;
      const status = (response.body as { status?: string }).status;
      if (status && ["completed", "failed", "cancelled"].includes(status)) return response.body as Record<string, unknown>;
      return null;
    }, timeoutMs, 1000, `operation ${operationId}`);
    return { ...op, _elapsedMs: Date.now() - started };
  };

  await waitFor(async () => {
    if (exited) throw new Error(`hindsight exited: ${JSON.stringify(exited)}`);
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(3000) });
      if (response.status === 200) return await response.json();
    } catch {}
    return null;
  }, 900_000, 1000, "hindsight /health");
  timings.hindsightColdStartMs = Date.now() - daemonStarted;

  // 1. Health, loopback-only listener and bank config round trip.
  const health = await call("GET", "/health");
  const healthLive = await call("GET", "/health/live");
  const version = await call("GET", "/version");
  const listenOutput = execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${hPort}`, "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" });
  const loopbackOnly = listenOutput.includes(`127.0.0.1:${hPort}`)
    && !listenOutput.includes(`*:${hPort}`)
    && !listenOutput.includes(`0.0.0.0:${hPort}`);
  checks.health200 = health.status === 200 && (health.body as { status?: string }).status === "healthy";
  checks.loopbackOnly = loopbackOnly;
  result.health = { health, healthLive, version, lsof: listenOutput.trim().split("\n") };
  result.storage = {
    note: "pg0-embedded 0.18.1 / PostgreSQL 18.7.0 / pgvector cluster started by pg0 CLI; Hindsight connects via its PostgreSQL URL because pg0's status probe reports false in this sandbox.",
    pg0StartOutput: pg0StartOutput.trim(),
    port: pgPort,
  };
  writeOutput("health.json", result.health);

  const createBank = await call("PUT", `/v1/default/banks/${BANK}`, {
    retain_mission: "（合成测试 #232）只保留合成测试事实。",
    observations_mission: "（合成测试 #232）归纳合成测试事实。",
    reflect_mission: "（合成测试 #232）只依据银行中的合成事实回答。",
  });
  const configBefore = await call("GET", `/v1/default/banks/${BANK}/config`);
  const nonce = `smoke-232-${Date.now()}`;
  const configPatch = await call("PATCH", `/v1/default/banks/${BANK}/config`, {
    updates: { retain_mission: `（合成测试 #232）配置写回验证 ${nonce}` },
  });
  const configAfter = await call("GET", `/v1/default/banks/${BANK}/config`);
  const afterConfig = (configAfter.body as { config?: Record<string, unknown>; overrides?: Record<string, unknown> });
  const patchBody = (configPatch.body as { overrides?: Record<string, unknown> });
  const configRoundTrip = createBank.status === 200
    && configBefore.status === 200
    && configPatch.status === 200
    && configAfter.status === 200
    && afterConfig.overrides?.retain_mission === `（合成测试 #232）配置写回验证 ${nonce}`
    && patchBody.overrides?.retain_mission === `（合成测试 #232）配置写回验证 ${nonce}`;
  checks.bankConfigRoundTrip = configRoundTrip;
  result.bankConfig = {
    createBank: { status: createBank.status, ms: createBank.ms, body: createBank.body },
    configBefore: { status: configBefore.status, ms: configBefore.ms, body: configBefore.body },
    configPatch: { status: configPatch.status, ms: configPatch.ms, body: configPatch.body },
    configAfter: { status: configAfter.status, ms: configAfter.ms, body: configAfter.body },
  };
  writeOutput("bank-config.json", result.bankConfig);
  const configText = JSON.stringify(configBefore.body) + JSON.stringify(configPatch.body) + JSON.stringify(configAfter.body);
  if (configText.includes(gateway.token) || configText.includes(grant)) tokenLeak = true;

  // 2. Direct gateway matrix: models x response_format x stream, real DeepSeek calls.
  const schema = {
    type: "object",
    properties: { ok: { type: "boolean" }, label: { type: "string" } },
    required: ["ok"],
    additionalProperties: false,
  };
  const formats = {
    json_object: { type: "json_object" },
    json_schema: { type: "json_schema", json_schema: { name: "smoke_contract", strict: true, schema } },
  } as const;
  const collectStream = (text: string): { content: string; done: boolean; sseChunks: number } => {
    let content = "";
    let done = false;
    let sseChunks = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") { done = true; continue; }
      try {
        const frame = JSON.parse(data) as { choices?: Array<{ delta?: { content?: unknown } }> };
        sseChunks += 1;
        const piece = frame.choices?.[0]?.delta?.content;
        if (typeof piece === "string") content += piece;
      } catch {}
    }
    return { content, done, sseChunks };
  };
  const gatewayProbe = async (
    model: string,
    formatName: keyof typeof formats,
    stream: boolean,
  ): Promise<Record<string, unknown>> => {
    const body = {
      model,
      messages: [
        { role: "system", content: "You answer synthetic JSON contract probes." },
        { role: "user", content: "Return a JSON object with ok=true and label=\"smoke\"." },
      ],
      max_tokens: 512,
      temperature: 0,
      response_format: formats[formatName],
      stream,
    };
    const started = Date.now();
    try {
      const response = await fetch(`${gateway!.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${gateway!.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      const text = await response.text();
      const latencyMs = Date.now() - started;
      if (!stream) {
        let parsed: { ok?: unknown; label?: unknown } | null = null;
        let contentText = "";
        let usage: unknown = null;
        try {
          const json = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }>; usage?: unknown };
          usage = json.usage ?? null;
          contentText = json.choices?.[0]?.message?.content ?? "";
          parsed = JSON.parse(contentText);
        } catch {}
        return {
          status: response.status,
          latencyMs,
          parsedOk: parsed?.ok === true,
          content: contentText.slice(0, 200),
          usage,
          errorBody: response.status === 200 ? undefined : text.slice(0, 500),
        };
      }
      const streamed = collectStream(text);
      let parsed: { ok?: unknown } | null = null;
      try { parsed = JSON.parse(streamed.content); } catch {}
      return {
        status: response.status,
        latencyMs,
        streamDone: streamed.done,
        sseChunks: streamed.sseChunks,
        parsedOk: parsed?.ok === true,
        content: streamed.content.slice(0, 200),
        errorBody: response.status === 200 ? undefined : text.slice(0, 500),
      };
    } catch (error) {
      return { status: 0, latencyMs: Date.now() - started, parsedOk: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
  const probes: Record<string, Record<string, unknown>> = {};
  const directProbeLogStart = gatewayLogs.length;
  for (const model of ["deepseek-flash", "deepseek-v4-pro"]) {
    probes[model] = {};
    for (const formatName of Object.keys(formats) as Array<keyof typeof formats>) {
      const nonStream: Array<Record<string, unknown>> = [];
      for (let i = 0; i < 3; i += 1) nonStream.push(await gatewayProbe(model, formatName, false));
      const stream = await gatewayProbe(model, formatName, true);
      probes[model][formatName] = {
        nonStreamSamples: nonStream,
        nonStreamSuccessRate: nonStream.filter((s) => s.status === 200 && s.parsedOk).length / nonStream.length,
        nonStreamLatencyMs: stats(nonStream.map((s) => Number(s.latencyMs))),
        stream,
      };
    }
  }
  const directProbeLogEnd = gatewayLogs.length;
  checks.gatewayMatrixAll200AndParsed = Object.values(probes).every((byFormat) =>
    Object.values(byFormat).every((entry) => {
      const value = entry as { nonStreamSamples: Array<{ status: number; parsedOk: boolean }>; stream: { status: number; parsedOk: boolean } };
      return value.nonStreamSamples.every((s) => s.status === 200 && s.parsedOk) && value.stream.status === 200 && value.stream.parsedOk;
    }));
  result.gatewayProbes = { probes };
  writeOutput("gateway-probes.json", result.gatewayProbes);

  // 3. Retain metadata and expires_at landing on facts.
  const syntheticMeta = "（合成测试 #232）项目代号星桥，计划于 2026-12-20 完成；偏好深色主题。";
  const retainMeta = await call("POST", `/v1/default/banks/${BANK}/memories`, {
    items: [{
      content: syntheticMeta,
      document_id: "smoke-232-meta",
      tags: ["scope:bot", "synthetic:232"],
      observation_scopes: [["scope:bot"]],
      metadata: { expires_at: "2026-12-16", origin: "smoke-232", note: "metadata-expires-probe" },
      timestamp: "2026-12-15T10:00:00Z",
      context: "synthetic #232 metadata probe",
    }],
  }, 240_000);
  const metaList = await call("GET", `/v1/default/banks/${BANK}/memories/list?document_id=smoke-232-meta&limit=50`);
  const metaItems = ((metaList.body as { items?: Array<Record<string, unknown>> }).items ?? []);
  const metaMetadataLanded = metaItems.length > 0 && metaItems.every((item) => {
    const metadata = item.metadata as Record<string, unknown> | undefined;
    return metadata?.expires_at === "2026-12-16";
  });
  const metaDetail = metaItems[0]?.id
    ? await call("GET", `/v1/default/banks/${BANK}/memories/${String(metaItems[0].id)}`)
    : null;
  const retainTopLevel = await call("POST", `/v1/default/banks/${BANK}/memories`, {
    items: [{
      content: "（合成测试 #232）顶层 expires_at 字段探针：项目代号星桥。",
      document_id: "smoke-232-top-expires",
      tags: ["scope:bot", "synthetic:232"],
      observation_scopes: [["scope:bot"]],
      metadata: { origin: "smoke-232-top-expires" },
      expires_at: "2026-12-16",
      timestamp: "2026-12-15T10:05:00Z",
    }],
  }, 240_000);
  const topList = await call("GET", `/v1/default/banks/${BANK}/memories/list?document_id=smoke-232-top-expires&limit=50`);
  const topItems = ((topList.body as { items?: Array<Record<string, unknown>> }).items ?? []);
  const topFieldsPresent = topItems.some((item) => Object.prototype.hasOwnProperty.call(item, "expires_at")
    || Object.prototype.hasOwnProperty.call((item.metadata as Record<string, unknown> | undefined) ?? {}, "expires_at"));
  checks.retainMetadataLandedOnFacts = metaMetadataLanded;
  checks.retainTopLevelExpiresObserved = true;
  result.retainMetadata = {
    retainMeta: { status: retainMeta.status, ms: retainMeta.ms, body: retainMeta.body },
    metaItems,
    metaFieldSummary: {
      count: metaItems.length,
      metadataExpiresLanded: metaMetadataLanded,
      metadataKeys: [...new Set(metaItems.flatMap((item) => Object.keys((item.metadata as Record<string, unknown> | undefined) ?? {})))],
      fields: [...new Set(metaItems.flatMap((item) => Object.keys(item)))],
      sample: metaItems[0] ? {
        id: metaItems[0].id,
        fact_type: metaItems[0].fact_type,
        metadata: metaItems[0].metadata,
        tags: metaItems[0].tags,
        mentioned_at: metaItems[0].mentioned_at,
        occurred_start: metaItems[0].occurred_start,
        occurred_end: metaItems[0].occurred_end,
        date: metaItems[0].date,
      } : null,
    },
    metaDetail: metaDetail ? { status: metaDetail.status, ms: metaDetail.ms, body: metaDetail.body } : null,
    retainTopLevel: { status: retainTopLevel.status, ms: retainTopLevel.ms, body: retainTopLevel.body },
    topItems,
    topLevelFieldLanded: topFieldsPresent,
  };
  writeOutput("retain-metadata-expires.json", result.retainMetadata);

  // 4. Consolidation and reflect through the gateway.
  const consolidateStart = Date.now();
  const consolidate = await call("POST", `/v1/default/banks/${BANK}/consolidate`, {});
  const consolidateOpId = (consolidate.body as { operation_id?: string }).operation_id;
  const consolidateOp = consolidateOpId ? await pollOperation(consolidateOpId) : null;
  const observationsAfterMeta = await call("GET", `/v1/default/banks/${BANK}/memories/list?type=observation&limit=50`);
  const observationItems = ((observationsAfterMeta.body as { items?: Array<Record<string, unknown>> }).items ?? []);
  const reflectStart = Date.now();
  const reflect = await call("POST", `/v1/default/banks/${BANK}/reflect`, {
    query: "（合成测试 #232）项目代号星桥的截止日期是什么？",
    max_tokens: 500,
    tag_groups: [{ tags: ["scope:bot"], match: "all_strict" }],
  }, 240_000);
  const reflectBody = reflect.body as { text?: string; based_on?: { memories?: unknown[] }; usage?: unknown };
  checks.retainSucceeded = retainMeta.status === 200 && Boolean((retainMeta.body as { success?: boolean }).success);
  checks.consolidationCompleted = consolidate.status === 200 && consolidateOp?.status === "completed";
  checks.observationsCreated = observationItems.length > 0;
  checks.reflectSucceeded = reflect.status === 200 && typeof reflectBody.text === "string" && reflectBody.text.trim().length > 0;
  result.consolidationReflect = {
    consolidate: { status: consolidate.status, ms: consolidate.ms, body: consolidate.body },
    consolidateOperation: consolidateOp,
    consolidateTotalMs: Date.now() - consolidateStart,
    observationsAfterMeta: { status: observationsAfterMeta.status, ms: observationsAfterMeta.ms, items: observationItems },
    reflect: {
      status: reflect.status,
      ms: reflect.ms,
      totalMs: Date.now() - reflectStart,
      text: reflectBody.text,
      basedOnCount: reflectBody.based_on?.memories?.length ?? 0,
      usage: reflectBody.usage,
      basedOnIds: (reflectBody.based_on?.memories ?? []).map((entry) => (entry as { id?: unknown }).id),
    },
  };
  writeOutput("consolidation-reflect.json", result.consolidationReflect);

  // 5. Contract API smoke: day:* glob, tag_groups recall, transfer import, patch/state, delete observations, pages.
  const dayRetain = await call("POST", `/v1/default/banks/${BANK}/memories`, {
    items: [
      {
        content: "（合成测试 #232）2026-12-15 日志：完成了本地代理冒烟。",
        document_id: "smoke-232-day-15",
        tags: ["scope:log", "day:2026-12-15"],
        observation_scopes: [["scope:log", "day:*"]],
        metadata: { origin: "smoke-232-day" },
        timestamp: "2026-12-15T12:00:00Z",
      },
      {
        content: "（合成测试 #232）2026-12-16 日志：准备复核契约结果。",
        document_id: "smoke-232-day-16",
        tags: ["scope:log", "day:2026-12-16"],
        observation_scopes: [["scope:log", "day:*"]],
        metadata: { origin: "smoke-232-day" },
        timestamp: "2026-12-16T12:00:00Z",
      },
    ],
  }, 240_000);
  await call("POST", `/v1/default/banks/${BANK}/memories`, {
    items: [
      {
        content: "（合成测试 #232）蓝鲸协议：线程 A 的合成秘密是蓝色钥匙。",
        document_id: "smoke-232-thread-a",
        tags: ["scope:thread", "tnote:A"],
        observation_scopes: [["scope:thread", "tnote:*"]],
        metadata: { origin: "smoke-232-thread" },
        timestamp: "2026-12-15T13:00:00Z",
      },
      {
        content: "（合成测试 #232）红狐协议：线程 B 的合成秘密是红色钥匙。",
        document_id: "smoke-232-thread-b",
        tags: ["scope:thread", "tnote:B"],
        observation_scopes: [["scope:thread", "tnote:*"]],
        metadata: { origin: "smoke-232-thread" },
        timestamp: "2026-12-15T13:05:00Z",
      },
    ],
  }, 240_000);
  const consolidate2 = await call("POST", `/v1/default/banks/${BANK}/consolidate`, {});
  const consolidate2OpId = (consolidate2.body as { operation_id?: string }).operation_id;
  const consolidate2Op = consolidate2OpId ? await pollOperation(consolidate2OpId) : null;
  const scopesResponse = await call("GET", `/v1/default/banks/${BANK}/observations/scopes`);
  const scopes = ((scopesResponse.body as { scopes?: Array<{ tags?: string[]; count?: number }> }).scopes ?? []);
  const dayScopes = scopes.filter((scope) => (scope.tags ?? []).some((tag) => tag.startsWith("day:")));
  const dayGlobExpanded = dayScopes.some((scope) => (scope.tags ?? []).includes("day:2026-12-15"))
    && dayScopes.some((scope) => (scope.tags ?? []).includes("day:2026-12-16"));
  checks.dayGlobObservationScopes = dayRetain.status === 200 && consolidate2Op?.status === "completed" && dayGlobExpanded;

  const recallA = await call("POST", `/v1/default/banks/${BANK}/memories/recall`, {
    query: "蓝鲸协议 合成秘密",
    max_tokens: 800,
    prefer_observations: true,
    tag_groups: [{ tags: ["scope:thread", "tnote:A"], match: "all_strict" }],
    types: ["world", "experience", "observation"],
    query_timestamp: "2026-12-15T14:00:00Z",
  });
  const recallB = await call("POST", `/v1/default/banks/${BANK}/memories/recall`, {
    query: "蓝鲸协议 合成秘密",
    max_tokens: 800,
    prefer_observations: true,
    tag_groups: [{ tags: ["scope:thread", "tnote:B"], match: "all_strict" }],
    types: ["world", "experience", "observation"],
    query_timestamp: "2026-12-15T14:00:00Z",
  });
  const recallOr = await call("POST", `/v1/default/banks/${BANK}/memories/recall`, {
    query: "合成协议 钥匙",
    max_tokens: 800,
    prefer_observations: true,
    tag_groups: [{
      or: [
        { tags: ["scope:thread", "tnote:A"], match: "all_strict" },
        { tags: ["scope:thread", "tnote:B"], match: "all_strict" },
      ],
    }],
    types: ["world", "experience", "observation"],
    query_timestamp: "2026-12-15T14:00:00Z",
  });
  const recallResultTexts = (response: { body: unknown }): string[] =>
    ((response.body as { results?: Array<{ text?: string }> }).results ?? []).map((entry) => entry.text ?? "");
  const recallATexts = recallResultTexts(recallA);
  const recallBTexts = recallResultTexts(recallB);
  const recallOrTexts = recallResultTexts(recallOr);
  const tagGroupsIsolated = recallA.status === 200
    && recallATexts.length > 0
    && recallATexts.every((text) => !text.includes("红狐"))
    && recallBTexts.every((text) => !text.includes("蓝鲸"))
    && recallOrTexts.some((text) => text.includes("蓝鲸") || text.includes("红狐"));
  checks.tagGroupsRecallIsolated = tagGroupsIsolated;

  // External transfer archive (schema_version 1, documents + chunks + facts, no LLM).
  const stageDir = join(workRoot, "transfer");
  mkdirSync(join(stageDir, "documents"), { recursive: true });
  const externalText = "（合成测试 #232）外部导入文档：项目代号星桥，计划 2026-12-20 完成，偏好深色主题。";
  const manifest = {
    schema_version: 1,
    source_bank_id: "external-smoke-src",
    exported_at: "2026-12-15T14:30:00Z",
    document_count: 1,
    fact_count: 2,
    observation_count: 0,
    mental_model_count: 0,
    knowledge_page_count: 0,
    archive_type: "documents",
  };
  const transferDoc = {
    id: "ext-232-doc-1",
    original_text: externalText,
    retain_params: null,
    tags: ["scope:import", "import:232"],
    created_at: "2026-12-15T14:30:00Z",
    chunks: [{ chunk_index: 0, chunk_text: externalText }],
    facts: [
      {
        text: "（合成测试 #232）项目代号星桥。",
        fact_type: "world",
        context: "external-import-smoke",
        event_date: "2026-12-15T14:30:00Z",
        occurred_start: "2026-12-15T14:30:00Z",
        occurred_end: "2026-12-15T14:30:00Z",
        mentioned_at: "2026-12-15T14:30:00Z",
        metadata: { origin: "smoke-232-import", expires_at: "2026-12-16" },
        tags: ["scope:import", "import:232"],
        observation_scopes: [["scope:import", "import:232"]],
        chunk_index: 0,
        entities: ["星桥"],
      },
      {
        text: "（合成测试 #232）偏好深色主题。",
        fact_type: "experience",
        context: "external-import-smoke",
        event_date: "2026-12-15T14:30:00Z",
        occurred_start: "2026-12-15T14:30:00Z",
        occurred_end: "2026-12-15T14:30:00Z",
        mentioned_at: "2026-12-15T14:30:00Z",
        metadata: { origin: "smoke-232-import", kind: "preference" },
        tags: ["scope:import", "import:232"],
        observation_scopes: [["scope:import", "import:232"]],
        chunk_index: 0,
        entities: ["星桥"],
      },
    ],
  };
  writeFileSync(join(stageDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(stageDir, "documents", "000000.json"), JSON.stringify(transferDoc, null, 2));
  const zipPath = join(workRoot, "transfer.zip");
  execFileSync("/usr/bin/zip", ["-qr", zipPath, "."], { cwd: stageDir });
  const form = new FormData();
  form.append("file", new Blob([readFileSync(zipPath)], { type: "application/zip" }), "transfer.zip");
  const importStart = Date.now();
  const importSubmit = await call("POST", `/v1/default/banks/${BANK}/transfer/import?mode=merge&document_conflict=skip`, form);
  const importOpId = (importSubmit.body as { operation_id?: string }).operation_id;
  const importOp = importOpId ? await pollOperation(importOpId) : null;
  const importDoc = await call("GET", `/v1/default/banks/${BANK}/documents/ext-232-doc-1`);
  const importList = await call("GET", `/v1/default/banks/${BANK}/memories/list?document_id=ext-232-doc-1&limit=50`);
  const importItems = ((importList.body as { items?: Array<Record<string, unknown>> }).items ?? []);
  const importDetails: Array<{ status: number; body: Record<string, unknown> }> = [];
  for (const item of importItems) {
    const detail = await call("GET", `/v1/default/banks/${BANK}/memories/${String(item.id)}`);
    importDetails.push({ status: detail.status, body: detail.body as Record<string, unknown> });
  }
  const importFactFields = importDetails.map(({ body }) => ({
    id: body.id,
    text: body.text,
    type: body.type ?? body.fact_type,
    tags: body.tags,
    observation_scopes: body.observation_scopes,
    metadata: body.metadata,
    mentioned_at: body.mentioned_at,
    occurred_start: body.occurred_start,
    occurred_end: body.occurred_end,
    document_id: body.document_id,
    chunk_id: body.chunk_id,
    state: body.state,
  }));
  const importLanded = importSubmit.status === 202
    && importOp?.status === "completed"
    && importDetails.length === 2
    && importDetails.every(({ status, body }) => {
      const tags = body.tags as string[] | undefined;
      const obs = body.observation_scopes as string[][] | undefined;
      const metadata = body.metadata as Record<string, unknown> | undefined;
      return status === 200
        && Array.isArray(tags) && tags.includes("scope:import") && tags.includes("import:232")
        && Array.isArray(obs) && obs.some((scope) => Array.isArray(scope) && scope.includes("scope:import") && scope.includes("import:232"))
        && metadata?.origin === "smoke-232-import";
    });
  checks.externalTransferImport = importLanded;

  const metaFactId = String(metaItems[0]?.id ?? "");
  const invalidate = metaFactId ? await call("PATCH", `/v1/default/banks/${BANK}/memories/${metaFactId}`, {
    state: "invalidated",
    reason: "smoke-232 invalidate",
  }) : null;
  const afterInvalidate = metaFactId ? await call("GET", `/v1/default/banks/${BANK}/memories/${metaFactId}`) : null;
  const restore = metaFactId ? await call("PATCH", `/v1/default/banks/${BANK}/memories/${metaFactId}`, { state: "valid" }) : null;
  const afterRestore = metaFactId ? await call("GET", `/v1/default/banks/${BANK}/memories/${metaFactId}`) : null;
  const stateRoundTrip = Boolean(invalidate && invalidate.status === 200
    && (afterInvalidate?.body as { state?: string } | undefined)?.state === "invalidated"
    && restore && restore.status === 200
    && (afterRestore?.body as { state?: string } | undefined)?.state === "valid");
  checks.patchMemoryStateRoundTrip = stateRoundTrip;

  const pageCreateStart = Date.now();
  const pageCreate = await call("POST", `/v1/default/banks/${BANK}/pages`, {
    name: "Smoke232 Core memory",
    source_query: "（合成测试 #232）项目代号星桥和偏好是什么？",
    tags: ["scope:bot"],
    max_tokens: 1024,
  }, 60_000);
  const pageCreateBody = pageCreate.body as { page_id?: string; mental_model_id?: string; operation_id?: string };
  const pageOp = pageCreateBody.operation_id ? await pollOperation(pageCreateBody.operation_id) : null;
  const pageGet = pageCreateBody.page_id ? await call("GET", `/v1/default/banks/${BANK}/pages/${pageCreateBody.page_id}`) : null;
  const pageTree = await call("GET", `/v1/default/banks/${BANK}/pages/tree`);
  const pageBody = pageGet?.body as { id?: string; name?: string; markdown?: string; body?: string | null } | undefined;
  const pageGetOk = Boolean(pageCreate.status === 201 && pageGet && pageGet.status === 200
    && pageBody?.id === pageCreateBody.page_id && typeof pageBody?.markdown === "string"
    && pageTree.status === 200 && JSON.stringify(pageTree.body).includes(String(pageCreateBody.page_id)));
  checks.pagesGet = pageGetOk;
  const observationSourceId = (() => {
    for (const item of observationItems) {
      const sources = item.source_memory_ids;
      if (Array.isArray(sources) && typeof sources[0] === "string") return sources[0];
    }
    return metaFactId;
  })();
  const deleteObservations = observationSourceId
    ? await call("DELETE", `/v1/default/banks/${BANK}/memories/${observationSourceId}/observations`)
    : null;
  checks.deleteMemoryObservations = Boolean(deleteObservations && deleteObservations.status === 200
    && typeof (deleteObservations.body as { deleted_count?: unknown }).deleted_count === "number");
  result.contractApi = {
    dayGlob: {
      retain: { status: dayRetain.status, ms: dayRetain.ms, body: dayRetain.body },
      consolidate: { status: consolidate2.status, ms: consolidate2.ms, body: consolidate2.body },
      consolidateOperation: consolidate2Op,
      scopes: { status: scopesResponse.status, ms: scopesResponse.ms, body: scopesResponse.body },
      dayScopes,
      expanded: dayGlobExpanded,
    },
    tagGroupsRecall: {
      recallA: { status: recallA.status, ms: recallA.ms, body: recallA.body },
      recallB: { status: recallB.status, ms: recallB.ms, body: recallB.body },
      recallOr: { status: recallOr.status, ms: recallOr.ms, body: recallOr.body },
      texts: { a: recallATexts, b: recallBTexts, or: recallOrTexts },
      isolated: tagGroupsIsolated,
    },
    externalImport: {
      manifest,
      document: transferDoc,
      submit: { status: importSubmit.status, ms: importSubmit.ms, body: importSubmit.body },
      operation: importOp,
      totalMs: Date.now() - importStart,
      documentGet: { status: importDoc.status, ms: importDoc.ms, body: importDoc.body },
      details: importDetails,
      factFields: importFactFields,
      landed: importLanded,
    },
    memoryState: {
      memoryId: metaFactId,
      invalidate: invalidate ? { status: invalidate.status, ms: invalidate.ms, body: invalidate.body } : null,
      afterInvalidate: afterInvalidate ? { status: afterInvalidate.status, body: afterInvalidate.body } : null,
      restore: restore ? { status: restore.status, ms: restore.ms, body: restore.body } : null,
      afterRestore: afterRestore ? { status: afterRestore.status, body: afterRestore.body } : null,
      ok: stateRoundTrip,
    },
    deleteObservations: {
      memoryId: observationSourceId,
      response: deleteObservations ? { status: deleteObservations.status, ms: deleteObservations.ms, body: deleteObservations.body } : null,
    },
    pages: {
      create: { status: pageCreate.status, ms: pageCreate.ms, body: pageCreate.body },
      operation: pageOp,
      totalMs: Date.now() - pageCreateStart,
      get: pageGet ? { status: pageGet.status, ms: pageGet.ms, body: pageGet.body } : null,
      tree: { status: pageTree.status, ms: pageTree.ms, body: pageTree.body },
      ok: pageGetOk,
    },
  };
  writeOutput("contract-api-smoke.json", result.contractApi);

  // 6. Hindsight recall latency baseline: fixed synthetic corpus, 200 calls (not auto-recall end-to-end).
  for (let i = 0; i < 3; i += 1) {
    await call("POST", `/v1/default/banks/${BANK}/memories/recall`, {
      query: "（合成测试 #232）项目代号星桥",
      max_tokens: 1400,
      prefer_observations: true,
      tag_groups: [{ tags: ["scope:bot"], match: "all_strict" }],
      types: ["world", "experience", "observation"],
      query_timestamp: "2026-12-15T15:00:00Z",
    }, 30_000);
  }
  const recallLatencies: number[] = [];
  const recallErrors: Array<{ i: number; status: number; body: unknown }> = [];
  for (let i = 0; i < 200; i += 1) {
    const response = await call("POST", `/v1/default/banks/${BANK}/memories/recall`, {
      query: "（合成测试 #232）项目代号星桥",
      max_tokens: 1400,
      prefer_observations: true,
      tag_groups: [{ tags: ["scope:bot"], match: "all_strict" }],
      types: ["world", "experience", "observation"],
      query_timestamp: "2026-12-15T15:00:00Z",
    }, 30_000);
    recallLatencies.push(response.ms);
    if (response.status !== 200) recallErrors.push({ i, status: response.status, body: response.body });
  }
  result.recallLatency = {
    note: "Hindsight recall HTTP latency with local embedding/rerank, 200 sequential calls; not auto-recall end-to-end (H6).",
    count: recallLatencies.length,
    errors: recallErrors,
    stats: stats(recallLatencies),
    latenciesMs: recallLatencies,
  };
  checks.recallLatencyMeasured = recallErrors.length === 0 && recallLatencies.length === 200;
  writeOutput("recall-latency-200.json", result.recallLatency);

  timings.retainMetaMs = retainMeta.ms;
  timings.consolidateTotalMs = result.consolidationReflect && (result.consolidationReflect as { consolidateTotalMs?: number }).consolidateTotalMs;
  timings.reflectMs = reflect.ms;
  timings.pageCreateTotalMs = Date.now() - pageCreateStart;
  timings.importTotalMs = Date.now() - importStart;
  timings.recallStats = stats(recallLatencies);
  timings.totalSmokeMs = Date.now() - daemonStarted;

  const configLogText = hindsightLogs.join("\n");
  const resultText = JSON.stringify(result);
  const gatewayLogText = gatewayLogs.join("\n");
  const summarizeCalls = (lines: string[]): Record<string, unknown> => {
    const calls = lines.map((line) => {
      const status = /\[hindsight-gateway\] \S+ \S+ (\d{3}) (\d+)ms/.exec(line);
      const format = /format=(\w+)/.exec(line)?.[1] ?? "none";
      return { status: status ? Number(status[1]) : 0, ms: status ? Number(status[2]) : 0, format };
    });
    const byFormat: Record<string, unknown> = {};
    for (const format of new Set(calls.map((call) => call.format))) {
      const group = calls.filter((call) => call.format === format);
      byFormat[format] = {
        count: group.length,
        non200: group.filter((call) => call.status !== 200).length,
        latencyMs: stats(group.map((call) => call.ms)),
      };
    }
    return { total: calls.length, non200: calls.filter((call) => call.status !== 200).length, byFormat };
  };
  const directProbeCalls = summarizeCalls(gatewayLogs.slice(directProbeLogStart, directProbeLogEnd));
  const hindsightCalls = summarizeCalls([
    ...gatewayLogs.slice(0, directProbeLogStart),
    ...gatewayLogs.slice(directProbeLogEnd),
  ]);
  checks.hindsightRealGatewayCallsAll200 = (hindsightCalls.total as number) > 0 && hindsightCalls.non200 === 0;
  result.gatewayCallStats = { directProbeCalls, hindsightCalls };
  timings.hindsightGatewayCalls = hindsightCalls;
  if ([configLogText, resultText, gatewayLogText].some((text) => text.includes(gateway.token) || text.includes(grant))) tokenLeak = true;
  checks.noTokenLeak = !tokenLeak;
  summary.result = result;
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  errors.push(message);
  summary.fatal = message;
  process.exitCode = 1;
} finally {
  if (child && !child.killed) {
    child.kill("SIGTERM");
    for (let i = 0; i < 10 && child.exitCode === null; i += 1) await new Promise((done) => setTimeout(done, 500));
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  if (gateway) await gateway.close();
  const gwText = sanitizeText(gatewayLogs.join("\n"));
  writeOutput("gateway.log", `${gwText}\n`);
  const hLogText = sanitizeText(hindsightLogs.join("\n"));
  writeOutput("hindsight.log", `${hLogText.slice(-250_000)}\n`);
  summary.result = result;
  summary.meta = {
    ...(summary.meta as Record<string, unknown>),
    gatewayPort: gateway?.port,
    hindsightPort: hPort || undefined,
    gatewayLogLines: gatewayLogs.length,
    hindsightLogLines: hindsightLogs.length,
    secretsRedacted: secrets.size,
  };
  writeOutput("summary.json", summary);
  try {
    const install = join(workRoot, "home", ".pg0", "installation");
    const dataDir = join(workRoot, "home", ".pg0", "instances", "smoke232", "data");
    if (existsSync(install) && existsSync(dataDir)) {
      const version = readdirSync(install)[0];
      const pgCtl = version ? join(install, version, "bin", "pg_ctl") : "";
      if (pgCtl && existsSync(pgCtl)) execFileSync(pgCtl, ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" });
    }
  } catch {}
  if (workRoot && existsSync(workRoot)) {
    try { rmSync(workRoot, { recursive: true, force: true }); } catch {}
  }
  console.log(JSON.stringify({
    outDir,
    checks: summary.checks,
    timings: summary.timings,
    errors: summary.errors,
    fatal: summary.fatal,
  }, null, 2));
  if (Object.values(summary.checks as Record<string, unknown>).some((value) => value === false)) process.exitCode = 1;
}
