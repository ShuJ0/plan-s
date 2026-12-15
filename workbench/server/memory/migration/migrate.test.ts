import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMigrationFixture, FIXTURE_ABOUT_ME, FIXTURE_MTIME, FIXTURE_PERSON, FIXTURE_SECRET_SENTINEL } from "../../testing/memory-migration-fixture.ts";
import { buildMigration, digestDataDir, dryRunMigration, verifyArchiveAgainstManifest, type ManifestBank, type ManifestDocument } from "./plan.ts";
import { buildTransferArchive, createZip, decodeTransferArchive, readZip, validateTransferArchive, validateTransferDocument, validateTransferManifest, type TransferDocument, type TransferFact } from "./transfer.ts";
import { sha256Bytes, sha256Text } from "./legacy.ts";

const GENERATED_AT = "2026-12-16T00:00:00.000Z";

function bankOf(manifest: ReturnType<typeof buildMigration>["manifest"], bank: string): ManifestBank {
  const found = manifest.banks.find((entry) => entry.bank === bank);
  if (!found) throw new Error(`bank not found: ${bank}`);
  return found;
}

function docOf(bank: ManifestBank, id: string): ManifestDocument {
  const found = bank.documents.find((entry) => entry.id === id);
  if (!found) throw new Error(`document not found: ${id}`);
  return found;
}

function validDocument(): TransferDocument {
  return {
    id: "doc-1",
    original_text: "合成测试 #231 原始文本",
    retain_params: null,
    tags: ["scope:bot"],
    created_at: GENERATED_AT,
    chunks: [{ chunk_index: 0, chunk_text: "合成测试 #231 事实" }],
    facts: [{
      text: "合成测试 #231 事实",
      fact_type: "world",
      mentioned_at: GENERATED_AT,
      occurred_start: GENERATED_AT,
      occurred_end: GENERATED_AT,
      metadata: { legacy: "memory-md", source: "MEMORY.md" },
      tags: ["scope:bot"],
      observation_scopes: [["scope:bot"]],
      chunk_index: 0,
    }],
  };
}

