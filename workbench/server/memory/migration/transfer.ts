// Hindsight 1.3.2 external transfer archive (schema_version 1) encoding and strict validation.
// The archive carries manifest.json plus documents/NNNNNN.json; document metadata never exists at document level.
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { assertScopeIntegrity } from "../policy.ts";

export type TransferFactType = "world" | "experience";

export interface TransferChunk {
  chunk_index: number;
  chunk_text: string;
}

export interface TransferFact {
  text: string;
  fact_type: TransferFactType;
  mentioned_at: string;
  occurred_start: string;
  occurred_end: string;
  metadata: Record<string, string>;
  tags: string[];
  observation_scopes: string[][];
  chunk_index: number;
}

export interface TransferDocument {
  id: string;
  original_text: string;
  retain_params: null;
  tags: string[];
  created_at: string;
  chunks: TransferChunk[];
  facts: TransferFact[];
}

export interface TransferArchiveManifest {
  schema_version: 1;
  source_bank_id: string;
  exported_at: string;
  document_count: number;
  fact_count: number;
  observation_count: 0;
  mental_model_count: 0;
  knowledge_page_count: 0;
  archive_type: "documents";
}

export interface ParsedTransferArchive {
  manifest: TransferArchiveManifest;
  documents: TransferDocument[];
}

const MANIFEST_KEYS = new Set([
  "schema_version",
  "source_bank_id",
  "exported_at",
  "document_count",
  "fact_count",
  "observation_count",
  "mental_model_count",
  "knowledge_page_count",
  "archive_type",
]);
const DOCUMENT_KEYS = new Set(["id", "original_text", "retain_params", "tags", "created_at", "chunks", "facts"]);
const CHUNK_KEYS = new Set(["chunk_index", "chunk_text"]);
const FACT_KEYS = new Set([
  "text",
  "source_id",
  "fact_type",
  "context",
  "event_date",
  "occurred_start",
  "occurred_end",
  "mentioned_at",
  "metadata",
  "tags",
  "observation_scopes",
  "chunk_index",
  "entities",
  "causal_relations",
  "created_at",
  "consolidated_at",
  "consolidation_failed_at",
]);

export class TransferArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransferArchiveError";
  }
}

