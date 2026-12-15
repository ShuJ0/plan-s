// Read-only adapter from the file-based memory layout to per-bank migration documents.
// Legacy grammar is carried here so the migration tool has no runtime import from the old memory modules.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { join, relative, sep } from "node:path";
import { botMemoryScope, logScope, threadNoteScope, userScope, assertScopeIntegrity, memBank, userBank } from "../policy.ts";
import type { TransferFactType } from "./transfer.ts";

export type LegacyDocKind = "memory-md" | "topic" | "log" | "thread" | "archive" | "about-me" | "learned";

export interface PlannedFact {
  index: number;
  text: string;
  fact_type: TransferFactType;
  tags: string[];
  observation_scopes: string[][];
  metadata: Record<string, string>;
  mentioned_at: string;
  occurred_start: string;
  occurred_end: string;
  chunk_index: number;
}

export interface PlannedDocument {
  id: string;
  kind: LegacyDocKind;
  sourcePath: string;
  sourceSha256: string;
  sourceBytes: number;
  lineCount: number;
  documentTags: string[];
  createdAt: string;
  originalText: string;
  originalTextSha256: string;
  originalTextBytes: number;
  facts: PlannedFact[];
}

export interface BankCounts {
  memoryMdLines: number;
  topics: number;
  logs: number;
  threadNotes: number;
  archive: number;
  aboutMe: number;
  learned: number;
  documents: number;
  facts: number;
}

export interface PlannedBank {
  bank: string;
  memoryId: string;
  layer: "bot" | "room" | "member" | "user";
  source: string;
  counts: BankCounts;
  documents: PlannedDocument[];
}

export interface ExcludedFile {
  path: string;
  kind: string;
  sha256: string;
  bytes: number;
  reason: string;
}

export interface SkippedFile {
  path: string;
  kind: string;
  sha256: string;
  bytes: number;
  reason: string;
}

export interface LearnedCounts {
  inFile: number;
  imported: number;
  removed: number;
  forgotten: number;
}

export interface LegacyPlan {
  banks: PlannedBank[];
  excluded: ExcludedFile[];
  skipped: SkippedFile[];
  suppressedTerms: string[];
  learned: LearnedCounts;
}

const SEED_TEXTS = [
  `# Memory

Durable notes this bot keeps between tasks. The first 200 lines
load at the start of every session — keep this file short and curated.
Longer notes belong in memory/<topic>.md files, read on demand.
`,
  `# Memória

Notas permanentes que este bot mantém entre tarefas. As primeiras 200 linhas
são carregadas no início de cada sessão — mantenha este arquivo curto e organizado.
Notas mais longas ficam em memory/<tópico>.md e são lidas quando necessário.
`,
  `# Memoria

Notas permanentes que este bot mantiene entre tareas. Las primeras 200 líneas
se cargan al inicio de cada sesión — mantén este archivo corto y organizado.
Las notas más largas van en memory/<tema>.md y se leen cuando es necesario.
`,
  `# 메모리

이 봇이 작업 사이에 계속 보관하는 메모예요. 처음 200줄은
세션을 시작할 때마다 불러와요 — 이 파일은 짧고 잘 정리된 상태로 유지하세요.
더 긴 메모는 memory/<주제>.md 파일에 두고, 필요할 때 읽어요.
`,
  `# 記憶

這個機器人在不同任務之間保留的長期筆記。前 200 行
會在每次工作階段開始時載入 — 請讓這個檔案保持簡短、整理好。
較長的筆記放在 memory/<主題>.md 檔案裡，需要時再讀取。
`,
];

const SEED_SET = new Set(SEED_TEXTS);
const TOPIC_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,199}\.md$/u;
const LOG_NAME = /^(\d{4}-\d{2}-\d{2})\.md$/;
const THREAD_NAME = /^([\w-]{1,128})\.md$/;
const PERSON_KEY = /^p_[\w-]{22}$/;
const DATED_ENTRY = /^(- (\d{4}-\d{2}-\d{2}) · (?:from [^·\n]* · )?)(.*)$/;
const UNTIL_MARK = / · until (\d{4}-\d{2}-\d{2})(?= · |$)/;
const TRAILING_MARKS = /(?: · (?:updated|confirmed|until|expired|superseded|moved) \d{4}-\d{2}-\d{2})+$/;
const LEARNED_LINE = /^\s*-\s*\d{4}-\d{2}-\d{2} · learned by [^·\n]* · /;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const UNDATED_METADATA = { undated: "true" } as const;

