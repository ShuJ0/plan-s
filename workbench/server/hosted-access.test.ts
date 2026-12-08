// A hosted workspace without its enterprise layer: readiness and portal sign-in fail closed, while the local owner
// keeps working on the computer the server runs on. No credential fallback is ever minted.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";
import { SessionRegistry } from "./sessions.ts";
import { HOSTED_CONTRACT_HEADER } from "./hosted-contract.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let PORT: number;
const HOST = "acme.example.test";
const EMAIL = "member@example.test";
const INSTANCES = { fixture: { driver: "hosted-access-test-shadow" }, claude: {
  driver: "claudeAgent", config: { cli: join(ROOT, "server/testing/fake-claude-cli.ts") },
} };
let home: string;
let child: ChildProcess;
let log = "";
let pairedToken: string;
let fixtureEnv: NodeJS.ProcessEnv;

function call(path: string, options: { method?: string; cookie?: string; token?: string; local?: boolean; body?: unknown } = {}) {
  return new Promise<{ status: number; body: any; cookies: string[]; location?: string; contractVersion?: string | string[] }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: PORT, path, method: options.method ?? "GET", headers: {
      ...(options.local ? {} : { host: HOST, "x-forwarded-for": "203.0.113.8", "x-forwarded-proto": "https" }),
      ...(options.cookie ? { cookie: options.cookie } : {}), ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    } }, (res) => {
      let raw = ""; res.on("data", (chunk) => raw += chunk);
      res.on("end", () => { let body: unknown = raw; try { body = JSON.parse(raw); } catch {}
        resolve({ status: res.statusCode!, body, cookies: res.headers["set-cookie"] ?? [], location: res.headers.location, contractVersion: res.headers[HOSTED_CONTRACT_HEADER] }); });
    });
    req.on("error", reject); req.end(options.body === undefined ? undefined : JSON.stringify(options.body));
  });
}

