// Pure tool-handler contracts for the Hindsight memory adapter.
import { createHash } from "node:crypto";
import { redactSecretsInText } from "../redact.ts";
import { parseSince, parseUntil } from "../recent-work.ts";
import { parseExpiresAt, expiryMetadata, type ExpiryIndex } from "./expiry.ts";
import {
  assertScopeIntegrity,
  botMemoryScope,
  chatTagGroups,
  createTurnMemoryScope,
  logScope,
  memoryTagGroups,
  threadNoteScope,
  userScope,
  userTagGroups,
  type MemoryBankHost,
} from "./policy.ts";
import { retainMissionFor, type SuppressedPolicy } from "./suppressed.ts";
import type {
  DocumentListItem,
  ListDocumentsResponse,
  ListMemoriesResponse,
  MemoryUnit,
  RecallResponse,
  RecallResultItem,
  ReflectResponse,
  RetainItem,
  RetainResponse,
  TagGroup,
  TagGroupNode,
  TagLeaf,
} from "./types.ts";
import type { HindsightClient as ClientType } from "./http-client.ts";

export const MEMORY_TOOL_NAMES = ["memory_remember", "memory_recall", "memory_reflect", "memory_forget", "session_search"] as const;

export const MEMORY_TOOL_DEFINITIONS = [
  {
    name: "memory_remember",
    description:
      "Save one durable fact, preference or log line to your Hindsight memory. scope defaults to everywhere; thread keeps it in this conversation's thread notes; user saves to the person's user bank. kind=log records a dated log entry that is not loaded automatically. expires_at is an optional YYYY-MM-DD last day; an invalid date is kept with a warning and never auto-expires. To change your mind, remember the new fact; consolidation updates derived observations.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        content: { type: "string", minLength: 1 },
        scope: { type: "string", enum: ["everywhere", "thread", "user"] },
        kind: { type: "string", enum: ["fact", "preference", "log"] },
        expires_at: { type: "string" },
      },
      required: ["content"],
    },
  },
  {
    name: "memory_recall",
    description:
      "Search your Hindsight memories across the banks this conversation may read. Returns dated, typed facts, observations and user profile notes with their sources. Uses strict tag scope and always prefers consolidated observations.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1 },
        max_tokens: { type: "integer", minimum: 100 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_reflect",
    description:
      "Ask your Hindsight memory a synthesized question about what you remember or how we decided something. Uses the same strict tag scope as recall and the bank's reflect mission and disposition.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 1 },
        max_tokens: { type: "integer", minimum: 100 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_forget",
    description:
      "Forget a described fact or keyword. Finds matching facts and documents in the allowed memory and user banks, deletes or invalidates them, clears or refreshes derived observations and the core memory page, and installs a hard gate so later writes cannot learn the term back.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { about: { type: "string", minLength: 1 } },
      required: ["about"],
    },
  },
  {
    name: "session_search",
    description:
      "Search your own earlier conversations through Hindsight chat documents scoped to the threads you may read. Supply thread_id with message_id to read one message's full text from the Workbench messages store.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
        thread_id: { type: "string" },
        message_id: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 25 },
      },
      required: [],
    },
  },
] as const;

export interface MemoryToolContext {
  botId: string;
  threadId: string;
  /** ISO timestamp used as query_timestamp and fact mention time. */
  now: string;
  /** YYYY-MM-DD in the caller's timezone. */
  today: string;
  memoryEnabled?: boolean;
  host: MemoryBankHost;
  /** Allowed chat threads from readableChatThreads (current thread included). */
  chatThreadIds: readonly string[];
}

export interface SessionMessage {
  text: string;
  role?: string;
  at?: string | number;
}

export interface MessageStore {
  readMessage(threadId: string, messageId: string): SessionMessage | null | Promise<SessionMessage | null>;
}

export interface MemoryToolDeps {
  client: ClientType;
  suppressed: SuppressedPolicy;
  ledger?: { has(key: string): boolean; mark(key: string): void };
  messages?: MessageStore;
  expiryIndex?: ExpiryIndex;
  log?: (line: string) => void;
}

