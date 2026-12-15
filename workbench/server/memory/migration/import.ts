// Import each per-bank transfer archive through the Hindsight HTTP API and verify every fact against the manifest.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HindsightClient } from "../http-client.ts";
import type { DocumentResponse, HindsightOperation, MemoryUnit } from "../types.ts";
import { canonicalJson, dryRunMigration, normalizeScopes, normalizeTags, sameInstant, type BuiltMigration, type DiffRecord, type ManifestBank, type ManifestFact, type MigrationManifest } from "./plan.ts";
import { sha256Bytes, sha256Text } from "./legacy.ts";
import { encodeJson } from "./transfer.ts";

export interface OperationPollResult {
  operation: HindsightOperation;
  operationId: string;
  status: string;
  polls: number;
  elapsedMs: number;
}

export interface FieldCounter {
  checked: number;
  mismatches: number;
}

export interface BankVerification {
  bank: string;
  ok: boolean;
  expectedDocuments: number;
  actualDocuments: number;
  expectedFacts: number;
  actualFacts: number;
  checks: {
    documents: { expected: number; actual: number; mismatches: number };
    originalTextHash: FieldCounter;
    factsCount: FieldCounter;
    tags: FieldCounter;
    observationScopes: FieldCounter;
    metadata: FieldCounter;
    dates: FieldCounter;
    factType: FieldCounter;
    factStateValid: FieldCounter;
    documentTags: FieldCounter;
    documentMetadataNull: FieldCounter;
    documentCreatedAt: FieldCounter;
  };
  differences: DiffRecord[];
  totalDifferences: number;
}

export interface OperationSummary {
  submitStatus: number;
  operationId: string;
  status: string;
  operationType: string | null;
  resultMetadata: Record<string, unknown>;
  errorMessage: string | null;
  elapsedMs: number;
  polls: number;
}

export interface BankImportReport {
  bank: string;
  archiveFile: string;
  archiveSha256: string;
  archiveBytes: number;
  expectedDocuments: number;
  expectedFacts: number;
  first: OperationSummary & {
    countsMatch: boolean;
    expected: { documentsImported: number; factsImported: number; documentsSkipped: number };
    actual: { documentsImported: number | null; factsImported: number | null; documentsSkipped: number | null };
  };
  verification: BankVerification;
  second: OperationSummary & {
    countsMatch: boolean;
    expected: { documentsImported: number; factsImported: number; documentsSkipped: number };
    actual: { documentsImported: number | null; factsImported: number | null; documentsSkipped: number | null };
  };
  verificationAfterReimport: BankVerification;
  idempotent: boolean;
  timings: {
    firstImportMs: number;
    firstVerifyMs: number;
    secondImportMs: number;
    secondVerifyMs: number;
  };
}