export function sha256Bytes(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256Text(text: string): string {
  return sha256Bytes(Buffer.from(text, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function lineCount(text: string): number {
  if (!text) return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

function dayIso(day: string, fallback: string): string {
  return isRealDay(day) ? `${day}T00:00:00.000Z` : fallback;
}

function mtimeIso(stats: Stats): string {
  return new Date(Math.floor(stats.mtimeMs / 1000) * 1000).toISOString();
}

interface LegacyEntry {
  line: number;
  end: number;
  date: string;
  until: string | null;
  struck: boolean;
  body: string;
  text: string;
}

interface ParsedNotebook {
  entries: LegacyEntry[];
  undated: Array<{ line: number; text: string }>;
}

function togglesFence(line: string): boolean {
  return (line.match(/```/g)?.length ?? 0) % 2 === 1;
}

function parseNotebook(text: string): ParsedNotebook {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const entries: LegacyEntry[] = [];
  const inEntry = new Set<number>();
  for (let line = 0; line < lines.length;) {
    const raw = lines[line]!;
    const match = DATED_ENTRY.exec(raw);
    if (!match) {
      line += 1;
      continue;
    }
    let open = togglesFence(raw);
    let end = line + 1;
    for (let next = line + 1; next < lines.length && !DATED_ENTRY.test(lines[next]!); next += 1) {
      if (!open && !/^[ \t]/.test(lines[next]!) && !lines[next]!.startsWith("```")) break;
      if (togglesFence(lines[next]!)) open = !open;
      if (!open) end = next + 1;
    }
    const rest = match[3]!;
    const struck = rest.startsWith("~~");
    const until = UNTIL_MARK.exec(rest)?.[1] ?? null;
    const body = rest.replace(TRAILING_MARKS, "").replace(/^~~/, "").replace(/~~$/, "").trim();
    const continuation = lines.slice(line + 1, end).join("\n").trim();
    const fullText = continuation ? `${body}\n${continuation}` : body;
    if (!struck && body) entries.push({ line, end, date: match[2]!, until, struck, body, text: fullText });
    for (let index = line; index < end; index += 1) inEntry.add(index);
    line = end;
  }
  const undated: Array<{ line: number; text: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (inEntry.has(index)) continue;
    const trimmed = lines[index]!.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    undated.push({ line: index, text: trimmed });
  }
  return { entries, undated };
}

interface TopicHeader {
  title?: string;
  description?: string;
  aliases: string[];
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === "string") return parsed.trim();
    } catch {
    }
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) return trimmed.slice(1, -1).replace(/''/g, "'").trim();
  return trimmed;
}

function parseTopicHeader(text: string): TopicHeader {
  const header: TopicHeader = { aliases: [] };
  const lead = /^(?:\s*\r?\n|#{1,6}[ \t]+[^\r\n]*\r?\n)*/.exec(text)?.[0] ?? "";
  const heading = /^#{1,6}[ \t]+([^\r\n]+)/m.exec(lead)?.[1]?.trim();
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text.slice(lead.length));
  if (!block) {
    if (heading) header.title = heading.slice(0, 160);
    return header;
  }
  const lines = block[1]!.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const field = /^(title|description|aliases|tags)\s*:\s*(.*)$/.exec(lines[index]!);
    if (!field) continue;
    const [, key, value] = field;
    if (key === "title" || key === "description") {
      const parsed = value!.trim() ? unquoteYaml(value!).slice(0, 160) : "";
      if (parsed) header[key] = parsed;
      else delete header[key];
      continue;
    }
    const items: string[] = [];
    if (value!.trim().startsWith("[")) items.push(...value!.trim().replace(/^\[|\]$/g, "").split(","));
    else if (value!.trim()) items.push(...value!.split(","));
    else {
      while (index + 1 < lines.length && /^\s*-\s+/.test(lines[index + 1]!)) items.push(lines[(index += 1)]!.replace(/^\s*-\s+/, ""));
    }
    for (const item of items.map(unquoteYaml).filter(Boolean)) {
      if (!header.aliases.includes(item)) header.aliases.push(item.slice(0, 40));
    }
  }
  header.aliases = header.aliases.slice(0, 12);
  if (!header.title && heading) header.title = heading.slice(0, 160);
  return header;
}

function topicBody(text: string): string {
  const lead = /^(?:\s*\r?\n|#{1,6}[ \t]+[^\r\n]*\r?\n)*/.exec(text)?.[0] ?? "";
  const rest = text.slice(lead.length).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  return rest.trim();
}

function paragraphs(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n/).map((part) => part.trim()).filter(Boolean);
}

function relPath(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

function regularStats(path: string): Stats | null {
  try {
    const stats = lstatSync(path);
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

function readRegularFile(path: string): { raw: Buffer; text: string; stats: Stats } | null {
  const stats = regularStats(path);
  if (!stats) return null;
  const raw = readFileSync(path);
  return { raw, text: raw.toString("utf8"), stats };
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch {
    return [];
  }
}

function collectRegularFiles(dir: string, out: string[] = []): string[] {
  for (const name of listDir(dir)) {
    const full = join(dir, name);
    const stats = regularStats(full);
    if (stats) out.push(full);
    else {
      try {
        if (lstatSync(full).isDirectory()) collectRegularFiles(full, out);
      } catch {
      }
    }
  }
  return out;
}

function emptyCounts(): BankCounts {
  return { memoryMdLines: 0, topics: 0, logs: 0, threadNotes: 0, archive: 0, aboutMe: 0, learned: 0, documents: 0, facts: 0 };
}

function layerKind(memoryId: string): "bot" | "room" | "member" {
  if (/--room-/.test(memoryId)) return "room";
  if (/--member-/.test(memoryId)) return "member";
  return "bot";
}

function baseBotId(memoryId: string): string {
  return memoryId.split(/--(?:room|member)-/)[0]!;
}

function makeDocument(input: {
  id: string;
  kind: LegacyDocKind;
  sourcePath: string;
  sourceSha256: string;
  sourceBytes: number;
  lineCount: number;
  documentTags: string[];
  createdAt: string;
  originalText: string;
  factInputs: Array<{
    text: string;
    fact_type: TransferFactType;
    tags: string[];
    observation_scopes: string[][];
    metadata: Record<string, string>;
    mentioned_at: string;
  }>;
}): PlannedDocument {
  const facts: PlannedFact[] = input.factInputs.map((fact, index) => {
    assertScopeIntegrity({ tags: fact.tags, observationScopes: fact.observation_scopes });
    return {
      index,
      text: fact.text,
      fact_type: fact.fact_type,
      tags: [...fact.tags],
      observation_scopes: fact.observation_scopes.map((group) => [...group]),
      metadata: { ...fact.metadata },
      mentioned_at: fact.mentioned_at,
      occurred_start: fact.mentioned_at,
      occurred_end: fact.mentioned_at,
      chunk_index: index,
    };
  });
  return {
    id: input.id,
    kind: input.kind,
    sourcePath: input.sourcePath,
    sourceSha256: input.sourceSha256,
    sourceBytes: input.sourceBytes,
    lineCount: input.lineCount,
    documentTags: [...input.documentTags],
    createdAt: input.createdAt,
    originalText: input.originalText,
    originalTextSha256: sha256Text(input.originalText),
    originalTextBytes: Buffer.byteLength(input.originalText, "utf8"),
    facts,
  };
}

function notebookFactInputs(input: {
  parsed: ParsedNotebook;
  fallback: string;
  legacy: string;
  source: string;
  tags: string[];
  observation_scopes: string[][];
  extraMetadata?: Record<string, string>;
}): Array<{ text: string; fact_type: TransferFactType; tags: string[]; observation_scopes: string[][]; metadata: Record<string, string>; mentioned_at: string }> {
  const out: Array<{ text: string; fact_type: TransferFactType; tags: string[]; observation_scopes: string[][]; metadata: Record<string, string>; mentioned_at: string }> = [];
  for (const entry of input.parsed.entries) {
    const metadata: Record<string, string> = {
      ...input.extraMetadata,
      legacy: input.legacy,
      source: input.source,
      line: String(entry.line + 1),
    };
    if (entry.until) metadata.expires_at = entry.until;
    out.push({
      text: entry.text,
      fact_type: "world",
      tags: input.tags,
      observation_scopes: input.observation_scopes,
      metadata,
      mentioned_at: dayIso(entry.date, input.fallback),
    });
  }
  for (const line of input.parsed.undated) {
    out.push({
      text: line.text,
      fact_type: "world",
      tags: input.tags,
      observation_scopes: input.observation_scopes,
      metadata: { ...input.extraMetadata, legacy: input.legacy, source: input.source, line: String(line.line + 1), ...UNDATED_METADATA },
      mentioned_at: input.fallback,
    });
  }
  return out;
}

export interface BuildLegacyPlanResult {
  plan: LegacyPlan;
  bots: Array<{ botId: string; layers: string[]; counts: BankCounts }>;
}

export function buildLegacyPlan(dataDir: string): BuildLegacyPlanResult {
  const banks = new Map<string, PlannedBank>();
  const excluded: ExcludedFile[] = [];
  const skipped: SkippedFile[] = [];
  const botNames = new Map<string, string>();
  const botsFile = join(dataDir, "bots.json");
  if (regularStats(botsFile)) {
    try {
      const parsed = JSON.parse(readFileSync(botsFile, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        for (const bot of parsed) {
          if (isRecord(bot) && typeof bot.id === "string" && bot.id.trim()) botNames.set(bot.id, typeof bot.name === "string" ? bot.name : bot.id);
        }
      }
    } catch {
      throw new Error("bots.json is not valid JSON");
    }
  }
  const ensureBank = (bank: string, memoryId: string, layer: PlannedBank["layer"], source: string): PlannedBank => {
    let planned = banks.get(bank);
    if (!planned) {
      planned = { bank, memoryId, layer, source, counts: emptyCounts(), documents: [] };
      banks.set(bank, planned);
    }
    return planned;
  };
  const addDocument = (planned: PlannedBank, document: PlannedDocument, bucket: keyof Omit<BankCounts, "documents" | "facts">): void => {
    if (planned.documents.some((existing) => existing.id === document.id)) throw new Error(`duplicate document id ${document.id} in bank ${planned.bank}`);
    planned.documents.push(document);
    planned.counts[bucket] += document.kind === "memory-md" ? document.lineCount : 1;
    planned.counts.documents = planned.documents.length;
    planned.counts.facts += document.facts.length;
  };

  const workspacesRoot = join(dataDir, "workspaces");
  for (const memoryId of listDir(workspacesRoot)) {
    const workspace = join(workspacesRoot, memoryId);
    try {
      if (!lstatSync(workspace).isDirectory()) continue;
    } catch {
      continue;
    }
    if (!memoryId || memoryId === "." || memoryId === "..") continue;
    const bank = memBank(memoryId);
    const planned = ensureBank(bank, memoryId, layerKind(memoryId), `workspaces/${memoryId}`);
    const memoryDir = join(workspace, "memory");
    const memoryMd = join(workspace, "MEMORY.md");
    const indexFile = readRegularFile(memoryMd);
    if (indexFile) {
      const stats = indexFile.stats;
      const path = relPath(dataDir, memoryMd);
      const hash = sha256Bytes(indexFile.raw);
      if (indexFile.text.trim() && !SEED_SET.has(indexFile.text)) {
        const parsed = parseNotebook(indexFile.text.replace(/\r\n/g, "\n"));
        const scope = botMemoryScope();
        const fallback = mtimeIso(stats);
        const factInputs = notebookFactInputs({
          parsed,
          fallback,
          legacy: "memory-md",
          source: "MEMORY.md",
          tags: scope.tags,
          observation_scopes: scope.observationScopes,
        });
        if (factInputs.length) {
          const document = makeDocument({
            id: "memory-md",
            kind: "memory-md",
            sourcePath: path,
            sourceSha256: hash,
            sourceBytes: indexFile.raw.length,
            lineCount: lineCount(indexFile.text),
            documentTags: scope.tags,
            createdAt: fallback,
            originalText: indexFile.text,
            factInputs,
          });
          addDocument(planned, document, "memoryMdLines");
        } else {
          skipped.push({ path, kind: "memory-md-empty", sha256: hash, bytes: indexFile.raw.length, reason: "no active entries or undated notes" });
        }
      } else {
        skipped.push({
          path,
          kind: "memory-md-seed",
          sha256: hash,
          bytes: indexFile.raw.length,
          reason: indexFile.text.trim() ? "built-in seed template" : "empty file",
        });
      }
    }
    if (!lstatMaybeDir(memoryDir)) continue;
    for (const name of listDir(memoryDir)) {
      const full = join(memoryDir, name);
      const stats = regularStats(full);
      if (stats) {
        if (name === "archive.md") {
          const file = readRegularFile(full)!;
          const parsed = parseNotebook(file.text.replace(/\r\n/g, "\n"));
          const scope = botMemoryScope();
          const fallback = mtimeIso(stats);
          const factInputs = notebookFactInputs({
            parsed,
            fallback,
            legacy: "archive",
            source: "memory/archive.md",
            tags: scope.tags,
            observation_scopes: scope.observationScopes,
            extraMetadata: { origin: "archive" },
          });
          const path = relPath(dataDir, full);
          const hash = sha256Bytes(file.raw);
          if (!factInputs.length) {
            skipped.push({ path, kind: "archive-empty", sha256: hash, bytes: file.raw.length, reason: "no active entries" });
            continue;
          }
          addDocument(planned, makeDocument({
            id: "archive",
            kind: "archive",
            sourcePath: path,
            sourceSha256: hash,
            sourceBytes: file.raw.length,
            lineCount: lineCount(file.text),
            documentTags: scope.tags,
            createdAt: fallback,
            originalText: file.text,
            factInputs,
          }), "archive");
        } else if (TOPIC_NAME.test(name)) {
          const file = readRegularFile(full)!;
          const path = relPath(dataDir, full);
          const hash = sha256Bytes(file.raw);
          const header = parseTopicHeader(file.text);
          const body = topicBody(file.text);
          const fallback = mtimeIso(stats);
          const scope = botMemoryScope();
          const factInputs = paragraphs(body).map((paragraph) => {
            const dateMatch = /^- (\d{4}-\d{2}-\d{2}) · /m.exec(paragraph);
            const metadata: Record<string, string> = {
              legacy: "topic",
              source: `memory/${name}`,
              topic: name,
            };
            if (header.title) metadata.title = header.title;
            if (header.description) metadata.description = header.description;
            if (header.aliases.length) metadata.aliases = JSON.stringify(header.aliases);
            return {
              text: paragraph,
              fact_type: "world" as const,
              tags: scope.tags,
              observation_scopes: scope.observationScopes,
              metadata,
              mentioned_at: dateMatch ? dayIso(dateMatch[1]!, fallback) : fallback,
            };
          });
          if (!factInputs.length) {
            skipped.push({ path, kind: "topic-empty", sha256: hash, bytes: file.raw.length, reason: "topic body has no paragraphs" });
            continue;
          }
          addDocument(planned, makeDocument({
            id: `topic:${name}`,
            kind: "topic",
            sourcePath: path,
            sourceSha256: hash,
            sourceBytes: file.raw.length,
            lineCount: lineCount(file.text),
            documentTags: scope.tags,
            createdAt: fallback,
            originalText: file.text,
            factInputs,
          }), "topics");
        } else {
          excluded.push({ path: relPath(dataDir, full), kind: "memory-unsupported", sha256: sha256Bytes(readFileSync(full)), bytes: stats.size, reason: "file is not a legacy memory import source" });
        }
        continue;
      }
      let isDir = false;
      try {
        isDir = lstatSync(full).isDirectory();
      } catch {
      }
      if (!isDir) continue;
      if (name === "log" || name === "threads") {
        for (const child of listDir(full)) {
          const childFull = join(full, child);
          const childStats = regularStats(childFull);
          if (!childStats) {
            for (const nested of collectRegularFiles(childFull)) {
              excluded.push({ path: relPath(dataDir, nested), kind: "memory-unsupported-dir", sha256: sha256Bytes(readFileSync(nested)), bytes: lstatSync(nested).size, reason: "nested file is not a legacy memory import source" });
            }
            continue;
          }
          const childPath = relPath(dataDir, childFull);
          const file = readRegularFile(childFull)!;
          const hash = sha256Bytes(file.raw);
          if (name === "log") {
            const logMatch = LOG_NAME.exec(child);
            if (!logMatch) {
              excluded.push({ path: childPath, kind: "memory-log-unsupported", sha256: hash, bytes: file.raw.length, reason: "file name is not YYYY-MM-DD.md" });
              continue;
            }
            const day = logMatch[1]!;
            const scope = logScope(day);
            const fallback = mtimeIso(childStats);
            const factInputs = file.text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean).map((line): { text: string; fact_type: TransferFactType; tags: string[]; observation_scopes: string[][]; metadata: Record<string, string>; mentioned_at: string } => {
              const timeMatch = /^- (\d{2}):(\d{2}) · (?:from [^·\n]* · )?(.*)$/.exec(line);
              if (timeMatch && Number(timeMatch[1]) < 24 && Number(timeMatch[2]) < 60) {
                const time = `${timeMatch[1]}:${timeMatch[2]}`;
                return {
                  text: timeMatch[3]!.trim(),
                  fact_type: "experience",
                  tags: scope.tags,
                  observation_scopes: scope.observationScopes,
                  metadata: { legacy: "memory-log", source: `memory/log/${child}`, day, time },
                  mentioned_at: isRealDay(day) ? `${day}T${time}:00.000Z` : fallback,
                };
              }
              return {
                text: line,
                fact_type: "experience",
                tags: scope.tags,
                observation_scopes: scope.observationScopes,
                metadata: { legacy: "memory-log", source: `memory/log/${child}`, day },
                mentioned_at: dayIso(day, fallback),
              };
            }).filter((fact) => Boolean(fact.text));
            if (!factInputs.length) {
              skipped.push({ path: childPath, kind: "log-empty", sha256: hash, bytes: file.raw.length, reason: "log has no lines" });
              continue;
            }
            addDocument(planned, makeDocument({
              id: `log:${day}`,
              kind: "log",
              sourcePath: childPath,
              sourceSha256: hash,
              sourceBytes: file.raw.length,
              lineCount: lineCount(file.text),
              documentTags: scope.tags,
              createdAt: fallback,
              originalText: file.text,
              factInputs,
            }), "logs");
          } else {
            const threadMatch = THREAD_NAME.exec(child);
            if (!threadMatch) {
              excluded.push({ path: childPath, kind: "memory-thread-unsupported", sha256: hash, bytes: file.raw.length, reason: "file name is not a thread id" });
              continue;
            }
            const threadId = threadMatch[1]!;
            const scope = threadNoteScope(threadId);
            const fallback = mtimeIso(childStats);
            const parsed = parseNotebook(file.text.replace(/\r\n/g, "\n"));
            const factInputs = notebookFactInputs({
              parsed,
              fallback,
              legacy: "thread-notes",
              source: `memory/threads/${child}`,
              tags: scope.tags,
              observation_scopes: scope.observationScopes,
              extraMetadata: { threadId },
            });
            if (!factInputs.length) {
              skipped.push({ path: childPath, kind: "thread-empty", sha256: hash, bytes: file.raw.length, reason: "thread notes have no active entries" });
              continue;
            }
            addDocument(planned, makeDocument({
              id: `thread:${threadId}`,
              kind: "thread",
              sourcePath: childPath,
              sourceSha256: hash,
              sourceBytes: file.raw.length,
              lineCount: lineCount(file.text),
              documentTags: scope.tags,
              createdAt: fallback,
              originalText: file.text,
              factInputs,
            }), "threadNotes");
          }
        }
      } else {
        for (const nested of collectRegularFiles(full)) {
          excluded.push({ path: relPath(dataDir, nested), kind: "memory-unsupported-dir", sha256: sha256Bytes(readFileSync(nested)), bytes: lstatSync(nested).size, reason: "nested file is not a legacy memory import source" });
        }
      }
    }
  }

  const scopeUser = userScope();
  const addAboutMe = (input: { bank: string; memoryId: string; personKey: string | null; sourcePath: string; raw: Buffer; stats: Stats; aboutMe: string; source: string }): void => {
    const planned = ensureBank(input.bank, input.memoryId, "user", input.sourcePath);
    const fallback = mtimeIso(input.stats);
    const factInputs = input.aboutMe.replace(/\r\n/g, "\n").split("\n").map((line, index) => ({ line: line.trim(), index }))
      .filter(({ line, index: _index }) => Boolean(line) && !LEARNED_LINE.test(line))
      .map(({ line, index }) => {
        const dateMatch = /^- (\d{4}-\d{2}-\d{2}) · /.exec(line);
        return {
          text: line,
          fact_type: "world" as const,
          tags: scopeUser.tags,
          observation_scopes: scopeUser.observationScopes,
          metadata: { legacy: "about-me", source: input.source, line: String(index + 1) },
          mentioned_at: dateMatch ? dayIso(dateMatch[1]!, fallback) : fallback,
        };
      });
    if (!factInputs.length) {
      skipped.push({ path: input.sourcePath, kind: "about-me-empty", sha256: sha256Bytes(input.raw), bytes: input.raw.length, reason: "About me has no facts after skipping learned lines" });
      return;
    }
    addDocument(planned, makeDocument({
      id: "about-me",
      kind: "about-me",
      sourcePath: input.sourcePath,
      sourceSha256: sha256Bytes(input.raw),
      sourceBytes: input.raw.length,
      lineCount: lineCount(input.aboutMe),
      documentTags: scopeUser.tags,
      createdAt: fallback,
      originalText: input.aboutMe,
      factInputs,
    }), "aboutMe");
  };

  const configFile = readRegularFile(join(dataDir, "config.json"));
  if (configFile) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(configFile.text) as unknown;
    } catch {
      throw new Error("config.json is not valid JSON");
    }
    const profile = isRecord(parsed) && isRecord(parsed.profile) ? parsed.profile : null;
    const aboutMe = profile && typeof profile.aboutMe === "string" ? profile.aboutMe : "";
    if (aboutMe.trim()) {
      addAboutMe({
        bank: userBank(null),
        memoryId: "owner",
        personKey: null,
        sourcePath: "config.json",
        raw: configFile.raw,
        stats: configFile.stats,
        aboutMe,
        source: "config.profile.aboutMe",
      });
    }
  }

  const peopleRoot = join(dataDir, "people");
  for (const person of listDir(peopleRoot)) {
    if (!PERSON_KEY.test(person)) continue;
    const aboutFile = readRegularFile(join(peopleRoot, person, "about.json"));
    if (!aboutFile) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(aboutFile.text) as unknown;
    } catch {
      throw new Error(`people/${person}/about.json is not valid JSON`);
    }
    const aboutMe = isRecord(parsed) && typeof parsed.aboutMe === "string" ? parsed.aboutMe : "";
    if (!aboutMe.trim()) continue;
    addAboutMe({
      bank: userBank(person),
      memoryId: person,
      personKey: person,
      sourcePath: `people/${person}/about.json`,
      raw: aboutFile.raw,
      stats: aboutFile.stats,
      aboutMe,
      source: `people/${person}/about.json`,
    });
  }

  const learnedCounts: LearnedCounts = { inFile: 0, imported: 0, removed: 0, forgotten: 0 };
  const suppressedTerms: string[] = [];
  const learnedFile = readRegularFile(join(dataDir, "profile-learned.json"));
  if (learnedFile) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(learnedFile.text) as unknown;
    } catch {
      throw new Error("profile-learned.json is not valid JSON");
    }
    const record = isRecord(parsed) ? parsed : {};
    const learned = Array.isArray(record.learned) ? record.learned : [];
    const removed = Array.isArray(record.removed) ? record.removed.filter((entry): entry is string => typeof entry === "string") : [];
    const forgotten = Array.isArray(record.forgotten) ? record.forgotten.filter((entry): entry is string => typeof entry === "string") : [];
    learnedCounts.inFile = learned.length;
    learnedCounts.removed = removed.length;
    learnedCounts.forgotten = forgotten.length;
    suppressedTerms.push(...forgotten);
    const scopeLearned = userScope({ learned: true });
    const bank = userBank(null);
    for (const entry of learned) {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.text !== "string" || typeof entry.botId !== "string" || typeof entry.botName !== "string" || typeof entry.at !== "number" || !Number.isFinite(entry.at) || !entry.text.trim()) continue;
      const planned = ensureBank(bank, "owner", "user", "profile-learned.json");
      const at = new Date(entry.at).toISOString();
      const document = makeDocument({
        id: `learned:${entry.id}`,
        kind: "learned",
        sourcePath: "profile-learned.json",
        sourceSha256: sha256Bytes(learnedFile.raw),
        sourceBytes: learnedFile.raw.length,
        lineCount: 1,
        documentTags: scopeLearned.tags,
        createdAt: at,
        originalText: entry.text,
        factInputs: [{
          text: entry.text.trim(),
          fact_type: "world",
          tags: scopeLearned.tags,
          observation_scopes: scopeLearned.observationScopes,
          metadata: {
            legacy: "profile-learned",
            learned_id: entry.id,
            bot_id: entry.botId,
            bot_name: entry.botName,
            learned_at: at,
          },
          mentioned_at: at,
        }],
      });
      addDocument(planned, document, "learned");
      learnedCounts.imported += 1;
    }
  }
  for (const file of collectRegularFiles(join(dataDir, "memory-journal"))) {
    excluded.push({ path: relPath(dataDir, file), kind: "journal", sha256: sha256Bytes(readFileSync(file)), bytes: lstatSync(file).size, reason: "journal is backup-only and not imported" });
  }
  for (const file of ["memory-upkeep.json", "memory-capture-pending.json"]) {
    const path = join(dataDir, file);
    const stats = regularStats(path);
    if (!stats) continue;
    excluded.push({ path: file, kind: "upkeep", sha256: sha256Bytes(readFileSync(path)), bytes: stats.size, reason: "upkeep state is backup-only and not imported" });
  }
  const messagesDb = join(dataDir, "messages.db");
  const dbStats = regularStats(messagesDb);
  if (dbStats) {
    excluded.push({ path: "messages.db", kind: "messages-db", sha256: sha256Bytes(readFileSync(messagesDb)), bytes: dbStats.size, reason: "old conversations and memory FTS are backup-only and not batch-imported" });
  }

  const sortedBanks = [...banks.values()].sort((a, b) => a.bank.localeCompare(b.bank));
  const botLayers = new Map<string, { layers: string[]; counts: BankCounts }>();
  for (const botId of botNames.keys()) botLayers.set(botId, { layers: [], counts: emptyCounts() });
  for (const bank of sortedBanks) {
    const botId = baseBotId(bank.memoryId);
    const entry = botLayers.get(botId) ?? { layers: [], counts: emptyCounts() };
    if (!botLayers.has(botId)) botLayers.set(botId, entry);
    entry.layers.push(bank.bank);
    for (const key of Object.keys(entry.counts) as Array<keyof BankCounts>) entry.counts[key] += bank.counts[key];
  }
  const bots = [...botLayers.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([botId, entry]) => ({ botId, layers: entry.layers, counts: entry.counts }));
  return { plan: { banks: sortedBanks, excluded, skipped, suppressedTerms, learned: learnedCounts }, bots };
}

function lstatMaybeDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}
