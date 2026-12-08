import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startControlPlaneStub, type ControlPlaneStub } from "./testing/control-plane-stub.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SERVER_DIR, "..");
const HOST = "acme.agentada.test";
const ADA = "ada@example.test";
const BOB = "bob@acme.test";

let port: number;
let home: string;
let child: ChildProcess;
let stub: ControlPlaneStub;
let stderr = "";

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

interface CallInit {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  from?: string;
}

function send(path: string, init: CallInit, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path,
        signal: AbortSignal.timeout(5_000),
        method: init.method ?? (payload ? "POST" : "GET"),
        headers: { ...headers, ...(payload ? { "content-type": "application/json" } : {}), ...init.headers },
      },
      (res) => {
        let raw = "";
        res.on("error", reject);
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          let body: unknown = raw;
          try {
            body = JSON.parse(raw);
          } catch {
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** The box itself: a loopback Host and Origin, nothing forwarded, the way `openmausbot` on the server talks. */
const owner = (path: string, init: CallInit = {}) => send(path, init, { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` });

const remote = (path: string, init: CallInit = {}) =>
  send(path, init, { host: HOST, "x-forwarded-for": init.from ?? "203.0.113.7", "x-forwarded-proto": "https", origin: `https://${HOST}` });

const cookieOf = (reply: Reply): string => {
  const raw = reply.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return (first ?? "").split(";")[0];
};

beforeAll(async () => {
  port = await freePortBlock([0, 1]);
  stub = await startControlPlaneStub();
  home = mkdtempSync(join(tmpdir(), "omb-people-invite-"));
  const staticDir = join(home, "static");
  mkdirSync(join(home, ".openmausbot"), { recursive: true });
  mkdirSync(join(staticDir, "assets"), { recursive: true });
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>Served UI</title>");
  writeFileSync(join(home, ".openmausbot", "config.json"), JSON.stringify({ instances: { fixture: { driver: "people-invite-test-shadow" } } }));
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: ROOT,
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home, OMB_DATA_DIR: join(home, ".openmausbot"),
      USERPROFILE: home,
      OMB_PORT: String(port),
      OMB_WEBHOOK_PORT: String(port + 1),
      OMB_STATIC_DIR: staticDir,
      OMB_PUBLIC_URL: `https://${HOST}`,
      OMB_ENVIRONMENT_LABEL: "acme",
      OMB_BROWSER_CONNECTION: join(home, "browser-test-connection.json"),
      OMB_CONTROL_PLANE_URL: stub.url,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.resume();
  let spawnError: Error | undefined;
  child.on("error", (error) => { spawnError = error; });
  child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`fixture exited:\n${stderr}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1_000) });
      if (res.ok) return;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start:\n${stderr}`);
}, 30_000);

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  if (stub) await stub.close();
  if (home) await removeTempDir(home);
});

describe("people and sign-in on this server", () => {
  it("never offers email sign-in: a sign-in list is configuration only, and nothing is mailed or minted", async () => {
    expect((await remote("/.well-known/openmausbot/environment")).body.capabilities.emailSignIn).toBe(false);
    const early = await remote("/api/auth/email/start", { body: { email: ADA } });
    expect(early.status).toBe(403);
    expect(early.body.errorKey).toBe("serverError.auth.proxyPair");
    expect(cookieOf(early)).toBe("");
    expect((await owner("/api/auth/email/start", { body: { email: ADA } })).status).toBe(404);

    const saved = await owner("/api/config", { method: "PUT", body: { signIn: { admins: [ADA], members: [BOB] } } });
    expect(saved.status).toBe(200);
    expect((await owner("/api/config")).body.signIn).toEqual({ admins: [ADA], members: [BOB] });
    expect((await remote("/.well-known/openmausbot/environment")).body.capabilities.emailSignIn).toBe(false);
    expect((await remote("/api/auth/email/start", { body: { email: ADA } })).status).toBe(403);
    expect((await owner("/api/auth/email/start", { body: { email: ADA } })).status).toBe(404);
    expect((await owner("/api/auth/email/verify", { body: { email: BOB, code: stub.otp } })).status).toBe(404);
    expect(stub.calls).toEqual([]);
    const sessions = (await owner("/api/auth/sessions")).body.sessions as Array<{ email?: string }>;
    expect(sessions.some((session) => session.email === ADA || session.email === BOB)).toBe(false);
  });

  it("has no people or invite routes to add anyone with", async () => {
    const people = await owner("/api/people");
    expect(people.status).toBe(404);
    expect(people.body).toEqual({ error: "no route: GET /api/people" });
    const imported = await owner("/api/teams/import", { method: "POST", body: { members: [BOB] } });
    expect(imported.status).toBe(404);
    expect(imported.body).toEqual({ error: "no route: POST /api/teams/import" });
    expect((await remote("/api/people")).status).toBe(403);
    expect(stub.calls).toEqual([]);
  });
});
