// Shortest loopback LLM proxy for Hindsight: bearer-gated, raw OpenAI chat-completions forwarding.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse as parseYaml } from "yaml";

import { audienceHomes, homedSpawn } from "../engine-homes/layout.ts";
import { engineHomes } from "../engine-homes/engine-homes.ts";
import { dshHome, userHome } from "../env-path.ts";
import { resolveCustomHeaders, type OpenAICompatCustomHeadersConfig } from "../drivers/openai-compat-headers.ts";

export const DSH_GATEWAY_CLIENT_VERSION = "0.3.0-rc.2";
export const DEEPSEEK_API_BASE = "https://api.deepseek.com/v1";
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const CHAT_COMPLETIONS_PATH = "/v1/chat/completions";

export type GatewayCredentialEnv = Record<string, string | undefined>;

export interface GatewayCredentialOptions {
  env?: GatewayCredentialEnv;
  dataDir?: string;
  extraHomes?: readonly string[];
  platform?: NodeJS.Platform;
  clientVersion?: string;
}

/** Every `.credentials.yaml` location dsh can see: dshHome(env), active engine homes, and explicit DataDir homes. */
export function deepSeekCredentialPaths(options: GatewayCredentialOptions = {}): string[] {
  const env = options.env ?? process.env;
  const homes = new Set<string>();
  const addHome = (home: string) => homes.add(resolve(home));
  addHome(dshHome(env));
  for (const layer of engineHomes.everyHome(env)) addHome(dshHome(layer));
  for (const extra of options.extraHomes ?? []) addHome(dshHome({ ...env, DSH_HOME: extra }));
  if (options.dataDir) {
    const serverHome = userHome(env);
    for (const home of audienceHomes(options.dataDir)) {
      addHome(join(home, ".dsh"));
      const homed = homedSpawn(env, { dataDir: options.dataDir, serverHome, home });
      addHome(dshHome(homed.env));
    }
  }
  return [...homes].map((home) => join(home, ".credentials.yaml"));
}

