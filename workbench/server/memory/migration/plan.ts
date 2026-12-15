// Migration plan, per-fact manifest and dry-run packaging for the file-memory to Hindsight transfer.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { buildLegacyPlan, sha256Bytes, sha256Text, type BankCounts, type ExcludedFile, type LegacyPlan, type PlannedDocument, type SkippedFile } from "./legacy.ts";
import { buildTransferArchive, decodeTransferArchive, encodeJson, validateTransferDocument, type TransferArchiveManifest, type TransferDocument, type TransferFact } from "./transfer.ts";

export interface ManifestFact {
  index: number;
  textSha256: string;
  textLength: number;
  fact_type: string;
  tags: string[];
  observation_scopes: string[][];
  metadata: Record<string, string>;
  mentioned_at: string;
  occurred_start: string;
  occurred_end: string;
  chunk_index: number;
}

export interface ManifestDocument {
  id: string;
  kind: string;
  sourcePath: string;
  sourceSha256: string;
  sourceBytes: number;
  lineCount: number;
  createdAt: string;
  documentTags: string[];
  originalTextSha256: string;
  originalTextBytes: number;
  chunkCount: number;
  facts: ManifestFact[];
}

export interface ManifestBank {
  bank: string;
  memoryId: string;
  layer: string;
  source: string;
  counts: BankCounts;
  archive: {
    file: string;
    sha256: string;
    bytes: number;
    manifest: TransferArchiveManifest;
  };
  documents: ManifestDocument[];
}

export interface MigrationSummary {
  banks: number;
  documents: number;
  facts: number;
  memoryMdLines: number;
  topics: number;
  logs: number;
  threadNotes: number;
  archiveDocs: number;
  aboutMe: number;
  learned: number;
  removed: number;
  forgotten: number;
  excludedFiles: number;
  skippedFiles: number;
}

export interface MigrationManifest {
  version: 1;
  kind: "workbench-legacy-memory-migration-manifest";
  generatedAt: string;
  label: string;
  hindsight: {
    schemaVersion: 1;
    archiveType: "documents";
    importPath: "/v1/default/banks/{bank}/transfer/import?mode=merge&document_conflict=skip";
    archiveLayout: "one archive per bank; documents carry no document-level metadata";
  };
  summary: MigrationSummary;
  bots: Array<{ botId: string; layers: string[]; counts: BankCounts }>;
  banks: ManifestBank[];
  suppressed: { file: string; sha256: string; count: number };
  excluded: ExcludedFile[];
  skipped: SkippedFile[];
}

export interface BuiltArchive {
  bytes: Uint8Array;
  manifest: TransferArchiveManifest;
  documents: TransferDocument[];
}

export interface BuiltMigration {
  plan: LegacyPlan;
  archives: Map<string, BuiltArchive>;
  manifest: MigrationManifest;
  suppressedJson: { version: 1; terms: string[] };
  suppressedBytes: Uint8Array;
  bots: Array<{ botId: string; layers: string[]; counts: BankCounts }>;
}

export interface DiffRecord {
  bank: string;
  documentId: string;
  factIndex?: number;
  fields: string[];
}

export interface ArchiveSelfCheck {
  ok: boolean;
  banks: number;
  documents: number;
  facts: number;
  differences: DiffRecord[];
}

export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags)].sort();
}