export interface DisabledResult {
  ok: false;
  disabled: true;
  error: string;
}

export interface RememberArgs {
  content?: unknown;
  scope?: unknown;
  kind?: unknown;
  expires_at?: unknown;
}

export interface RecallArgs {
  query?: unknown;
  max_tokens?: unknown;
}

export interface ForgetArgs {
  about?: unknown;
}

export interface SessionSearchArgs {
  query?: unknown;
  since?: unknown;
  until?: unknown;
  thread_id?: unknown;
  message_id?: unknown;
  limit?: unknown;
}

export interface RememberResult {
  ok: boolean;
  disabled?: boolean;
  blocked?: boolean;
  error?: string;
  bank?: string;
  documentId?: string;
  tags?: string[];
  observationScopes?: string[][];
  metadata?: Record<string, string>;
  expiresAt?: { raw: string; valid: boolean; date?: string; warning?: string };
  warning?: string;
  response?: RetainResponse;
}

export interface RecalledMemory {
  bank: string;
  id: string;
  text: string;
  type?: string;
  documentId?: string;
  metadata?: Record<string, string>;
  mentionedAt?: string;
  occurredStart?: string;
  occurredEnd?: string;
  context?: string;
  tags?: string[];
  sourceFactIds?: string[];
}

export interface RecallResult {
  ok: boolean;
  disabled?: boolean;
  error?: string;
  results: RecalledMemory[];
  count: number;
}

export interface ReflectResult {
  ok: boolean;
  disabled?: boolean;
  error?: string;
  text?: string;
  banks: Array<{ bank: string; text: string; basedOn: RecalledMemory[] }>;
}

export interface ForgetResult {
  ok: boolean;
  disabled?: boolean;
  error?: string;
  deletedDocuments: Array<{ bank: string; documentId: string }>;
  invalidatedMemories: Array<{ bank: string; memoryId: string }>;
  refreshedBanks: string[];
  verified: boolean;
}

export interface SessionSearchHit {
  bank: string;
  id: string;
  threadId: string;
  messageId: string;
  documentId?: string;
  role?: string;
  at?: string;
  snippet: string;
  type?: string;
}

export interface SessionSearchResult {
  ok: boolean;
  disabled?: boolean;
  error?: string;
  kind?: "hits" | "message";
  hits: SessionSearchHit[];
  count: number;
  threadId?: string;
  messageId?: string;
  text?: string;
  role?: string;
  at?: string;
}

function disabledResult(): DisabledResult {
  return { ok: false, disabled: true, error: "memory is disabled" };
}

function messageOf(error: unknown, suppressed: SuppressedPolicy): string {
  const text = error instanceof Error ? error.message : String(error);
  return suppressed.filterText(text).slice(0, 400);
}

function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function asObject(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("arguments must be an object");
  return args as Record<string, unknown>;
}

function rejectUnknown(args: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new Error(`unsupported parameter: ${key}`);
  }
}

function positiveInt(value: unknown, fallback: number, label: string, max?: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`${label} must be a positive integer`);
  const rounded = Math.trunc(value);
  return max ? Math.min(rounded, max) : rounded;
}

function leavesOf(groups: readonly TagGroupNode[]): TagLeaf[] {
  const out: TagLeaf[] = [];
  const visit = (node: TagGroupNode) => {
    if ("tags" in node) {
      out.push(node);
      return;
    }
    if ("or" in node) for (const child of node.or) visit(child);
    else if ("and" in node) for (const child of node.and) visit(child);
    else if ("not" in node) visit(node.not);
  };
  for (const group of groups) visit(group);
  return out;
}

function scrubMetadata(metadata: Record<string, string> | undefined, suppressed: SuppressedPolicy): Record<string, string> | undefined {
  if (!metadata) return metadata;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata)) out[key] = suppressed.filterText(String(value));
  return out;
}

