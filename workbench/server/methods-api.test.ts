import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";

describe("the Method shelf through an isolated HTTP fixture", () => {
  let fixture: VerificationServer;
  let botId: string;
  const evidence: Array<{ step: string; method?: string; path?: string; status?: number; body?: unknown }> = [];
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method,
      headers: { "content-type": "application/json", origin: fixture.info.url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = { status: response.status, body: await response.json() as any };
    return result;
  };

  beforeAll(async () => {
    fixture = await launchVerificationServer();
    const created = await api("POST", "/api/bots", { name: "Methods fixture" });
    botId = created.body.bot.id;
  });

  afterAll(async () => {
    if (!fixture) return;
    const dir = join(process.cwd(), "..", "ai-docs", "evidence", "176");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "api-evidence.json"), JSON.stringify({ checks: evidence }, null, 2));
    await fixture.close();
  });

  it("saves a bot-named card into the existing skill store, lists it, invokes it, and exposes it by name in chat", async () => {
    const initial = await api("GET", `/api/bots/${botId}/methods`);
    evidence.push({ step: "initial shelf", method: "GET", path: `/api/bots/${botId}/methods`, status: initial.status, body: initial.body });
    expect(initial.status).toBe(200);
    expect(initial.body.methods).toEqual([]);

    const rejected = await api("POST", `/api/bots/${botId}/methods/draft`, { text: "Weekly report checklist", category: "skill" });
    evidence.push({ step: "draft rejects category", method: "POST", path: `/api/bots/${botId}/methods/draft`, status: rejected.status, body: rejected.body });
    expect(rejected.status).toBe(400);

    const text = "Weekly report checklist\nRead last week's notes and write five bullets.";
    const drafted = await api("POST", `/api/bots/${botId}/methods/draft`, { text });
    evidence.push({ step: "bot names the card", method: "POST", path: `/api/bots/${botId}/methods/draft`, status: drafted.status, body: drafted.body });
    expect(drafted.status).toBe(201);
    const draft = drafted.body.draft;
    expect(draft.name).toBe("weekly-report-checklist");
    expect(draft.status).toBe("pending");

    const confirmed = await api("POST", `/api/bots/${botId}/methods/draft/${draft.id}/confirm`);
    evidence.push({ step: "user confirms only", method: "POST", path: `/api/bots/${botId}/methods/draft/${draft.id}/confirm`, status: confirmed.status, body: confirmed.body });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.handle).toBe(`skill:${draft.name}`);

    const before = await api("GET", `/api/bots/${botId}/methods`);
    const saved = before.body.methods.find((method: { handle: string }) => method.handle === confirmed.body.handle);
    evidence.push({ step: "shelf lists saved card", method: "GET", path: `/api/bots/${botId}/methods`, status: before.status, body: before.body });
    expect(saved).toMatchObject({ handle: `skill:${draft.name}`, kind: "skill", source: "made", cold: false });
    expect(saved.lastUsedAt).toEqual(expect.any(Number));

    const invoked = await api("POST", `/api/bots/${botId}/methods/${encodeURIComponent(saved.handle)}/invoke`);
    evidence.push({ step: "invoke from shelf without board", method: "POST", path: `/api/bots/${botId}/methods/${encodeURIComponent(saved.handle)}/invoke`, status: invoked.status, body: invoked.body });
    expect(invoked.status).toBe(200);
    expect(invoked.body).toMatchObject({ action: "chat", text: `/${draft.name}` });
    expect(invoked.body.method.lastUsedAt).toBeGreaterThanOrEqual(saved.lastUsedAt);

    const cold = await api("GET", `/api/bots/${botId}/methods?cold=1`);
    evidence.push({ step: "cold filter", method: "GET", path: `/api/bots/${botId}/methods?cold=1`, status: cold.status, body: cold.body });
    expect(cold.body.methods.every((method: { cold: boolean }) => method.cold)).toBe(true);
    expect(cold.body.methods.map((method: { handle: string }) => method.handle)).not.toContain(saved.handle);

    const prompt = await api("GET", `/api/bots/${botId}/system-prompt`);
    const sections = Array.isArray(prompt.body.sections) ? prompt.body.sections as Array<{ id: string; text: string }> : [];
    const skillsIndex = sections.find((section) => section.id === "skills")?.text ?? "";
    evidence.push({ step: "chat-by-name prompt", method: "GET", path: `/api/bots/${botId}/system-prompt`, status: prompt.status, body: { hasMethodShelf: skillsIndex.includes("Method shelf"), hasSkillLine: skillsIndex.includes(`${draft.name} (skill, /${draft.name})`) } });
    expect(prompt.status).toBe(200);
    expect(skillsIndex).toContain("Method shelf");
    expect(skillsIndex).toContain(`${draft.name} (skill, /${draft.name})`);
  });
});
