import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

const ENTRY = join(import.meta.dirname, "openmausbot.ts");

interface Ran { code: number | null; stdout: string; stderr: string }

let session: VerificationServer;

function cli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", ENTRY, ...args], {
      env: { ...process.env, OPENMAUSBOT_TOKEN: "", OMB_PORT: "", OPENMAUSBOT_URL: session.info.url, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`openmausbot ${args.join(" ")} did not finish: ${stderr}`)); }, 90_000);
    child.on("error", reject);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
const json = (ran: Ran) => JSON.parse(ran.stdout);
const botsNow = async () => json(await cli(["bots", "--json"])).bots as any[];

beforeAll(async () => {
  // A port range of its own (19975-19999), and a scripted fake engine.
  session = await launchVerificationServer({ ...process.env, OMB_TEST_PORTS: "19975-19999" }, undefined, undefined, undefined, undefined, { scripted: true });
}, 60_000);

afterAll(async () => {
  await session?.close();
});

it("retries a new-task send in the original conversation", async () => {
  const { bot } = json(await cli(["new-bot", "--name", "Retry probe", "--json"]));
  const args = ["send", "--bot", bot.id, "Check the report", "--task", "new", "--send-id", "cli-retry-new-task-01", "--json"];
  const [first, retry] = (await Promise.all([cli(args), cli(args)])).map(json);
  expect(first).toMatchObject({ success: true, messageId: expect.any(String) });
  expect(retry).toMatchObject({ taskId: first.taskId, messageId: first.messageId });
  const messages = json(await cli(["messages", "--bot", bot.id, "--task", first.taskId, "--json"])).messages;
  expect(messages.filter((m: { role: string; text?: string }) => m.role === "user" && m.text === "Check the report"))
    .toEqual([expect.objectContaining({ id: first.messageId })]);
  expect((await botsNow()).find(b => b.id === bot.id).tasks).toHaveLength(bot.tasks.length + 1);

  const { channel } = json(await cli(["new-channel", "--name", "Retry room", "--members", bot.id, "--json"]));
  const roomArgs = ["send", "--channel", channel.id, "Room report", "--task", "new", "--send-id", "cli-retry-new-task-01", "--json"];
  const room = json(await cli(roomArgs));
  expect(room).toMatchObject({ success: true, messageId: expect.any(String) });
  expect(room.taskId).not.toBe(first.taskId);
  expect(json(await cli(roomArgs))).toMatchObject({ taskId: room.taskId, messageId: room.messageId });
});

describe("openmausbot headless: team setup is not in this build", () => {
  // ADR-0001: team files and the Cloud seam that carried them are gone. The verbs stay parsed so a script gets one clear
  // refusal; before this contract they reached a missing handler and crashed with "VERBS[parsed.verb] is not a function".
  it("refuses team apply and team export with one clear message instead of crashing", async () => {
    const teamFile = join(session.info.dataDir, "legacy-team.yaml");
    writeFileSync(teamFile, "version: 1\nteams: []\nbots: []\nrooms: []\n");

    const applied = await cli(["team", "apply", teamFile]);
    expect(applied.code, applied.stderr).toBe(1);
    expect(applied.stderr).toContain("Team setup is not available in this build.");
    expect(applied.stderr).not.toContain("is not a function");

    const exported = await cli(["team", "export", "--out", join(session.info.dataDir, "legacy-team-out.yaml")]);
    expect(exported.code, exported.stderr).toBe(1);
    expect(exported.stderr).toContain("Team setup is not available in this build.");

    const asJson = await cli(["team", "apply", teamFile, "--json"]);
    expect(asJson.code, asJson.stderr).toBe(1);
    expect(json(asJson)).toMatchObject({ ok: false, exitCode: 1, error: "Team setup is not available in this build." });
  });
});

describe("openmausbot headless: run --wait job timeout", () => {
  // Still-live job behaviour, independent of the deleted team files: the run's own deadline stops a teammate that hangs.
  it("stops a job whose teammate hangs when its time runs out, the teammate included", async () => {
    const section = "Timeout room";
    const lead = json(await cli(["new-bot", "--name", "Timeout lead", "--section", section, "--json"])).bot;
    const teammate = json(await cli(["new-bot", "--name", "Timeout teammate", "--section", section, "--json"])).bot;
    const patched = await fetch(`${session.info.url}/api/bots/${lead.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chiefOfStaff: true, managedSections: [section], acknowledgePeerScope: true }),
    });
    expect(patched.ok, await patched.text()).toBe(true);

    const holding = join(session.info.dataDir, "timeout-teammate-holding");
    const never = join(session.info.dataDir, "timeout-never-opened");
    writeFileSync(join(session.info.dataDir, "room-plan.json"), JSON.stringify({
      [lead.id]: { steps: [{ arguments: { bot_ids: [teammate.id], message: "Hold the line until told." } }], reply: "Asked the teammate to hold." },
      [teammate.id]: { readyFile: holding, gateFile: never, reply: "Released." },
    }));

    const run = await cli(["run", "Timeout lead", "Hold the line.", "--timeout", "4s", "--on-timeout", "stop", "--json"]);
    expect(run.code, `${run.stderr}\n${run.stdout}`).toBe(4);
    const result = json(run);
    expect(existsSync(holding)).toBe(true);
    expect(result).toMatchObject({ ok: false, exitCode: 4, status: "timed-out", stopped: [{ botName: "Timeout teammate" }] });
    await expect.poll(async () => {
      const after = json(await cli(["wait", "--thread", result.threadId, "--since", String(result.since), "--json"]));
      return { state: after.state, nodes: after.job.nodes.map((node: any) => [node.botName, node.status]) };
    }, { timeout: hostTimeout(20_000), interval: 500 }).toEqual({
      state: "failed", nodes: [["Timeout lead", "cancelled"], ["Timeout teammate", "cancelled"]],
    });
    await expect.poll(async () => (await botsNow()).find((bot: any) => bot.id === teammate.id)?.busy,
      { timeout: hostTimeout(20_000), interval: 500 }).toBe(false);
  }, hostTimeout(120_000));
});
