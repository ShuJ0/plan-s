// #194 against the real server and fake engines: stop before switch, busy 409 then retry, the new engine sees the
// earlier user/assistant text without tool rows, and a cancelled turn keeps its tool row in the chat.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { PERSON_STOPPED_TURN_NAME } from "../shared/client-cancel.ts";

it("stops then switches after busy 409, rebuilds the transcript without tool rows, and keeps cancelled tool rows", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-flow-194-"));
  const claudePrompts = join(scratch, "claude-prompts.jsonl");
  const fixture = await launchVerificationServer({
    ...process.env,
    FAKE_CLAUDE_PROMPTS: claudePrompts,
    FAKE_CLAUDE_REPLIES: JSON.stringify(["First answer from Claude."]),
    FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([{ name: "Bash", input: { command: "echo FLOW_194_TOOL" }, ok: true }]),
  }, undefined, undefined, undefined, undefined, undefined, ["cline", "customAcp"]);
  const { dataDir, url } = fixture.info;
  const api = async <T = any>(method: string, path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    const value = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(value)}`).toBe(status);
    return value as T;
  };
  const messages = async (threadId: string) => (await api<{ messages: any[] }>("GET", `/api/threads/${threadId}/messages?limit=100`)).messages;
  const wait = async (botId: string, threadId: string) => {
    expect(await runControlOmb(["wait", "--bot", botId, "--task", threadId, "--timeout", "40", "--url", url])).toMatchObject({ status: "settled" });
  };
  const wrapper = (name: string, extra: Record<string, string>, body: string) => {
    const path = join(dataDir, name);
    writeFileSync(path, ["#!/usr/bin/env node", `Object.assign(process.env, ${JSON.stringify(extra)});`, body].join("\n"), { mode: 0o700 });
    return path;
  };
  try {
    const dumpBase = join(dataDir, "cline-dump");
    const clineWrapper = wrapper("cline-prompt-dump.mjs", { FAKE_ACP_DUMP: dumpBase, FAKE_ACP_DUMP_PROMPT: "1" },
      `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), "server/testing/fake-acp-cli.ts")).href)});`);
    const clinePatched = await fetch(`${url}/api/instances/cline`, {
      method: "PATCH", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ cli: clineWrapper }),
    });
    expect(clinePatched.status, await clinePatched.text()).toBeLessThan(300);
    const agentWrapper = wrapper("agent-stall.mjs", { FAKE_ACP_MODE: "stall-after-tool" },
      `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), "server/testing/fake-acp-cli.ts")).href)});`);
    const agentPatched = await fetch(`${url}/api/instances/myAgent`, {
      method: "PATCH", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ cli: agentWrapper }),
    });
    expect(agentPatched.status, await agentPatched.text()).toBeLessThan(300);

    const instances = (await api<{ instances: any[] }>("GET", "/api/instances")).instances;
    const modelOf = (id: string) => {
      const instance = instances.find((one) => one.instanceId === id);
      expect(instance, id).toBeTruthy();
      return { instanceId: id, model: instance.models.options[0]?.id ?? instance.models.default };
    };
    const claudeModel = modelOf("claude");
    const clineModel = modelOf("cline");
    const agentModel = modelOf("myAgent");

    // A: first engine answers with a tool row and text; switching to cline rebuilds a text-only transcript.
    const { bot: flow } = await api<{ bot: any }>("POST", "/api/bots", { name: "Flow 194", modelSelection: claudeModel }, 201);
    await api("POST", `/api/bots/${flow.id}/messages`, { threadId: flow.threadId, text: "Make the weekly report" }, 202);
    await wait(flow.id, flow.threadId);
    let rows = await messages(flow.threadId);
    expect(rows.some((message) => message.kind === "activity" && message.tool?.name?.includes("Bash"))).toBe(true);
    expect(rows.some((message) => message.kind === "text" && message.text === "First answer from Claude.")).toBe(true);

    const idleSwitch = await api("PATCH", `/api/bots/${flow.id}/tasks/${flow.threadId}`, { modelSelection: clineModel });
    expect(idleSwitch.task.modelSelection).toEqual(clineModel);
    await api("POST", `/api/bots/${flow.id}/messages`, { threadId: flow.threadId, text: "Now tidy the numbers" }, 202);
    await wait(flow.id, flow.threadId);
    const clinePrompt = JSON.stringify(JSON.parse(readFileSync(`${dumpBase}.prompt.json`, "utf8")));
    expect(clinePrompt).toContain("User: Make the weekly report");
    expect(clinePrompt).toContain("Assistant: First answer from Claude.");
    expect(clinePrompt).toContain("Now tidy the numbers");
    expect(clinePrompt).not.toContain("FLOW_194_TOOL");
    expect(clinePrompt).not.toContain("[ran:");

    // B: a turn busy in a tool refuses the switch with 409; stop, then switch, and the new engine runs.
    const { bot: stalled } = await api<{ bot: any }>("POST", "/api/bots", { name: "Stalled 194", modelSelection: agentModel }, 201);
    await api("POST", `/api/bots/${stalled.id}/messages`, { threadId: stalled.threadId, text: "Run the long tool" }, 202);
    await expect.poll(async () => (await messages(stalled.threadId)).some((message) => message.kind === "activity" && message.tool?.name?.length), { timeout: 30_000 }).toBe(true);
    const busySwitch = await fetch(`${url}/api/bots/${stalled.id}/tasks/${stalled.threadId}`, {
      method: "PATCH", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ modelSelection: clineModel }),
    });
    expect(busySwitch.status).toBe(409);
    expect(await busySwitch.json()).toMatchObject({ errorKey: "serverError.model.botBusy" });
    await api("POST", `/api/bots/${stalled.id}/interrupt`, { threadId: stalled.threadId });
    await wait(stalled.id, stalled.threadId);
    const cancelledRows = await messages(stalled.threadId);
    expect(cancelledRows.some((message) => message.kind === "activity" && message.tool?.name === PERSON_STOPPED_TURN_NAME)).toBe(true);
    expect(cancelledRows.some((message) => message.role === "user" && message.text === "Run the long tool")).toBe(true);
    expect(cancelledRows.some((message) => message.kind === "activity" && message.tool && !message.tool.name.startsWith("stopped:") && message.tool.name.length > 0)).toBe(true);

    const switched = await api("PATCH", `/api/bots/${stalled.id}/tasks/${stalled.threadId}`, { modelSelection: clineModel });
    expect(switched.task.modelSelection).toEqual(clineModel);
    await api("POST", `/api/bots/${stalled.id}/messages`, { threadId: stalled.threadId, text: "After switching" }, 202);
    await wait(stalled.id, stalled.threadId);
    const afterSwitch = JSON.stringify(JSON.parse(readFileSync(`${dumpBase}.prompt.json`, "utf8")));
    expect(afterSwitch).toContain("User: Run the long tool");
    expect(afterSwitch).toContain("After switching");
    expect(afterSwitch).not.toContain("sleep 45");
    expect(afterSwitch).not.toContain("no result recorded");
  } finally {
    await fixture.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}, 120_000);
