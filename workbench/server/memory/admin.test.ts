import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMemoryRuntime } from "./runtime.ts";
import type { MemoryBankHost } from "./policy.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

function host(): MemoryBankHost {
  return { team: { id: "team-admin-test" }, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "p_admin", hasAboutMe: () => true };
}

describe("Hindsight memory admin operations", () => {
  let fake: FakeHindsight;
  let dataDir: string;
  let runtime: ReturnType<typeof createMemoryRuntime>;

  beforeEach(async () => {
    fake = await startFakeHindsight();
    dataDir = mkdtempSync(join(tmpdir(), "memory-admin-"));
    runtime = createMemoryRuntime({
      dataDir,
      host: host(),
      bots: () => [{ id: "scout", memoryEnabled: true }],
      hindsight: { baseUrl: fake.baseUrl, token: fake.token, requestTimeoutMs: 3_000 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
    });
  });

  afterEach(async () => {
    await fake.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const admin = () => runtime.admin!;

  it("lists facts and documents with search and state filters, counts them, and reads the Core Page", async () => {
    const bank = "mem-scout";
    fake.seedMemory(bank, { id: "m-valid", text: "Synthetic 阿澈 likes lime tea", tags: ["scope:bot"], document_id: "notes" });
    fake.seedMemory(bank, { id: "m-old", text: "Synthetic old tea note", tags: ["scope:bot"], document_id: "old", state: "invalidated" });
    fake.seedPage(bank, { name: "Core memory", tags: ["scope:bot"], body: "- lime tea" });

    expect(await admin().counts(bank)).toEqual({ memories: 2, invalidated: 1, documents: 2 });
    expect((await admin().listItems(bank, { q: "lime" })).items.map((item) => item.id)).toEqual(["m-valid"]);
    expect((await admin().listItems(bank, { state: "invalidated" })).items.map((item) => item.id)).toEqual(["m-old"]);
    expect((await admin().listDocuments(bank, { q: "lime" })).items.map((doc) => doc.id)).toEqual(["notes"]);
    expect((await admin().corePage(bank))?.body).toBe("- lime tea");
    expect(await admin().health()).toEqual({ ok: true, status: "ok" });
  });

  it("reports an unreachable Hindsight helper as a clear unavailable health state", async () => {
    await fake.stop();
    const health = await admin().health();
    expect(health.ok).toBe(false);
    expect(health.error).toContain("Hindsight memory is unavailable");
  });

  it("invalidates, restores, edits and deletes facts through Hindsight with derived refresh", async () => {
    const bank = "mem-scout";
    fake.seedMemory(bank, { id: "m1", text: "Synthetic 阿澈 likes lime tea", tags: ["scope:bot"], document_id: "notes" });
    fake.seedPage(bank, { name: "Core memory", tags: ["scope:bot"], body: "- lime tea" });

    const invalidated = await admin().updateItemState(bank, "m1", "invalidated");
    expect(invalidated.state).toBe("invalidated");
    expect(fake.memory(bank, "m1")?.state).toBe("invalidated");
    expect(fake.requestsMatching("POST", `/mem-${"scout"}/consolidate`).length).toBeGreaterThan(0);
    expect(fake.requestsMatching("POST", "/mental-models/").length).toBeGreaterThan(0);

    const restored = await admin().updateItemState(bank, "m1", "valid");
    expect(restored.state).toBe("valid");
    expect(fake.memory(bank, "m1")?.state).toBe("valid");

    const edited = await admin().editItem(bank, "m1", "Synthetic 阿澈 likes black tea");
    expect(edited.text).toBe("Synthetic 阿澈 likes black tea");
    expect(edited.documentId).toMatch(/^edit:m1:/);
    expect(fake.memory(bank, "m1")?.state).toBe("invalidated");
    expect(fake.memories(bank).some((memory) => memory.text === "Synthetic 阿澈 likes black tea" && memory.state === "valid")).toBe(true);

    runtime.suppressed.add("禁止词");
    await expect(admin().editItem(bank, "m1", "含有禁止词的新事实")).rejects.toThrow(/forget policy/);

    const m2 = fake.seedMemory(bank, { id: "m2", text: "Synthetic temporary fact", tags: ["scope:bot"], document_id: "temp" });
    expect(await admin().deleteItem(bank, m2.id)).toEqual({ deleted: true });
    expect(fake.memory(bank, m2.id)?.state).toBe("invalidated");
  });

  it("creates, edits and deletes documents without reviving legacy files", async () => {
    const bank = "mem-scout";
    const created = await admin().createDocument(bank, "grok-handover", "Synthetic handover note");
    expect(created.id).toBe("grok-handover");
    expect(fake.documents(bank).find((doc) => doc.id === "grok-handover")?.original_text).toBe("Synthetic handover note");

    const edited = await admin().editDocument(bank, "grok-handover", "Synthetic handover note v2");
    expect(edited.text).toBe("Synthetic handover note v2");
    expect(fake.documents(bank).find((doc) => doc.id === "grok-handover")?.original_text).toBe("Synthetic handover note v2");

    const retained = fake.requestsMatching("POST", "/memories").find((request) => (request.body as { items?: Array<{ document_id?: string }> }).items?.some((item) => item.document_id === "grok-handover"));
    const retainedItems = (retained?.body as { items?: Array<{ update_mode?: string; tags: string[] }> } | undefined)?.items ?? [];
    expect(retainedItems[0]).toMatchObject({ update_mode: "replace", tags: ["scope:bot"] });

    expect(await admin().deleteDocument(bank, "grok-handover")).toEqual({ deleted: true });
    expect(fake.documents(bank).some((doc) => doc.id === "grok-handover")).toBe(false);
  });

  it("creates and refreshes the Core Page, and exports/imports archives", async () => {
    const bank = "mem-scout";
    fake.seedMemory(bank, { id: "m1", text: "Synthetic lime tea fact", tags: ["scope:bot"], document_id: "notes" });
    const created = await admin().refreshCorePage(bank);
    expect(created?.body).toContain("Synthetic lime tea fact");
    expect(fake.pages(bank)).toHaveLength(1);

    const archive = await admin().exportBank(bank);
    expect(new TextDecoder().decode(archive)).toContain("PK-fake-hindsight-export");
    expect(fake.requestsMatching("POST", "/transfer/export").length).toBe(1);

    const imported = await admin().importBank(bank, archive, "skip");
    expect(imported).toEqual({ operationId: `import-${bank}`, status: "completed" });
    expect(fake.requestsMatching("POST", "/transfer/import").length).toBe(1);
  });

  it("reads and writes About me through the user bank cache and clears it when empty", async () => {
    await runtime.writeUserDocument("user-owner", "about-me", "Synthetic About me text");
    expect(runtime.cachedUserText("user-owner", "about-me")).toBe("Synthetic About me text");
    expect(await runtime.readUserText("user-owner", "about-me")).toBe("Synthetic About me text");
    expect(fake.documents("user-owner").some((doc) => doc.id === "about-me")).toBe(true);

    await runtime.writeUserDocument("user-owner", "about-me", "");
    expect(runtime.cachedUserText("user-owner", "about-me")).toBe("");
    expect(fake.documents("user-owner").some((doc) => doc.id === "about-me")).toBe(false);
  });
});