async function restart(env: NodeJS.ProcessEnv = {}) {
  await waitForExit(child, { signal: "SIGTERM" });
  child = spawn(process.execPath, [join(ROOT, "server/index.ts")], { cwd: ROOT, env: { ...fixtureEnv, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk) => log += chunk); child.stderr?.on("data", (chunk) => log += chunk);
  await expect.poll(async () => {
    try { return (await call("/api/health", { local: true })).status; } catch { return 0; }
  }, { timeout: 20_000 }).toBe(200);
}

beforeAll(async () => {
  PORT = await freePortBlock([0, 1], 35_000, 5_000);
  home = mkdtempSync(join(tmpdir(), "omb-hosted-server-"));
  const data = join(home, ".openmausbot");
  mkdirSync(join(home, "static"));
  mkdirSync(data, { recursive: true });
  writeFileSync(join(home, "static", "index.html"), "<!doctype html><title>Fixture workspace</title>");
  const sessions = new SessionRegistry({ file: join(data, "sessions.json") });
  pairedToken = sessions.issue({ label: "Pre-existing QR device", scopes: ["admin", "client"] }).token;
  writeFileSync(join(data, "config.json"), JSON.stringify({ signIn: { admins: [EMAIL] }, instances: INSTANCES }));
  child = spawn(process.execPath, [join(ROOT, "server/index.ts")], { cwd: ROOT, env: fixtureEnv = {
    ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: home, OMB_DATA_DIR: join(home, ".openmausbot"), USERPROFILE: home, OMB_PORT: String(PORT), OMB_WEBHOOK_PORT: String(PORT + 1),
    OMB_STATIC_DIR: join(home, "static"), OMB_BROWSER_CONNECTION: join(home, "browser-connection.json"),
    OMB_ENTERPRISE_DIR: join(home, "absent-layer"), OMB_LICENSE_KEY: "fixture-only", OMB_ADMIN_URL: "https://admin.example.test",
    OMB_ADMIN_WORKSPACE: "acme", OMB_PUBLIC_URL: `https://${HOST}`, OMB_ADMIN_MEMBERSHIP: "portal",
    // These cases set fixtures up over loopback, so they keep the owner; the hosted default (service) has its own case.
    OMB_LOOPBACK_TRUST: "owner",
  }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk) => log += chunk); child.stderr?.on("data", (chunk) => log += chunk);
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try { if ((await call("/api/health", { local: true })).status === 200) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Owned hosted fixture failed to start:\n${log}`);
}, 30_000);
afterAll(async () => {
  await waitForExit(child, { signal: "SIGTERM" });
  await removeTempDir(home);
});

describe("hosted bridge without its enterprise layer", () => {
  it("fails closed for readiness and portal sign-in, mints no credential, and keeps local owner access", async () => {
    const health = await call("/api/health", { local: true });
    expect(health.status).toBe(200);
    expect(health.body.capabilities.guardedFullAccess).toBe(1);
    expect(health.body.capabilities.sharedWorkspaceFullAccess).toBeUndefined();

    const readiness = await call("/api/health/hosted", { local: true });
    expect(readiness.status).toBe(503);
    expect(readiness.body).toEqual({ error: "Hosted workspace readiness is unavailable." });
    expect(readiness.contractVersion).toBeUndefined();

    for (const path of ["/api/auth/hosted/start", "/pair"]) {
      const refused = await call(path);
      expect(refused.status, path).toBe(503);
      expect(refused.body, path).toEqual({ error: "Workspace sign-in is unavailable." });
      expect(refused.cookies, path).toEqual([]);
    }
    const root = await call("/");
    expect(root.status).toBe(503);
    expect(root.body).toEqual({ error: "Workspace sign-in is unavailable." });

    expect((await call("/.well-known/openmausbot/environment")).body.capabilities.emailSignIn).toBe(false);
    const botsBefore = (await call("/api/bots?messages=0", { local: true })).body.bots;
    for (const path of ["/api/auth/pair", "/api/auth/pairing", "/api/auth/email/start", "/api/auth/email/verify"]) {
      const refused = await call(path, { method: "POST", body: {} });
      expect(refused.status, path).toBe(403);
      expect(refused.body, path).toEqual({ error: "Sign in through the workspace portal." });
      expect(refused.cookies, path).toEqual([]);
    }
    expect((await call("/api/auth/session", { token: pairedToken })).status).toBe(503);
    expect((await call("/api/bots?messages=0", { local: true })).body.bots).toEqual(botsBefore);

    expect((await call("/api/auth/session", { local: true })).body.kind).toBe("loopback");
    const created = await call("/api/bots", { method: "POST", local: true, body: { name: "Local fixture" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect((await call("/api/bots?messages=0", { local: true })).body.bots.some((bot: any) => bot.name === "Local fixture")).toBe(true);
  });

  it.each([
    ["standalone", { OMB_ADMIN_URL: undefined, OMB_ADMIN_WORKSPACE: undefined, OMB_ADMIN_MEMBERSHIP: undefined }],
    ["incomplete hosted configuration", { OMB_ADMIN_URL: undefined, OMB_ADMIN_MEMBERSHIP: "portal" }],
    ["invalid workspace", { OMB_ADMIN_WORKSPACE: "../private", OMB_ADMIN_MEMBERSHIP: "portal" }],
    ["invalid membership mode", { OMB_ADMIN_MEMBERSHIP: "invalid" }],
    ["local membership mode", { OMB_ADMIN_MEMBERSHIP: "local" }],
  ] satisfies [string, NodeJS.ProcessEnv][])("does not attest portal readiness for %s", async (_name, env) => {
    await restart(env);
    const readiness = await call("/api/health/hosted");
    expect(readiness.status).toBe(503);
    expect(readiness.contractVersion).toBeUndefined();
    expect(readiness.body).toEqual({ error: "Hosted workspace readiness is unavailable." });
    expect((await call("/api/health")).status).toBe(200);
  }, 25_000);
});