function mapRecallItem(bank: string, item: RecallResultItem, suppressed: SuppressedPolicy): RecalledMemory {
  return {
    bank,
    id: item.id,
    text: suppressed.filterText(item.text),
    ...(item.type ? { type: item.type } : {}),
    ...(item.document_id ? { documentId: item.document_id } : {}),
    ...(item.metadata ? { metadata: scrubMetadata(item.metadata, suppressed) } : {}),
    ...(item.mentioned_at ? { mentionedAt: item.mentioned_at } : {}),
    ...(item.occurred_start ? { occurredStart: item.occurred_start } : {}),
    ...(item.occurred_end ? { occurredEnd: item.occurred_end } : {}),
    ...(item.context ? { context: suppressed.filterText(item.context) } : {}),
    ...(item.tags ? { tags: [...item.tags] } : {}),
    ...(item.source_fact_ids ? { sourceFactIds: [...item.source_fact_ids] } : {}),
  };
}

function mentionsAbout(memory: Pick<MemoryUnit, "text" | "context" | "metadata"> | Pick<RecallResultItem, "text" | "context" | "metadata">, about: string): boolean {
  const needle = about.trim().toLowerCase();
  if (!needle) return false;
  if (memory.text?.toLowerCase().includes(needle)) return true;
  if (memory.context?.toLowerCase().includes(needle)) return true;
  if (memory.metadata) {
    return Object.values(memory.metadata).some((value) => typeof value === "string" && value.toLowerCase().includes(needle));
  }
  return false;
}

function recallBody(query: string, maxTokens: number, groups: TagGroup[], queryTimestamp: string, preferObservations = true) {
  return {
    query,
    max_tokens: maxTokens,
    prefer_observations: preferObservations,
    query_timestamp: queryTimestamp,
    tag_groups: groups,
    types: ["world", "experience", "observation"] as Array<"world" | "experience" | "observation">,
  };
}