export function normalizeScopes(scopes: readonly (readonly string[])[]): string[][] {
  return scopes.map((group) => [...new Set(group)].sort()).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sameInstant(left: string | null | undefined, right: string | null | undefined): boolean {
  if (left === null || left === undefined || right === null || right === undefined) return left === right || (left ?? null) === (right ?? null);
  const a = Date.parse(left);
  const b = Date.parse(right);
  return !Number.isNaN(a) && !Number.isNaN(b) && a === b;
}

function safeArchiveName(bank: string): string {
  return `${bank.replace(/[^A-Za-z0-9._-]/g, "_")}.zip`;
}

function toTransferDocument(document: PlannedDocument): TransferDocument {
  const chunks = document.facts.map((fact) => ({ chunk_index: fact.chunk_index, chunk_text: fact.text }));
  const facts: TransferFact[] = document.facts.map((fact) => ({
    text: fact.text,
    fact_type: fact.fact_type,
    mentioned_at: fact.mentioned_at,
    occurred_start: fact.occurred_start,
    occurred_end: fact.occurred_end,
    metadata: { ...fact.metadata },
    tags: [...fact.tags],
    observation_scopes: fact.observation_scopes.map((group) => [...group]),
    chunk_index: fact.chunk_index,
  }));
  return validateTransferDocument({
    id: document.id,
    original_text: document.originalText,
    retain_params: null,
    tags: [...document.documentTags],
    created_at: document.createdAt,
    chunks,
    facts,
  });
}

function manifestDocument(document: PlannedDocument): ManifestDocument {
  return {
    id: document.id,
    kind: document.kind,
    sourcePath: document.sourcePath,
    sourceSha256: document.sourceSha256,
    sourceBytes: document.sourceBytes,
    lineCount: document.lineCount,
    createdAt: document.createdAt,
    documentTags: [...document.documentTags],
    originalTextSha256: document.originalTextSha256,
    originalTextBytes: document.originalTextBytes,
    chunkCount: document.facts.length,
    facts: document.facts.map((fact) => ({
      index: fact.index,
      textSha256: sha256Text(fact.text),
      textLength: fact.text.length,
      fact_type: fact.fact_type,
      tags: [...fact.tags],
      observation_scopes: fact.observation_scopes.map((group) => [...group]),
      metadata: { ...fact.metadata },
      mentioned_at: fact.mentioned_at,
      occurred_start: fact.occurred_start,
      occurred_end: fact.occurred_end,
      chunk_index: fact.chunk_index,
    })),
  };
}

export function buildMigration(input: { dataDir: string; label?: string; generatedAt?: string }): BuiltMigration {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(generatedAt))) throw new Error("generatedAt must be an ISO date");
  const { plan, bots } = buildLegacyPlan(input.dataDir);
  const archives = new Map<string, BuiltArchive>();
  const manifestBanks: ManifestBank[] = [];
  for (const bank of plan.banks.filter((candidate) => candidate.documents.length > 0)) {
    const documents = bank.documents.map(toTransferDocument);
    const built = buildTransferArchive({ bank: bank.bank, exportedAt: generatedAt, documents });
    archives.set(bank.bank, { bytes: built.bytes, manifest: built.manifest, documents: built.documents });
    manifestBanks.push({
      bank: bank.bank,
      memoryId: bank.memoryId,
      layer: bank.layer,
      source: bank.source,
      counts: { ...bank.counts },
      archive: {
        file: `archives/${safeArchiveName(bank.bank)}`,
        sha256: sha256Bytes(built.bytes),
        bytes: built.bytes.length,
        manifest: built.manifest,
      },
      documents: bank.documents.map(manifestDocument),
    });
  }
  const suppressedJson = { version: 1 as const, terms: [...plan.suppressedTerms] };
  const suppressedBytes = encodeJson(suppressedJson);
  const summary: MigrationSummary = {
    banks: manifestBanks.length,
    documents: manifestBanks.reduce((sum, bank) => sum + bank.documents.length, 0),
    facts: manifestBanks.reduce((sum, bank) => sum + bank.documents.reduce((total, document) => total + document.facts.length, 0), 0),
    memoryMdLines: manifestBanks.reduce((sum, bank) => sum + bank.counts.memoryMdLines, 0),
    topics: manifestBanks.reduce((sum, bank) => sum + bank.counts.topics, 0),
    logs: manifestBanks.reduce((sum, bank) => sum + bank.counts.logs, 0),
    threadNotes: manifestBanks.reduce((sum, bank) => sum + bank.counts.threadNotes, 0),
    archiveDocs: manifestBanks.reduce((sum, bank) => sum + bank.counts.archive, 0),
    aboutMe: manifestBanks.reduce((sum, bank) => sum + bank.counts.aboutMe, 0),
    learned: manifestBanks.reduce((sum, bank) => sum + bank.counts.learned, 0),
    removed: plan.learned.removed,
    forgotten: plan.learned.forgotten,
    excludedFiles: plan.excluded.length,
    skippedFiles: plan.skipped.length,
  };
  const manifest: MigrationManifest = {
    version: 1,
    kind: "workbench-legacy-memory-migration-manifest",
    generatedAt,
    label: input.label ?? "fixture",
    hindsight: {
      schemaVersion: 1,
      archiveType: "documents",
      importPath: "/v1/default/banks/{bank}/transfer/import?mode=merge&document_conflict=skip",
      archiveLayout: "one archive per bank; documents carry no document-level metadata",
    },
    summary,
    bots,
    banks: manifestBanks,
    suppressed: {
      file: "suppressed.json",
      sha256: sha256Bytes(suppressedBytes),
      count: suppressedJson.terms.length,
    },
    excluded: plan.excluded,
    skipped: plan.skipped,
  };
  return { plan, archives, manifest, suppressedJson, suppressedBytes, bots };
}

