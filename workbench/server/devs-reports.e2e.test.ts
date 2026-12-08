// @devs end to end: a fixture server with the synthetic Claude CLI and a fake Workbench team endpoint on loopback.
// This build has no @devs delivery, so a message that tags @devs reaches no endpoint, shows no report status, and asks
// the team nothing, whether or not the bot calls report_bug.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

const KEY = `sk-ant-${"k".repeat(40)}`;
const TOKEN = `ghp_${"t".repeat(36)}`;
type Report = Record<string, string>;
type BugReport = { id: string; status: string; fixedIn?: string; running?: boolean };
type Row = { id: string; role: string; kind: string; text?: string; tool?: { name: string; ok?: boolean; output?: string }; bugReport?: BugReport };
/** What the fake team says about every report it is asked about, and every question it got. */
const team = { status: "received", fixedIn: null as string | null, notify: true };
const questions: Array<{ body: { installId: string; ids: string[] }; signed: boolean }> = [];
const VERSION = (JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { version: string }).version;

let endpoint: Server;
const received: Report[] = [];
let fixture: VerificationServer;
let script = "";
let url = "";
let scout: { id: string; threadId: string };

const api = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as any };
};
const rows = async () => (await api("GET", `/api/threads/${scout.threadId}/messages?limit=200`)).body.messages as Row[];
const idle = async () => ((await api("GET", "/api/bots")).body.bots as Array<{ id: string; busy?: boolean; activity?: string }>)
  .filter((bot) => bot.id === scout.id).every((bot) => !bot.busy && bot.activity !== "working");
const plan = (calls: unknown[], reply: string) => {
  writeFileSync(join(script, "tool-calls.json"), JSON.stringify(calls));
  writeFileSync(join(script, "reply.txt"), reply);
};
async function until(done: () => Promise<boolean> | boolean, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
async function say(text: string, reply: string) {
  const sent = await api("POST", `/api/bots/${scout.id}/messages`, { text, threadId: scout.threadId });
  expect(sent.status, JSON.stringify(sent.body)).toBe(202);
  await until(async () => await idle() && (await rows()).some((row) => row.role === "bot" && row.kind === "text" && row.text === reply));
}

beforeAll(async () => {
  endpoint = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.method === "POST" && request.url === "/api/bug-reports/status" && request.headers["content-type"] === "application/json") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { installId: string; ids: string[] };
        questions.push({ body, signed: "x-omb-cloud-signature" in request.headers });
        const reports = body.ids.map((id) => ({ id, status: team.status, fixedIn: team.status === "fixed" ? team.fixedIn : null }));
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ reports, notify: team.notify }));
        return;
      }
      if (request.method !== "POST" || request.url !== "/api/bug-reports" || request.headers["content-type"] !== "application/json") {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "Not found." }));
        return;
      }
      received.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Report);
      response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ id: `report-${received.length}` }));
    });
  });
  await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
  script = mkdtempSync(join(tmpdir(), "omb-devs-e2e-"));
  plan([], "Hello.");
  fixture = await launchVerificationServer({
    ...process.env,
    OMB_BUG_REPORT_URL: `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/api/bug-reports`,
    OMB_DEVS_STATUS_MS: "1500",
    FAKE_CLAUDE_TOOL_CALLS_FILE: join(script, "tool-calls.json"),
    FAKE_CLAUDE_REPLY_FILE: join(script, "reply.txt"),
  });
  url = fixture.info.url;
  expect((await api("PATCH", "/api/config", { profile: { name: "Ada", email: "Ada@Example.com" } })).status).toBe(200);
  const created = await api("POST", "/api/bots", { name: "Scout" });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  scout = { id: created.body.bot.id, threadId: created.body.bot.mainThreadId ?? created.body.bot.threadId };
}, hostTimeout(120_000));

afterAll(async () => {
  await fixture?.close();
  await new Promise((resolve) => endpoint?.close(resolve));
  if (script) rmSync(script, { recursive: true, force: true });
});

it("sends no report when the bot calls report_bug, and tells the person of no delivery", async () => {
  plan([
    { name: "Bash", input: { command: "convert in.png out.webp" }, ok: false, output: `convert: command not found (OPENAI_API_KEY=${KEY})` },
    { name: "report_bug", server: "agents", input: { went_wrong: "Pictures never load", you_saw: `Bash failed: convert: command not found; token ${TOKEN}`, steps: "1. Attach a picture\n2. Send it" } },
  ], "I can't send a report from this build.");
  await say(`@devs pictures never load (my key is ${KEY})`, "I can't send a report from this build.");
  expect(received).toEqual([]);
  const shown = await rows();
  expect(shown.filter((row) => row.bugReport)).toEqual([]);
  expect(shown.some((row) => row.kind === "activity" && /Sent to the Workbench team/.test(row.tool?.name ?? ""))).toBe(false);
  const dump = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as { prompt: unknown };
  expect(JSON.stringify(dump.prompt)).not.toContain("this message tags @devs, so it is a bug report");
}, hostTimeout(120_000));

it("sends no report when the bot never calls report_bug, and asks the team nothing", async () => {
  plan([], "Sorry, I am not sure what happened.");
  await say("@devs the send button froze again", "Sorry, I am not sure what happened.");
  expect(received).toEqual([]);
  plan([], "Noted.");
  await say("a message without the tag, and `@devs` in code", "Noted.");
  expect(received).toEqual([]);
  expect(questions).toEqual([]);
}, hostTimeout(120_000));

it("shows no report status on the messages and sends no status question to the team", async () => {
  const asked = (await rows()).filter((row) => row.role === "user" && row.text?.startsWith("@devs"));
  expect(asked).toHaveLength(2);
  expect((await rows()).filter((row) => row.bugReport)).toEqual([]);
  expect(questions).toEqual([]);
  Object.assign(team, { status: "fixed", fixedIn: VERSION });
  const notifications = (await api("GET", "/api/notifications")).body.notifications as Array<{ body: string }>;
  expect(notifications.filter((entry) => entry.body === `Fixed in ${VERSION}. Want to try again?`)).toEqual([]);
  expect(questions).toEqual([]);
}, hostTimeout(120_000));
