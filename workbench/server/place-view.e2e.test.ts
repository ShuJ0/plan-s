// Real server and fake Claude CLI: a cloud place with no provider connected refuses before any provider call, and a
// failed place never breaks the conversation that was using it.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { freePortBlock } from "./testing/ports.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { readRegistry, writeRegistry } from "./testing/registry.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NO_PROVIDER = "error: Bots here can get their own cloud desktops from Boat, a paid service. Connect your Boat account in AI › Other services.";
const BACK_ON_AUTO = "error: Bots here can get their own cloud desktops from Boat, a paid service. This conversation is back on Auto. Connect your Boat account in AI › Other services.";
const ROUTINE_REFUSAL = "error: Bots here can get their own cloud desktops from Boat, a paid service. Connect your Boat account in AI › Other services. For the bot's configured computer, including a self-hosted VPS, set run_on=\"maus\" instead.";

describe("a cloud place on a server with no cloud provider", () => {
  let home = "";
  let data = "";
  let ui = "";
  let output = "";
  let child: ChildProcess | null = null;
  let base = "";
  let relay: Server;
  let relayCalls = 0;

  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const apiOk = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBeLessThan(400);
    return result.body;
  };
  async function until<T>(read: () => T | Promise<T>, accept: (value: NoInfer<T>) => boolean, what = "fixture"): Promise<T> {
    const end = Date.now() + 30_000;
    for (;;) {
      const value = await read();
      if (accept(value)) return value;
      if (Date.now() >= end) throw new Error(`${what} wait expired: ${JSON.stringify(value)}\n${output.slice(-2_000)}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  const messages = async (threadId: string) => (await apiOk("GET", `/api/threads/${threadId}/messages?limit=50`)).messages as any[];
  const failedRow = (threadId: string, after = 0): Promise<any> => until(
    async () => (await messages(threadId)).slice(after).find((message) => String(message.tool?.name ?? "").startsWith("error:")),
    Boolean, "failed row");
  const idle = (botId: string) => until(
    async () => (await apiOk("GET", "/api/bots?messages=0")).bots.find((bot: any) => bot.id === botId),
    (bot: any) => bot && !bot.busy, "idle bot");
  const savedTask = (botId: string, threadId: string) =>
    (readRegistry(data).bots as any[])
      .find((bot: any) => bot.id === botId)?.tasks.find((task: any) => task.threadId === threadId);
  const editSavedBot = (botId: string, edit: (bot: any) => void) => {
    const bots = readRegistry(data).bots as any[];
    edit(bots.find((bot: any) => bot.id === botId));
    writeRegistry(data, { bots });
  };
  const send = (botId: string, threadId: string, text: string) =>
    apiOk("POST", `/api/bots/${botId}/messages`, { text, threadId });

  async function start() {
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    output = "";
    const proc = spawn(process.execPath, [join(ROOT, "server/index.ts")], {
      cwd: ROOT, env: {
        PATH: dirname(process.execPath), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        HOME: home, USERPROFILE: home, OMB_DATA_DIR: data,
        APPDATA: join(home, "appdata"), LOCALAPPDATA: join(home, "localappdata"),
        TEMP: home, TMP: home, TMPDIR: home, OMB_TEST_SEALED_PATH: "1",
        OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1), OMB_STATIC_DIR: ui,
        OMB_BOAT_API: `http://127.0.0.1:${(relay.address() as { port: number }).port}`,
        OMB_USER_DATA: join(home, "user-data"),
      }, stdio: ["ignore", "pipe", "pipe"],
    });
    child = proc;
    proc.stdout!.on("data", chunk => { output += chunk; });
    proc.stderr!.on("data", chunk => { output += chunk; });
    await until(async () => {
      if (proc.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(base + "/api/health")).ok; } catch { return false; }
    }, Boolean, "boot");
  }
  async function stop() {
    if (!child) return;
    const proc = child;
    child = null;
    await waitForExit(proc, { signal: "SIGTERM" });
  }

  beforeAll(async () => {
    relay = createServer((_req, res) => {
      relayCalls++;
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "unauthorized", message: "Unauthorized" }));
    });
    await new Promise<void>(resolve => relay.listen(0, "127.0.0.1", resolve));
    home = mkdtempSync(join(tmpdir(), "omb-place-view-"));
    data = join(home, "data");
    ui = join(home, "static");
    mkdirSync(data);
    mkdirSync(join(ui, "assets"), { recursive: true });
    writeFileSync(join(ui, "index.html"), "<title>Place view</title>");
    writeFileSync(join(ui, "assets", "test.css"), "body{}");
    writeFileSync(join(data, "config.json"), JSON.stringify({
      // A legacy Boat token must not bring the hosted cloud computer back.
      box: { token: "box_place_view_fixture" },
      instances: { claude: {
        driver: "claudeAgent", config: { cli: join(ROOT, "server/testing/fake-claude-cli.ts") },
        environment: { FAKE_CLAUDE_USES_CLOUD_COMPUTER: "1" },
      } },
    }));
  });
  afterAll(async () => {
    await stop();
    if (relay) await new Promise<void>(resolve => { relay.closeAllConnections(); relay.close(() => resolve()); });
    if (home) await removeTempDir(home);
  });
  afterEach(async () => {
    await stop();
    relayCalls = 0;
  });

  it("a bot's Works on Cloud is refused with the documented way to connect one, and the provider is never called", async () => {
    await start();
    const { bot } = await apiOk("POST", "/api/bots", { name: "Cloud Bot" });
    await apiOk("PATCH", `/api/bots/${bot.id}`, { computer: "cloud" });
    await send(bot.id, bot.threadId, "Open the desktop.");
    const row = await failedRow(bot.threadId);
    expect(row.tool.name).toBe(NO_PROVIDER);
    expect(row.tool.place).toEqual({ state: "cc-needs-key", params: { bot: "Cloud Bot" }, source: "works-on" });
    await idle(bot.id);
    expect((await apiOk("GET", "/api/bots?messages=0")).bots.find((entry: any) => entry.id === bot.id).computer).toBe("cloud");
    expect(savedTask(bot.id, bot.threadId)?.surface).toBeUndefined();
    expect(relayCalls).toBe(0);
  }, 90_000);

  it("an automatic pin that can't start is cleared, the row says the conversation is back on Auto, and Auto keeps replying", async () => {
    await start();
    const { bot } = await apiOk("POST", "/api/bots", { name: "Pinned Bot" });
    await stop();
    editSavedBot(bot.id, saved => {
      Object.assign(saved.tasks.find((task: any) => task.threadId === bot.threadId), { surface: "cloud", surfaceSource: "auto" });
    });
    await start();
    await send(bot.id, bot.threadId, "Carry on on the desktop.");
    const row = await failedRow(bot.threadId);
    expect(row.tool.name).toBe(BACK_ON_AUTO);
    expect(row.tool.place).toEqual({ state: "cc-needs-key", params: { bot: "Pinned Bot" }, source: "auto-pin" });
    await idle(bot.id);
    expect(savedTask(bot.id, bot.threadId)?.surface).toBeUndefined();
    const before = (await messages(bot.threadId)).length;
    relayCalls = 0;
    await send(bot.id, bot.threadId, "What is 2+2?");
    await until(async () => (await messages(bot.threadId)).slice(before).some(message => message.role === "bot" && message.kind === "text"), Boolean, "Auto reply");
    expect(relayCalls).toBe(0);
  }, 90_000);

  it("a routine that runs on the cloud points at where the routine runs, and starts no computer", async () => {
    await start();
    const { bot } = await apiOk("POST", "/api/bots", { name: "Routine Bot" });
    const { routine } = await apiOk("POST", "/api/routines", { name: "Desktop check", botId: bot.id,
      prompt: "Check the cloud desktop.", runOn: "cloud", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } });
    const { run } = await apiOk("POST", `/api/routines/${routine.id}/run`, {});
    const threadId: string = await until(async (): Promise<string> =>
      (await apiOk("GET", "/api/routines")).runs.find((entry: any) => entry.id === run.id)?.threadId ?? "", Boolean, "routine thread");
    const row = await failedRow(threadId);
    expect(row.tool.name).toBe(ROUTINE_REFUSAL);
    expect(row.tool.place).toBeUndefined();
    expect(relayCalls).toBe(0);
  }, 90_000);
});
