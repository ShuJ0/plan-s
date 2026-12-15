import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  deepSeekCredentialHomes,
  readDeepSeekGrant,
  resolveGatewayUpstream,
  startHindsightLlmGateway,
  type GatewayUpstream,
} from "./llm-gateway.ts";

interface Recorded {
  method?: string;
  url?: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

interface Upstream {
  url: string;
  calls: Recorded[];
  close(): Promise<void>;
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeGrant(dshDir: string, token: string): void {
  mkdirSync(dshDir, { recursive: true });
  writeFileSync(join(dshDir, ".credentials.yaml"), [
    "version: 1",
    "records:",
    "  deepseek-account-platform/default:",
    "    kind: grant",
    "    payload:",
    "      version: 1",
    `      token: ${token}`,
    "      issuer: https://platform.deepseek.com",
    "refs: {}",
    "",
  ].join("\n"));
}

async function startUpstream(handler: (req: IncomingMessage, res: ServerResponse, body: Buffer, call: Recorded) => void): Promise<Upstream> {
  const calls: Recorded[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const call: Recorded = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      calls.push(call);
      handler(req, res, call.body, call);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("upstream did not bind");
  const close = (): Promise<void> => new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
  cleanups.push(close);
  return { url: `http://127.0.0.1:${address.port}/v1`, calls, close };
}

async function startGateway(upstream: GatewayUpstream, extra: { log?: (line: string) => void; maxBodyBytes?: number } = {}) {
  const gateway = await startHindsightLlmGateway({ upstream, ...extra });
  cleanups.push(() => gateway.close());
  return gateway;
}

function chat(gateway: { baseUrl: string; token: string }, body: unknown, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${gateway.token}`, "content-type": "application/json" };
  Object.assign(headers, init.headers);
  return fetch(`${gateway.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    ...(typeof body === "string" ? { body } : { body: JSON.stringify(body) }),
  });
}

describe("Hindsight LLM gateway", () => {
  it("listens on loopback only with a fresh random token and refuses missing or wrong tokens", async () => {
    const upstream = await startUpstream((_req, res) => res.end("{}"));
    const a = await startGateway({ kind: "deepseek-grant", baseUrl: upstream.url, credentialHomes: [] });
    const b = await startGateway({ kind: "deepseek-grant", baseUrl: upstream.url, credentialHomes: [] });
    expect(a.baseUrl.startsWith("http://127.0.0.1:")).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(a.token.length).toBeGreaterThanOrEqual(32);
    expect((await fetch(`${a.baseUrl}/chat/completions`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await fetch(`${a.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${b.token}` },
      body: "{}",
    })).status).toBe(401);
    expect((await fetch(`${a.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json" },
      body: "{}",
    })).status).toBe(503);
  });

  it("forwards the raw chat-completions body to DeepSeek with grant headers and streams the response back", async () => {
    const dsh = tempDir("omb-232-dsh-");
    writeGrant(dsh, "grant-token-1");
    const upstream = await startUpstream((_req, res, body) => {
      if (JSON.parse(body.toString()).stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n");
        setTimeout(() => {
          res.write("data: [DONE]\n\n");
          res.end();
        }, 10);
        return;
      }
      res.writeHead(200, { "content-type": "application/json", "x-request-id": "req-1" });
      res.end(JSON.stringify({ id: "ok", body }));
    });
    const gateway = await startGateway({
      kind: "deepseek-grant",
      baseUrl: upstream.url,
      env: { HOME: dsh, DSH_HOME: dsh },
      clientPlatform: "desktop-mac",
      clientVersion: "0.3.0-rc.2",
    });
    const payload = {
      model: "deepseek-flash",
      messages: [{ role: "user", content: "TOP_SECRET_MEMORY_BODY" }],
      response_format: { type: "json_object" },
      stream: false,
      temperature: 0,
    };
    const response = await chat(gateway, payload, { headers: { origin: "http://caller.invalid", cookie: "private=1" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("req-1");
    expect(upstream.calls).toHaveLength(1);
    const call = upstream.calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("/v1/chat/completions");
    expect(JSON.parse(call.body.toString())).toEqual(payload);
    expect(call.headers["x-dsh-auth-token"]).toBe("grant-token-1");
    expect(call.headers["x-client-platform"]).toBe("desktop-mac");
    expect(call.headers["x-client-version"]).toBe("0.3.0-rc.2");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.headers.cookie).toBeUndefined();
    expect(call.headers.origin).toBeUndefined();
    const streamResponse = await chat(gateway, { ...payload, stream: true });
    expect(streamResponse.status).toBe(200);
    expect(await streamResponse.text()).toBe(
      "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: [DONE]\n\n",
    );
  });

  it("rereads the dsh grant once after an upstream 401 and retries; a second 401 is returned unchanged", async () => {
    const dsh = tempDir("omb-232-dsh-");
    writeGrant(dsh, "grant-old");
    let seen: string[] = [];
    const upstream = await startUpstream((_req, res, _body, call) => {
      const token = String(call.headers["x-dsh-auth-token"]);
      seen.push(token);
      if (token === "grant-old") {
        writeGrant(dsh, "grant-new");
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "expired" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: token }));
    });
    const gateway = await startGateway({ kind: "deepseek-grant", baseUrl: upstream.url, env: { HOME: dsh, DSH_HOME: dsh } });
    const response = await chat(gateway, { model: "deepseek-flash", messages: [] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: "grant-new" });
    expect(seen).toEqual(["grant-old", "grant-new"]);

    const always401 = await startUpstream((_req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "still expired" } }));
    });
    const dsh2 = tempDir("omb-232-dsh-");
    writeGrant(dsh2, "grant-still-old");
    const gateway2 = await startGateway({ kind: "deepseek-grant", baseUrl: always401.url, env: { HOME: dsh2, DSH_HOME: dsh2 } });
    const response2 = await chat(gateway2, { model: "deepseek-flash", messages: [] });
    expect(response2.status).toBe(401);
    expect(always401.calls).toHaveLength(2);
    expect(await response2.json()).toEqual({ error: { message: "still expired" } });
  });

  it("reads credentials through dshHome and engine homes without hardcoding ~/.dsh", () => {
    const root = tempDir("omb-232-homes-");
    const home = join(root, "server-home");
    const dsh = join(home, "custom-dsh");
    writeGrant(dsh, "custom-home-token");
    expect(deepSeekCredentialHomes({ HOME: home, DSH_HOME: dsh }, join(root, "data"))).toContain(dsh);
    expect(readDeepSeekGrant(deepSeekCredentialHomes({ HOME: home, DSH_HOME: dsh }, join(root, "data")))).toBe("custom-home-token");

    const dataDir = join(root, "data");
    writeGrant(join(dataDir, "engine-homes", "team", ".dsh"), "engine-home-token");
    const envHome = join(root, "empty-home");
    mkdirSync(envHome, { recursive: true });
    const homes = deepSeekCredentialHomes({ HOME: envHome, DSH_HOME: join(envHome, ".dsh") }, dataDir);
    expect(readDeepSeekGrant(homes)).toBe("engine-home-token");
    expect(readDeepSeekGrant([join(envHome, "missing")])).toBeNull();
  });

  it("forwards directly to an OpenAI-compatible endpoint with its key and does not retry 401", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "bad key" } }));
    });
    const gateway = await startGateway({ kind: "openai-compatible", url: upstream.url, key: "compat-secret-key" });
    const response = await chat(gateway, { model: "local-model", messages: [{ role: "user", content: "hi" }] });
    expect(response.status).toBe(401);
    expect(upstream.calls).toHaveLength(1);
    const call = upstream.calls[0]!;
    expect(call.headers.authorization).toBe("Bearer compat-secret-key");
    expect(call.headers["x-dsh-auth-token"]).toBeUndefined();
    expect(call.headers["x-client-platform"]).toBeUndefined();
    expect(call.headers["x-client-version"]).toBeUndefined();
    expect(resolveGatewayUpstream({
      env: { OPENAI_COMPAT_URL: upstream.url, OPENAI_COMPAT_API_KEY: "env-key" },
    })).toEqual({ kind: "openai-compatible", url: upstream.url, key: "env-key" });
    expect(resolveGatewayUpstream({
      env: {},
      config: { openaiCompat: { url: upstream.url, key: "config-key" } },
    })).toEqual({ kind: "openai-compatible", url: upstream.url, key: "config-key" });
    expect(resolveGatewayUpstream({ env: { HOME: "/tmp/home" } }).kind).toBe("deepseek-grant");
  });

  it("never writes tokens, keys or message bodies into logs", async () => {
    const dsh = tempDir("omb-232-dsh-");
    writeGrant(dsh, "grant-token-SECRET");
    const upstream = await startUpstream((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
    });
    const lines: string[] = [];
    const gateway = await startGateway(
      { kind: "deepseek-grant", baseUrl: upstream.url, env: { HOME: dsh, DSH_HOME: dsh } },
      { log: (line) => lines.push(line) },
    );
    const response = await chat(gateway, {
      model: "deepseek-flash",
      messages: [{ role: "user", content: "SECRET_MEMORY_TEXT" }],
      response_format: { type: "json_object" },
    });
    expect(response.status).toBe(200);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("POST /v1/chat/completions 200");
    expect(lines[0]).toContain("mode=deepseek-grant");
    expect(lines[0]).toContain("model=deepseek-flash");
    expect(lines[0]).toContain("format=json_object");
    const joined = lines.join("\n");
    for (const secret of [gateway.token, "grant-token-SECRET", "SECRET_MEMORY_TEXT"]) {
      expect(joined).not.toContain(secret);
    }
  });

  it("rejects unknown paths, wrong methods and oversized bodies without calling upstream", async () => {
    const dsh = tempDir("omb-232-dsh-");
    writeGrant(dsh, "grant-token");
    const upstream = await startUpstream((_req, res) => res.end("{}"));
    const gateway = await startGateway(
      { kind: "deepseek-grant", baseUrl: upstream.url, env: { HOME: dsh, DSH_HOME: dsh } },
      { maxBodyBytes: 32 },
    );
    const headers = { authorization: `Bearer ${gateway.token}`, "content-type": "application/json" };
    expect((await fetch(`${gateway.baseUrl}/models`, { headers })).status).toBe(404);
    expect((await fetch(`${gateway.baseUrl}/chat/completions`, { method: "GET", headers })).status).toBe(405);
    const big = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "deepseek-flash", messages: [{ role: "user", content: "x".repeat(100) }] }),
    });
    expect(big.status).toBe(413);
    expect(upstream.calls).toHaveLength(0);
  });
});
