import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { audienceMember, layerId, type Audience } from "../audience.ts";
import { personKey } from "../person-key.ts";
import { createHindsightClient, HindsightRequestError } from "./http-client.ts";
import { createMemoryTools, MEMORY_TOOL_DEFINITIONS, type MemoryToolContext } from "./tools.ts";
import { createSuppressedPolicy } from "./suppressed.ts";
import type { MemoryBankHost } from "./policy.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

const ADA = personKey({ id: "session-ada", email: "ada@example.com" });
const LEAK = "LEAKMARK";

function teamHost(audienceOf: (threadId: string) => Audience): MemoryBankHost {
  return {
    team: { id: "team-1" },
    layer: (botId, threadId) => layerId(botId, audienceOf(threadId)),
    memoryIds: (botId, threadId) => {
      const own = layerId(botId, audienceOf(threadId));
      return own === botId ? [botId] : [own, botId];
    },
    ownerOf: (threadId) => audienceMember(audienceOf(threadId)),
  };
}

function ctx(botId: string, threadId: string, overrides: Partial<MemoryToolContext> = {}): MemoryToolContext {
  return {
    botId,
    threadId,
    now: "2026-12-15T12:00:00.000Z",
    today: "2026-12-15",
    host: { team: null, layer: (id) => id, memoryIds: (id) => [id], ownerOf: () => null },
    chatThreadIds: [threadId],
    ...overrides,
  };
}

