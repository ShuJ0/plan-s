import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startControlPlaneStub, type ControlPlaneStub } from "./testing/control-plane-stub.ts";
import { workerPort } from "./testing/worker-port.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SERVER_DIR, "..");
const PORT = workerPort(24000, 5000);
const HOST = "agentada.test";

let home: string;
let child: ChildProcess;
let stub: ControlPlaneStub;
let stderr = "";

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

/** A remote browser: a foreign Host and a forwarded address, like a proxy or tunnel hands us. */
function call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; from?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port: PORT,
        path,
        method: init.method ?? (payload ? "POST" : "GET"),
        headers: {
          host: HOST,
          "x-forwarded-for": init.from ?? "203.0.113.7",
          "x-forwarded-proto": "https",
          ...(payload ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      },
      (res) => {
        let raw = "";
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

/** This computer: a loopback Host and Origin, the way the desktop app talks. */
function local(path: string, init: { method?: string; body?: unknown } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port: PORT,
        path,
        method: init.method ?? (payload ? "POST" : "GET"),
        headers: { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}`, ...(payload ? { "content-type": "application/json" } : {}) },
      },
      (res) => {
        let raw = "";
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

const cookieOf = (reply: Reply): string => {
  const raw = reply.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return (first ?? "").split(";")[0];
};

beforeAll(async () => {
  stub = await startControlPlaneStub();
  home = mkdtempSync(join(tmpdir(), "omb-email-signin-"));
  const staticDir = join(home, "static");
  mkdirSync(join(home, ".openmausbot"), { recursive: true });
  mkdirSync(join(staticDir, "assets"), { recursive: true });
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>Served UI</title>");
  writeFileSync(join(home, ".openmausbot", "config.json"), JSON.stringify({
    instances: { fixture: { driver: "email-signin-test-shadow" } },
    signIn: { admins: ["her@example.test", "@agentada.test"], members: ["staff@example.test"] },
  }));
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: ROOT,
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home, OMB_DATA_DIR: join(home, ".openmausbot"),
      USERPROFILE: home,
      OMB_PORT: String(PORT),
      OMB_WEBHOOK_PORT: String(PORT + 1),
      OMB_STATIC_DIR: staticDir,
      OMB_PUBLIC_URL: `https://${HOST}`,
      OMB_ENVIRONMENT_LABEL: "agentada",
      OMB_BROWSER_CONNECTION: join(home, "browser-test-connection.json"),
      OMB_CONTROL_PLANE_URL: stub.url,
      OMB_SSE_HEARTBEAT_MS: "50",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) return;
    } catch {
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start:\n${stderr}`);
}, 30_000);

afterAll(async () => {
  await waitForExit(child, { signal: "SIGTERM" });
  await stub.close();
  await removeTempDir(home);
});

describe("email sign-in on this server", () => {
  it("is not advertised or served: a remote request is refused like any unpaired one, and a local one is no route", async () => {
    const descriptor = await call("/.well-known/openmausbot/environment");
    expect(descriptor.status).toBe(200);
    expect(descriptor.body.capabilities.emailSignIn).toBe(false);

    for (const [path, body] of [
      ["/api/auth/email/start", { email: "her@example.test" }],
      ["/api/auth/email/verify", { email: "her@example.test", code: stub.otp }],
    ] as const) {
      const remote = await call(path, { body });
      expect(remote.status, path).toBe(403);
      expect(remote.body.errorKey, path).toBe("serverError.auth.proxyPair");
      expect(cookieOf(remote), path).toBe("");
      const here = await local(path, { body });
      expect(here.status, path).toBe(404);
      expect(here.body, path).toEqual({ error: `no route: POST ${path}` });
    }
    expect(stub.calls).toEqual([]);
  });

  it("keeps the sign-in list as configuration but mints no session and sends no code", async () => {
    const saved = await local("/api/config", { method: "PUT", body: { signIn: { admins: ["her@example.test"], members: ["staff@example.test"] } } });
    expect(saved.status).toBe(200);
    expect((await local("/api/config")).body.signIn).toEqual({ admins: ["her@example.test"], members: ["staff@example.test"] });

    expect((await call("/.well-known/openmausbot/environment")).body.capabilities.emailSignIn).toBe(false);
    expect((await call("/api/auth/email/start", { body: { email: "her@example.test" } })).status).toBe(403);
    expect((await local("/api/auth/email/start", { body: { email: "her@example.test" } })).status).toBe(404);
    expect(stub.calls).toEqual([]);
    const sessions = (await local("/api/auth/sessions")).body.sessions as Array<{ email?: string }>;
    expect(sessions.some((session) => session.email === "her@example.test")).toBe(false);
  });
});
