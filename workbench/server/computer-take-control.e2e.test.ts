// Taking control of a cloud computer on a build with no cloud provider: the control is local and immediate, while
// provisioning, screenshots and desktop links refuse before the loopback relay is ever called.
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");
const INCLUDED = `box_omb_${randomUUID()}`;
const NO_PROVIDER = "No cloud computer is connected here. Local VM desktops and the built-in browser run on this server; to use a cloud computer, connect one you run yourself in Settings → Desktops & browser.";

describe("taking control with no cloud provider", () => {
  let home = "";
  let base = "";
  let child: ChildProcess | null = null;
  let output = "";
  let relay: Server;
  let relayCalls = 0;

  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const apiOk = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBeLessThan(400);
    return result.body;
  };
  async function until<T>(read: () => T | Promise<T>, accept: (value: T) => boolean, ms = 20_000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (accept(value)) return value;
      if (Date.now() >= end) throw new Error(`Fixture wait expired: ${JSON.stringify(value)}\n${output.slice(-3000)}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  const newBot = async (name: string, patch: Record<string, unknown>) => {
    const { bot } = await apiOk("POST", "/api/bots", { name });
    await apiOk("PATCH", `/api/bots/${bot.id}`, { browser: false, modelSelection: { instanceId: "engine", model: "claude-sonnet-5" }, ...patch });
    return bot as { id: string; name: string; threadId: string };
  };

  beforeAll(async () => {
    relay = createServer((_req, res) => {
      relayCalls++;
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "unauthorized", message: "Unauthorized" }));
    });
    await new Promise<void>(resolve => relay.listen(0, "127.0.0.1", resolve));
    const relayBase = `http://127.0.0.1:${(relay.address() as { port: number }).port}`;

    home = mkdtempSync(join(tmpdir(), "omb-take-control-"));
    const data = join(home, "data");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "config.json"), JSON.stringify({ instances: { engine: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE } } } }));
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [join(ROOT, "server/index.ts")], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        HOME: home, USERPROFILE: home, OMB_DATA_DIR: data, TEMP: home, TMP: home, TMPDIR: home,
        OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1),
        OMB_BOAT_API: `${relayBase}/own-key-must-not-be-used`,
        OMB_CLOUD_BOAT_URL: `${relayBase}/relay/api/box/v1`,
        OMB_CLOUD_BOAT_TOKEN: INCLUDED,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", chunk => { output += chunk; });
    child.stderr?.on("data", chunk => { output += chunk; });
    await until(async () => {
      if (child!.exitCode !== null) throw new Error(`the server exited:\n${output}`);
      try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; }
    }, Boolean, 30_000);
  }, 60_000);

  afterAll(async () => {
    if (child) await waitForExit(child, { signal: "SIGTERM" });
    if (relay) await new Promise<void>(resolve => { relay.closeAllConnections(); relay.close(() => resolve()); });
    if (home) await removeTempDir(home);
  });

  it("a bot's cloud computer: take control is local and immediate, while provision, screenshots and the desktop link refuse", async () => {
    const bot = await newBot("Pip", { computer: "cloud" });
    const callsBefore = relayCalls;
    for (const [path, body] of [
      [`/api/bots/${bot.id}/computer/provision`, {}],
      [`/api/bots/${bot.id}/computer/screenshot?threadId=${bot.threadId}`, {}],
      [`/api/bots/${bot.id}/computer/join?threadId=${bot.threadId}`, {}],
      [`/api/bots/${bot.id}/computer/sleep`, {}],
    ] as const) {
      const refused = await api("POST", path, body);
      expect(refused.status, path).toBe(409);
      expect(refused.body.error, path).toBe(NO_PROVIDER);
    }
    const took = await api("POST", `/api/bots/${bot.id}/computer/control`, { action: "take" });
    expect(took.status, `take control waited on a provider: ${JSON.stringify(took.body)}`).toBe(200);
    expect(took.body.held).toBe(true);
    expect((await apiOk("POST", `/api/bots/${bot.id}/computer/control`, { action: "release" })).held).toBe(false);
    expect(relayCalls, "a cloud computer operation reached the relay").toBe(callsBefore);
  }, 60_000);

  it("a team's shared computer: creating it is refused, the Team map has nothing to control, and the relay stays untouched", async () => {
    const requestId = randomUUID();
    const callsBefore = relayCalls;
    const created = await api("POST", "/api/team-computers", { requestId, name: "Ops desktop", acknowledgeCost: true });
    expect(created.status).toBe(409);
    expect(created.body.error).toBe("Connect a cloud computer in Settings before creating one");
    expect(await api("GET", "/api/team-computers")).toMatchObject({ status: 200, body: { configured: false, computers: [] } });
    for (const [path, body] of [
      [`/api/team-computers/${requestId}/control`, { action: "take", controlLeaseId: randomUUID() }],
      [`/api/team-computers/${requestId}/join`, {}],
    ] as const) {
      const refused = await api("POST", path, body);
      expect(refused.status, path).toBe(404);
      expect(refused.body.error, path).toBe("No such team computer");
    }
    expect(relayCalls, "a team computer operation reached the relay").toBe(callsBefore);
  }, 60_000);
});
