import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audienceMember, layerId, type Audience } from "../audience.ts";
import { personKey } from "../person-key.ts";
import { createHindsightClient } from "./http-client.ts";
import { createMemoryTools, MEMORY_TOOL_DEFINITIONS, MEMORY_TOOL_NAMES, type MemoryToolContext, type MessageStore } from "./tools.ts";
import { createSuppressedPolicy } from "./suppressed.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";
import type { MemoryBankHost } from "./policy.ts";

const ADA = personKey({ id: "session-ada", email: "ada@example.com" });

function personalHost(): MemoryBankHost {
  return {
    team: null,
    layer: (botId) => botId,
    memoryIds: (botId) => [botId],
    ownerOf: () => null,
  };
}

function teamHost(audienceOf: (threadId: string) => Audience, shares: readonly string[] = []): MemoryBankHost {
  return {
    team: { id: "team-1" },
    layer: (botId, threadId) => layerId(botId, audienceOf(threadId)),
    memoryIds: (botId, threadId) => {
      const own = layerId(botId, audienceOf(threadId));
      return own === botId ? [botId] : [own, botId];
    },
    ownerOf: (threadId) => {
      const person = audienceMember(audienceOf(threadId));
      return person && !shares.includes(person) ? person : null;
    },
  };
}

function ctx(botId: string, threadId: string, overrides: Partial<MemoryToolContext> = {}): MemoryToolContext {
  return {
    botId,
    threadId,
    now: "2026-12-15T12:00:00.000Z",
    today: "2026-12-15",
    host: personalHost(),
    chatThreadIds: [threadId],
    ...overrides,
  };
}

const toolNames = (definitions: readonly { name: string }[]) => definitions.map((definition) => definition.name).sort();

