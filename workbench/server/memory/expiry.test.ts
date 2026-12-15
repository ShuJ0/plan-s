import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHindsightClient } from "./http-client.ts";
import { createExpiryService, ExpiryIndex, expiryMetadata, isExpired, parseExpiresAt } from "./expiry.ts";
import { memoryTagGroups, type MemoryBankHost } from "./policy.ts";
import { createSuppressedPolicy } from "./suppressed.ts";
import { createMemoryTools, type MemoryToolContext } from "./tools.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

function personalHost(): MemoryBankHost {
  return { team: null, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => null };
}

function ctx(botId: string, threadId: string): MemoryToolContext {
  return {
    botId,
    threadId,
    now: "2026-12-15T12:00:00.000Z",
    today: "2026-12-15",
    host: personalHost(),
    chatThreadIds: [threadId],
  };
}

describe("expires_at parsing and index", () => {
  it("accepts real calendar dates and keeps invalid text with a warning", () => {
    expect(parseExpiresAt("2026-12-15")).toEqual({ valid: true, raw: "2026-12-15", date: "2026-12-15" });
    expect(parseExpiresAt("2028-02-29").valid).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-2-3", "tomorrow", "", "2027-02-29"]) {
      const parsed = parseExpiresAt(bad);
      expect(parsed.valid).toBe(false);
      expect(parsed.raw).toBe(bad.trim());
      expect(parsed.warning).toBeTruthy();
    }
  });

  it("is visible on the expiry date and expired from the next day", () => {
    expect(isExpired("2026-12-15", "2026-12-15")).toBe(false);
    expect(isExpired("2026-12-15", "2026-12-14")).toBe(false);
    expect(isExpired("2026-12-15", "2026-12-16")).toBe(true);
    expect(isExpired("not-a-date", "2026-12-16")).toBe(false);
    expect(isExpired(undefined, "2026-12-16")).toBe(false);
  });

  it("keeps the raw value in metadata and indexes only the three allowed columns", () => {
    expect(expiryMetadata(undefined)).toEqual({});
    expect(expiryMetadata("2026-12-15")).toEqual({ expires_at: "2026-12-15" });
    expect(expiryMetadata("2026-02-30")).toEqual({ expires_at: "2026-02-30" });
    const index = new ExpiryIndex();
    index.record({ bank: "mem-bot", document_id: "bot:abc", expires_at: "2026-12-15" });
    index.record({ bank: "mem-bot", document_id: "bad", expires_at: "2026-02-30" });
    const entries = index.entries();
    expect(entries).toEqual([{ bank: "mem-bot", document_id: "bot:abc", expires_at: "2026-12-15" }]);
    for (const entry of entries) expect(Object.keys(entry).sort()).toEqual(["bank", "document_id", "expires_at"]);
    expect(JSON.stringify(entries)).not.toContain("content");
    expect(ExpiryIndex.fromJSON(index.toJSON()).entries()).toEqual(entries);
  });
});