export function createMemoryTools(deps: MemoryToolDeps) {
  const { client, suppressed } = deps;

  async function remember(argsInput: RememberArgs, ctx: MemoryToolContext): Promise<RememberResult> {
    if (ctx.memoryEnabled === false) return disabledResult();
    const scope = createTurnMemoryScope(ctx.host, ctx.botId, ctx.threadId, true);
    if (!scope.enabled || !scope.writeBank) return disabledResult();
    try {
      const args = asObject(argsInput);
      rejectUnknown(args, ["content", "scope", "kind", "expires_at"]);
      if (typeof args.content !== "string" || !args.content.trim()) throw new Error("content is required");
      if (args.scope !== undefined && args.scope !== "everywhere" && args.scope !== "thread" && args.scope !== "user") {
        throw new Error("scope must be everywhere, thread or user");
      }
      if (args.kind !== undefined && args.kind !== "fact" && args.kind !== "preference" && args.kind !== "log") {
        throw new Error("kind must be fact, preference or log");
      }
      if (args.expires_at !== undefined && typeof args.expires_at !== "string") throw new Error("expires_at must be a YYYY-MM-DD string");
      const requestedScope = (args.scope as "everywhere" | "thread" | "user" | undefined) ?? "everywhere";
      const kind = (args.kind as "fact" | "preference" | "log" | undefined) ?? "fact";
      if (kind === "log" && requestedScope === "user") throw new Error("log entries belong to the bot log");
      const clean = redactSecretsInText(args.content).trim();
      if (!clean) throw new Error("content is empty after redaction");
      if (suppressed.matches(args.content) || suppressed.matches(clean)) {
        return { ok: false, blocked: true, error: "content is blocked by the forget policy" };
      }
      const expiresAtRaw = typeof args.expires_at === "string" ? args.expires_at.trim() : undefined;
      const expiry = expiresAtRaw !== undefined ? parseExpiresAt(expiresAtRaw) : undefined;
      const metadata: Record<string, string> = {
        botId: ctx.botId,
        threadId: ctx.threadId,
        kind,
        source: "memory_remember",
        ...expiryMetadata(expiresAtRaw),
      };
      let bank: string;
      let itemScope: { tags: string[]; observationScopes: string[][] };
      let documentId: string;
      let updateMode: "replace" | "append" | undefined;
      let metadataScope: string;
      if (kind === "log") {
        bank = scope.writeBank;
        itemScope = logScope(ctx.today);
        documentId = `log:${ctx.today}`;
        updateMode = "append";
        metadataScope = "log";
      } else if (kind === "preference" || requestedScope === "user") {
        if (!scope.aboutBank) throw new Error("this conversation has no user memory bank");
        bank = scope.aboutBank;
        itemScope = userScope();
        documentId = `user:${kind}:${shortHash(clean)}`;
        metadataScope = "user";
      } else if (requestedScope === "thread") {
        bank = scope.writeBank;
        itemScope = threadNoteScope(ctx.threadId);
        documentId = `tnote:${ctx.threadId}:${shortHash(clean)}`;
        metadataScope = "thread";
      } else {
        bank = scope.writeBank;
        itemScope = botMemoryScope();
        documentId = `bot:${shortHash(clean)}`;
        metadataScope = "everywhere";
      }
      assertScopeIntegrity(itemScope);
      metadata.scope = metadataScope;
      const item: RetainItem = {
        content: clean,
        document_id: documentId,
        tags: itemScope.tags,
        observation_scopes: itemScope.observationScopes,
        metadata,
        timestamp: ctx.now,
        ...(updateMode ? { update_mode: updateMode } : {}),
      };
      const response = await client.retain(bank, { items: [item] });
      if (expiry?.valid && deps.expiryIndex) deps.expiryIndex.record({ bank, document_id: documentId, expires_at: expiry.date! });
      deps.log?.(suppressed.scrubLog(`remember: bank=${bank} document=${documentId} scope=${metadataScope} kind=${kind}`));
      return {
        ok: true,
        bank,
        documentId,
        tags: [...item.tags],
        observationScopes: item.observation_scopes.map((entry) => [...entry]),
        metadata: { ...metadata },
        ...(expiry ? { expiresAt: { raw: expiry.raw, valid: expiry.valid, ...(expiry.date ? { date: expiry.date } : {}), ...(expiry.warning ? { warning: expiry.warning } : {}) } } : {}),
        ...(expiry?.warning ? { warning: expiry.warning } : {}),
        response,
      };
    } catch (error) {
      return { ok: false, error: messageOf(error, suppressed) };
    }
  }

  async function recall(argsInput: RecallArgs, ctx: MemoryToolContext): Promise<RecallResult> {
    if (ctx.memoryEnabled === false) return { ...disabledResult(), results: [], count: 0 };
    const scope = createTurnMemoryScope(ctx.host, ctx.botId, ctx.threadId, true);
    try {
      const args = asObject(argsInput);
      rejectUnknown(args, ["query", "max_tokens"]);
      if (typeof args.query !== "string" || !args.query.trim()) throw new Error("query is required");
      const maxTokens = positiveInt(args.max_tokens, 1400, "max_tokens");
      const groups = memoryTagGroups({ threadId: ctx.threadId, chatThreadIds: ctx.chatThreadIds });
      const calls: Array<{ bank: string; groups: TagGroup[]; max: number }> = scope.readBanks.map((bank) => ({ bank, groups, max: maxTokens }));
      if (scope.aboutBank) calls.push({ bank: scope.aboutBank, groups: userTagGroups(), max: Math.min(1000, maxTokens) });
      const responses = await Promise.all(calls.map(async (call) => ({
        call,
        response: await client.recall(call.bank, recallBody(args.query as string, call.max, call.groups, ctx.now)),
      })));
      const results: RecalledMemory[] = [];
      for (const { call, response } of responses) {
        const filtered = suppressed.filterRecallResults(response.results ?? []);
        for (const item of filtered) results.push(mapRecallItem(call.bank, item, suppressed));
      }
      deps.log?.(suppressed.scrubLog(`recall: banks=${calls.length} results=${results.length}`));
      return { ok: true, results, count: results.length };
    } catch (error) {
      return { ok: false, error: messageOf(error, suppressed), results: [], count: 0 };
    }
  }

  async function reflect(argsInput: RecallArgs, ctx: MemoryToolContext): Promise<ReflectResult> {
    if (ctx.memoryEnabled === false) return { ...disabledResult(), banks: [] };
    const scope = createTurnMemoryScope(ctx.host, ctx.botId, ctx.threadId, true);
    try {
      const args = asObject(argsInput);
      rejectUnknown(args, ["query", "max_tokens"]);
      if (typeof args.query !== "string" || !args.query.trim()) throw new Error("query is required");
      const maxTokens = positiveInt(args.max_tokens, 1200, "max_tokens");
      const groups = memoryTagGroups({ threadId: ctx.threadId, chatThreadIds: ctx.chatThreadIds });
      const calls: Array<{ bank: string; groups: TagGroup[]; max: number }> = scope.readBanks.map((bank) => ({ bank, groups, max: maxTokens }));
      if (scope.aboutBank) calls.push({ bank: scope.aboutBank, groups: userTagGroups(), max: Math.min(1000, maxTokens) });
      const responses = await Promise.all(calls.map(async (call) => ({
        call,
        response: await client.reflect(call.bank, { query: args.query as string, max_tokens: call.max, tag_groups: call.groups }),
      })));
      const banks: Array<{ bank: string; text: string; basedOn: RecalledMemory[] }> = [];
      for (const { call, response } of responses) {
        const filtered: ReflectResponse = suppressed.filterReflectResponse(response);
        const memories = filtered.based_on?.memories ?? [];
        const cleaned = suppressed.filterRecallResults(memories).map((item) => mapRecallItem(call.bank, item, suppressed));
        banks.push({ bank: call.bank, text: suppressed.filterText(filtered.text ?? ""), basedOn: cleaned });
      }
      const text = banks.length === 0
        ? ""
        : banks.length === 1
          ? banks[0]!.text
          : banks.map((entry) => `## ${entry.bank}\n\n${entry.text}`).join("\n\n");
      deps.log?.(suppressed.scrubLog(`reflect: banks=${calls.length}`));
      return { ok: true, text: suppressed.filterText(text), banks };
    } catch (error) {
      return { ok: false, error: messageOf(error, suppressed), banks: [] };
    }
  }

  async function forget(argsInput: ForgetArgs, ctx: MemoryToolContext): Promise<ForgetResult> {
    const empty = { deletedDocuments: [], invalidatedMemories: [], refreshedBanks: [], verified: false };
    if (ctx.memoryEnabled === false) return { ...disabledResult(), ...empty };
    const scope = createTurnMemoryScope(ctx.host, ctx.botId, ctx.threadId, true);
    try {
      const args = asObject(argsInput);
      rejectUnknown(args, ["about"]);
      if (typeof args.about !== "string" || !args.about.trim()) throw new Error("about is required");
      const about = args.about.trim();
      suppressed.add(about);
      const memGroups = memoryTagGroups({ threadId: ctx.threadId, chatThreadIds: ctx.chatThreadIds });
      const targets: Array<{ bank: string; groups: TagGroup[] }> = scope.readBanks.map((bank) => ({ bank, groups: memGroups }));
      if (scope.aboutBank) targets.push({ bank: scope.aboutBank, groups: userTagGroups() });
      const deletedDocuments: Array<{ bank: string; documentId: string }> = [];
      const invalidatedMemories: Array<{ bank: string; memoryId: string }> = [];
      const refreshedBanks: string[] = [];
      let verified = true;
      for (const target of targets) {
        const docs = new Map<string, DocumentListItem>();
        const docResponse: ListDocumentsResponse = await client.listDocuments(target.bank, { q: about, tagGroups: target.groups, limit: 1000 });
        for (const doc of docResponse.items ?? []) docs.set(doc.id, doc);
        const memories = new Map<string, MemoryUnit>();
        for (const leaf of leavesOf(target.groups)) {
          const listResponse: ListMemoriesResponse = await client.listMemories(target.bank, {
            q: about,
            tags: leaf.tags,
            tagsMatch: leaf.match,
            limit: 1000,
          });
          for (const unit of listResponse.items ?? []) memories.set(unit.id, unit);
        }
        const recallResponse: RecallResponse = await client.recall(
          target.bank,
          recallBody(about, 1000, target.groups, ctx.now),
        );
        for (const item of recallResponse.results ?? []) {
          if (!memories.has(item.id)) {
            memories.set(item.id, {
              id: item.id,
              text: item.text,
              ...(item.type ? { type: item.type } : {}),
              ...(item.document_id ? { document_id: item.document_id } : {}),
              ...(item.metadata ? { metadata: item.metadata } : {}),
              ...(item.tags ? { tags: item.tags } : {}),
              ...(item.source_fact_ids ? { source_memory_ids: item.source_fact_ids, source_fact_ids: item.source_fact_ids } : {}),
            });
          }
        }
        const deletedDocIds = new Set<string>();
        for (const doc of docs.values()) {
          await client.deleteDocument(target.bank, doc.id);
          deletedDocIds.add(doc.id);
          deletedDocuments.push({ bank: target.bank, documentId: doc.id });
        }
        const affected: string[] = [];
        const matchedObservations: string[] = [];
        for (const memory of memories.values()) {
          if (!mentionsAbout(memory, about)) continue;
          if (memory.document_id && deletedDocIds.has(memory.document_id)) continue;
          if (memory.type === "observation") {
            matchedObservations.push(memory.id);
            for (const sourceId of memory.source_memory_ids ?? memory.source_fact_ids ?? []) affected.push(sourceId);
            continue;
          }
          if (memory.state === "invalidated") continue;
          await client.updateMemoryState(target.bank, memory.id, { state: "invalidated", reason: "forget" });
          invalidatedMemories.push({ bank: target.bank, memoryId: memory.id });
          affected.push(memory.id);
        }
        if (deletedDocIds.size > 0 || affected.length > 0 || matchedObservations.length > 0) {
          await client.refreshDerived(target.bank, affected);
          refreshedBanks.push(target.bank);
        }
        const check = await client.recall(target.bank, recallBody(about, 1000, target.groups, ctx.now));
        if ((check.results ?? []).some((item) => mentionsAbout(item, about))) verified = false;
      }
      deps.log?.(suppressed.scrubLog(
        `forget: documents=${deletedDocuments.length} invalidated=${invalidatedMemories.length} refreshed=${refreshedBanks.length} verified=${verified}`,
      ));
      return { ok: true, deletedDocuments, invalidatedMemories, refreshedBanks, verified };
    } catch (error) {
      return { ok: false, error: messageOf(error, suppressed), ...empty };
    }
  }

  function boundedTime(value: unknown, end: boolean, nowMs: number): number | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string") throw new Error("since/until must be strings");
    const parsed = end ? parseUntil(value, nowMs) : parseSince(value, nowMs);
    if (parsed === null) throw new Error("since/until could not be parsed");
    return parsed;
  }

  async function sessionSearch(argsInput: SessionSearchArgs, ctx: MemoryToolContext): Promise<SessionSearchResult> {
    if (ctx.memoryEnabled === false) return { ...disabledResult(), hits: [], count: 0 };
    try {
      const args = asObject(argsInput);
      rejectUnknown(args, ["query", "since", "until", "thread_id", "message_id", "limit"]);
      const allowed = [...new Set((ctx.chatThreadIds.length ? ctx.chatThreadIds : [ctx.threadId]))];
      if (!allowed.includes(ctx.threadId)) allowed.unshift(ctx.threadId);
      const threadId = typeof args.thread_id === "string" && args.thread_id.trim() ? args.thread_id.trim() : undefined;
      const messageId = typeof args.message_id === "string" && args.message_id.trim() ? args.message_id.trim() : undefined;
      if (threadId && !allowed.includes(threadId)) throw new Error("that thread is not readable from this conversation");
      if (threadId && messageId) {
        if (!deps.messages) throw new Error("message store is not available");
        const message = await deps.messages.readMessage(threadId, messageId);
        if (!message) throw new Error("message not found");
        const text = suppressed.filterText(message.text).slice(0, 8000);
        return {
          ok: true,
          kind: "message",
          hits: [],
          count: 1,
          threadId,
          messageId,
          text,
          ...(message.role ? { role: message.role } : {}),
          ...(message.at !== undefined ? { at: String(message.at) } : {}),
        };
      }
      if (messageId && !threadId) throw new Error("message_id needs thread_id");
      const query = typeof args.query === "string" ? args.query.trim() : "";
      const nowMs = Date.parse(ctx.now);
      const sinceMs = boundedTime(args.since, false, nowMs);
      const untilMs = boundedTime(args.until, true, nowMs);
      if (!query && sinceMs === undefined && untilMs === undefined) throw new Error("session_search needs a query or a since span");
      const limit = positiveInt(args.limit, 12, "limit", 25);
      const selectedThreads = threadId ? [threadId] : allowed;
      const groups = chatTagGroups(selectedThreads);
      const scope = createTurnMemoryScope(ctx.host, ctx.botId, ctx.threadId, true);
      const recallQuery = query || "recent conversation";
      const temporalWindow = sinceMs !== undefined || untilMs !== undefined
        ? {
            ...(sinceMs !== undefined ? { start: new Date(sinceMs).toISOString() } : {}),
            ...(untilMs !== undefined ? { end: new Date(untilMs).toISOString() } : {}),
          }
        : undefined;
      const responses = await Promise.all(scope.readBanks.map(async (bank) => ({
        bank,
        response: await client.recall(bank, {
          ...recallBody(recallQuery, 2000, groups, ctx.now),
          ...(temporalWindow ? { temporal_window: temporalWindow } : {}),
        }),
      })));
      const hits: SessionSearchHit[] = [];
      const seen = new Set<string>();
      for (const { bank, response } of responses) {
        const filtered = suppressed.filterRecallResults(response.results ?? []);
        for (const item of filtered) {
          const meta = item.metadata ?? {};
          let hitThread = typeof meta.threadId === "string" ? meta.threadId : undefined;
          let hitMessage = typeof meta.messageId === "string" ? meta.messageId : undefined;
          if ((!hitThread || !hitMessage) && typeof item.document_id === "string" && item.document_id.startsWith("chat:")) {
            const rest = item.document_id.slice("chat:".length);
            const split = rest.indexOf(":");
            if (split > 0) {
              hitThread ??= rest.slice(0, split);
              hitMessage ??= rest.slice(split + 1);
            }
          }
          if (!hitThread || !hitMessage || !selectedThreads.includes(hitThread)) continue;
          const at = typeof meta.at === "string" ? meta.at : item.mentioned_at ?? undefined;
          const atMs = at ? Date.parse(at) : NaN;
          if (Number.isFinite(atMs)) {
            if (sinceMs !== undefined && atMs < sinceMs) continue;
            if (untilMs !== undefined && atMs > untilMs) continue;
          }
          const key = `${hitThread}:${hitMessage}`;
          if (seen.has(key)) continue;
          seen.add(key);
          hits.push({
            bank,
            id: item.id,
            threadId: hitThread,
            messageId: hitMessage,
            ...(item.document_id ? { documentId: item.document_id } : {}),
            ...(typeof meta.role === "string" ? { role: meta.role } : {}),
            ...(at ? { at } : {}),
            snippet: suppressed.filterText(item.text),
            ...(item.type ? { type: item.type } : {}),
          });
        }
      }
      hits.sort((left, right) => (Date.parse(right.at ?? "") || 0) - (Date.parse(left.at ?? "") || 0));
      const limited = hits.slice(0, limit);
      deps.log?.(suppressed.scrubLog(`session_search: threads=${selectedThreads.length} hits=${limited.length}`));
      return { ok: true, kind: "hits", hits: limited, count: limited.length };
    } catch (error) {
      return { ok: false, error: messageOf(error, suppressed), hits: [], count: 0 };
    }
  }

  return {
    definitions: MEMORY_TOOL_DEFINITIONS,
    remember,
    recall,
    reflect,
    forget,
    sessionSearch,
    retainMission: () => retainMissionFor(suppressed),
  };
}