describe("file-memory migration plan and archive", () => {
  let root: string;
  let dataDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "omb-231-test-"));
    dataDir = join(root, "data");
    createMigrationFixture(dataDir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("maps every legacy layer into per-bank schema_version 1 archives and per-fact manifest expectations", () => {
    const built = buildMigration({ dataDir, label: "fixture-231", generatedAt: GENERATED_AT });
    const { manifest, plan, suppressedJson } = built;
    expect(manifest.version).toBe(1);
    expect(manifest.summary).toMatchObject({
      banks: 4,
      documents: 9,
      facts: 13,
      memoryMdLines: 8,
      topics: 1,
      logs: 1,
      threadNotes: 1,
      archiveDocs: 1,
      aboutMe: 2,
      learned: 1,
      removed: 1,
      forgotten: 1,
      excludedFiles: 5,
      skippedFiles: 1,
    });
    expect(manifest.suppressed.count).toBe(1);
    expect(suppressedJson).toEqual({ version: 1, terms: ["合成遗忘词"] });
    expect(manifest.bots.find((bot) => bot.botId === "scout")?.layers).toEqual(["mem-scout", "mem-scout--room-r1"]);
    expect(manifest.bots.find((bot) => bot.botId === "seed-bot")?.counts.documents).toBe(0);
    expect(plan.skipped).toEqual([expect.objectContaining({ path: "workspaces/seed-bot/MEMORY.md", kind: "memory-md-seed" })]);
    expect(plan.excluded.map((entry) => entry.kind).sort()).toEqual(["journal", "memory-unsupported", "messages-db", "upkeep", "upkeep"]);
    expect(plan.excluded.every((entry) => entry.sha256.length === 64 && entry.bytes > 0)).toBe(true);

    const scout = bankOf(manifest, "mem-scout");
    expect(scout.layer).toBe("bot");
    expect(scout.counts).toMatchObject({ memoryMdLines: 7, topics: 1, logs: 1, threadNotes: 1, archive: 1, documents: 5, facts: 9 });
    const memoryMd = docOf(scout, "memory-md");
    expect(memoryMd.sourcePath).toBe("workspaces/scout/MEMORY.md");
    expect(memoryMd.originalTextSha256).toBe(sha256Text(readFileSync(join(dataDir, "workspaces/scout/MEMORY.md"), "utf8")));
    expect(memoryMd.facts).toHaveLength(3);
    expect(memoryMd.facts[0]).toMatchObject({
      fact_type: "world",
      tags: ["scope:bot"],
      observation_scopes: [["scope:bot"]],
      metadata: { legacy: "memory-md", source: "MEMORY.md", line: "3", expires_at: "2026-12-20" },
      mentioned_at: "2026-12-10T00:00:00.000Z",
      occurred_start: "2026-12-10T00:00:00.000Z",
      occurred_end: "2026-12-10T00:00:00.000Z",
    });
    expect(memoryMd.facts[1]).toMatchObject({
      metadata: { legacy: "memory-md", source: "MEMORY.md", line: "6" },
      mentioned_at: "2026-12-11T00:00:00.000Z",
    });
    expect(memoryMd.facts[2]).toMatchObject({
      metadata: { legacy: "memory-md", source: "MEMORY.md", line: "7", undated: "true" },
      mentioned_at: new Date(FIXTURE_MTIME).toISOString(),
    });
    const archiveDoc = built.archives.get("mem-scout")!.documents.find((doc) => doc.id === "memory-md")!;
    expect(archiveDoc.facts[0]!.text).toContain("主事实：偏好乌龙茶");
    expect(archiveDoc.facts[0]!.text).toContain("续行");
    expect(archiveDoc.facts.some((fact) => fact.text.includes("已取代的旧事实"))).toBe(false);

    const topic = docOf(scout, "topic:travel.md");
    expect(topic.documentTags).toEqual(["scope:bot"]);
    expect(topic.chunkCount).toBe(2);
    expect(topic.facts).toHaveLength(2);
    expect(topic.facts[0]!.metadata).toMatchObject({
      legacy: "topic",
      source: "memory/travel.md",
      topic: "travel.md",
      title: "合成主题",
      description: "合成测试主题描述",
      aliases: JSON.stringify(["合成别名", "tea"]),
    });
    expect(topic.facts[0]!.mentioned_at).toBe("2026-12-12T00:00:00.000Z");
    expect(topic.facts[1]!.mentioned_at).toBe(new Date(FIXTURE_MTIME).toISOString());
    expect(topic.facts[1]!.metadata.aliases).toBe(JSON.stringify(["合成别名", "tea"]));

    const archive = docOf(scout, "archive");
    expect(archive.facts[0]).toMatchObject({
      tags: ["scope:bot"],
      observation_scopes: [["scope:bot"]],
      metadata: { origin: "archive", legacy: "archive", source: "memory/archive.md", line: "1" },
      mentioned_at: "2026-11-01T00:00:00.000Z",
    });

    const log = docOf(scout, "log:2026-12-13");
    expect(log.facts).toHaveLength(2);
    expect(log.facts[0]).toMatchObject({
      fact_type: "experience",
      tags: ["scope:log", "day:2026-12-13"],
      observation_scopes: [["scope:log", "day:*"]],
      metadata: { legacy: "memory-log", source: "memory/log/2026-12-13.md", day: "2026-12-13", time: "09:30" },
      mentioned_at: "2026-12-13T09:30:00.000Z",
    });
    expect(log.facts[1]!.mentioned_at).toBe("2026-12-13T10:15:00.000Z");
    expect(log.documentTags).toEqual(["scope:log", "day:2026-12-13"]);

    const thread = docOf(scout, "thread:t-1");
    expect(thread.facts[0]).toMatchObject({
      tags: ["scope:thread", "tnote:t-1"],
      observation_scopes: [["scope:thread", "tnote:*"]],
      metadata: { legacy: "thread-notes", source: "memory/threads/t-1.md", threadId: "t-1", line: "1" },
      mentioned_at: "2026-12-12T00:00:00.000Z",
    });

    const room = bankOf(manifest, "mem-scout--room-r1");
    expect(room.layer).toBe("room");
    expect(room.documents.map((document) => document.id)).toEqual(["memory-md"]);
    expect(room.documents[0]!.facts[0]!.tags).toEqual(["scope:bot"]);

    const owner = bankOf(manifest, "user-owner");
    expect(docOf(owner, "about-me").facts).toHaveLength(1);
    expect(docOf(owner, "about-me").facts[0]).toMatchObject({
      tags: ["scope:user"],
      observation_scopes: [["scope:user"]],
      metadata: { legacy: "about-me", source: "config.profile.aboutMe", line: "1" },
      mentioned_at: "2026-12-01T00:00:00.000Z",
    });
    const learned = docOf(owner, "learned:learn-1");
    expect(learned.facts[0]).toMatchObject({
      tags: ["scope:user", "kind:learned"],
      observation_scopes: [["scope:user"]],
      metadata: { legacy: "profile-learned", learned_id: "learn-1", bot_id: "scout", bot_name: "Scout", learned_at: new Date(1765500000000).toISOString() },
      mentioned_at: new Date(1765500000000).toISOString(),
    });
    const ownerArchive = built.archives.get("user-owner")!;
    expect(ownerArchive.documents.find((document) => document.id === "about-me")!.original_text).toBe(FIXTURE_ABOUT_ME);
    const person = bankOf(manifest, `user-${FIXTURE_PERSON}`);
    expect(docOf(person, "about-me").facts[0]!.metadata).toMatchObject({ legacy: "about-me", source: `people/${FIXTURE_PERSON}/about.json` });

    for (const [bankId, archive] of built.archives) {
      const parsed = decodeTransferArchive(archive.bytes);
      expect(parsed.manifest).toMatchObject({ schema_version: 1, archive_type: "documents", source_bank_id: bankId });
      const entries = readZip(archive.bytes);
      expect([...entries.keys()][0]).toBe("manifest.json");
      for (const [name, data] of entries) {
        if (name === "manifest.json") continue;
        const raw = JSON.parse(Buffer.from(data).toString("utf8")) as Record<string, unknown>;
        expect(Object.keys(raw).sort()).toEqual(["chunks", "created_at", "facts", "id", "original_text", "retain_params", "tags"]);
        expect("metadata" in raw).toBe(false);
        for (const fact of raw.facts as Array<Record<string, unknown>>) {
          expect(typeof fact.text).toBe("string");
          expect(typeof fact.fact_type).toBe("string");
          expect("metadata" in fact).toBe(true);
        }
      }
      const texts = [...entries.values()].map((data) => Buffer.from(data).toString("utf8")).join("\n");
      expect(texts).not.toContain("已移除项");
      expect(texts).not.toContain("合成遗忘词");
      expect(texts).not.toContain(FIXTURE_SECRET_SENTINEL);
      expect(texts).not.toContain("旧对话");
      expect(verifyArchiveAgainstManifest(bankOf(manifest, bankId), archive.bytes)).toEqual([]);
    }
    const manifestText = JSON.stringify(manifest);
    expect(manifestText).not.toContain("主事实：偏好乌龙茶");
    expect(manifestText).not.toContain("旧对话");
    expect(manifestText).not.toContain("合成遗忘词");
    expect(manifestText).not.toContain(FIXTURE_SECRET_SENTINEL);
    expect(docOf(scout, "memory-md").facts[0]!.textSha256).not.toBe(docOf(scout, "memory-md").facts[1]!.textSha256);
  });

  it("dry-run writes deterministic archive/manifest outside the data folder without modifying source files", () => {
    const before = digestDataDir(dataDir);
    const out1 = join(root, "out1");
    const out2 = join(root, "out2");
    const first = dryRunMigration({ dataDir, outDir: out1, label: "fixture-231", generatedAt: GENERATED_AT });
    const after = digestDataDir(dataDir);
    expect(after.treeHash).toBe(before.treeHash);
    expect(after.files).toEqual(before.files);
    expect(first.report.sourceUnchanged).toBe(true);
    expect((first.report.selfCheck as { ok: boolean }).ok).toBe(true);
    expect(first.report.summary).toMatchObject({ banks: 4, documents: 9, facts: 13 });
    expect(first.report.dryRunTotalMs).toBeGreaterThanOrEqual(0);
    for (const bank of first.migration.manifest.banks) {
      expect(readFileSync(join(out1, bank.archive.file)).length).toBe(bank.archive.bytes);
      expect(sha256Bytes(readFileSync(join(out1, bank.archive.file)))).toBe(bank.archive.sha256);
    }
    const second = dryRunMigration({ dataDir, outDir: out2, label: "fixture-231", generatedAt: GENERATED_AT });
    expect(readFileSync(join(out2, "manifest.json"))).toEqual(readFileSync(join(out1, "manifest.json")));
    for (const bank of first.migration.manifest.banks) {
      expect(readFileSync(join(out2, bank.archive.file))).toEqual(readFileSync(join(out1, bank.archive.file)));
    }
    expect(second.migration.manifest).toEqual(first.migration.manifest);
    expect(() => dryRunMigration({ dataDir, outDir: join(dataDir, "out"), generatedAt: GENERATED_AT })).toThrow(/outside the data directory/);
    expect(() => dryRunMigration({ dataDir, outDir: dataDir, generatedAt: GENERATED_AT })).toThrow(/outside the data directory/);
  });

  it("rejects document-level metadata, malformed facts, invalid scopes and inconsistent manifests", () => {
    const base = validDocument();
    expect(validateTransferDocument(base).id).toBe("doc-1");
    expect(() => validateTransferDocument({ ...base, metadata: { title: "illegal" } })).toThrow(/unsupported field "metadata"/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, fact_type: undefined }] })).toThrow(/fact_type/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, text: "  " }] })).toThrow(/text is required/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, metadata: { count: 1 } }] })).toThrow(/must be a string/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, tags: ["scope:shared"] }] })).toThrow(/invalid scope/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, tags: [] }] })).toThrow(/must not be empty/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, observation_scopes: [["shared"]] }] })).toThrow(/invalid scope/);
    expect(() => validateTransferDocument({ ...base, facts: [{ ...base.facts[0]!, chunk_index: 5 }] })).toThrow(/chunk_index/);
    expect(() => validateTransferDocument({ ...base, chunks: [] })).toThrow(/chunk_index/);
    expect(validateTransferManifest({ schema_version: 1, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 1, fact_count: 1, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "documents" }).schema_version).toBe(1);
    expect(() => validateTransferManifest({ schema_version: 2, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 1, fact_count: 1, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "documents" })).toThrow(/schema_version/);
    expect(() => validateTransferManifest({ schema_version: 1, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 1, fact_count: 1, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "bank" })).toThrow(/archive_type/);
    expect(() => validateTransferArchive({ schema_version: 1, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 2, fact_count: 1, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "documents" }, [base])).toThrow(/document_count/);
    expect(() => validateTransferArchive({ schema_version: 1, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 1, fact_count: 2, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "documents" }, [base])).toThrow(/fact_count/);
    expect(() => validateTransferArchive({ schema_version: 1, source_bank_id: "mem-x", exported_at: GENERATED_AT, document_count: 2, fact_count: 2, observation_count: 0, mental_model_count: 0, knowledge_page_count: 0, archive_type: "documents" }, [base, base])).toThrow(/duplicate document id/);
    const logFact: TransferFact = { ...base.facts[0]!, tags: ["scope:log", "day:2026-12-15"], observation_scopes: [["scope:log", "day:*"]] };
    expect(validateTransferDocument({ ...base, facts: [logFact] }).facts[0]!.observation_scopes).toEqual([["scope:log", "day:*"]]);
    const built = buildTransferArchive({ bank: "mem-x", exportedAt: GENERATED_AT, documents: [base] });
    expect(() => createZip([{ name: "manifest.json", data: new Uint8Array() }, { name: "manifest.json", data: new Uint8Array() }])).toThrow(/duplicate zip entry/);
    expect(() => createZip([{ name: "../escape.json", data: new Uint8Array() }])).toThrow(/unsafe zip entry/);
    expect(() => decodeTransferArchive(createZip([{ name: "documents/000000.json", data: new TextEncoder().encode("{}") }]))).toThrow(/manifest.json is missing/);
    const withExtra = createZip([...readZip(built.bytes).entries()].map(([name, data]) => ({ name, data })).concat([{ name: "notes.txt", data: new TextEncoder().encode("x") }]));
    expect(() => decodeTransferArchive(withExtra)).toThrow(/unexpected entries/);
    const tampered = Buffer.from(built.bytes);
    tampered[40] = tampered[40]! ^ 0xff;
    expect(() => decodeTransferArchive(tampered)).toThrow();
  });

  it("reports per-fact differences when an expectation drifts from the packaged archive", () => {
    const built = buildMigration({ dataDir, label: "fixture-231", generatedAt: GENERATED_AT });
    const bank = structuredClone(bankOf(built.manifest, "mem-scout"));
    const doc = docOf(bank, "memory-md");
    doc.facts[0]!.tags = ["scope:log", "day:2026-12-10"];
    doc.facts[0]!.observation_scopes = [["scope:log", "day:*"]];
    doc.facts[0]!.metadata = { legacy: "other" };
    doc.facts[0]!.mentioned_at = "2026-01-01T00:00:00.000Z";
    doc.facts[0]!.occurred_start = "2026-01-01T00:00:00.000Z";
    doc.facts[0]!.occurred_end = "2026-01-01T00:00:00.000Z";
    doc.facts[0]!.fact_type = "experience";
    const differences = verifyArchiveAgainstManifest(bank, built.archives.get("mem-scout")!.bytes);
    const factDiff = differences.find((difference) => difference.documentId === "memory-md" && difference.factIndex === 0);
    expect(factDiff?.fields).toEqual(expect.arrayContaining(["fact_type", "tags", "observation_scopes", "metadata", "mentioned_at", "occurred_start", "occurred_end"]));
    expect(differences.some((difference) => difference.fields.includes("archive.sha256"))).toBe(false);
    doc.facts[0]!.textSha256 = "0".repeat(64);
    expect(verifyArchiveAgainstManifest(bank, built.archives.get("mem-scout")!.bytes).some((difference) => difference.fields.includes("text"))).toBe(true);
    expect(doc.facts.length).toBeGreaterThan(1);
  });
});
