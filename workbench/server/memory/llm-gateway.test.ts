import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEEPSEEK_API_BASE,
  DSH_GATEWAY_CLIENT_VERSION,
  createDeepSeekGrantSource,
  deepSeekClientHeaders,
  deepSeekCredentialPaths,
  gatewayUpstreamFromConfig,
  hindsightLlmEnv,
  startLlmGateway,
  type RunningLlmGateway,
} from "./llm-gateway.ts";

interface UpstreamCall {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface FakeUpstream {
  baseUrl: string;
  calls: UpstreamCall[];
  close(): Promise<void>;
}

async function startFakeUpstream(
  handler: (call: UpstreamCall, response: ServerResponse, attempt: number) => void | Promise<void>,
): Promise<FakeUpstream> {
  const calls: UpstreamCall[] = [];
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
    const call: UpstreamCall = {
      method: request.method ?? "",
      url: request.url ?? "",
      headers: request.headers,
      body: Buffer.concat(chunks).toString("utf8"),
    };
    calls.push(call);
    await handler(call, response, calls.length);
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake upstream failed to bind");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    calls,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      }),
  };
}

function credentialsYaml(token: string): string {
  return [
    "version: 1",
    "records:",
    "  deepseek-account-platform/default:",
    "    kind: grant",
    "    payload:",
    "      version: 1",
    `      token: ${token}`,
    "      issuer: https://example.invalid",
    "refs:",
    "  DEEPSEEK_API_KEY: fixture-ref-key-not-the-grant",
    "",
  ].join("\n");
}

function writeCredentials(path: string, token: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, credentialsYaml(token));
}

