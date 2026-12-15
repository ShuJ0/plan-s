import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHindsightClient } from "./http-client.ts";
import { retainChatTurn, createMemoryLedger } from "./chat.ts";
import { memoryTagGroups, type MemoryBankHost } from "./policy.ts";
import { readCorePage, readUserDocument } from "./read.ts";
import { createMemoryTools, type MemoryToolContext } from "./tools.ts";
import { createSuppressedPolicy, retainMissionFor } from "./suppressed.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

function personalHost(): MemoryBankHost {
  return { team: null, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => null };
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

describe("memory_forget", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  it("deletes documents, invalidates facts, cleans observations and page, blocks relearning and never leaks the term", async () => {
    const bank = "mem-bot-forget";
    const userBank = "user-owner";
    const api = createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
    const term = "Bluebird";
    fake.seedMemory(bank, {
      id: "fact-invalidate",
      text: "Project code name Bluebird",
      tags: ["scope:bot"],
      metadata: { botId: "bot-forget", threadId: "t1" },
      document_id: "doc-no-text",
    });
    fake.seedDocument(bank, { id: "doc-no-text", original_text: "Lunch notes", tags: ["scope:bot"], created_at: "", updated_at: "", memory_unit_count: 1 });
    fake.seedMemory(bank, {
      id: "obs-invalidate",
      text: "Observation: Bluebird is the code name",
      type: "observation",
      tags: ["scope:bot"],
      source_memory_ids: ["fact-invalidate"],
      document_id: "doc-no-text",
    });
    fake.seedMemory(bank, {
      id: "fact-safe",
      text: "John works at Acme",
      tags: ["scope:bot"],
      document_id: "doc-safe",
    });
    fake.seedMemory(bank, {
      id: "obs-from-safe",
      text: "Observation: Bluebird is John's codename",
      type: "observation",
      tags: ["scope:bot"],
      source_memory_ids: ["fact-safe"],
      document_id: "doc-safe",
    });
    fake.seedMemory(bank, {
      id: "fact-delete-doc",
      text: "Old diary mentions Bluebird",
      tags: ["scope:bot"],
      document_id: "doc-extra",
    });
    fake.seedMemory(bank, { id: "fact-keep", text: "Ada likes green tea", tags: ["scope:bot"] });
    fake.seedMemory(userBank, {
      id: "user-bluebird",
      text: "User is a Bluebird fan",
      tags: ["scope:user"],
      document_id: "doc-user",
    });
    const page = fake.seedPage(bank, { name: "Core memory", tags: ["scope:bot"], body: "Project code name Bluebird\nAda likes green tea" });
    const suppressed = createSuppressedPolicy();
    const logs: string[] = [];
    const tools = createMemoryTools({ client: api, suppressed, log: (line) => logs.push(line) });
    const c = ctx("bot-forget", "t1");

    const result = await tools.forget({ about: term }, c);
    expect(result.ok).toBe(true);
    expect(result.verified).toBe(true);
    expect(result.deletedDocuments).toContainEqual({ bank, documentId: "doc-extra" });
    expect(result.deletedDocuments).toContainEqual({ bank: userBank, documentId: "doc-user" });
    expect(result.invalidatedMemories).toContainEqual({ bank, memoryId: "fact-invalidate" });
    expect(result.refreshedBanks).toContain(bank);
    expect(result.refreshedBanks).toContain(userBank);
    expect(fake.memory(bank, "fact-invalidate")!.state).toBe("invalidated");
    expect(fake.memory(bank, "fact-invalidate")!.invalidation_reason).toBe("forget");
    expect(fake.memory(bank, "fact-delete-doc")).toBeUndefined();
    expect(fake.memory(bank, "fact-keep")).toBeDefined();
    expect(fake.memory(bank, "fact-safe")).toBeDefined();
    expect(fake.memory(bank, "obs-invalidate")).toBeUndefined();
    expect(fake.memory(bank, "obs-from-safe")).toBeUndefined();
    expect(fake.memory(userBank, "user-bluebird")).toBeUndefined();
    expect(fake.pages(bank)[0]!.body).not.toContain(term);
    expect(fake.requestsMatching("PATCH", "/memories/fact-invalidate")[0]!.body).toEqual({ state: "invalidated", reason: "forget" });
    expect(fake.requestsMatching("DELETE", "/memories/fact-invalidate/observations").length).toBe(1);
    expect(fake.requestsMatching("POST", `/banks/${bank}/consolidate`).length).toBe(1);
    expect(fake.requestsMatching("POST", `/mental-models/${page.mental_model_id}/refresh`)[0]!.body).toEqual({ mode: "full" });
    expect(fake.requestsMatching("DELETE", "/documents/doc-extra").length).toBe(1);

    expect(suppressed.terms()).toEqual([term]);
    expect(suppressed.matches("mentions bluebird")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(term);
    expect(logs.join("\n")).not.toContain(term);
    expect(tools.retainMission()).not.toContain(term);
    expect(retainMissionFor(suppressed)).toBe(tools.retainMission());
    expect(suppressed.scrubLog(`forget ${term} happened`)).not.toContain(term);

    const remaining = await api.recall(bank, { query: term, tag_groups: memoryTagGroups({ threadId: "t1", chatThreadIds: ["t1"] }) });
    expect(remaining.results.some((item) => item.text.includes(term))).toBe(false);

    fake.resetRequests();
    const regrown = await tools.remember({ content: `Remember that ${term} is back` }, c);
    expect(regrown.ok).toBe(false);
    expect(regrown.blocked).toBe(true);
    expect(fake.requests.length).toBe(0);
    expect(fake.memories(bank).filter((memory) => memory.state === "valid").some((memory) => memory.text.includes(term))).toBe(false);

    const ledger = createMemoryLedger();
    const chatBlocked = await retainChatTurn({ client: api, bankFor: () => bank, suppressed, ledger }, {
      botId: "bot-forget",
      threadId: "t1",
      messages: [{ messageId: "m-blue", role: "user", content: `Please discuss ${term}` }],
    });
    expect(chatBlocked.blocked).toEqual(["m-blue"]);
    expect(chatBlocked.retained).toBe(0);
    expect(fake.requests.length).toBe(0);
    expect(ledger.has(`${bank}:chat:t1:m-blue`)).toBe(false);
  });

  it("filters suppressed terms out of recall, reflect and page outputs including observations", async () => {
    const bank = "mem-bot-filter";
    const api = createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
    fake.seedMemory(bank, { text: "Secret Bluebird fact", type: "world", tags: ["scope:bot"] });
    fake.seedMemory(bank, { text: "Secret Bluebird observation", type: "observation", tags: ["scope:bot"] });
    fake.seedMemory(bank, { text: "Safe green tea fact", type: "world", tags: ["scope:bot"] });
    const suppressed = createSuppressedPolicy({ initial: ["Bluebird"] });
    const tools = createMemoryTools({ client: api, suppressed });
    const c = ctx("bot-filter", "t1");

    const recalled = await tools.recall({ query: "Bluebird" }, c);
    expect(recalled.ok).toBe(true);
    expect(JSON.stringify(recalled)).not.toContain("Bluebird");
    expect(recalled.results.length).toBe(0);

    const reflected = await tools.reflect({ query: "Bluebird" }, c);
    expect(reflected.ok).toBe(true);
    expect(JSON.stringify(reflected)).not.toContain("Bluebird");

    const page = suppressed.filterPage({ id: "p1", name: "Core memory", body: "Bluebird is here", markdown: "# Core memory\n\nBluebird is here", description: "all memories" });
    expect(JSON.stringify(page)).not.toContain("Bluebird");
    expect(page.body).toContain("[已遗忘]");
  });

  it("filters suppressed terms from page and user-document reads", async () => {
    const bank = "mem-bot-read";
    const api = createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
    const page = fake.seedPage(bank, { name: "Core memory Bluebird", tags: ["scope:bot"], body: "Bluebird derived page body", markdown: "# Core memory\n\nBluebird derived page body" });
    fake.seedMemory("user-owner", { text: "User likes Bluebird", tags: ["scope:user"], document_id: "about-me" });
    const suppressed = createSuppressedPolicy({ initial: ["Bluebird"] });
    const filteredPage = await readCorePage(api, suppressed, bank, page.id);
    expect(filteredPage).not.toBeNull();
    expect(filteredPage!.filtered).toBe(true);
    expect(JSON.stringify(filteredPage)).not.toContain("Bluebird");
    expect(filteredPage!.body).toContain("[已遗忘]");
    const document = await readUserDocument(api, suppressed, "user-owner", "about-me");
    expect(document?.filtered).toBe(true);
    expect(JSON.stringify(document)).not.toContain("Bluebird");
    expect(await readCorePage(api, suppressed, bank, "missing-page")).toBeNull();
    expect(await readUserDocument(api, suppressed, "user-owner", "missing-doc")).toBeNull();
  });
});
