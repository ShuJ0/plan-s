// Loopback OpenAI chat-completions proxy for Hindsight. The gateway token and any upstream
// credential exist only in process memory and request headers; request and response bodies are
// forwarded verbatim and are never logged.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse as parseYaml } from "yaml";

import { dshHome } from "../drivers/acp/deepseek.ts";
import { audienceHomes } from "../engine-homes/layout.ts";

type Env = Record<string, string | undefined>;

const CHAT_COMPLETIONS_PATH = "/v1/chat/completions";
const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";
const DEEPSEEK_ACCOUNT_GRANT = "deepseek-account-platform/default";
// Header values sent by @deepseek-ai/dsh-deepseek-account 0.3.0-rc.2 (the installed dsh package).
const DEFAULT_CLIENT_VERSION = "0.3.0-rc.2";
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const DROPPED_RESPONSE_HEADERS = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length"]);

export interface DeepSeekGrantUpstream {
  kind: "deepseek-grant";
  baseUrl?: string;
  env?: Env;
  dataDir?: string;
  credentialHomes?: readonly string[];
  clientPlatform?: string;
  clientVersion?: string;
}

export interface OpenAICompatibleUpstream {
  kind: "openai-compatible";
  url: string;
  key: string;
  headers?: Record<string, string>;
}

export type GatewayUpstream = DeepSeekGrantUpstream | OpenAICompatibleUpstream;

export interface GatewayOptions {
  upstream: GatewayUpstream;
  token?: string;
  log?: (line: string) => void;
  maxBodyBytes?: number;
}