function compareFact(expected: ManifestFact, actual: TransferFact): string[] {
  const fields: string[] = [];
  if (sha256Text(actual.text) !== expected.textSha256 || actual.text.length !== expected.textLength) fields.push("text");
  if (actual.fact_type !== expected.fact_type) fields.push("fact_type");
  if (canonicalJson(normalizeTags(actual.tags)) !== canonicalJson(normalizeTags(expected.tags))) fields.push("tags");
  if (canonicalJson(normalizeScopes(actual.observation_scopes)) !== canonicalJson(normalizeScopes(expected.observation_scopes))) fields.push("observation_scopes");
  if (canonicalJson(actual.metadata) !== canonicalJson(expected.metadata)) fields.push("metadata");
  if (!sameInstant(actual.mentioned_at, expected.mentioned_at)) fields.push("mentioned_at");
  if (!sameInstant(actual.occurred_start, expected.occurred_start)) fields.push("occurred_start");
  if (!sameInstant(actual.occurred_end, expected.occurred_end)) fields.push("occurred_end");
  if (actual.chunk_index !== expected.chunk_index) fields.push("chunk_index");
  return fields;
}

export function verifyArchiveAgainstManifest(bank: ManifestBank, archiveBytes: Uint8Array): DiffRecord[] {
  const differences: DiffRecord[] = [];
  const parsed = decodeTransferArchive(archiveBytes);
  const archiveSha = sha256Bytes(archiveBytes);
  if (archiveSha !== bank.archive.sha256) differences.push({ bank: bank.bank, documentId: "*", fields: ["archive.sha256"] });
  if (parsed.manifest.document_count !== bank.documents.length) differences.push({ bank: bank.bank, documentId: "*", fields: ["document_count"] });
  if (parsed.manifest.fact_count !== bank.documents.reduce((sum, document) => sum + document.facts.length, 0)) differences.push({ bank: bank.bank, documentId: "*", fields: ["fact_count"] });
  const actualDocs = new Map(parsed.documents.map((document) => [document.id, document]));
  if (actualDocs.size !== bank.documents.length) differences.push({ bank: bank.bank, documentId: "*", fields: ["document_ids"] });
  for (const expected of bank.documents) {
    const actual = actualDocs.get(expected.id);
    if (!actual) {
      differences.push({ bank: bank.bank, documentId: expected.id, fields: ["document.missing"] });
      continue;
    }
    const docFields: string[] = [];
    if (sha256Text(actual.original_text) !== expected.originalTextSha256 || Buffer.byteLength(actual.original_text, "utf8") !== expected.originalTextBytes) docFields.push("original_text");
    if (canonicalJson(normalizeTags(actual.tags)) !== canonicalJson(normalizeTags(expected.documentTags))) docFields.push("document_tags");
    if (!sameInstant(actual.created_at, expected.createdAt)) docFields.push("created_at");
    if (actual.chunks.length !== expected.chunkCount) docFields.push("chunks");
    if (actual.facts.length !== expected.facts.length) docFields.push("facts_count");
    if (docFields.length) differences.push({ bank: bank.bank, documentId: expected.id, fields: docFields });
    for (const expectedFact of expected.facts) {
      const actualFact = actual.facts[expectedFact.index];
      if (!actualFact) {
        differences.push({ bank: bank.bank, documentId: expected.id, factIndex: expectedFact.index, fields: ["fact.missing"] });
        continue;
      }
      const fields = compareFact(expectedFact, actualFact);
      if (fields.length) differences.push({ bank: bank.bank, documentId: expected.id, factIndex: expectedFact.index, fields });
    }
  }
  return differences;
}

