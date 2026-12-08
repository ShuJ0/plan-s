import { createServer } from "node:http";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

const BOAT_TOKEN = "box_verification_fixture";
const NO_PROVIDER = "error: Bots here can get their own cloud desktops from Boat, a paid service. Connect your Boat account in AI › Other services.";
const NO_DESKTOP = "error: tools-off-model can't use a desktop. Choose a model that can, such as Claude or ChatGPT. Choose another model in Tools-off fixture's settings.";
const NO_ROUTINE = "error: Bots here can get their own cloud desktops from Boat, a paid service. Connect your Boat account in AI › Other services. For the bot's configured computer, including a self-hosted VPS, set run_on=\"maus\" instead.";

it("refuses the hosted desktop without a provider, keeps the bot working on Auto, and still refuses a model that can't use one", async () => {
  const rows: Array<{ id: string; name: string; state: string }> = [];
  let prompts = 0;
  let boxesCreated = 0;
  let boatCalls = 0;
  const upstream = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://fixture").pathname;
    let raw = ""; for await (const part of req) raw += part;
    const body = raw ? JSON.parse(raw) : {};
    res.setHeader("content-type", "application/json");
    if (path.startsWith("/sandboxes") || path.endsWith("/prompt")) boatCalls++;
    if (path === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "tools-off-model" }] }));
    if (path === "/v1/chat/completions") {
      res.setHeader("content-type", "text/event-stream");
      return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "Fixture reply" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    }
    // Boat's own runner: the one thing a hosted desktop turn must never reach.
    if (path.endsWith("/prompt")) {
      prompts++;
      res.statusCode = 409;
      return res.end(JSON.stringify({ ok: false, code: "provider_not_configured", message: "Prompting is locked until Claude Code is configured on the Agents page." }));
    }
    if (path === "/sandboxes" && req.method === "POST") {
      boxesCreated++;
      const row = { id: ["bx_23456789", "bx_3456789a"][rows.length]!, name: body.name, state: "idle" }; rows.push(row);
      return res.end(JSON.stringify({ sandbox: row }));
    }
    if (path === "/sandboxes") return res.end(JSON.stringify({ sandboxes: rows }));
    res.end("{}");
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("fixture failed to bind");
  const origin = `http://127.0.0.1:${address.port}`;
  const fixture = await launchVerificationServer({ FAKE_CLAUDE_USES_CLOUD_COMPUTER: "1" },
    undefined, undefined, undefined, undefined, undefined, [], origin).catch(async error => {
    upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve())); throw error;
  });
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(fixture.info.url + path, { method, headers: { "content-type": "application/json", origin: fixture.info.url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const apiOk = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBeLessThan(400);
    return result.body;
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  const lastRows = async (thread: string) => (await apiOk("GET", `/api/threads/${thread}/messages?limit=30`)).messages
    .filter((message: any) => message.kind !== "digest")
    .map((message: any) => message.kind === "activity" ? String(message.tool?.name) : `${message.role}:${message.kind}`);
  const lastRow = async (thread: string) => (await apiOk("GET", `/api/threads/${thread}/messages?limit=30`)).messages
    .filter((message: any) => message.kind === "activity").at(-1);
  const task = async (botId: string, threadId: string) =>
    (await apiOk("GET", "/api/bots")).bots.find((bot: any) => bot.id === botId).tasks.find((entry: any) => entry.threadId === threadId);
  const dump = async () => {
    await expect.poll(() => existsSync(fixture.fixtureDumpPath), { timeout: 15_000 }).toBe(true);
    let parsed: any = null;
    await expect.poll(() => {
      try { parsed = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")); return true; } catch { return false; }
    }, { timeout: 5_000 }).toBe(true);
    return parsed;
  };
  const send = async (botId: string, threadId: string, text: string) => {
    rmSync(fixture.fixtureDumpPath, { force: true });
    await control(["send", "--bot", botId, "--task", threadId, "--text", text]);
    return control(["wait", "--bot", botId, "--task", threadId, "--timeout", "30"]);
  };

  try {
    const { bot } = await control(["new-bot", "--name", "Hosted fixture"]);
    const model = (await apiOk("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id).modelSelection.model as string;
    expect(model).not.toBe("claude-fable-5");

    await apiOk("PATCH", `/api/bots/${bot.id}`, { computer: "cloud" });
    expect((await send(bot.id, bot.activeTaskId, "Take a screenshot of the hosted desktop.")).status).toBe("failed");
    expect((await lastRows(bot.activeTaskId)).at(-1)).toBe(NO_PROVIDER);
    expect((await lastRow(bot.activeTaskId)).tool.place).toEqual({ state: "cc-needs-key", params: { bot: "Hosted fixture" }, source: "works-on" });
    expect(existsSync(fixture.fixtureDumpPath), "a refused cloud turn started the engine").toBe(false);
    expect(boxesCreated).toBe(0);
    expect(boatCalls).toBe(0);
    expect(prompts).toBe(0);

    await apiOk("PATCH", `/api/bots/${bot.id}`, { computer: null });
    expect((await send(bot.id, bot.activeTaskId, "what is 2+2?")).status).toBe("settled");
    const sent = await dump();
    expect(sent.mcpConfig?.mcpServers?.computer).toBeUndefined();
    expect((await task(bot.id, bot.activeTaskId)).surface).toBeUndefined();
    expect(boatCalls).toBe(0);
    expect(prompts).toBe(0);
    expect(boxesCreated).toBe(0);

    await apiOk("PUT", "/api/config", { openaiCompat: { url: `${origin}/v1`, key: "synthetic-fixture-key", model: "tools-off-model" } });
    await apiOk("PATCH", "/api/instances/openaiCompat", { tools: false });
    const { bot: plain } = await control(["new-bot", "--name", "Tools-off fixture"]);
    await control(["set-model", "--bot", plain.id, "--instance", "openaiCompat", "--model", "tools-off-model"]);
    await apiOk("PATCH", `/api/bots/${plain.id}`, { computer: "cloud" });
    expect((await send(plain.id, plain.activeTaskId, "hello")).status).toBe("failed");
    expect((await lastRows(plain.activeTaskId)).at(-1)).toBe(NO_DESKTOP);
    expect(boxesCreated).toBe(0);
    expect(boatCalls).toBe(0);
    expect(prompts).toBe(0);
    expect((await task(plain.id, plain.activeTaskId)).busy).toBe(false);

    const { routine } = await apiOk("POST", "/api/routines", { name: "Tools-off cloud", botId: plain.id,
      prompt: "Inspect the cloud desktop.", runOn: "cloud", enabled: false,
      schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 3_600_000 } });
    const { run } = await apiOk("POST", `/api/routines/${routine.id}/run`, {});
    let routineThread = "";
    await expect.poll(async () => {
      routineThread = (await apiOk("GET", "/api/routines")).runs.find((entry: any) => entry.id === run.id)?.threadId ?? "";
      return routineThread;
    }, { timeout: 15_000 }).not.toBe("");
    expect((await control(["wait", "--bot", plain.id, "--task", routineThread, "--timeout", "30"])).status).toBe("failed");
    expect((await lastRows(routineThread)).at(-1)).toBe(NO_ROUTINE);
    expect(boxesCreated).toBe(0);
    expect(boatCalls).toBe(0);
    expect(prompts).toBe(0);

    await apiOk("PATCH", `/api/bots/${plain.id}`, { computer: null });
    expect((await send(plain.id, plain.activeTaskId, "hello again")).status).toBe("settled");
    expect(boatCalls).toBe(0);
    expect(prompts).toBe(0);
    expect(JSON.stringify(rows)).not.toContain(BOAT_TOKEN);
  } finally {
    await fixture.close();
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
}, 180_000);