export interface RunningGateway {
  baseUrl: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

export function deepSeekClientPlatform(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" ? "desktop-mac" : platform === "win32" ? "desktop-win" : "desktop-linux";
}

export function deepSeekCredentialHomes(env: Env, dataDir?: string): string[] {
  const homes = [dshHome(env)];
  if (dataDir) for (const audience of audienceHomes(dataDir)) homes.push(join(audience, ".dsh"));
  return [...new Set(homes)];
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function readDeepSeekGrant(homes: readonly string[]): string | null {
  for (const home of homes) {
    let doc: unknown;
    try {
      doc = parseYaml(readFileSync(join(home, ".credentials.yaml"), "utf8"));
    } catch {
      continue;
    }
    const records = (doc as { records?: unknown } | null)?.records;
    if (!records || typeof records !== "object") continue;
    const record = (records as Record<string, unknown>)[DEEPSEEK_ACCOUNT_GRANT];
    if (!record || typeof record !== "object") continue;
    const { kind, payload } = record as { kind?: unknown; payload?: unknown };
    if (kind !== "grant" || !payload || typeof payload !== "object") continue;
    const grant = payload as Record<string, unknown>;
    if (grant.version !== 1 && grant.version !== "1") continue;
    if (nonEmptyString(grant.token)) return grant.token.trim();
  }
  return null;
}

export interface GatewayConfigLike {
  openaiCompat?: { key?: string; url?: string; model?: string; provider?: string };
}

export function resolveGatewayUpstream(input: { env?: Env; dataDir?: string; config?: GatewayConfigLike }): GatewayUpstream {
  const env = input.env ?? process.env;
  const compat = input.config?.openaiCompat;
  const key = env.OPENAI_COMPAT_API_KEY ?? compat?.key;
  const url = env.OPENAI_COMPAT_URL ?? compat?.url;
  if (nonEmptyString(key) && nonEmptyString(url)) return { kind: "openai-compatible", url, key };
  return { kind: "deepseek-grant", env, dataDir: input.dataDir };
}

function chatCompletionsUrl(base: string): string {
  const trimmed = base.replace(/\/+$/, "");
  return trimmed.endsWith("/chat/completions") ? trimmed : `${trimmed}/chat/completions`;
}

function upstreamFetchUrl(upstream: GatewayUpstream): string {
  return chatCompletionsUrl(upstream.kind === "deepseek-grant" ? upstream.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL : upstream.url);
}

function bearerMatches(value: string | undefined, token: string): boolean {
  if (typeof value !== "string") return false;
  const got = Buffer.from(value, "utf8");
  const want = Buffer.from(`Bearer ${token}`, "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

function sendJson(res: ServerResponse, status: number, error: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = JSON.stringify({ error: { message: error, type: "hindsight_gateway_error" } });
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > maxBytes) return null;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function bodyTelemetry(body: Buffer): { model?: string; format?: string; stream?: boolean } {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
    const model = typeof parsed.model === "string" ? parsed.model.slice(0, 80) : undefined;
    const format = (parsed.response_format as { type?: unknown } | undefined)?.type;
    const stream = typeof parsed.stream === "boolean" ? parsed.stream : undefined;
    return {
      ...(model ? { model } : {}),
      ...(typeof format === "string" ? { format } : {}),
      ...(stream !== undefined ? { stream } : {}),
    };
  } catch {
    return {};
  }
}

function responseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of headers) {
    if (!DROPPED_RESPONSE_HEADERS.has(name.toLowerCase())) out[name] = value;
  }
  return out;
}

export async function startHindsightLlmGateway(options: GatewayOptions): Promise<RunningGateway> {
  const token = options.token ?? randomBytes(32).toString("base64url");
  const log = options.log ?? (() => {});
  const maxBodyBytes = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const upstream = options.upstream;
  const deepseekHomes = upstream.kind === "deepseek-grant"
    ? upstream.credentialHomes ?? deepSeekCredentialHomes(upstream.env ?? process.env, upstream.dataDir)
    : [];
  const clientPlatform = upstream.kind === "deepseek-grant"
    ? upstream.clientPlatform ?? deepSeekClientPlatform()
    : "";
  const clientVersion = upstream.kind === "deepseek-grant"
    ? upstream.clientVersion ?? DEFAULT_CLIENT_VERSION
    : "";
  const target = upstreamFetchUrl(upstream);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const started = Date.now();
    const method = req.method ?? "GET";
    const pathname = (() => {
      try { return new URL(req.url ?? "/", "http://127.0.0.1").pathname; } catch { return ""; }
    })();
    let status = 0;
    let retried = false;
    let telemetry: ReturnType<typeof bodyTelemetry> = {};
    const done = (): void => {
      const fields = [
        `[hindsight-gateway] ${method} ${pathname} ${status} ${Date.now() - started}ms mode=${upstream.kind}`,
        ...(telemetry.model ? [`model=${telemetry.model}`] : []),
        ...(telemetry.format ? [`format=${telemetry.format}`] : []),
        ...(telemetry.stream !== undefined ? [`stream=${telemetry.stream}`] : []),
        ...(retried ? ["retried=1"] : []),
      ];
      log(fields.join(" "));
    };
    try {
      if (!bearerMatches(req.headers.authorization, token)) {
        status = 401;
        sendJson(res, status, "unauthorized");
        return;
      }
      if (pathname !== CHAT_COMPLETIONS_PATH) {
        status = 404;
        sendJson(res, status, "not found");
        return;
      }
      if (method !== "POST") {
        status = 405;
        res.setHeader("allow", "POST");
        sendJson(res, status, "method not allowed");
        return;
      }
      const body = await readBody(req, maxBodyBytes);
      if (body === null) {
        status = 413;
        sendJson(res, status, "request body too large");
        return;
      }
      telemetry = bodyTelemetry(body);
      const abort = new AbortController();
      res.on("close", () => { if (!res.writableEnded) abort.abort(); });
      const contentHeaders = (): Record<string, string> => ({
        "content-type": typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/json",
        accept: typeof req.headers.accept === "string" ? req.headers.accept : "application/json",
        "accept-encoding": "identity",
      });
      const buildHeaders = (grantToken?: string): Record<string, string> => upstream.kind === "deepseek-grant"
        ? {
            ...contentHeaders(),
            "x-dsh-auth-token": grantToken!,
            "x-client-platform": clientPlatform,
            "x-client-version": clientVersion,
          }
        : Object.assign(
            { ...contentHeaders(), authorization: `Bearer ${upstream.key}` },
            upstream.headers,
          );
      let upstreamToken: string | undefined;
      if (upstream.kind === "deepseek-grant") {
        const grant = readDeepSeekGrant(deepseekHomes);
        if (!grant) {
          status = 503;
          sendJson(res, status, "no DeepSeek account grant available");
          return;
        }
        upstreamToken = grant;
      }
      const fetchOnce = (headers: Record<string, string>): Promise<Response> =>
        fetch(target, { method: "POST", headers, body, redirect: "manual", signal: abort.signal });
      let response = await fetchOnce(buildHeaders(upstreamToken));
      if (response.status === 401 && upstream.kind === "deepseek-grant") {
        const firstBody = Buffer.from(await response.arrayBuffer());
        const refreshed = readDeepSeekGrant(deepseekHomes);
        if (refreshed) {
          retried = true;
          upstreamToken = refreshed;
          response = await fetchOnce(buildHeaders(upstreamToken));
        } else {
          status = 401;
          res.writeHead(401, responseHeaders(response.headers));
          res.end(firstBody);
          return;
        }
      }
      status = response.status;
      res.writeHead(status, responseHeaders(response.headers));
      if (!response.body) {
        res.end();
        return;
      }
      try {
        await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), res);
      } catch {
        res.destroy();
      }
    } catch {
      if (!res.headersSent) {
        status = res.destroyed ? 499 : 502;
        sendJson(res, status, "upstream request failed");
      } else {
        res.destroy();
      }
    } finally {
      done();
    }
  };

  const server = createServer((req, res) => { void handle(req, res); });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("hindsight gateway did not bind an IPv4 port");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    port: address.port,
    token,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}
