// Real server, fake engine: the coordination setting is kept and echoed, but this build applies no department wall to
// ordinary hand-offs; work reaches the named bot directly or through a room both bots are in.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { handleToolCall, request } from "../scripts/mcp-server.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";

it("stores the coordination setting without walling hand-offs, which reach their bot directly or through a shared room", async () => {
  const session = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, { scripted: true });
  const env = { OPENMAUSBOT_URL: session.info.url };
  const cli = (...args: string[]) => runControlOmb(args, { env }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") => request(path, body === undefined ? {} : { method, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  const tool = (name: string, args: Record<string, unknown>) => handleToolCall(name, args, (path, options) => request(path, options, session.info.url)) as Promise<any>;
  try {
    const bot = async (name: string, section: string, chief = false) => {
      const made = (await cli("new-bot", "--name", name, "--section", section)).bot;
      if (chief) await api(`/api/bots/${made.id}`, { chiefOfStaff: true, acknowledgePeerScope: true }, "PATCH");
      return made;
    };
    const atlas = await bot("Atlas", "Engineering", true), scout = await bot("Scout", "Engineering");
    const sage = await bot("Sage", "Research", true), finder = await bot("Finder", "Research");
    const planPath = join(session.info.dataDir, "room-plan.json");
    const plan: Record<string, any> = { [atlas.id]: { reply: "Atlas here" }, [sage.id]: { reply: "Sage here" }, [finder.id]: { reply: "Found it" }, [scout.id]: { reply: "Done" } };
    const turns = (): any[] => { try { return readFileSync(`${planPath}.evidence.jsonl`, "utf8").trim().split("\n").map((line) => JSON.parse(line)); } catch { return []; } };
    const handTo = async (from: any, to: any, extra: Record<string, unknown> = {}) => {
      plan[from.id] = { steps: [{ arguments: { bot_ids: [to.id], message: "Find the public pricing pages", ...extra } }], reply: "Sent" };
      writeFileSync(planPath, JSON.stringify(plan));
      const before = turns().length;
      await cli("send", "--bot", from.id, "--text", "Get this researched");
      expect((await cli("wait", "--bot", from.id, "--timeout", "30")).status).toBe("settled");
      const turn = turns().slice(before).find((one: any) => one.botId === from.id && one.evidence?.some((entry: any) => entry.step));
      if (!turn) throw new Error(JSON.stringify(turns().slice(before).map((one: any) => [one.botId, one.turnIndex, one.resumed, one.unplanned])));
      return { text: turn.evidence.find((entry: any) => entry.step).response.result.content[0].text as string, system: String(turn.system ?? "") };
    };
    const reached = (to: any) => readHandoffs(session.info.dataDir).some((node: any) => node.parentId && node.botId === to.id);
    writeFileSync(planPath, JSON.stringify(plan));

    const saved = await api("/api/sidebar-sections/coordination", { enabled: false, mode: "all", reach: "chiefs" }, "PUT");
    expect(saved.coordination.reach).toBe("chiefs");
    const direct = await handTo(scout, finder);
    expect(direct.text).toContain("receipts");
    expect(reached(finder)).toBe(true);
    expect(direct.system).not.toContain("through their Chiefs");

    const room = (await tool("create_channel", { name: "Pricing", member_ids: [scout.id, finder.id] })).channel;
    const inRoom = await handTo(scout, finder, { group_id: room.id });
    expect(inRoom.text).toContain("receipts");
    expect(reached(finder)).toBe(true);

    const closed = await api("/api/sidebar-sections/coordination", { enabled: false, mode: "all", reach: "closed" }, "PUT");
    expect(closed.coordination.reach).toBe("closed");
    await handTo(atlas, sage);
    expect(reached(sage)).toBe(true);

    expect((await api("/api/sidebar-sections/coordination", { enabled: false, mode: "all", reach: "open" }, "PUT")).coordination.reach).toBe("open");
    expect((await api("/api/sidebar-sections/coordination", { enabled: false, mode: "all" }, "PUT")).coordination.reach).toBe("open");
  } finally {
    await session.close();
  }
}, 120_000);
