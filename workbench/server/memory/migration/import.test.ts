import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMigrationFixture } from "../../testing/memory-migration-fixture.ts";
import { createHindsightClient, HindsightHttpError, type HindsightClient } from "../http-client.ts";
import type { DocumentResponse, HindsightOperation, ListDocumentsResponse, ListMemoriesResponse, MemoryUnit } from "../types.ts";
import { buildMigration } from "./plan.ts";
import { decodeTransferArchive, type TransferDocument } from "./transfer.ts";
import { importBank, pollOperation, verifyBank } from "./import.ts";
import { sha256Text } from "./legacy.ts";

interface StoredDocument {
  document: TransferDocument;
  memoryIds: string[];
}

interface StoredMemory {
  id: string;
  documentId: string;
  text: string;
  fact_type: string;
  tags: string[];
  observation_scopes: string[][];
  metadata: Record<string, string>;
  mentioned_at: string;
  occurred_start: string;
  occurred_end: string;
}

class FakeTransferClient {
  readonly banks = new Map<string, { documents: Map<string, StoredDocument>; memories: Map<string, StoredMemory> }>();
  readonly operations = new Map<string, HindsightOperation>();
  private sequence = 0;

  private bank(bankId: string) {
    let state = this.banks.get(bankId);
    if (!state) {
      state = { documents: new Map(), memories: new Map() };
      this.banks.set(bankId, state);
    }
    return state;
  }

  mutateMemory(bankId: string, memoryId: string, patch: Partial<StoredMemory>): void {
    const memory = this.bank(bankId).memories.get(memoryId);
    if (!memory) throw new Error("memory not found");
    Object.assign(memory, patch);
  }

  async importTransfer(bank: string, archive: Uint8Array): Promise<{ status: number; operationId: string }> {
    const parsed = decodeTransferArchive(archive);
    const state = this.bank(bank);
    const operationId = `op-${++this.sequence}`;
    let documentsImported = 0;
    let documentsSkipped = 0;
    let factsImported = 0;
    for (const document of parsed.documents) {
      if (state.documents.has(document.id)) {
        documentsSkipped += 1;
        continue;
      }
      const memoryIds: string[] = [];
      for (const fact of document.facts) {
        const id = `mem-${++this.sequence}`;
        memoryIds.push(id);
        state.memories.set(id, {
          id,
          documentId: document.id,
          text: fact.text,
          fact_type: fact.fact_type,
          tags: [...fact.tags],
          observation_scopes: fact.observation_scopes.map((group) => [...group]),
          metadata: { ...fact.metadata },
          mentioned_at: fact.mentioned_at,
          occurred_start: fact.occurred_start,
          occurred_end: fact.occurred_end,
        });
        factsImported += 1;
      }
      state.documents.set(document.id, { document, memoryIds });
      documentsImported += 1;
    }
    this.operations.set(`${bank}:${operationId}`, {
      id: operationId,
      operation_id: operationId,
      status: "completed",
      operation_type: "import_documents",
      error_message: null,
      result_metadata: {
        facts_imported: factsImported,
        documents_skipped: documentsSkipped,
        documents_imported: documentsImported,
        observations_skipped: 0,
        observations_imported: 0,
      },
    });
    return { status: 202, operationId };
  }

  async getOperation(bank: string, operationId: string): Promise<HindsightOperation> {
    const operation = this.operations.get(`${bank}:${operationId}`);
    if (!operation) throw new Error("operation not found");
    return operation;
  }

  async listDocuments(bank: string, query: { limit?: number; offset?: number } = {}): Promise<ListDocumentsResponse> {
    const state = this.bank(bank);
    const all = [...state.documents.values()];
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 100;
    return {
      items: all.slice(offset, offset + limit).map(({ document, memoryIds }) => ({
        id: document.id,
        bank_id: bank,
        created_at: document.created_at,
        updated_at: document.created_at,
        tags: [...document.tags],
        memory_unit_count: memoryIds.length,
      })),
      total: all.length,
      limit,
      offset,
    };
  }