const temporaryDirectories: string[] = [];
const runningGateways: RunningLlmGateway[] = [];
const runningUpstreams: FakeUpstream[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-llm-gateway-"));
  temporaryDirectories.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(runningGateways.splice(0).map((gateway) => gateway.close()));
  await Promise.all(runningUpstreams.splice(0).map((upstream) => upstream.close()));
  for (const dir of temporaryDirectories.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function startGateway(options: Parameters<typeof startLlmGateway>[0]): Promise<RunningLlmGateway> {
  const gateway = await startLlmGateway(options);
  runningGateways.push(gateway);
  return gateway;
}

async function fakeUpstream(
  handler: (call: UpstreamCall, response: ServerResponse, attempt: number) => void | Promise<void>,
): Promise<FakeUpstream> {
  const upstream = await startFakeUpstream(handler);
  runningUpstreams.push(upstream);
  return upstream;
}

function clientHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json", ...extra };
}

function replyJson(response: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(text);
}

describe("Hindsight loopback LLM gateway", () => {
  it("requires the local bearer token and only serves POST /v1/chat/completions", async () => {
    const dir = scratch();
    const dshHome = join(dir, "custom-dsh");
    writeCredentials(join(dshHome, ".credentials.yaml"), "grant-token-missing-auth");
    const upstream = await fakeUpstream((_call, response) => replyJson(response, 200, { ok: true }));
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    expect(gateway.host).toBe("127.0.0.1");
    expect(gateway.baseUrl).toBe(`http://127.0.0.1:${gateway.port}/v1`);

    const missing = await fetch(`${gateway.baseUrl}/chat/completions`, { method: "POST", body: "{}" });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");

    const wrong = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders("not-the-token"),
      body: "{}",
    });
    expect(wrong.status).toBe(401);

    const method = await fetch(`${gateway.baseUrl}/chat/completions`, { method: "GET", headers: clientHeaders(gateway.token) });
    expect(method.status).toBe(405);
    expect(method.headers.get("allow")).toBe("POST");

    const otherPath = await fetch(`http://127.0.0.1:${gateway.port}/v1/other`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(otherPath.status).toBe(404);
    expect(upstream.calls).toHaveLength(0);

    const ok = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: JSON.stringify({ model: "deepseek-flash", messages: [] }),
    });
    expect(ok.status).toBe(200);
    expect(upstream.calls).toHaveLength(1);
  });

  it("injects DeepSeek account headers from DSH_HOME and forwards the raw body unchanged", async () => {
    const dir = scratch();
    const dshHome = join(dir, "moved-dsh");
    writeCredentials(join(dshHome, ".credentials.yaml"), "grant-fixture-token");
    const body = JSON.stringify({
      model: "deepseek-flash",
      messages: [{ role: "user", content: "json please" }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "facts", schema: { type: "object", properties: { facts: { type: "array" } }, required: ["facts"] } },
      },
      max_completion_tokens: 16000,
      stream: false,
    });
    const upstream = await fakeUpstream((_call, response) => {
      replyJson(response, 200, { id: "chatcmpl-fixture", choices: [{ message: { content: '{"facts":[]}' } }] });
    });
    const gateway = await startGateway({
      upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl, platform: "darwin", clientVersion: "9.9.9-test" },
    });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token, { "x-dsh-auth-token": "client-supplied-must-not-win" }),
      body,
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: "chatcmpl-fixture", choices: [{ message: { content: '{"facts":[]}' } }] });
    expect(upstream.calls).toHaveLength(1);
    const call = upstream.calls[0]!;
    expect(call.url).toBe("/v1/chat/completions");
    expect(call.body).toBe(body);
    expect(call.headers["x-dsh-auth-token"]).toBe("grant-fixture-token");
    expect(call.headers["x-client-platform"]).toBe("desktop-mac");
    expect(call.headers["x-client-version"]).toBe("9.9.9-test");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.headers["content-type"]).toBe("application/json");
  });

  it("streams SSE responses and keeps chunks unbuffered", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    writeCredentials(join(dshHome, ".credentials.yaml"), "grant-stream-token");
    const upstream = await fakeUpstream(async (_call, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write('data: {"choices":[{"delta":{"content":"one"}}]}\n\n');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 40));
      response.write('data: {"choices":[{"delta":{"content":"two"}}]}\n\n');
      response.write("data: [DONE]\n\n");
      response.end();
    });
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: JSON.stringify({ model: "deepseek-flash", messages: [], stream: true }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toContain('"content":"one"');
    let rest = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value, { stream: true });
    }
    expect(rest).toContain('"content":"two"');
    expect(rest).toContain("[DONE]");
    expect(upstream.calls[0]!.body).toContain('"stream":true');
  });

  it("resolves engine-home grants under dataDir when HOME has no dsh credentials", async () => {
    const dir = scratch();
    const dataDir = join(dir, "data");
    const home = join(dir, "home-without-dsh");
    mkdirSync(home, { recursive: true });
    const teamHome = join(dataDir, "engine-homes", "team", ".dsh");
    writeCredentials(join(teamHome, ".credentials.yaml"), "grant-from-team-engine-home");
    expect(deepSeekCredentialPaths({ env: { HOME: home }, dataDir })[0]).toBe(join(home, ".dsh", ".credentials.yaml"));
    const upstream = await fakeUpstream((_call, response) => replyJson(response, 200, { ok: true }));
    const gateway = await startGateway({
      upstream: { kind: "deepseek-grant", env: { HOME: home }, dataDir, baseUrl: upstream.baseUrl },
    });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(upstream.calls[0]!.headers["x-dsh-auth-token"]).toBe("grant-from-team-engine-home");
  });

  it("re-reads the grant once after a 401 and retries with the replacement token", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    const credentialsPath = join(dshHome, ".credentials.yaml");
    writeCredentials(credentialsPath, "grant-first");
    const upstream = await fakeUpstream((call, response, attempt) => {
      if (attempt === 1) {
        writeCredentials(credentialsPath, "grant-rotated");
        replyJson(response, 401, { error: { message: "token expired" } });
        return;
      }
      replyJson(response, 200, { ok: call.headers["x-dsh-auth-token"] === "grant-rotated" });
    });
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: JSON.stringify({ model: "deepseek-flash", messages: [] }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(upstream.calls).toHaveLength(2);
    expect(upstream.calls[0]!.headers["x-dsh-auth-token"]).toBe("grant-first");
    expect(upstream.calls[1]!.headers["x-dsh-auth-token"]).toBe("grant-rotated");
  });

  it("retries at most once when the second attempt is also 401", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    const credentialsPath = join(dshHome, ".credentials.yaml");
    writeCredentials(credentialsPath, "grant-first");
    const upstream = await fakeUpstream((_call, response, attempt) => {
      if (attempt === 1) writeCredentials(credentialsPath, "grant-second");
      replyJson(response, 401, { error: { message: `rejected-${attempt}` } });
    });
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: { message: "rejected-2" } });
    expect(upstream.calls).toHaveLength(2);
  });

  it("returns the original 401 when reload finds no readable grant", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    const credentialsPath = join(dshHome, ".credentials.yaml");
    writeCredentials(credentialsPath, "grant-first");
    const upstream = await fakeUpstream((_call, response) => {
      unlinkSync(credentialsPath);
      replyJson(response, 401, { error: { message: "token rejected" } });
    });
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: { message: "token rejected" } });
    expect(upstream.calls).toHaveLength(1);
  });

  it("returns 503 without touching upstream when no grant exists", async () => {
    const dir = scratch();
    const upstream = await fakeUpstream((_call, response) => replyJson(response, 200, { ok: true }));
    const gateway = await startGateway({
      upstream: { kind: "deepseek-grant", env: { HOME: dir, DSH_HOME: join(dir, "empty-dsh") }, baseUrl: upstream.baseUrl },
    });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(503);
    expect(upstream.calls).toHaveLength(0);
  });

  it("direct-forwards an OpenAI-compatible engine with its own key and custom headers", async () => {
    const upstream = await fakeUpstream((_call, response) => replyJson(response, 200, { ok: true }));
    const gateway = await startGateway({
      upstream: {
        kind: "openai-compatible",
        baseUrl: upstream.baseUrl,
        apiKey: "compat-engine-key",
        headers: { "x-tenant-route": "fixture" },
      },
    });
    const body = JSON.stringify({ model: "compat-model", messages: [{ role: "user", content: "hi" }], response_format: { type: "json_object" } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body,
    });
    expect(response.status).toBe(200);
    const call = upstream.calls[0]!;
    expect(call.url).toBe("/v1/chat/completions");
    expect(call.headers.authorization).toBe("Bearer compat-engine-key");
    expect(call.headers["x-tenant-route"]).toBe("fixture");
    expect(call.headers["x-dsh-auth-token"]).toBeUndefined();
    expect(call.body).toBe(body);
  });

  it("selects the OpenAI-compatible config when present, otherwise the DeepSeek grant", () => {
    expect(gatewayUpstreamFromConfig({ openaiCompat: { key: " k ", url: "https://compat.invalid/v1" } })).toEqual({
      kind: "openai-compatible",
      baseUrl: "https://compat.invalid/v1",
      apiKey: "k",
    });
    expect(
      gatewayUpstreamFromConfig({ openaiCompat: { key: "k", url: "https://compat.invalid/v1", customHeaders: { enabled: true, headers: [{ name: "x-route", value: "r", required: true, secret: false }] } } }),
    ).toMatchObject({ kind: "openai-compatible", headers: { "x-route": "r" } });
    expect(gatewayUpstreamFromConfig({ openaiCompat: { key: "   " } }, { env: { DSH_HOME: "/x" } })).toEqual({
      kind: "deepseek-grant",
      env: { DSH_HOME: "/x" },
    });
    expect(() => gatewayUpstreamFromConfig({ openaiCompat: { key: "k" } })).toThrow(/openaiCompat.url/);
  });

  it("keeps tokens in memory only and never logs or writes them", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    const credentialsPath = join(dshHome, ".credentials.yaml");
    writeCredentials(credentialsPath, "grant-never-logged-or-persisted");
    const before = readFileSync(credentialsPath, "utf8");
    const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const upstream = await fakeUpstream((_call, response) => replyJson(response, 200, { ok: true }));
    const gateway = await startGateway({ upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: upstream.baseUrl } });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(JSON.stringify(gateway)).not.toContain("grant-never-logged-or-persisted");
    expect(readdirSync(dshHome)).toEqual([".credentials.yaml"]);
    expect(readFileSync(credentialsPath, "utf8")).toBe(before);
    expect(statSync(credentialsPath).mtimeMs).toBeLessThanOrEqual(Date.now());
    for (const spy of [...consoleSpies, stdoutSpy, stderrSpy]) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain("grant-never-logged-or-persisted");
    }
    const env = hindsightLlmEnv({ gatewayBaseUrl: gateway.baseUrl, gatewayToken: gateway.token, model: "deepseek-flash" });
    expect(env.HINDSIGHT_API_LLM_API_KEY).toBe(gateway.token);
    expect(JSON.stringify(env)).not.toContain("grant-never-logged-or-persisted");
    expect(env.HINDSIGHT_API_LLM_BASE_URL).toBe(gateway.baseUrl);
    expect(env.HINDSIGHT_API_LLM_PROVIDER).toBe("openai");
    expect(env.HINDSIGHT_API_LLM_MODEL).toBe("deepseek-flash");
    expect(env.HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS).toBe("16000");
    expect(env.ENABLE_SESSIONS).toBeUndefined();
    expect(Object.keys(env).some((key) => key.includes("ENABLE_SESSIONS"))).toBe(false);
  });

  it("reports a redacted 502 when upstream is unreachable", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    writeCredentials(join(dshHome, ".credentials.yaml"), "grant-unreachable");
    const gateway = await startGateway({
      upstream: { kind: "deepseek-grant", env: { DSH_HOME: dshHome }, baseUrl: "http://127.0.0.1:9/v1" },
    });
    const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: clientHeaders(gateway.token),
      body: "{}",
    });
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toContain("upstream request failed");
    expect(text).not.toContain("grant-unreachable");
    expect(text).not.toContain(gateway.token);
  });

  it("maps client platform headers and refuses non-loopback binding", async () => {
    expect(deepSeekClientHeaders("darwin", "v")).toEqual({ "x-client-platform": "desktop-mac", "x-client-version": "v" });
    expect(deepSeekClientHeaders("win32", "v")).toEqual({ "x-client-platform": "desktop-win", "x-client-version": "v" });
    expect(deepSeekClientHeaders("linux", "v")).toEqual({ "x-client-platform": "desktop-linux", "x-client-version": "v" });
    expect(DSH_GATEWAY_CLIENT_VERSION).toBe("0.3.0-rc.2");
    await expect(startLlmGateway({ host: "0.0.0.0" })).rejects.toThrow(/127\.0\.0\.1/);
    await expect(startLlmGateway({ host: "localhost" })).rejects.toThrow(/127\.0\.0\.1/);
  });

  it("reads only the account grant record, not API key refs", async () => {
    const dir = scratch();
    const dshHome = join(dir, "dsh");
    mkdirSync(dshHome, { recursive: true });
    writeFileSync(join(dshHome, ".credentials.yaml"), "version: 1\nrefs:\n  DEEPSEEK_API_KEY: api-key-not-a-grant\n");
    expect(await createDeepSeekGrantSource({ env: { DSH_HOME: dshHome } }).headers()).toBeNull();
    expect(DEEPSEEK_API_BASE).toBe("https://api.deepseek.com/v1");
  });
});