function fail(message: string): never {
  throw new TransferArchiveError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertKeys(value: Record<string, unknown>, allowed: Set<string>, label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${label} has unsupported field "${key}"`);
  }
}

function assertStringArray(value: unknown, label: string, options: { nonEmpty?: boolean } = {}): string[] {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  if (options.nonEmpty && value.length === 0) fail(`${label} must not be empty`);
  for (const entry of value) {
    if (typeof entry !== "string" || !entry) fail(`${label} entries must be non-empty strings`);
  }
  return value as string[];
}

function assertIsoDate(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || Number.isNaN(Date.parse(value))) fail(`${label} must be an ISO date string`);
  return value;
}

function assertObservationScopes(value: unknown, label: string): string[][] {
  if (!Array.isArray(value) || value.length === 0) fail(`${label} must be a non-empty array of tag lists`);
  const scopes: string[][] = [];
  for (const group of value) {
    if (!Array.isArray(group) || group.length === 0) fail(`${label} groups must be non-empty tag lists`);
    const tags: string[] = [];
    for (const tag of group) {
      if (typeof tag !== "string" || !tag) fail(`${label} tags must be non-empty strings`);
      tags.push(tag);
    }
    scopes.push(tags);
  }
  return scopes;
}

export function validateTransferManifest(value: unknown): TransferArchiveManifest {
  if (!isRecord(value)) fail("transfer manifest must be an object");
  assertKeys(value, MANIFEST_KEYS, "transfer manifest");
  if (value.schema_version !== 1) fail("transfer manifest schema_version must be 1");
  if (value.archive_type !== "documents") fail("transfer manifest archive_type must be documents");
  if (typeof value.source_bank_id !== "string" || !value.source_bank_id.trim()) fail("transfer manifest source_bank_id is required");
  const exportedAt = assertIsoDate(value.exported_at, "transfer manifest exported_at");
  for (const key of ["document_count", "fact_count", "observation_count", "mental_model_count", "knowledge_page_count"] as const) {
    const count = value[key];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) fail(`transfer manifest ${key} must be a non-negative integer`);
  }
  return {
    schema_version: 1,
    source_bank_id: value.source_bank_id,
    exported_at: exportedAt,
    document_count: value.document_count as number,
    fact_count: value.fact_count as number,
    observation_count: 0,
    mental_model_count: 0,
    knowledge_page_count: 0,
    archive_type: "documents",
  };
}

export function validateTransferDocument(value: unknown): TransferDocument {
  if (!isRecord(value)) fail("transfer document must be an object");
  assertKeys(value, DOCUMENT_KEYS, "transfer document");
  if (typeof value.id !== "string" || !value.id.trim()) fail("transfer document id is required");
  if (typeof value.original_text !== "string") fail("transfer document original_text must be a string");
  if (value.retain_params !== null && !isRecord(value.retain_params)) fail("transfer document retain_params must be null or an object");
  const docTags = assertStringArray(value.tags, "transfer document tags");
  const createdAt = assertIsoDate(value.created_at, "transfer document created_at");
  if (!Array.isArray(value.chunks)) fail("transfer document chunks must be an array");
  const chunkIndexes = new Set<number>();
  const chunks: TransferChunk[] = value.chunks.map((chunk, index) => {
    if (!isRecord(chunk)) fail(`transfer document chunk ${index} must be an object`);
    assertKeys(chunk, CHUNK_KEYS, `transfer document chunk ${index}`);
    const chunkIndex = chunk.chunk_index;
    if (typeof chunkIndex !== "number" || !Number.isInteger(chunkIndex) || chunkIndex < 0) fail(`transfer document chunk ${index} chunk_index must be a non-negative integer`);
    if (chunkIndexes.has(chunkIndex)) fail(`transfer document chunk_index ${chunkIndex} is duplicated`);
    chunkIndexes.add(chunkIndex);
    if (typeof chunk.chunk_text !== "string" || !chunk.chunk_text) fail(`transfer document chunk ${index} chunk_text must be non-empty`);
    return { chunk_index: chunkIndex, chunk_text: chunk.chunk_text };
  });
  if (!Array.isArray(value.facts)) fail("transfer document facts must be an array");
  const facts: TransferFact[] = value.facts.map((fact, index) => {
    if (!isRecord(fact)) fail(`transfer document fact ${index} must be an object`);
    assertKeys(fact, FACT_KEYS, `transfer document fact ${index}`);
    if (typeof fact.text !== "string" || !fact.text.trim()) fail(`transfer document fact ${index} text is required`);
    if (fact.fact_type !== "world" && fact.fact_type !== "experience") fail(`transfer document fact ${index} fact_type must be world or experience`);
    if (!isRecord(fact.metadata)) fail(`transfer document fact ${index} metadata must be an object`);
    const metadata: Record<string, string> = {};
    for (const [key, entry] of Object.entries(fact.metadata)) {
      if (typeof entry !== "string") fail(`transfer document fact ${index} metadata.${key} must be a string`);
      metadata[key] = entry;
    }
    const tags = assertStringArray(fact.tags, `transfer document fact ${index} tags`, { nonEmpty: true });
    const observationScopes = assertObservationScopes(fact.observation_scopes, `transfer document fact ${index} observation_scopes`);
    try {
      assertScopeIntegrity({ tags, observationScopes });
    } catch (error) {
      fail(`transfer document fact ${index} has an invalid scope: ${error instanceof Error ? error.message : String(error)}`);
    }
    const chunkIndex = fact.chunk_index;
    if (typeof chunkIndex !== "number" || !Number.isInteger(chunkIndex) || !chunkIndexes.has(chunkIndex)) {
      fail(`transfer document fact ${index} chunk_index must reference an existing chunk`);
    }
    return {
      text: fact.text,
      fact_type: fact.fact_type,
      mentioned_at: assertIsoDate(fact.mentioned_at, `transfer document fact ${index} mentioned_at`),
      occurred_start: assertIsoDate(fact.occurred_start, `transfer document fact ${index} occurred_start`),
      occurred_end: assertIsoDate(fact.occurred_end, `transfer document fact ${index} occurred_end`),
      metadata,
      tags,
      observation_scopes: observationScopes,
      chunk_index: chunkIndex,
    };
  });
  return {
    id: value.id,
    original_text: value.original_text,
    retain_params: null,
    tags: docTags,
    created_at: createdAt,
    chunks,
    facts,
  };
}

export function validateTransferArchive(manifestValue: unknown, documentsValue: readonly unknown[]): ParsedTransferArchive {
  const manifest = validateTransferManifest(manifestValue);
  const documents = documentsValue.map((document) => validateTransferDocument(document));
  const ids = new Set<string>();
  for (const document of documents) {
    if (ids.has(document.id)) fail(`transfer archive has duplicate document id ${document.id}`);
    ids.add(document.id);
  }
  if (manifest.document_count !== documents.length) fail(`transfer manifest document_count ${manifest.document_count} does not match ${documents.length} documents`);
  const factCount = documents.reduce((sum, document) => sum + document.facts.length, 0);
  if (manifest.fact_count !== factCount) fail(`transfer manifest fact_count ${manifest.fact_count} does not match ${factCount} facts`);
  return { manifest, documents };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) crc = CRC_TABLE[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const ZIP_FLAGS = 0x0800;
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const EOCD = 0x06054b50;

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

function assertZipName(name: string): void {
  if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").some((part) => part === "" || part === "." || part === "..")) {
    fail(`unsafe zip entry name: ${JSON.stringify(name)}`);
  }
}

export function createZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const seen = new Set<string>();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    assertZipName(entry.name);
    if (seen.has(entry.name)) fail(`duplicate zip entry ${entry.name}`);
    seen.add(entry.name);
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.data);
    const compressed = deflateRawSync(raw, { level: 9 });
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_HEADER, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(ZIP_FLAGS, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_HEADER, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(ZIP_FLAGS, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

export function readZip(buffer: Uint8Array): Map<string, Uint8Array> {
  const data = Buffer.from(buffer);
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 30 <= data.length && data.readUInt32LE(offset) === LOCAL_HEADER) {
    const method = data.readUInt16LE(offset + 8);
    const expectedCrc = data.readUInt32LE(offset + 14);
    const compressedSize = data.readUInt32LE(offset + 18);
    const declaredSize = data.readUInt32LE(offset + 22);
    const nameLength = data.readUInt16LE(offset + 26);
    const extraLength = data.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const payloadStart = nameStart + nameLength + extraLength;
    const payloadEnd = payloadStart + compressedSize;
    if (payloadEnd > data.length) fail("truncated zip entry");
    const name = data.subarray(nameStart, nameStart + nameLength).toString("utf8");
    const payload = data.subarray(payloadStart, payloadEnd);
    let raw: Buffer;
    if (method === 0) raw = Buffer.from(payload);
    else if (method === 8) raw = inflateRawSync(payload);
    else fail(`unsupported zip compression method ${method} for ${name}`);
    if (raw.length !== declaredSize) fail(`zip entry size mismatch for ${name}`);
    if (crc32(raw) !== expectedCrc) fail(`zip entry checksum mismatch for ${name}`);
    if (entries.has(name)) fail(`duplicate zip entry ${name}`);
    entries.set(name, new Uint8Array(raw));
    offset = payloadEnd;
  }
  if (offset >= data.length || data.readUInt32LE(offset) !== CENTRAL_HEADER) fail("zip central directory is missing");
  return entries;
}

export function archiveDocumentPath(index: number): string {
  return `documents/${String(index).padStart(6, "0")}.json`;
}

export function encodeJson(value: unknown): Uint8Array {
  return new Uint8Array(Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"));
}

export function buildTransferArchive(input: { bank: string; exportedAt: string; documents: readonly TransferDocument[] }): {
  bytes: Uint8Array;
  manifest: TransferArchiveManifest;
  documents: TransferDocument[];
} {
  if (!input.bank.trim()) fail("archive bank is required");
  const exportedAt = assertIsoDate(input.exportedAt, "archive exported_at");
  const documents = input.documents.map((document) => validateTransferDocument(document));
  const factCount = documents.reduce((sum, document) => sum + document.facts.length, 0);
  const manifest: TransferArchiveManifest = {
    schema_version: 1,
    source_bank_id: input.bank,
    exported_at: exportedAt,
    document_count: documents.length,
    fact_count: factCount,
    observation_count: 0,
    mental_model_count: 0,
    knowledge_page_count: 0,
    archive_type: "documents",
  };
  validateTransferArchive(manifest, documents);
  const entries: ZipEntryInput[] = [
    { name: "manifest.json", data: encodeJson(manifest) },
    ...documents.map((document, index) => ({ name: archiveDocumentPath(index), data: encodeJson(document) })),
  ];
  return { bytes: createZip(entries), manifest, documents };
}

export function decodeTransferArchive(bytes: Uint8Array): ParsedTransferArchive {
  const entries = readZip(bytes);
  const manifestBytes = entries.get("manifest.json");
  if (!manifestBytes) fail("transfer archive manifest.json is missing");
  let manifestValue: unknown;
  try {
    manifestValue = JSON.parse(Buffer.from(manifestBytes).toString("utf8")) as unknown;
  } catch {
    fail("transfer archive manifest.json is not valid JSON");
  }
  const documentNames = [...entries.keys()].filter((name) => name.startsWith("documents/") && name.endsWith(".json")).sort();
  const documents: unknown[] = documentNames.map((name) => {
    try {
      return JSON.parse(Buffer.from(entries.get(name)!).toString("utf8")) as unknown;
    } catch {
      fail(`transfer archive ${name} is not valid JSON`);
    }
  });
  const unexpected = [...entries.keys()].filter((name) => name !== "manifest.json" && !(name.startsWith("documents/") && name.endsWith(".json")));
  if (unexpected.length) fail(`transfer archive has unexpected entries: ${unexpected.join(", ")}`);
  return validateTransferArchive(manifestValue, documents);
}