function insideDir(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export function assertOutputOutsideDataDir(dataDir: string, outDir: string): void {
  const canonical = (path: string): string => {
    const absolute = resolve(path);
    if (existsSync(absolute)) return realpathSync(absolute);
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(canonical(parent), basename(absolute));
  };
  const dataReal = canonical(dataDir);
  const outReal = canonical(outDir);
  if (insideDir(dataReal, outReal)) throw new Error("output directory must be outside the data directory");
}

function digestFiles(rootAbs: string, dirAbs: string, out: Map<string, string>): void {
  let names: string[];
  try {
    names = readdirSync(dirAbs).sort();
  } catch {
    return;
  }
  for (const name of names) {
    const full = join(dirAbs, name);
    let stats;
    try {
      stats = lstatSync(full);
    } catch {
      continue;
    }
    if (stats.isFile()) {
      out.set(relative(rootAbs, full).split(sep).join("/"), sha256Bytes(readFileSync(full)));
    } else if (stats.isDirectory()) {
      digestFiles(rootAbs, full, out);
    }
  }
}

export function digestDataDir(dataDir: string): { treeHash: string; files: Record<string, string> } {
  const root = resolve(dataDir);
  const files = new Map<string, string>();
  for (const name of ["workspaces", "memory-journal", "people"]) digestFiles(root, join(root, name), files);
  for (const name of ["bots.json", "config.json", "profile-learned.json", "memory-upkeep.json", "memory-capture-pending.json", "messages.db", "messages.db-wal", "messages.db-shm"]) {
    const full = join(root, name);
    try {
      if (lstatSync(full).isFile()) files.set(name, sha256Bytes(readFileSync(full)));
    } catch {
    }
  }
  const sorted = [...files.entries()].sort(([a], [b]) => a.localeCompare(b));
  const record = Object.fromEntries(sorted);
  const treeHash = sha256Text(JSON.stringify(sorted));
  return { treeHash, files: record };
}

export interface DryRunResult {
  migration: BuiltMigration;
  outDir: string;
  manifestPath: string;
  suppressedPath: string;
  report: Record<string, unknown>;
}

export function dryRunMigration(input: { dataDir: string; outDir: string; label?: string; generatedAt?: string }): DryRunResult {
  const started = Date.now();
  const dataDir = resolve(input.dataDir);
  const outDir = resolve(input.outDir);
  if (!existsSync(dataDir) || !lstatSync(dataDir).isDirectory()) throw new Error("data directory does not exist");
  assertOutputOutsideDataDir(dataDir, outDir);
  const before = digestDataDir(dataDir);
  const buildStart = Date.now();
  const migration = buildMigration({ dataDir, label: input.label, generatedAt: input.generatedAt });
  const buildElapsedMs = Date.now() - buildStart;
  mkdirSync(join(outDir, "archives"), { recursive: true });
  const differences: DiffRecord[] = [];
  for (const bank of migration.manifest.banks) {
    const archive = migration.archives.get(bank.bank)!;
    writeFileSync(join(outDir, bank.archive.file), archive.bytes, { mode: 0o600 });
    differences.push(...verifyArchiveAgainstManifest(bank, archive.bytes));
  }
  const manifestBytes = encodeJson(migration.manifest);
  const manifestPath = join(outDir, "manifest.json");
  writeFileSync(manifestPath, manifestBytes, { mode: 0o600 });
  const suppressedPath = join(outDir, "suppressed.json");
  writeFileSync(suppressedPath, migration.suppressedBytes, { mode: 0o600 });
  const after = digestDataDir(dataDir);
  const sourceUnchanged = before.treeHash === after.treeHash && canonicalJson(before.files) === canonicalJson(after.files);
  const selfCheck: ArchiveSelfCheck = {
    ok: differences.length === 0,
    banks: migration.manifest.summary.banks,
    documents: migration.manifest.summary.documents,
    facts: migration.manifest.summary.facts,
    differences,
  };
  const report: Record<string, unknown> = {
    generatedAt: migration.manifest.generatedAt,
    label: migration.manifest.label,
    dryRunTotalMs: Date.now() - started,
    buildElapsedMs,
    summary: migration.manifest.summary,
    manifestSha256: sha256Bytes(manifestBytes),
    suppressedSha256: migration.manifest.suppressed.sha256,
    archives: migration.manifest.banks.map((bank) => ({ bank: bank.bank, file: bank.archive.file, sha256: bank.archive.sha256, bytes: bank.archive.bytes, documents: bank.documents.length, facts: bank.documents.reduce((sum, document) => sum + document.facts.length, 0) })),
    selfCheck,
    sourceUnchanged,
    sourceTreeHashBefore: before.treeHash,
    sourceTreeHashAfter: after.treeHash,
  };
  writeFileSync(join(outDir, "dry-run-report.json"), encodeJson(report), { mode: 0o600 });
  if (!selfCheck.ok) throw new Error(`dry-run archive self-check failed with ${differences.length} difference(s)`);
  if (!sourceUnchanged) throw new Error("dry-run modified the source data directory");
  return { migration, outDir, manifestPath, suppressedPath, report };
}