function readGrantToken(path: string): string | null {
  let doc: unknown;
  try {
    doc = parseYaml(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  const records = (doc as { records?: unknown } | null)?.records;
  if (!records || typeof records !== "object") return null;
  const record = (records as Record<string, unknown>)["deepseek-account-platform/default"] as
    { kind?: unknown; payload?: unknown } | undefined;
  if (!record || record.kind !== "grant" || !record.payload || typeof record.payload !== "object") return null;
  const token = (record.payload as Record<string, unknown>).token;
  if (typeof token !== "string" || !token.trim()) return null;
  return token.trim();
}

export function deepSeekClientHeaders(platform: NodeJS.Platform = process.platform, version = DSH_GATEWAY_CLIENT_VERSION): Record<string, string> {
  const name = platform === "darwin" ? "desktop-mac" : platform === "win32" ? "desktop-win" : "desktop-linux";
  return { "x-client-platform": name, "x-client-version": version };
}

export interface DeepSeekGrantSource {
  /** Cached token headers for the first attempt; null when no grant is readable. */
  headers(): Promise<Record<string, string> | null>;
  /** Re-read the grant file after an upstream 401. Returns null if the refreshed read fails. */
  reload(): Promise<Record<string, string> | null>;
}

/** Reads the dsh account grant into memory only; nothing here writes credentials or logs them. */
export function createDeepSeekGrantSource(options: GatewayCredentialOptions = {}): DeepSeekGrantSource {
  const env = options.env ?? process.env;
  const paths = deepSeekCredentialPaths({ ...options, env });
  const client = deepSeekClientHeaders(options.platform, options.clientVersion);
  let cached: string | null = null;
  const read = (): string | null => {
    for (const path of paths) {
      const token = readGrantToken(path);
      if (token) return token;
    }
    return null;
  };
  return {
    async headers() {
      if (cached === null) cached = read();
      return cached ? { "x-dsh-auth-token": cached, ...client } : null;
    },
    async reload() {
      cached = read();
      return cached ? { "x-dsh-auth-token": cached, ...client } : null;
    },
  };
}

export interface OpenAiCompatUpstream {
  kind: "openai-compatible";
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
}

export interface DeepSeekGrantUpstream extends GatewayCredentialOptions {
  kind: "deepseek-grant";
  baseUrl?: string;
}

export type GatewayUpstream = OpenAiCompatUpstream | DeepSeekGrantUpstream;

export interface GatewayConfigLike {
  openaiCompat?: {
    key?: string;
    url?: string;
    customHeaders?: OpenAICompatCustomHeadersConfig;
  };
}

/** Pick the user's configured OpenAI-compatible engine when present; otherwise use the dsh DeepSeek grant. */
export function gatewayUpstreamFromConfig(config: GatewayConfigLike, options: Omit<DeepSeekGrantUpstream, "kind"> = {}): GatewayUpstream {
  const compat = config.openaiCompat;
  if (compat?.key?.trim()) {
    const baseUrl = compat.url?.trim();
    if (!baseUrl) throw new Error("openaiCompat.url is required with openaiCompat.key");
    const headers = resolveCustomHeaders(compat.customHeaders, {});
    return { kind: "openai-compatible", baseUrl, apiKey: compat.key.trim(), ...(Object.keys(headers).length ? { headers } : {}) };
  }
  return { kind: "deepseek-grant", ...options };
}

export interface HindsightGatewayEnvOptions {
  gatewayBaseUrl: string;
  gatewayToken: string;
  model: string;
  retainMaxCompletionTokens?: number;
}

/** Hindsight env for the loopback gateway. Only the ephemeral local gateway token is passed, never the dsh grant. */
export function hindsightLlmEnv(options: HindsightGatewayEnvOptions): Record<string, string> {
  return {
    HINDSIGHT_API_LLM_PROVIDER: "openai",
    HINDSIGHT_API_LLM_BASE_URL: options.gatewayBaseUrl,
    HINDSIGHT_API_LLM_API_KEY: options.gatewayToken,
    HINDSIGHT_API_LLM_MODEL: options.model,
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: String(options.retainMaxCompletionTokens ?? 16000),
  };
}

export interface LlmGatewayOptions {
  host?: string;
  port?: number;
  token?: string;
  upstream?: GatewayUpstream;
  env?: GatewayCredentialEnv;
  dataDir?: string;
  extraHomes?: readonly string[];
  clientVersion?: string;
  platform?: NodeJS.Platform;
  /** Sanitized per-attempt summary for smoke/evidence; never carries headers, prompt text or tokens. */
  onCall?: (call: GatewayCallSummary) => void;
}

export interface GatewayCallSummary {
  attempt: number;
  status: number;
  durationMs: number;
  model: string | null;
  stream: boolean;
  responseFormat: string | null;
  maxTokens: number | null;
}

export interface RunningLlmGateway {
  host: "127.0.0.1";
  port: number;
  baseUrl: string;
  token: string;
  close(): Promise<void>;
}

function parseUpstreamUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new Error("gateway upstream baseUrl must be a valid http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("gateway upstream baseUrl must use http or https");
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}/chat/completions`;
}

function authorized(header: string | undefined, expected: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7).trim());
  const wanted = Buffer.from(expected);
  return supplied.length === wanted.length && timingSafeEqual(supplied, wanted);
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const text = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  response.end(text);
}

async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > MAX_REQUEST_BYTES) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function pipeUpstreamResponse(upstream: Response, response: ServerResponse): Promise<void> {
  const headers: Record<string, string> = {};
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  const cacheControl = upstream.headers.get("cache-control");
  if (cacheControl) headers["cache-control"] = cacheControl;
  const requestId = upstream.headers.get("x-request-id");
  if (requestId) headers["x-request-id"] = requestId;
  response.writeHead(upstream.status, headers);
  if (!upstream.body) {
    response.end();
    return;
  }
  await pipeline(Readable.fromWeb(upstream.body as never), response);
}

export async function startLlmGateway(options: LlmGatewayOptions = {}): Promise<RunningLlmGateway> {
  const host = options.host ?? "127.0.0.1";
  if (host !== "127.0.0.1") throw new Error("the LLM gateway may listen only on 127.0.0.1");
  const env = options.env ?? process.env;
  const upstreamConfig: GatewayUpstream = options.upstream ?? { kind: "deepseek-grant", env, dataDir: options.dataDir, extraHomes: options.extraHomes, platform: options.platform, clientVersion: options.clientVersion };
  const token = options.token ?? randomBytes(32).toString("base64url");
  if (!token.trim()) throw new Error("gateway token must be non-empty");
  const grantSource = upstreamConfig.kind === "deepseek-grant" ? createDeepSeekGrantSource(upstreamConfig) : null;
  const upstreamUrl = parseUpstreamUrl(upstreamConfig.kind === "deepseek-grant" ? upstreamConfig.baseUrl ?? DEEPSEEK_API_BASE : upstreamConfig.baseUrl);
  const customHeaders = upstreamConfig.kind === "openai-compatible" ? upstreamConfig.headers ?? {} : {};
  const compatKey = upstreamConfig.kind === "openai-compatible" ? upstreamConfig.apiKey : null;

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname !== CHAT_COMPLETIONS_PATH) {
      writeJson(response, 404, { error: { message: "not found" } });
      return;
    }
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      writeJson(response, 405, { error: { message: "method not allowed" } });
      return;
    }
    if (!authorized(request.headers.authorization, token)) {
      response.setHeader("www-authenticate", "Bearer");
      writeJson(response, 401, { error: { message: "invalid gateway token" } });
      return;
    }
    let body: Buffer | null;
    try {
      body = await readBody(request);
    } catch {
      writeJson(response, 400, { error: { message: "unable to read request body" } });
      return;
    }
    if (body === null) {
      writeJson(response, 413, { error: { message: "request body too large" } });
      return;
    }
    const requestMeta = { model: null as string | null, stream: false, responseFormat: null as string | null, maxTokens: null as number | null };
    try {
      const parsed = JSON.parse(body.toString("utf8")) as { model?: unknown; stream?: unknown; response_format?: { type?: unknown }; max_tokens?: unknown; max_completion_tokens?: unknown };
      requestMeta.model = typeof parsed.model === "string" ? parsed.model : null;
      requestMeta.stream = parsed.stream === true;
      requestMeta.responseFormat = typeof parsed.response_format?.type === "string" ? parsed.response_format.type : null;
      const limit = parsed.max_completion_tokens ?? parsed.max_tokens;
      requestMeta.maxTokens = typeof limit === "number" && Number.isFinite(limit) ? limit : null;
    } catch {
      // Malformed JSON is forwarded untouched and rejected by the upstream.
    }
    const controller = new AbortController();
    response.on("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    const baseHeaders: Record<string, string> = {
      "content-type": typeof request.headers["content-type"] === "string" ? request.headers["content-type"] : "application/json",
      accept: typeof request.headers.accept === "string" ? request.headers.accept : "application/json",
    };
    let attemptNumber = 0;
    const attempt = async (headers: Record<string, string>): Promise<Response> => {
      attemptNumber += 1;
      const started = performance.now();
      try {
        const result = await fetch(upstreamUrl, { method: "POST", headers, body, signal: controller.signal, redirect: "manual" });
        options.onCall?.({ attempt: attemptNumber, status: result.status, durationMs: Math.round(performance.now() - started), ...requestMeta });
        return result;
      } catch (error) {
        options.onCall?.({ attempt: attemptNumber, status: 0, durationMs: Math.round(performance.now() - started), ...requestMeta });
        throw error;
      }
    };
    try {
      let headers: Record<string, string>;
      if (upstreamConfig.kind === "openai-compatible") {
        headers = { ...baseHeaders, ...customHeaders, authorization: `Bearer ${compatKey}` };
      } else {
        const grantHeaders = await grantSource!.headers();
        if (!grantHeaders) {
          writeJson(response, 503, { error: { message: "DeepSeek account grant unavailable" } });
          return;
        }
        headers = { ...baseHeaders, ...grantHeaders };
      }
      let upstream = await attempt(headers);
      if (upstream.status === 401 && grantSource) {
        const originalType = upstream.headers.get("content-type") ?? "application/json";
        const originalText = await upstream.text().catch(() => "");
        const refreshed = await grantSource.reload();
        if (!refreshed) {
          if (!response.headersSent) {
            response.writeHead(401, { "content-type": originalType });
            response.end(originalText);
          }
          return;
        }
        headers = { ...baseHeaders, ...refreshed };
        upstream = await attempt(headers);
      }
      if (response.destroyed) {
        await upstream.body?.cancel().catch(() => {});
        return;
      }
      await pipeUpstreamResponse(upstream, response);
    } catch {
      if (!response.destroyed) writeJson(response, 502, { error: { message: "upstream request failed" } });
    }
  };

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("gateway failed to bind a loopback port");
  }
  return {
    host: "127.0.0.1",
    port: address.port,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    token,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      }),
  };
}