describe("expiry sweep and restore", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  it("remember keeps invalid dates with a warning and retains the fact", async () => {
    const index = new ExpiryIndex();
    const tools = createMemoryTools({ client: createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token }), suppressed: createSuppressedPolicy(), expiryIndex: index });
    const bad = await tools.remember({ content: "Temporary note with typo date", expires_at: "2026-02-30" }, ctx("bot-bad", "t1"));
    expect(bad.ok).toBe(true);
    expect(bad.warning).toBeTruthy();
    expect(bad.expiresAt).toEqual({ raw: "2026-02-30", valid: false, warning: bad.warning });
    const stored = fake.memories("mem-bot-bad")[0]!;
    expect(stored.metadata.expires_at).toBe("2026-02-30");
    expect(stored.state).toBe("valid");

    const good = await tools.remember({ content: "Temporary password rotation note", expires_at: "2026-12-15" }, ctx("bot-good", "t1"));
    expect(good.ok).toBe(true);
    expect(good.expiresAt).toEqual({ raw: "2026-12-15", valid: true, date: "2026-12-15" });
    expect(fake.memories("mem-bot-good")[0]!.metadata.expires_at).toBe("2026-12-15");
    expect(index.entries()).toEqual([{ bank: "mem-bot-good", document_id: good.documentId, expires_at: "2026-12-15" }]);
    for (const entry of index.entries()) expect(Object.keys(entry).sort()).toEqual(["bank", "document_id", "expires_at"]);
  });

  it("keeps the expiry day visible, invalidates next day with derived cleanup/page refresh, and restores", async () => {
    const bank = "mem-bot-expiry";
    const api = createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
    const expired = fake.seedMemory(bank, {
      id: "fact-expired",
      text: "Parking pass expires today",
      tags: ["scope:bot"],
      metadata: { expires_at: "2026-12-15" },
    });
    const future = fake.seedMemory(bank, {
      id: "fact-future",
      text: "Parking pass for next week",
      tags: ["scope:bot"],
      metadata: { expires_at: "2026-12-20" },
    });
    const invalid = fake.seedMemory(bank, {
      id: "fact-invalid",
      text: "Parking pass with broken date",
      tags: ["scope:bot"],
      metadata: { expires_at: "2026-02-30" },
    });
    fake.seedMemory(bank, {
      id: "obs-expired",
      text: "Observation derived from parking pass",
      type: "observation",
      tags: ["scope:bot"],
      source_memory_ids: [expired.id],
      document_id: expired.document_id,
    });
    const page = fake.seedPage(bank, {
      name: "Core memory",
      tags: ["scope:bot"],
      body: `${expired.text}\n${future.text}\n${invalid.text}`,
    });
    const index = new ExpiryIndex();
    const warnings: unknown[] = [];
    const logs: string[] = [];
    const service = createExpiryService({ client: api, index, onWarning: (warning) => warnings.push(warning), log: (line) => logs.push(line) });

    fake.resetRequests();
    const sameDay = await service.sweep("2026-12-15", [bank]);
    expect(sameDay.invalidated).toEqual([]);
    expect(sameDay.warnings.map((warning) => warning.memoryId)).toEqual([invalid.id]);
    expect(warnings.length).toBe(1);
    expect(fake.memory(bank, expired.id)!.state).toBe("valid");
    const sameDayRecall = await api.recall(bank, { query: "Parking pass expires today", tag_groups: memoryTagGroups({ threadId: "t1", chatThreadIds: ["t1"] }) });
    expect(sameDayRecall.results.some((result) => result.id === expired.id)).toBe(true);
    expect(fake.requests.filter((request) => request.method === "PATCH")).toEqual([]);
    expect(fake.requests.some((request) => request.method === "DELETE")).toBe(false);
    expect(fake.requests.some((request) => request.path.endsWith("/consolidate"))).toBe(false);
    expect(index.entries()).toEqual([
      { bank, document_id: expired.document_id, expires_at: "2026-12-15" },
      { bank, document_id: future.document_id, expires_at: "2026-12-20" },
    ]);

    fake.resetRequests();
    const next = await service.sweep("2026-12-16", [bank]);
    expect(next.invalidated.map((entry) => entry.memoryId)).toEqual([expired.id]);
    expect(next.warnings.map((warning) => warning.memoryId)).toEqual([invalid.id]);
    expect(next.refreshedBanks).toEqual([bank]);
    expect(fake.memory(bank, expired.id)!.state).toBe("invalidated");
    expect(fake.memory(bank, expired.id)!.invalidation_reason).toBe("expires_at");
    expect(fake.memory(bank, future.id)!.state).toBe("valid");
    expect(fake.memory(bank, invalid.id)!.state).toBe("valid");
    expect(fake.memory(bank, invalid.id)!.metadata.expires_at).toBe("2026-02-30");
    expect(fake.memory(bank, "obs-expired")).toBeUndefined();
    expect(fake.pages(bank)[0]!.body).not.toContain(expired.text);
    expect(fake.pages(bank)[0]!.body).toContain(future.text);
    const patch = fake.requestsMatching("PATCH", `/memories/${expired.id}`)[0]!;
    expect(patch.body).toEqual({ state: "invalidated", reason: "expires_at" });
    expect(fake.requestsMatching("DELETE", `/memories/${expired.id}/observations`).length).toBe(1);
    expect(fake.requestsMatching("POST", `/banks/${bank}/consolidate`).length).toBe(1);
    expect(fake.requestsMatching("POST", `/mental-models/${page.mental_model_id}/refresh`)[0]!.body).toEqual({ mode: "full" });
    expect(fake.requestsMatching("PATCH", `/memories/${invalid.id}`).length).toBe(0);

    const expiredRecall = await api.recall(bank, { query: "Parking pass expires today", tag_groups: memoryTagGroups({ threadId: "t1", chatThreadIds: ["t1"] }) });
    expect(expiredRecall.results.some((result) => result.id === expired.id)).toBe(false);

    fake.resetRequests();
    const restored = await service.restore(bank, expired.id);
    expect(restored.restored).toBe(true);
    expect(fake.memory(bank, expired.id)!.state).toBe("valid");
    expect(fake.requestsMatching("PATCH", `/memories/${expired.id}`)[0]!.body).toEqual({ state: "valid" });
    expect(fake.requestsMatching("DELETE", `/memories/${expired.id}/observations`).length).toBe(1);
    expect(fake.requestsMatching("POST", `/banks/${bank}/consolidate`).length).toBe(1);
    expect(fake.requestsMatching("POST", `/mental-models/${page.mental_model_id}/refresh`).length).toBe(1);
    const recalled = await api.recall(bank, { query: "Parking pass expires today", tag_groups: memoryTagGroups({ threadId: "t1", chatThreadIds: ["t1"] }) });
    expect(recalled.results.some((result) => result.id === expired.id)).toBe(true);
    expect(logs.join("\n")).not.toContain("Parking pass");
  });
});