  async getDocument(bank: string, documentId: string): Promise<DocumentResponse> {
    const stored = this.bank(bank).documents.get(documentId);
    if (!stored) throw new Error("document not found");
    return {
      id: stored.document.id,
      bank_id: bank,
      original_text: stored.document.original_text,
      content_hash: sha256Text(stored.document.original_text),
      created_at: stored.document.created_at,
      updated_at: stored.document.created_at,
      memory_unit_count: stored.memoryIds.length,
      tags: [...stored.document.tags],
      document_metadata: null,
    };
  }

  async listMemories(bank: string, query: { documentId?: string; limit?: number; offset?: number } = {}): Promise<ListMemoriesResponse> {
    const state = this.bank(bank);
    const all = [...state.memories.values()].filter((memory) => !query.documentId || memory.documentId === query.documentId);
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 100;
    return {
      items: all.slice(offset, offset + limit).map((memory) => ({
        id: memory.id,
        text: memory.text,
        fact_type: memory.fact_type,
        tags: [...memory.tags],
        metadata: { ...memory.metadata },
        mentioned_at: memory.mentioned_at,
        occurred_start: memory.occurred_start,
        occurred_end: memory.occurred_end,
        document_id: memory.documentId,
        state: "valid",
      })) as unknown as MemoryUnit[],
      total: all.length,
      limit,
      offset,
    };
  }

  async getMemory(bank: string, memoryId: string): Promise<MemoryUnit> {
    const memory = this.bank(bank).memories.get(memoryId);
    if (!memory) throw new Error("memory not found");
    return {
      id: memory.id,
      text: memory.text,
      type: memory.fact_type,
      state: "valid",
      tags: [...memory.tags],
      observation_scopes: memory.observation_scopes.map((group) => [...group]),
      metadata: { ...memory.metadata },
      document_id: memory.documentId,
      mentioned_at: memory.mentioned_at,
      occurred_start: memory.occurred_start,
      occurred_end: memory.occurred_end,
    };
  }
}