describe("memory tool contracts", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  it("exposes only the five Hindsight tools and no legacy names or old_text parameter", () => {
    expect([...MEMORY_TOOL_NAMES].sort()).toEqual(["memory_forget", "memory_recall", "memory_reflect", "memory_remember", "session_search"]);
    expect(toolNames(MEMORY_TOOL_DEFINITIONS)).toEqual([...MEMORY_TOOL_NAMES].sort());
    const serialized = JSON.stringify(MEMORY_TOOL_DEFINITIONS);
    expect(serialized).not.toContain("old_text");
    expect(serialized).not.toContain("memory_update");
    expect(serialized).not.toContain("memory_log");
    expect(serialized).not.toContain("sessions/search");
    const remember = MEMORY_TOOL_DEFINITIONS.find((definition) => definition.name === "memory_remember")!;
    expect(Object.keys(remember.inputSchema.properties).sort()).toEqual(["content", "expires_at", "kind", "scope"]);
    for (const definition of MEMORY_TOOL_DEFINITIONS) {
      expect(definition.inputSchema.additionalProperties).toBe(false);
    }
  });

  it("remember writes bot, thread, log and user scopes with redaction and strict metadata", async () => {
    const f = fake;
    const tools = createMemoryTools({ client: createClient(f), suppressed: createSuppressedPolicy() });
    const c = ctx("scout-remember", "t1");

    const bot = await tools.remember({ content: "Ada likes green tea; token sk-test-ABCDEFGHIJKLMNOPQRSTUV" }, c);
    expect(bot.ok).toBe(true);
    expect(bot.bank).toBe("mem-scout-remember");
    expect(bot.documentId).toMatch(/^bot:/);
    expect(bot.tags).toEqual(["scope:bot"]);
    expect(bot.observationScopes).toEqual([["scope:bot"]]);
    expect(bot.metadata).toMatchObject({ botId: "scout-remember", threadId: "t1", kind: "fact", scope: "everywhere" });
    const retainReq = f.requestsMatching("POST", "/banks/mem-scout-remember/memories")[0]!;
    const item = (retainReq.body as { items: Array<Record<string, unknown>> }).items[0]!;
    expect(item.content).toContain("«redacted");
    expect(String(item.content)).not.toContain("sk-test-ABCDEFGHIJKLMNOPQRSTUV");
    expect(item.tags).toEqual(["scope:bot"]);
    expect(item.observation_scopes).toEqual([["scope:bot"]]);
    expect(item).not.toHaveProperty("old_text");
    expect((item.metadata as Record<string, string>).expires_at).toBeUndefined();

    const thread = await tools.remember({ content: "Room decision: ship Friday", scope: "thread", kind: "fact" }, c);
    expect(thread.ok).toBe(true);
    expect(thread.bank).toBe("mem-scout-remember");
    expect(thread.tags).toEqual(["scope:thread", "tnote:t1"]);
    expect(thread.observationScopes).toEqual([["scope:thread", "tnote:*"]]);

    const log = await tools.remember({ content: "Deployed 0.1.196", kind: "log" }, c);
    expect(log.ok).toBe(true);
    expect(log.bank).toBe("mem-scout-remember");
    expect(log.documentId).toBe("log:2026-12-15");
    expect(log.tags).toEqual(["scope:log", "day:2026-12-15"]);
    expect(log.observationScopes).toEqual([["scope:log", "day:*"]]);
    const logReq = f.requestsMatching("POST", "/banks/mem-scout-remember/memories").at(-1)!;
    expect((logReq.body as { items: Array<Record<string, unknown>> }).items[0]!.update_mode).toBe("append");

    const user = await tools.remember({ content: "Prefers dark mode", scope: "user" }, c);
    expect(user.ok).toBe(true);
    expect(user.bank).toBe("user-owner");
    expect(user.tags).toEqual(["scope:user"]);
    expect(user.observationScopes).toEqual([["scope:user"]]);
    expect(user.documentId).toMatch(/^user:fact:/);

    const preference = await tools.remember({ content: "Prefers concise replies", kind: "preference" }, c);
    expect(preference.ok).toBe(true);
    expect(preference.bank).toBe("user-owner");
    expect(preference.tags).toEqual(["scope:user"]);

    const rejected = await tools.remember({ content: "nope", old_text: "old" } as never, c);
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain("unsupported parameter");
  });

  it("remember in a team room rejects a user bank; member private chat writes user-<person>", async () => {
    const audience: Record<string, Audience> = { room: "room:r1", mine: `member:${ADA}` };
    const host = teamHost((threadId) => audience[threadId] ?? "team");
    const f = fake;
    const tools = createMemoryTools({ client: createClient(f), suppressed: createSuppressedPolicy() });
    const roomCtx = ctx("scout-team", "room", { host });
    const rejected = await tools.remember({ content: "prefers tea", scope: "user" }, roomCtx);
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain("no user memory bank");

    const memberCtx = ctx("scout-team", "mine", { host });
    const saved = await tools.remember({ content: "Ada prefers tea", kind: "preference" }, memberCtx);
    expect(saved.ok).toBe(true);
    expect(saved.bank).toBe(`user-${ADA}`);
    expect(saved.tags).toEqual(["scope:user"]);
  });

  it("preference writes replace same-topic lines, keep other topics, and are idempotent", async () => {
    const f = fake;
    const suppressed = createSuppressedPolicy();
    const tools = createMemoryTools({ client: createClient(f), suppressed });
    const c = ctx("scout-pref", "t1");
    const user = "user-owner";
    const docText = () => f.documents(user).find((doc) => doc.id === "preferences")?.original_text ?? "";

    const first = await tools.remember({ content: "饮食偏好：不吃香菜。", kind: "preference" }, c);
    expect(first.ok).toBe(true);
    expect(first.preference).toMatchObject({ topic: "category:diet", active: ["饮食偏好：不吃香菜。"], superseded: [], idempotent: false });
    expect(docText()).toBe("饮食偏好：不吃香菜。");
    const firstReq = f.requestsMatching("POST", "/banks/user-owner/memories").at(-1)!;
    expect((firstReq.body as { items: Array<Record<string, unknown>> }).items[0]).toMatchObject({
      document_id: "preferences",
      update_mode: "replace",
      tags: ["scope:user"],
      observation_scopes: [["scope:user"]],
    });

    const second = await tools.remember({ content: "饮食偏好：现在吃香菜。", kind: "preference" }, c);
    expect(second.ok).toBe(true);
    expect(second.preference).toMatchObject({ topic: "category:diet", active: ["饮食偏好：现在吃香菜。"], superseded: ["饮食偏好：不吃香菜。"] });
    expect(docText()).toBe("饮食偏好：现在吃香菜。");

    const otherTopic = await tools.remember({ content: "回复语言：中文。", kind: "preference" }, c);
    expect(otherTopic.ok).toBe(true);
    expect(otherTopic.preference).toMatchObject({ topic: "category:reply_language", superseded: [] });
    expect(docText()).toBe("饮食偏好：现在吃香菜。\n回复语言：中文。");

    const changeLanguage = await tools.remember({ content: "回复语言：英文。", kind: "preference" }, c);
    expect(changeLanguage.preference).toMatchObject({ topic: "category:reply_language", superseded: ["回复语言：中文。"] });
    expect(docText()).toBe("饮食偏好：现在吃香菜。\n回复语言：英文。");

    f.resetRequests();
    const repeated = await tools.remember({ content: " 回复语言：英文。 ", kind: "preference" }, c);
    expect(repeated.ok).toBe(true);
    expect(repeated.preference).toMatchObject({ topic: "category:reply_language", superseded: [], idempotent: true });
    expect(f.requests.filter((request) => request.method === "POST")).toEqual([]);
    expect(docText()).toBe("饮食偏好：现在吃香菜。\n回复语言：英文。");

    const a = await tools.remember({ content: "回复风格：回答先给结论，控制在三句话内。", kind: "preference" }, c);
    const b = await tools.remember({ content: "回复风格：回答详细展开，至少五段。", kind: "preference" }, c);
    const cc = await tools.remember({ content: "回复风格：只回答要点清单。", kind: "preference" }, c);
    expect(a.preference?.topic).toBe("category:reply_style");
    expect(b.preference?.superseded).toEqual(["回复风格：回答先给结论，控制在三句话内。"]);
    expect(cc.preference?.superseded).toEqual(["回复风格：回答详细展开，至少五段。"]);
    expect(docText()).toBe("饮食偏好：现在吃香菜。\n回复语言：英文。\n回复风格：只回答要点清单。");
    expect(docText()).not.toContain("三句话内");
    expect(docText()).not.toContain("详细展开");
  });

  it("preference writes keep the suppressed/forget hard gate", async () => {
    const f = fake;
    const suppressed = createSuppressedPolicy();
    const tools = createMemoryTools({ client: createClient(f), suppressed });
    const c = ctx("scout-pref-gate", "t1");
    suppressed.add("香菜");
    f.resetRequests();
    const blocked = await tools.remember({ content: "饮食偏好：不吃香菜。", kind: "preference" }, c);
    expect(blocked.ok).toBe(false);
    expect(blocked.blocked).toBe(true);
    expect(f.requests.length).toBe(0);

    const safe = await tools.remember({ content: "饮食偏好：不喜欢咖啡。", kind: "preference" }, c);
    expect(safe.ok).toBe(true);
    expect(f.documents("user-owner").find((doc) => doc.id === "preferences")?.original_text).toBe("饮食偏好：不喜欢咖啡。");
    const forgotten = await tools.forget({ about: "咖啡" }, c);
    expect(forgotten.ok).toBe(true);
    expect(forgotten.verified).toBe(true);
    expect(f.documents("user-owner").some((doc) => doc.id === "preferences")).toBe(false);
    const relearn = await tools.remember({ content: "饮食偏好：不喜欢咖啡。", kind: "preference" }, c);
    expect(relearn.ok).toBe(false);
    expect(relearn.blocked).toBe(true);
  });

  it("recall and reflect enforce tag_groups, prefer_observations and query_timestamp on every bank", async () => {
    const f = fake;
    const bank = "mem-scout-recall";
    f.seedMemory(bank, { text: "Ada likes green tea with honey", tags: ["scope:bot"], metadata: { origin: "note" }, type: "world" });
    f.seedMemory(bank, { id: "obs-1", text: "Ada's preferred drink is green tea", tags: ["scope:bot"], type: "observation", source_memory_ids: ["seed-1"] });
    f.seedMemory(bank, { text: "Secret from thread B", tags: ["scope:chat", "chat:tB"], metadata: { threadId: "tB", messageId: "mB" } });
    f.seedMemory(bank, { text: "Green tea in thread A", tags: ["scope:chat", "chat:tA"], metadata: { threadId: "tA", messageId: "mA" } });
    f.seedMemory(bank, { text: "Untagged green tea", tags: [] });
    f.seedMemory("user-owner", { text: "Ada is a product designer who drinks green tea", tags: ["scope:user"] });
    const tools = createMemoryTools({ client: createClient(f), suppressed: createSuppressedPolicy() });
    const c = ctx("scout-recall", "tA", { chatThreadIds: ["tA"] });

    const recalled = await tools.recall({ query: "green tea", max_tokens: 1500 }, c);
    expect(recalled.ok).toBe(true);
    expect(recalled.results.some((item) => item.text.includes("green tea with honey"))).toBe(true);
    expect(recalled.results.some((item) => item.type === "observation")).toBe(true);
    expect(recalled.results.some((item) => item.text.includes("Secret from thread B"))).toBe(false);
    expect(recalled.results.some((item) => item.text.includes("Untagged"))).toBe(false);
    expect(recalled.results.some((item) => item.bank === "user-owner")).toBe(true);

    const recallRequests = f.requests.filter((request) => request.path.endsWith("/memories/recall"));
    expect(recallRequests.length).toBe(2);
    for (const request of recallRequests) {
      const body = request.body as Record<string, unknown>;
      expect(Array.isArray(body.tag_groups)).toBe(true);
      expect((body.tag_groups as unknown[]).length).toBeGreaterThan(0);
      expect(body.prefer_observations).toBe(true);
      expect(body.query_timestamp).toBe(c.now);
      expect(body).not.toHaveProperty("tags");
    }
    const memBody = (recallRequests.find((request) => request.path.includes("mem-scout-recall"))!.body) as Record<string, unknown>;
    expect(JSON.stringify(memBody.tag_groups)).toContain("scope:bot");
    expect(JSON.stringify(memBody.tag_groups)).toContain("tnote:tA");
    expect(JSON.stringify(memBody.tag_groups)).toContain("chat:tA");
    expect(JSON.stringify(memBody.tag_groups)).not.toContain("chat:tB");
    expect(JSON.stringify(memBody.tag_groups)).not.toContain("scope:log");
    const userBody = (recallRequests.find((request) => request.path.includes("user-owner"))!.body) as Record<string, unknown>;
    expect(userBody.tag_groups).toEqual([{ or: [{ tags: ["scope:user"], match: "all_strict" }] }]);

    f.resetRequests();
    const reflected = await tools.reflect({ query: "green tea" }, c);
    expect(reflected.ok).toBe(true);
    expect(reflected.banks.map((entry) => entry.bank).sort()).toEqual(["mem-scout-recall", "user-owner"]);
    expect(reflected.text).toContain("green tea");
    const reflectRequests = f.requests.filter((request) => request.path.endsWith("/reflect"));
    expect(reflectRequests.length).toBe(2);
    for (const request of reflectRequests) {
      const body = request.body as Record<string, unknown>;
      expect(Array.isArray(body.tag_groups)).toBe(true);
      expect((body.tag_groups as unknown[]).length).toBeGreaterThan(0);
      expect(body).not.toHaveProperty("tags");
    }
  });

  it("session_search recalls only allowed chat tags and reads long text from the messages store", async () => {
    const f = fake;
    const bank = "mem-scout-session";
    f.seedMemory(bank, {
      text: "We chose the pricing audit on Monday",
      tags: ["scope:chat", "chat:t1"],
      metadata: { botId: "scout-session", threadId: "t1", messageId: "m1", role: "user", at: "2026-12-15T09:00:00.000Z" },
      document_id: "chat:t1:m1",
    });
    f.seedMemory(bank, {
      text: "Pricing audit follow-up in another readable thread",
      tags: ["scope:chat", "chat:t2"],
      metadata: { botId: "scout-session", threadId: "t2", messageId: "m2", role: "assistant", at: "2026-12-15T10:00:00.000Z" },
      document_id: "chat:t2:m2",
    });
    f.seedMemory(bank, {
      text: "Pricing audit private to t3",
      tags: ["scope:chat", "chat:t3"],
      metadata: { botId: "scout-session", threadId: "t3", messageId: "m3", at: "2026-12-15T11:00:00.000Z" },
      document_id: "chat:t3:m3",
    });
    f.seedMemory(bank, { text: "Pricing bot fact not a chat doc", tags: ["scope:bot"], metadata: { threadId: "t1", messageId: "bad" } });
    const longText = `Full message body ${"x".repeat(9000)}`;
    const reads: Array<[string, string]> = [];
    const messages: MessageStore = {
      readMessage(threadId, messageId) {
        reads.push([threadId, messageId]);
        return messageId === "m1" ? { text: longText, role: "user", at: "2026-12-15T09:00:00.000Z" } : null;
      },
    };
    const tools = createMemoryTools({ client: createClient(f), suppressed: createSuppressedPolicy(), messages });
    const c = ctx("scout-session", "t1", { chatThreadIds: ["t1", "t2"] });

    const hits = await tools.sessionSearch({ query: "pricing audit", limit: 10 }, c);
    expect(hits.ok).toBe(true);
    expect(hits.kind).toBe("hits");
    expect(hits.hits.map((hit) => hit.messageId).sort()).toEqual(["m1", "m2"]);
    expect(hits.hits.every((hit) => hit.threadId === "t1" || hit.threadId === "t2")).toBe(true);
    expect(hits.hits.some((hit) => hit.messageId === "m3")).toBe(false);
    expect(hits.hits.some((hit) => hit.messageId === "bad")).toBe(false);
    const sessionRecall = f.requests.filter((request) => request.path.endsWith("/memories/recall"));
    expect(sessionRecall.length).toBe(1);
    const sessionBody = sessionRecall[0]!.body as Record<string, unknown>;
    expect(sessionBody.prefer_observations).toBe(true);
    expect(sessionBody.query_timestamp).toBe(c.now);
    expect(JSON.stringify(sessionBody.tag_groups)).toContain("chat:t1");
    expect(JSON.stringify(sessionBody.tag_groups)).toContain("chat:t2");
    expect(JSON.stringify(sessionBody.tag_groups)).not.toContain("chat:t3");
    expect(JSON.stringify(sessionBody.tag_groups)).not.toContain("scope:bot");
    expect(f.requests.some((request) => request.path.includes("sessions/search"))).toBe(false);

    const scoped = await tools.sessionSearch({ query: "pricing audit", thread_id: "t1" }, c);
    expect(scoped.ok).toBe(true);
    expect(scoped.hits.every((hit) => hit.threadId === "t1")).toBe(true);
    expect(JSON.stringify((f.requests.at(-1)!.body as Record<string, unknown>).tag_groups)).not.toContain("chat:t2");

    f.resetRequests();
    const full = await tools.sessionSearch({ thread_id: "t1", message_id: "m1" }, c);
    expect(full.ok).toBe(true);
    expect(full.kind).toBe("message");
    expect(full.text?.length).toBe(8000);
    expect(reads).toEqual([["t1", "m1"]]);
    expect(f.requests.length).toBe(0);

    const blocked = await tools.sessionSearch({ thread_id: "t3", message_id: "m3" }, c);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain("not readable");
  });

  it("dual-layer team reads query own layer and base bot bank with the same tag_groups and never a user bank in a room", async () => {
    const f = fake;
    const audience: Record<string, Audience> = { room: "room:r1", mine: `member:${ADA}` };
    const host = teamHost((threadId) => audience[threadId] ?? "team");
    f.seedMemory("mem-scout-team--room-r1", { text: "Room-only green tea preference", tags: ["scope:bot"] });
    f.seedMemory("mem-scout-team", { text: "Team-wide green tea rule", tags: ["scope:bot"] });
    f.seedMemory(`user-${ADA}`, { text: "Ada private green tea note", tags: ["scope:user"] });
    const tools = createMemoryTools({ client: createClient(f), suppressed: createSuppressedPolicy() });
    const roomCtx = ctx("scout-team", "room", { host });

    const roomResult = await tools.recall({ query: "green tea" }, roomCtx);
    expect(roomResult.ok).toBe(true);
    expect(roomResult.results.map((item) => item.bank).sort()).toEqual(["mem-scout-team", "mem-scout-team--room-r1"]);
    const roomCalls = f.requests.filter((request) => request.path.endsWith("/memories/recall"));
    expect(roomCalls.map((request) => new URL(`http://x${request.path}`).pathname)).toEqual([
      "/v1/default/banks/mem-scout-team--room-r1/memories/recall",
      "/v1/default/banks/mem-scout-team/memories/recall",
    ]);
    const bodies = roomCalls.map((request) => request.body as Record<string, unknown>);
    expect(bodies[0]!.tag_groups).toEqual(bodies[1]!.tag_groups);
    expect(f.requests.some((request) => request.path.includes(`user-${ADA}`))).toBe(false);
    expect(f.requests.some((request) => request.path.includes("mem-scout-team--member-"))).toBe(false);

    fake.resetRequests();
    const memberCtx = ctx("scout-team", "mine", { host });
    const memberResult = await tools.reflect({ query: "green tea" }, memberCtx);
    expect(memberResult.ok).toBe(true);
    expect(memberResult.banks.map((entry) => entry.bank).sort()).toEqual(["mem-scout-team", `mem-scout-team--member-${ADA}`, `user-${ADA}`]);
    const reflectCalls = f.requests.filter((request) => request.path.endsWith("/reflect"));
    expect(reflectCalls.length).toBe(3);
    expect((reflectCalls[0]!.body as Record<string, unknown>).tag_groups).toEqual((reflectCalls[1]!.body as Record<string, unknown>).tag_groups);
    expect(JSON.stringify((reflectCalls[2]!.body as Record<string, unknown>).tag_groups)).toContain("scope:user");
  });

  it("makes zero calls when memoryEnabled is false", async () => {
    const f = fake;
    let messageReads = 0;
    const tools = createMemoryTools({
      client: createClient(f),
      suppressed: createSuppressedPolicy(),
      messages: { readMessage: () => { messageReads += 1; return { text: "hello" }; } },
    });
    const c = ctx("scout-off", "t1", { memoryEnabled: false });
    const results = [
      await tools.remember({ content: "should not write" }, c),
      await tools.recall({ query: "anything" }, c),
      await tools.reflect({ query: "anything" }, c),
      await tools.forget({ about: "anything" }, c),
      await tools.sessionSearch({ query: "anything" }, c),
      await tools.sessionSearch({ thread_id: "t1", message_id: "m1" }, c),
    ];
    expect(results.every((result) => result.ok === false && result.disabled === true)).toBe(true);
    expect(f.requests.length).toBe(0);
    expect(messageReads).toBe(0);
  });
});

function createClient(fake: FakeHindsight) {
  return createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
}