export interface ImportReport {
  version: 1;
  label: string;
  generatedAt: string;
  manifestSha256: string;
  manifestSummary: MigrationManifest["summary"];
  suppressed: { file: string; sha256: string; count: number };
  banks: BankImportReport[];
  allOk: boolean;
  timings: {
    dryRunMs: number;
    importMs: number;
    totalMs: number;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function pollOperation(client: Pick<HindsightClient, "getOperation">, bank: string, operationId: string, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<OperationPollResult> {
  const timeoutMs = options.timeoutMs ?? 600_000;
  const intervalMs = options.intervalMs ?? 250;
  const started = Date.now();
  const deadline = started + timeoutMs;
  let polls = 0;
  let last: HindsightOperation | null = null;
  let lastError = "";
  while (Date.now() < deadline) {
    polls += 1;
    try {
      const operation = await client.getOperation(bank, operationId);
      last = operation;
      const status = String(operation.status ?? "");
      if (status === "completed") return { operation, operationId, status, polls, elapsedMs: Date.now() - started };
      if (status === "failed" || status === "cancelled") {
        const detail = operation.error_message ? `: ${operation.error_message}` : "";
        throw new Error(`Hindsight operation ${operationId} ended with status ${status}${detail}`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Hindsight operation")) throw error;
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(intervalMs);
  }
  throw new Error(`timed out waiting for Hindsight operation ${operationId}${last ? ` (last status ${String(last.status)})` : ""}${lastError ? `: ${lastError}` : ""}`);
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 10_000;

async function listAllDocuments(client: Pick<HindsightClient, "listDocuments">, bank: string): Promise<DocumentResponse[]> {
  const items: DocumentResponse[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.listDocuments(bank, { limit: PAGE_LIMIT, offset });
    const pageItems = response.items ?? [];
    for (const item of pageItems) items.push(item as DocumentResponse);
    if (pageItems.length === 0) break;
    offset += pageItems.length;
    if (typeof response.total === "number" && offset >= response.total) break;
  }
  return items;
}

async function listDocumentMemories(client: Pick<HindsightClient, "listMemories">, bank: string, documentId: string): Promise<MemoryUnit[]> {
  const items: MemoryUnit[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.listMemories(bank, { documentId, limit: PAGE_LIMIT, offset });
    const pageItems = response.items ?? [];
    for (const item of pageItems) items.push(item);
    if (pageItems.length === 0) break;
    offset += pageItems.length;
    if (typeof response.total === "number" && offset >= response.total) break;
  }
  return items;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

function bump(counter: FieldCounter, mismatch: boolean): void {
  counter.checked += 1;
  if (mismatch) counter.mismatches += 1;
}

function normalizeActualScopes(value: unknown): string[][] | null {
  if (!Array.isArray(value)) return null;
  const out: string[][] = [];
  for (const group of value) {
    if (!Array.isArray(group)) return null;
    if (group.some((tag) => typeof tag !== "string")) return null;
    out.push(group as string[]);
  }
  return out;
}

export async function verifyBank(client: HindsightClient, bank: ManifestBank): Promise<BankVerification> {
  const checks: BankVerification["checks"] = {
    documents: { expected: bank.documents.length, actual: 0, mismatches: 0 },
    originalTextHash: { checked: 0, mismatches: 0 },
    factsCount: { checked: 0, mismatches: 0 },
    tags: { checked: 0, mismatches: 0 },
    observationScopes: { checked: 0, mismatches: 0 },
    metadata: { checked: 0, mismatches: 0 },
    dates: { checked: 0, mismatches: 0 },
    factType: { checked: 0, mismatches: 0 },
    factStateValid: { checked: 0, mismatches: 0 },
    documentTags: { checked: 0, mismatches: 0 },
    documentMetadataNull: { checked: 0, mismatches: 0 },
    documentCreatedAt: { checked: 0, mismatches: 0 },
  };
  const differences: DiffRecord[] = [];
  const documents = await listAllDocuments(client, bank.bank);
  checks.documents.actual = documents.length;
  const byId = new Map(documents.map((document) => [document.id, document]));
  const expectedIds = new Set(bank.documents.map((document) => document.id));
  const unexpected = documents.filter((document) => !expectedIds.has(document.id));
  checks.documents.mismatches = Math.abs(documents.length - bank.documents.length) + unexpected.length;
  if (checks.documents.mismatches) differences.push({ bank: bank.bank, documentId: "*", fields: ["documents.count"] });
  for (const document of unexpected) differences.push({ bank: bank.bank, documentId: document.id, fields: ["document.unexpected"] });
  let expectedFactsTotal = 0;
  let actualFactsTotal = 0;
  for (const expected of bank.documents) {
    expectedFactsTotal += expected.facts.length;
    const actual = byId.get(expected.id);
    if (!actual) {
      differences.push({ bank: bank.bank, documentId: expected.id, fields: ["document.missing"] });
      continue;
    }
    const detail = await client.getDocument(bank.bank, expected.id);
    const docFields: string[] = [];
    bump(checks.originalTextHash, sha256Text(detail.original_text ?? "") !== expected.originalTextSha256 || Buffer.byteLength(detail.original_text ?? "", "utf8") !== expected.originalTextBytes);
    if (sha256Text(detail.original_text ?? "") !== expected.originalTextSha256) docFields.push("original_text_hash");
    const docTagsOk = canonicalJson(normalizeTags(detail.tags ?? [])) === canonicalJson(normalizeTags(expected.documentTags));
    bump(checks.documentTags, !docTagsOk);
    if (!docTagsOk) docFields.push("document_tags");
    const metadataNull = detail.document_metadata === null || detail.document_metadata === undefined;
    bump(checks.documentMetadataNull, !metadataNull);
    if (!metadataNull) docFields.push("document_metadata");
    const createdAtOk = sameInstant(detail.created_at, expected.createdAt);
    bump(checks.documentCreatedAt, !createdAtOk);
    if (!createdAtOk) docFields.push("created_at");
    const memories = await listDocumentMemories(client, bank.bank, expected.id);
    actualFactsTotal += memories.length;
    const countOk = memories.length === expected.facts.length;
    bump(checks.factsCount, !countOk);
    if (!countOk) docFields.push("facts_count");
    const details = await mapLimit(memories, 4, (memory) => client.getMemory(bank.bank, memory.id));
    const remaining = new Map<string, ManifestFact[]>();
    for (const fact of expected.facts) {
      const hash = fact.textSha256;
      const list = remaining.get(hash) ?? [];
      list.push(fact);
      remaining.set(hash, list);
    }
    for (const actualFact of details) {
      const hash = sha256Text(actualFact.text ?? "");
      const list = remaining.get(hash);
      const matched = list?.shift();
      if (!matched) {
        differences.push({ bank: bank.bank, documentId: expected.id, factIndex: -1, fields: ["fact.unexpected"] });
        continue;
      }
      const factFields: string[] = [];
      const textOk = hash === matched.textSha256 && (actualFact.text ?? "").length === matched.textLength;
      if (!textOk) factFields.push("text");
      const type = actualFact.type ?? (actualFact as { fact_type?: string }).fact_type;
      bump(checks.factType, type !== matched.fact_type);
      if (type !== matched.fact_type) factFields.push("fact_type");
      const stateOk = actualFact.state === "valid";
      bump(checks.factStateValid, !stateOk);
      if (!stateOk) factFields.push("state");
      const tagsOk = canonicalJson(normalizeTags(actualFact.tags ?? [])) === canonicalJson(normalizeTags(matched.tags));
      bump(checks.tags, !tagsOk);
      if (!tagsOk) factFields.push("tags");
      const actualScopes = normalizeActualScopes(actualFact.observation_scopes);
      const scopesOk = actualScopes !== null && canonicalJson(normalizeScopes(actualScopes)) === canonicalJson(normalizeScopes(matched.observation_scopes));
      bump(checks.observationScopes, !scopesOk);
      if (!scopesOk) factFields.push("observation_scopes");
      const metadataOk = canonicalJson(actualFact.metadata ?? {}) === canonicalJson(matched.metadata);
      bump(checks.metadata, !metadataOk);
      if (!metadataOk) factFields.push("metadata");
      const datesOk = sameInstant(actualFact.mentioned_at, matched.mentioned_at)
        && sameInstant(actualFact.occurred_start, matched.occurred_start)
        && sameInstant(actualFact.occurred_end, matched.occurred_end);
      bump(checks.dates, !datesOk);
      if (!datesOk) factFields.push("dates");
      if (factFields.length) differences.push({ bank: bank.bank, documentId: expected.id, factIndex: matched.index, fields: factFields });
    }
    for (const list of remaining.values()) {
      if (!list.length) continue;
      for (const fact of list) differences.push({ bank: bank.bank, documentId: expected.id, factIndex: fact.index, fields: ["fact.missing"] });
    }
    if (docFields.length) differences.push({ bank: bank.bank, documentId: expected.id, fields: docFields });
  }
  const totalDifferences = differences.reduce((sum, difference) => sum + difference.fields.length, 0);
  const ok = totalDifferences === 0
    && Object.values(checks).every((counter) => counter.mismatches === 0);
  return {
    bank: bank.bank,
    ok,
    expectedDocuments: bank.documents.length,
    actualDocuments: documents.length,
    expectedFacts: expectedFactsTotal,
    actualFacts: actualFactsTotal,
    checks,
    differences,
    totalDifferences,
  };
}

function numericField(metadata: Record<string, unknown> | null | undefined, key: string): number | null {
  const value = metadata?.[key];
  return typeof value === "number" ? value : null;
}

async function importOnce(client: HindsightClient, bank: string, archive: Uint8Array, options: { timeoutMs?: number; intervalMs?: number } = {}): Promise<OperationSummary> {
  const started = Date.now();
  const submitted = await client.importTransfer(bank, archive, { documentConflict: "skip" });
  const polled = await pollOperation(client, bank, submitted.operationId, options);
  const result = polled.operation.result_metadata ?? {};
  return {
    submitStatus: submitted.status,
    operationId: submitted.operationId,
    status: polled.status,
    operationType: typeof polled.operation.operation_type === "string" ? polled.operation.operation_type : null,
    resultMetadata: result,
    errorMessage: polled.operation.error_message ?? null,
    elapsedMs: Date.now() - started,
    polls: polled.polls,
  };
}

export async function importBank(client: HindsightClient, bank: ManifestBank, archive: Uint8Array, options: { timeoutMs?: number; intervalMs?: number; verifyIdempotency?: boolean } = {}): Promise<BankImportReport> {
  const expectedFacts = bank.documents.reduce((sum, document) => sum + document.facts.length, 0);
  const firstStarted = Date.now();
  const first = await importOnce(client, bank.bank, archive, options);
  const firstImportMs = Date.now() - firstStarted;
  const firstExpected = { documentsImported: bank.documents.length, factsImported: expectedFacts, documentsSkipped: 0 };
  const firstActual = { documentsImported: numericField(first.resultMetadata, "documents_imported"), factsImported: numericField(first.resultMetadata, "facts_imported"), documentsSkipped: numericField(first.resultMetadata, "documents_skipped") };
  const firstCountsMatch = firstActual.documentsImported === firstExpected.documentsImported
    && firstActual.factsImported === firstExpected.factsImported
    && firstActual.documentsSkipped === firstExpected.documentsSkipped;
  const verifyStarted = Date.now();
  const verification = await verifyBank(client, bank);
  const firstVerifyMs = Date.now() - verifyStarted;

  const secondExpected = { documentsImported: 0, factsImported: 0, documentsSkipped: bank.documents.length };
  let second: OperationSummary & { countsMatch: boolean; expected: typeof secondExpected; actual: { documentsImported: number | null; factsImported: number | null; documentsSkipped: number | null } };
  let verificationAfterReimport: BankVerification;
  let secondImportMs = 0;
  let secondVerifyMs = 0;
  if (options.verifyIdempotency === false) {
    second = { submitStatus: 0, operationId: "", status: "skipped", operationType: null, resultMetadata: {}, errorMessage: null, elapsedMs: 0, polls: 0, countsMatch: true, expected: secondExpected, actual: { documentsImported: 0, factsImported: 0, documentsSkipped: bank.documents.length } };
    verificationAfterReimport = verification;
  } else {
    const secondStarted = Date.now();
    const secondOp = await importOnce(client, bank.bank, archive, options);
    secondImportMs = Date.now() - secondStarted;
    const secondActual = { documentsImported: numericField(secondOp.resultMetadata, "documents_imported"), factsImported: numericField(secondOp.resultMetadata, "facts_imported"), documentsSkipped: numericField(secondOp.resultMetadata, "documents_skipped") };
    second = {
      submitStatus: secondOp.submitStatus,
      operationId: secondOp.operationId,
      status: secondOp.status,
      operationType: secondOp.operationType,
      resultMetadata: secondOp.resultMetadata,
      errorMessage: secondOp.errorMessage,
      elapsedMs: secondOp.elapsedMs,
      polls: secondOp.polls,
      expected: secondExpected,
      actual: secondActual,
      countsMatch: secondActual.documentsImported === secondExpected.documentsImported
        && secondActual.factsImported === secondExpected.factsImported
        && secondActual.documentsSkipped === secondExpected.documentsSkipped,
    };
    const secondVerifyStarted = Date.now();
    verificationAfterReimport = await verifyBank(client, bank);
    secondVerifyMs = Date.now() - secondVerifyStarted;
  }
  const idempotent = second.status === "completed"
    && second.countsMatch
    && verificationAfterReimport.ok
    && verificationAfterReimport.actualDocuments === verification.actualDocuments
    && verificationAfterReimport.actualFacts === verification.actualFacts;
  return {
    bank: bank.bank,
    archiveFile: bank.archive.file,
    archiveSha256: bank.archive.sha256,
    archiveBytes: bank.archive.bytes,
    expectedDocuments: bank.documents.length,
    expectedFacts,
    first: {
      submitStatus: first.submitStatus,
      operationId: first.operationId,
      status: first.status,
      operationType: first.operationType,
      resultMetadata: first.resultMetadata,
      errorMessage: first.errorMessage,
      elapsedMs: first.elapsedMs,
      polls: first.polls,
      countsMatch: firstCountsMatch,
      expected: firstExpected,
      actual: firstActual,
    },
    verification,
    second,
    verificationAfterReimport,
    idempotent,
    timings: {
      firstImportMs,
      firstVerifyMs,
      secondImportMs,
      secondVerifyMs,
    },
  };
}

export interface ImportMigrationResult {
  report: ImportReport;
  migration: BuiltMigration;
  dryRunReport: Record<string, unknown>;
  reportPath: string;
}

export async function importMigration(input: {
  client: HindsightClient;
  dataDir: string;
  outDir: string;
  label?: string;
  generatedAt?: string;
  timeoutMs?: number;
  intervalMs?: number;
  verifyIdempotency?: boolean;
}): Promise<ImportMigrationResult> {
  const totalStarted = Date.now();
  const dryRunStarted = Date.now();
  const dry = dryRunMigration({ dataDir: input.dataDir, outDir: input.outDir, label: input.label, generatedAt: input.generatedAt });
  const dryRunMs = Date.now() - dryRunStarted;
  const importStarted = Date.now();
  const banks: BankImportReport[] = [];
  for (const bank of dry.migration.manifest.banks) {
    const archive = dry.migration.archives.get(bank.bank)!;
    banks.push(await importBank(input.client, bank, archive.bytes, { timeoutMs: input.timeoutMs, intervalMs: input.intervalMs, verifyIdempotency: input.verifyIdempotency }));
  }
  const importMs = Date.now() - importStarted;
  const allOk = banks.every((bank) => bank.first.status === "completed" && bank.first.countsMatch && bank.verification.ok && bank.idempotent);
  const manifestBytes = encodeJson(dry.migration.manifest);
  const report: ImportReport = {
    version: 1,
    label: dry.migration.manifest.label,
    generatedAt: dry.migration.manifest.generatedAt,
    manifestSha256: sha256Bytes(manifestBytes),
    manifestSummary: dry.migration.manifest.summary,
    suppressed: dry.migration.manifest.suppressed,
    banks,
    allOk,
    timings: {
      dryRunMs,
      importMs,
      totalMs: Date.now() - totalStarted,
    },
  };
  const reportPath = join(input.outDir, "import-report.json");
  writeFileSync(reportPath, encodeJson(report), { mode: 0o600 });
  return { report, migration: dry.migration, dryRunReport: dry.report, reportPath };
}