describe("Hindsight transfer import and per-fact verification", () => {
  let root: string;
  let dataDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "omb-231-import-"));
    dataDir = join(root, "data");
    createMigrationFixture(dataDir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("imports each bank, verifies every fact field, and reports a second merge import as idempotent", async () => {
    const built = buildMigration({ dataDir, label: "fixture-231", generatedAt: "2026-12-16T00:00:00.000Z" });
    const fake = new FakeTransferClient();
    for (const bank of built.manifest.banks) {
      const report = await importBank(fake as unknown as HindsightClient, bank, built.archives.get(bank.bank)!.bytes, { intervalMs: 5 });
      expect(report.first.status).toBe("completed");
      expect(report.first.countsMatch).toBe(true);
      expect(report.first.expected).toEqual({ documentsImported: bank.documents.length, factsImported: bank.documents.reduce((sum, document) => sum + document.facts.length, 0), documentsSkipped: 0 });
      expect(report.verification.ok).toBe(true);
      expect(report.verification.totalDifferences).toBe(0);
      expect(report.verification.checks.tags.mismatches).toBe(0);
      expect(report.verification.checks.observationScopes.mismatches).toBe(0);
      expect(report.verification.checks.metadata.mismatches).toBe(0);
      expect(report.verification.checks.dates.mismatches).toBe(0);
      expect(report.verification.checks.documentMetadataNull.mismatches).toBe(0);
      expect(report.second.countsMatch).toBe(true);
      expect(report.second.actual).toEqual({ documentsImported: 0, factsImported: 0, documentsSkipped: bank.documents.length });
      expect(report.verificationAfterReimport.ok).toBe(true);
      expect(report.verificationAfterReimport.actualFacts).toBe(report.verification.actualFacts);
      expect(report.idempotent).toBe(true);
    }
  });

  it("finds tags, scope, metadata, date, text and fact_type drift for a single fact", async () => {
    const built = buildMigration({ dataDir, label: "fixture-231", generatedAt: "2026-12-16T00:00:00.000Z" });
    const fake = new FakeTransferClient();
    const bank = built.manifest.banks.find((entry) => entry.bank === "mem-scout")!;
    await importBank(fake as unknown as HindsightClient, bank, built.archives.get(bank.bank)!.bytes, { intervalMs: 5, verifyIdempotency: false });
    const memoryId = [...fake.banks.get("mem-scout")!.memories.values()][0]!.id;
    fake.mutateMemory("mem-scout", memoryId, {
      tags: ["scope:log", "day:2026-12-15"],
      observation_scopes: [["scope:log", "day:*"]],
      metadata: { legacy: "wrong" },
      mentioned_at: "2026-01-01T00:00:00.000Z",
      fact_type: "experience",
    });
    const check = await verifyBank(fake as unknown as HindsightClient, bank);
    expect(check.ok).toBe(false);
    expect(check.checks.tags.mismatches).toBe(1);
    expect(check.checks.observationScopes.mismatches).toBe(1);
    expect(check.checks.metadata.mismatches).toBe(1);
    expect(check.checks.dates.mismatches).toBe(1);
    expect(check.checks.factType.mismatches).toBe(1);
    const diff = check.differences.find((entry) => entry.factIndex === 0);
    expect(diff?.fields).toEqual(expect.arrayContaining(["fact_type", "tags", "observation_scopes", "metadata", "dates"]));
  });

  it("polls operations to a terminal status and rejects failed operations", async () => {
    const client = {
      async getOperation() {
        return { status: "failed", error_message: "boom" } satisfies HindsightOperation;
      },
    };
    await expect(pollOperation(client, "mem-x", "op-1", { timeoutMs: 200, intervalMs: 5 })).rejects.toThrow(/ended with status failed: boom/);
    const pending = { calls: 0, async getOperation() { this.calls += 1; return { status: this.calls < 2 ? "pending" : "completed", operation_id: "op-2" } satisfies HindsightOperation; } };
    const polled = await pollOperation(pending, "mem-x", "op-2", { timeoutMs: 500, intervalMs: 5 });
    expect(polled.status).toBe("completed");
    expect(polled.polls).toBe(2);
  });

  it("sends the transfer archive as multipart to mode=merge with document_conflict=skip", async () => {
    const requests: Array<{ url: string; method: string; headers: Headers; body: RequestInit["body"] }> = [];
    const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
      requests.push({ url: input, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: init?.body });
      if (input.includes("/transfer/import")) return new Response(JSON.stringify({ operation_id: "op-9" }), { status: 202, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ operation_id: "op-9", status: "completed", result_metadata: { documents_imported: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = createHindsightClient({ baseUrl: "http://127.0.0.1:12345", token: "test-token", fetch: fetchImpl });
    const submitted = await client.importTransfer("mem-scout", new Uint8Array([1, 2, 3]), { documentConflict: "skip" });
    expect(submitted).toEqual({ status: 202, operationId: "op-9" });
    expect(requests[0]!.url).toBe("http://127.0.0.1:12345/v1/default/banks/mem-scout/transfer/import?mode=merge&document_conflict=skip");
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer test-token");
    expect(requests[0]!.body).toBeInstanceOf(FormData);
    const operation = await client.getOperation("mem-scout", "op-9");
    expect(operation.status).toBe("completed");
    expect(requests[1]!.url).toBe("http://127.0.0.1:12345/v1/default/banks/mem-scout/operations/op-9");
    const failing = createHindsightClient({ baseUrl: "http://127.0.0.1:12345", token: "test-token", fetch: async () => new Response(JSON.stringify({ detail: "bad archive" }), { status: 400 }) });
    await expect(failing.importTransfer("mem-scout", new Uint8Array([1]))).rejects.toBeInstanceOf(HindsightHttpError);
  });
});
