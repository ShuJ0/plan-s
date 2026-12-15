import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHindsightClient } from "./http-client.ts";
import { chatDocumentId, createMemoryLedger, retainChatTurn } from "./chat.ts";
import { createSuppressedPolicy } from "./suppressed.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

describe("chat documents", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  const client = () => createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });

  it("uses deterministic per-message ids and strict chat tags/metadata", () => {
    expect(chatDocumentId("t1", "m1")).toBe("chat:t1:m1");
    expect(chatDocumentId("t1", "m1")).toBe(chatDocumentId("t1", "m1"));
    expect(chatDocumentId("t1", "m2")).not.toBe(chatDocumentId("t1", "m1"));
    expect(() => chatDocumentId("t1", "")).toThrow();
    expect(() => chatDocumentId("t 1", "m1")).toThrow();
  });

  it("retains one document per message with deterministic id and never a whole-thread document", async () => {
    const ledger = createMemoryLedger();
    const logs: string[] = [];
    const result = await retainChatTurn(
      { client: client(), bankFor: () => "mem-bot-chat", ledger, log: (line) => logs.push(line) },
      {
        botId: "bot-chat",
        threadId: "t1",
        turnId: "turn-7",
        messages: [
          { messageId: "m1", role: "user", content: "We chose the pricing audit on Monday", at: "2026-12-15T09:00:00.000Z" },
          { messageId: "m2", role: "assistant", content: "I will prepare the pricing audit checklist", at: "2026-12-15T09:00:05.000Z" },
        ],
      },
    );
    expect(result.retained).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.documentIds).toEqual(["chat:t1:m1", "chat:t1:m2"]);
    const retainRequests = fake.requestsMatching("POST", "/banks/mem-bot-chat/memories");
    expect(retainRequests.length).toBe(1);
    const items = (retainRequests[0]!.body as { items: Array<Record<string, unknown>> }).items;
    expect(items.length).toBe(2);
    for (const item of items) {
      expect(String(item.document_id)).toMatch(/^chat:t1:m\d$/);
      expect(item.tags).toEqual(["scope:chat", "chat:t1"]);
      expect(item.observation_scopes).toEqual([["scope:chat", "chat:*"]]);
      expect(item.metadata).toMatchObject({ botId: "bot-chat", threadId: "t1", turnId: "turn-7" });
      expect(item).not.toHaveProperty("old_text");
    }
    expect(items[0]!.document_id).toBe("chat:t1:m1");
    expect(items[0]!.metadata).toMatchObject({ messageId: "m1", role: "user", at: "2026-12-15T09:00:00.000Z" });
    expect(items[1]!.document_id).toBe("chat:t1:m2");
    expect(fake.documents("mem-bot-chat").map((doc) => doc.id).sort()).toEqual(["chat:t1:m1", "chat:t1:m2"]);
    expect(fake.requests.some((request) => request.path.includes("reprocess"))).toBe(false);
    expect(logs.join("\n")).not.toContain("pricing audit");
  });

  it("skips redelivered messages, including after a ledger restart, without any retain call", async () => {
    const ledger = createMemoryLedger();
    const deps = { client: client(), bankFor: () => "mem-bot-chat", ledger };
    const turn = {
      botId: "bot-chat",
      threadId: "t1",
      messages: [{ messageId: "m1", role: "user", content: "Pricing audit note" }],
    };
    const first = await retainChatTurn(deps, turn);
    expect(first.retained).toBe(1);
    fake.resetRequests();
    const second = await retainChatTurn(deps, turn);
    expect(second.retained).toBe(0);
    expect(second.skipped).toBe(1);
    expect(fake.requests.length).toBe(0);
    expect(fake.memories("mem-bot-chat").length).toBe(1);

    const restored = createMemoryLedger(ledger.toJSON());
    const third = await retainChatTurn({ ...deps, ledger: restored }, turn);
    expect(third.retained).toBe(0);
    expect(third.skipped).toBe(1);
    expect(fake.requests.length).toBe(0);

    const duplicates = await retainChatTurn({ ...deps, ledger: createMemoryLedger() }, {
      botId: "bot-chat",
      threadId: "t1",
      messages: [
        { messageId: "m2", role: "user", content: "Duplicate in one batch" },
        { messageId: "m2", role: "user", content: "Duplicate in one batch" },
      ],
    });
    expect(duplicates.retained).toBe(1);
    expect(duplicates.skipped).toBe(1);
    expect(fake.memories("mem-bot-chat").filter((memory) => memory.document_id === "chat:t1:m2").length).toBe(1);
  });

  it("redacts secrets, blocks suppressed content, and makes no calls when memory is off", async () => {
    const suppressed = createSuppressedPolicy({ initial: ["Bluebird"] });
    const ledger = createMemoryLedger();
    const redacted = await retainChatTurn(
      { client: client(), bankFor: () => "mem-bot-chat", ledger, suppressed },
      {
        botId: "bot-chat",
        threadId: "t1",
        messages: [{ messageId: "m3", role: "user", content: "key sk-test-ABCDEFGHIJKLMNOPQRSTUV please" }],
      },
    );
    expect(redacted.retained).toBe(1);
    const stored = fake.memories("mem-bot-chat").find((memory) => memory.document_id === "chat:t1:m3")!;
    expect(stored.text).toContain("«redacted");
    expect(stored.text).not.toContain("sk-test-ABCDEFGHIJKLMNOPQRSTUV");

    fake.resetRequests();
    const blocked = await retainChatTurn(
      { client: client(), bankFor: () => "mem-bot-chat", ledger, suppressed },
      {
        botId: "bot-chat",
        threadId: "t1",
        messages: [{ messageId: "m4", role: "user", content: "Talk about Bluebird" }],
      },
    );
    expect(blocked.retained).toBe(0);
    expect(blocked.blocked).toEqual(["m4"]);
    expect(fake.requests.length).toBe(0);

    const off = await retainChatTurn(
      { client: client(), bankFor: () => null, ledger },
      { botId: "bot-chat", threadId: "t1", messages: [{ messageId: "m5", role: "user", content: "no memory" }] },
    );
    expect(off.disabled).toBe(true);
    expect(off.retained).toBe(0);
    expect(fake.requests.length).toBe(0);
  });
});