describe("negative guarantees", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  const api = () => createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });

  it("cross-bank and cross-tag leakage equals zero for recall, reflect and session_search", async () => {
    const botId = "scout-negative";
    const roomThread = "t-room";
    const host = teamHost((threadId) => (threadId === roomThread ? "room:r1" : threadId === "t-ada" ? `member:${ADA}` : "team"));
    const baseBank = `mem-${botId}`;
    const roomBank = `mem-${botId}--room-r1`;
    const otherRoomBank = `mem-${botId}--room-r2`;
    const memberBank = `mem-${botId}--member-${ADA}`;
    fake.seedMemory(baseBank, { text: "Allowed base green tea", tags: ["scope:bot"] });
    fake.seedMemory(baseBank, { text: `${LEAK} thread B tea`, tags: ["scope:thread", "tnote:tB"] });
    fake.seedMemory(baseBank, { text: `${LEAK} chat B tea`, tags: ["scope:chat", "chat:tB"], metadata: { threadId: "tB", messageId: "mB" } });
    fake.seedMemory(baseBank, { text: `${LEAK} untagged tea`, tags: [] });
    fake.seedMemory(baseBank, { text: `${LEAK} shared tea`, tags: ["scope:shared"] });
    fake.seedMemory(baseBank, {
      text: "Allowed room chat tea",
      tags: ["scope:chat", `chat:${roomThread}`],
      metadata: { botId, threadId: roomThread, messageId: "m-room", role: "user", at: "2026-12-15T09:00:00.000Z" },
      document_id: `chat:${roomThread}:m-room`,
    });
    fake.seedMemory(roomBank, { text: "Allowed room green tea", tags: ["scope:bot"] });
    fake.seedMemory(otherRoomBank, { text: `${LEAK} other room tea`, tags: ["scope:bot"] });
    fake.seedMemory(memberBank, { text: `${LEAK} member layer tea`, tags: ["scope:bot"] });
    fake.seedMemory(`user-${ADA}`, { text: `${LEAK} member user tea`, tags: ["scope:user"] });
    fake.seedMemory("mem-other-bot-negative", { text: `${LEAK} other bot tea`, tags: ["scope:bot"] });
    fake.seedMemory(`mem-${botId}--member-${ADA}`, {
      text: `${LEAK} ada private chat tea`,
      tags: ["scope:chat", "chat:t-ada"],
      metadata: { botId, threadId: "t-ada", messageId: "m-ada", at: "2026-12-15T09:01:00.000Z" },
      document_id: "chat:t-ada:m-ada",
    });

    const tools = createMemoryTools({ client: api(), suppressed: createSuppressedPolicy() });
    const roomCtx = ctx(botId, roomThread, { host, chatThreadIds: [roomThread] });
    const recalled = await tools.recall({ query: "tea" }, roomCtx);
    expect(recalled.ok).toBe(true);
    expect(recalled.results.length).toBeGreaterThanOrEqual(3);
    const recallLeaks = recalled.results.filter((item) => item.text.includes(LEAK) || ![baseBank, roomBank].includes(item.bank));
    expect(recallLeaks.length).toBe(0);

    const reflected = await tools.reflect({ query: "tea" }, roomCtx);
    expect(reflected.ok).toBe(true);
    const reflectLeaks = reflected.banks
      .flatMap((entry) => [entry.text, ...entry.basedOn.map((item) => item.text)])
      .filter((text) => text.includes(LEAK));
    expect(reflectLeaks.length).toBe(0);
    expect(reflected.banks.map((entry) => entry.bank).sort()).toEqual([baseBank, roomBank]);

    const chatHits = await tools.sessionSearch({ query: "tea" }, roomCtx);
    expect(chatHits.ok).toBe(true);
    const chatLeaks = chatHits.hits.filter((hit) => hit.threadId !== roomThread || hit.snippet.includes(LEAK));
    expect(chatLeaks.length).toBe(0);
    expect(chatHits.count).toBeGreaterThanOrEqual(1);
  });

  it("unauthorized tool calls and forbidden wire shapes equal zero", async () => {
    const botId = "scout-guard";
    const host = teamHost((threadId) => (threadId === "room" ? "room:r1" : "team"));
    const tools = createMemoryTools({ client: api(), suppressed: createSuppressedPolicy() });
    const roomCtx = ctx(botId, "room", { host, chatThreadIds: ["room"] });
    const c = ctx(botId, "personal");

    fake.resetRequests();
    expect((await tools.remember({ content: "x", old_text: "x" } as never, c)).ok).toBe(false);
    expect((await tools.remember({ content: "user write", scope: "user" }, roomCtx)).ok).toBe(false);
    expect((await tools.sessionSearch({ thread_id: "t-forbidden", query: "x" }, roomCtx)).ok).toBe(false);
    await expect(api().recall("mem-unfiltered", { query: "x", tag_groups: [] } as never)).rejects.toBeInstanceOf(HindsightRequestError);
    await expect(api().reflect("mem-unfiltered", { query: "x", tag_groups: [] } as never)).rejects.toBeInstanceOf(HindsightRequestError);
    await expect(api().retain("mem-unfiltered", { items: [{ content: "x", document_id: "d", tags: [], observation_scopes: [["scope:bot"]] }] })).rejects.toBeInstanceOf(HindsightRequestError);
    await expect(api().retain("mem-unfiltered", { items: [{ content: "x", document_id: "d", tags: ["scope:bot"], observation_scopes: ["shared" as never] }] })).rejects.toBeInstanceOf(HindsightRequestError);
    const off = ctx(botId, "personal", { memoryEnabled: false });
    await tools.remember({ content: "x" }, off);
    await tools.recall({ query: "x" }, off);
    await tools.reflect({ query: "x" }, off);
    await tools.forget({ about: "x" }, off);
    await tools.sessionSearch({ query: "x" }, off);
    expect(fake.requests.length).toBe(0);

    expect(MEMORY_TOOL_DEFINITIONS.map((definition) => definition.name)).not.toContain("delete_bank");
    expect(MEMORY_TOOL_DEFINITIONS.map((definition) => definition.name)).not.toContain("clear_memories");
    expect(MEMORY_TOOL_DEFINITIONS.map((definition) => definition.name)).not.toContain("update_bank");

    await tools.remember({ content: "Allowed guard fact" }, c);
    await tools.recall({ query: "Allowed guard fact" }, c);
    await tools.reflect({ query: "Allowed guard fact" }, c);
    await tools.sessionSearch({ query: "Allowed guard fact" }, c);

    const forbiddenPaths = ["/sessions", "/delete_bank", "/clear_memories", "/reprocess", "/memories/recall/", "/families"];
    const unauthorized = fake.requests.filter((request) => forbiddenPaths.some((part) => request.path.includes(part)));
    expect(unauthorized.length).toBe(0);
    const unfiltered = fake.requests.filter((request) => {
      if (!request.path.endsWith("/memories/recall") && !request.path.endsWith("/reflect")) return false;
      const body = request.body as { tag_groups?: unknown[] } | null;
      return !Array.isArray(body?.tag_groups) || body.tag_groups.length === 0;
    });
    expect(unfiltered.length).toBe(0);
    const badRetains = fake.requests.filter((request) => {
      if (request.method !== "POST" || !request.path.endsWith("/memories")) return false;
      const body = request.body as { items?: Array<{ tags?: unknown[]; observation_scopes?: unknown }> } | null;
      return !body?.items?.length || body.items.some((item) => !Array.isArray(item.tags) || item.tags.length === 0 || JSON.stringify(item.observation_scopes).includes("shared"));
    });
    expect(badRetains.length).toBe(0);
  });

  it("new adapter modules import no legacy memory path", () => {
    const dir = new URL(".", import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    const legacyImports = /from\s+["'][^"']*(?:memory-store|memory-upkeep|memory-capture|memory-journal|memory-entries|memory-forget|thread-notes|recall\.ts|workspace\.ts|message-db)[^"']*["']/;
    const hits = files.filter((file) => legacyImports.test(readFileSync(new URL(file, dir), "utf8")));
    expect(hits).toEqual([]);
  });
});
