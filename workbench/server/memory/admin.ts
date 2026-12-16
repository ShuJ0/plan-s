// Hindsight-only memory administration: overview, items/documents CRUD, Core Page refresh, export/import.
// No legacy memory files are read or written here.
import { HindsightHttpError, type HindsightClient } from "./http-client.ts";
import { assertScopeIntegrity, botMemoryScope, logScope, threadNoteScope, chatScope, userScope } from "./policy.ts";
import type { SuppressedPolicy } from "./suppressed.ts";
import type {
  DocumentResponse,
  HindsightOperation,
  ListDocumentsQuery,
  ListMemoriesQuery,
  MemoryUnit,
  PageResponse,
  PageTreeResponse,
  RetainItem,
  TransferConflictMode,
} from "./types.ts";

export interface MemoryItemView {
  id: string;
  text: string;
  type?: string;
  state?: "valid" | "invalidated";
  tags: string[];
  documentId?: string;
  mentionedAt?: string;
  occurredStart?: string;
  occurredEnd?: string;
  context?: string;
  metadata?: Record<string, string>;
}

export interface MemoryDocumentView {
  id: string;
  text?: string;
  tags: string[];
  memoryCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CorePageView {
  id: string;
  name: string;
  body: string;
  timestamp?: string;
}

export interface MemoryOverviewCounts {
  memories: number;
  invalidated: number;
  documents: number;
}

export class MemoryAdminError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "MemoryAdminError";
    this.status = status;
  }
}

export function memoryHealthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|aborted|timeout|socket hang up/i.test(message)
    ? `Hindsight memory is unavailable: ${message}`
    : message;
}

function flattenPages(nodes: readonly PageTreeResponse["roots"][number][], out: PageTreeResponse["roots"] = []): PageTreeResponse["roots"] {
  for (const node of nodes) {
    out.push(node);
    if (node.children?.length) flattenPages(node.children, out);
  }
  return out;
}

function stringMetadata(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === null || entry === undefined) continue;
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") out[key] = String(entry);
  }
  return Object.keys(out).length ? out : undefined;
}

function parseScopes(value: MemoryUnit["observation_scopes"], tags: string[]): string[][] {
  if (Array.isArray(value)) return value.map((entry) => Array.isArray(entry) ? entry.map(String) : [String(entry)]).filter((entry) => entry.length > 0);
  return scopesFromTags(tags);
}

export function scopesFromTags(tags: readonly string[]): string[][] {
  if (tags.includes("scope:user")) return [["scope:user"]];
  if (tags.includes("scope:bot")) return [["scope:bot"]];
  if (tags.some((tag) => tag.startsWith("day:"))) return [["scope:log", "day:*"]];
  if (tags.some((tag) => tag.startsWith("tnote:"))) return [["scope:thread", "tnote:*"]];
  if (tags.some((tag) => tag.startsWith("chat:"))) return [["scope:chat", "chat:*"]];
  return [["scope:bot"]];
}

function scopeForTags(tags: readonly string[]): { tags: string[]; observationScopes: string[][] } {
  const copy = [...tags];
  const observationScopes = scopesFromTags(copy);
  try {
    assertScopeIntegrity({ tags: copy, observationScopes });
    return { tags: copy, observationScopes };
  } catch {
    if (copy.includes("scope:log") && copy.some((tag) => tag.startsWith("day:"))) return logScope(copy.find((tag) => tag.startsWith("day:"))!.slice("day:".length));
    if (copy.includes("scope:thread") && copy.some((tag) => tag.startsWith("tnote:"))) return threadNoteScope(copy.find((tag) => tag.startsWith("tnote:"))!.slice("tnote:".length));
    if (copy.includes("scope:chat") && copy.some((tag) => tag.startsWith("chat:"))) return chatScope(copy.find((tag) => tag.startsWith("chat:"))!.slice("chat:".length));
    if (copy.includes("scope:user")) return userScope({ learned: copy.includes("kind:learned") });
    return botMemoryScope();
  }
}

function mapMemory(item: MemoryUnit, suppressed: SuppressedPolicy): MemoryItemView {
  const tags = item.tags ? [...item.tags] : [];
  return {
    id: item.id,
    text: suppressed.filterText(item.text ?? ""),
    ...(item.type || item.fact_type ? { type: item.type ?? item.fact_type } : {}),
    ...(item.state ? { state: item.state } : {}),
    tags,
    ...(item.document_id ? { documentId: item.document_id } : {}),
    ...(item.mentioned_at ? { mentionedAt: item.mentioned_at } : {}),
    ...(item.occurred_start ? { occurredStart: item.occurred_start } : {}),
    ...(item.occurred_end ? { occurredEnd: item.occurred_end } : {}),
    ...(item.context ? { context: suppressed.filterText(item.context) } : {}),
    ...(stringMetadata(item.metadata) ? { metadata: stringMetadata(item.metadata) } : {}),
  };
}

function filterItem(item: MemoryItemView): boolean {
  return !item.text.includes("[已遗忘]");
}

export function createMemoryAdmin(client: HindsightClient, suppressed: SuppressedPolicy) {
  async function waitOperation(bank: string, operationId: string | null | undefined, timeoutMs = 120_000): Promise<HindsightOperation> {
    if (!operationId) return { status: "completed" };
    const deadline = Date.now() + timeoutMs;
    let last: HindsightOperation = { status: "pending" };
    while (Date.now() < deadline) {
      const operation = await client.getOperation(bank, operationId);
      last = operation;
      if (operation.status === "completed") return operation;
      if (operation.status === "failed" || operation.status === "cancelled") {
        throw new MemoryAdminError(`Hindsight operation ${operation.status}: ${operation.error_message ?? ""}`.trim(), 502);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new MemoryAdminError(`Hindsight operation timed out (last ${last.status})`, 504);
  }

  async function corePage(bank: string): Promise<CorePageView | null> {
    try {
      const tree = await client.pageTree(bank);
      const node = flattenPages(tree.roots).find((entry) => entry.kind === "page" && entry.name === "Core memory")
        ?? flattenPages(tree.roots).find((entry) => entry.kind === "page" && (entry.tags ?? []).includes("scope:bot"));
      if (!node) return null;
      const page: PageResponse = await client.getPage(bank, node.id);
      const filtered = suppressed.filterPage(page);
      return {
        id: page.id,
        name: suppressed.filterText(page.name),
        body: (filtered.body ?? filtered.markdown ?? "").trim(),
        ...(page.timestamp ? { timestamp: page.timestamp } : {}),
      };
    } catch (error) {
      if (error instanceof HindsightHttpError && error.status === 404) return null;
      throw error;
    }
  }

  async function refreshCorePage(bank: string): Promise<CorePageView | null> {
    const tree = await client.pageTree(bank);
    const existing = flattenPages(tree.roots).find((node) => node.kind === "page" && node.name === "Core memory");
    if (existing) {
      if (existing.mental_model_id) {
        const refresh = await client.refreshMentalModel(bank, existing.mental_model_id);
        await waitOperation(bank, refresh.operation_id);
      }
      return corePage(bank);
    }
    const created = await client.createPage(bank, {
      name: "Core memory",
      source_query: "Summarize the durable facts, preferences and decisions that matter for future work in at most 6 short bullet points (under 500 characters total). No preamble, no table, no secrets.",
      tags: ["scope:bot"],
      max_tokens: 2000,
    });
    await waitOperation(bank, created.operation_id);
    if (created.mental_model_id) {
      const refresh = await client.refreshMentalModel(bank, created.mental_model_id);
      await waitOperation(bank, refresh.operation_id);
    }
    return corePage(bank);
  }

  async function counts(bank: string): Promise<MemoryOverviewCounts> {
    const [all, invalid, docs] = await Promise.all([
      client.listMemories(bank, { limit: 1 }).catch(() => ({ items: [], total: 0 })),
      client.listMemories(bank, { limit: 1, state: "invalidated" }).catch(() => ({ items: [], total: 0 })),
      client.listDocuments(bank, { limit: 1 }).catch(() => ({ items: [], total: 0 })),
    ]);
    return {
      memories: typeof all.total === "number" ? all.total : all.items.length,
      invalidated: typeof invalid.total === "number" ? invalid.total : invalid.items.length,
      documents: typeof docs.total === "number" ? docs.total : docs.items.length,
    };
  }

  async function listItems(bank: string, query: { q?: string; state?: "valid" | "invalidated"; limit?: number; offset?: number } = {}): Promise<{ items: MemoryItemView[]; total?: number }> {
    const request: ListMemoriesQuery = {
      ...(query.q?.trim() ? { q: query.q.trim() } : {}),
      ...(query.state ? { state: query.state } : {}),
      limit: Math.min(Math.max(query.limit ?? 100, 1), 500),
      offset: Math.max(query.offset ?? 0, 0),
    };
    const response = await client.listMemories(bank, request);
    return {
      items: response.items.map((item) => mapMemory(item, suppressed)).filter(filterItem),
      ...(typeof response.total === "number" ? { total: response.total } : {}),
    };
  }

  async function listDocuments(bank: string, query: { q?: string; limit?: number; offset?: number } = {}): Promise<{ items: MemoryDocumentView[]; total?: number }> {
    const request: ListDocumentsQuery = {
      ...(query.q?.trim() ? { q: query.q.trim() } : {}),
      limit: Math.min(Math.max(query.limit ?? 100, 1), 500),
      offset: Math.max(query.offset ?? 0, 0),
    };
    const response = await client.listDocuments(bank, request);
    return {
      items: response.items.map((item) => ({
        id: item.id,
        ...(typeof item.original_text === "string" ? { text: suppressed.filterText(item.original_text) } : {}),
        tags: item.tags ? [...item.tags] : [],
        memoryCount: item.memory_unit_count ?? 0,
        ...(item.created_at ? { createdAt: item.created_at } : {}),
        ...(item.updated_at ? { updatedAt: item.updated_at } : {}),
      })),
      ...(typeof response.total === "number" ? { total: response.total } : {}),
    };
  }

  async function getDocument(bank: string, documentId: string): Promise<MemoryDocumentView | null> {
    try {
      const doc: DocumentResponse = await client.getDocument(bank, documentId);
      return {
        id: doc.id,
        ...(typeof doc.original_text === "string" ? { text: suppressed.filterText(doc.original_text) } : {}),
        tags: doc.tags ? [...doc.tags] : [],
        memoryCount: doc.memory_unit_count ?? 0,
        ...(doc.created_at ? { createdAt: doc.created_at } : {}),
        ...(doc.updated_at ? { updatedAt: doc.updated_at } : {}),
      };
    } catch (error) {
      if (error instanceof HindsightHttpError && error.status === 404) return null;
      throw error;
    }
  }

  function cleanText(text: unknown): string {
    if (typeof text !== "string" || !text.trim()) throw new MemoryAdminError("text is required");
    const clean = suppressed.filterText(text.trim());
    if (!clean || suppressed.matches(text)) throw new MemoryAdminError("text is blocked by the forget policy");
    return clean;
  }

  async function createDocument(bank: string, documentId: string, text: unknown): Promise<MemoryDocumentView> {
    if (typeof documentId !== "string" || !documentId.trim() || /[\s/]/.test(documentId.trim())) throw new MemoryAdminError("documentId must be a non-empty id without whitespace or slashes");
    const clean = cleanText(text);
    const scope = botMemoryScope();
    await client.retain(bank, {
      items: [{ content: clean, document_id: documentId.trim(), tags: scope.tags, observation_scopes: scope.observationScopes, update_mode: "replace" }],
    });
    return (await getDocument(bank, documentId.trim())) ?? { id: documentId.trim(), text: clean, tags: scope.tags, memoryCount: 0 };
  }

  async function editDocument(bank: string, documentId: string, text: unknown): Promise<MemoryDocumentView> {
    const clean = cleanText(text);
    const existing = await client.getDocument(bank, documentId);
    if (!existing) throw new MemoryAdminError("no such document", 404);
    const tags = existing.tags?.length ? [...existing.tags] : ["scope:bot"];
    if (tags.includes("scope:chat") || tags.includes("scope:thread")) throw new MemoryAdminError("chat and thread documents are read-only here");
    const scope = scopeForTags(tags);
    const item: RetainItem = {
      content: clean,
      document_id: documentId,
      tags: scope.tags,
      observation_scopes: scope.observationScopes,
      ...(stringMetadata(existing.document_metadata) ? { metadata: stringMetadata(existing.document_metadata) } : {}),
      update_mode: "replace",
    };
    await client.retain(bank, { items: [item] });
    const updated = await getDocument(bank, documentId);
    return updated ?? { id: documentId, text: clean, tags: scope.tags, memoryCount: 0 };
  }

  async function deleteDocument(bank: string, documentId: string): Promise<{ deleted: boolean }> {
    try {
      await client.deleteDocument(bank, documentId);
    } catch (error) {
      if (!(error instanceof HindsightHttpError && error.status === 404)) throw error;
    }
    await client.refreshDerived(bank, []).catch(() => undefined);
    return { deleted: true };
  }

  async function updateItemState(bank: string, memoryId: string, state: unknown, reason?: string): Promise<MemoryItemView> {
    if (state !== "valid" && state !== "invalidated") throw new MemoryAdminError("state must be valid or invalidated");
    const updated = await client.updateMemoryState(bank, memoryId, {
      state,
      ...(reason?.trim() ? { reason: reason.trim() } : state === "invalidated" ? { reason: "invalidated in settings" } : {}),
    });
    await client.refreshDerived(bank, [memoryId]).catch(() => undefined);
    return mapMemory(updated, suppressed);
  }

  async function editItem(bank: string, memoryId: string, text: unknown): Promise<MemoryItemView> {
    const clean = cleanText(text);
    const item = await client.getMemory(bank, memoryId);
    const tags = item.tags?.length ? [...item.tags] : ["scope:bot"];
    if (tags.includes("scope:chat")) throw new MemoryAdminError("chat memories are read-only here");
    const observationScopes = parseScopes(item.observation_scopes, tags);
    const scope = { tags, observationScopes };
    try {
      assertScopeIntegrity(scope);
    } catch {
      Object.assign(scope, scopeForTags(tags));
    }
    const metadata = stringMetadata(item.metadata) ?? {};
    const documentId = `edit:${memoryId}:${Date.now()}`;
    await client.retain(bank, {
      items: [{
        content: clean,
        document_id: documentId,
        tags: scope.tags,
        observation_scopes: scope.observationScopes,
        metadata: { ...metadata, edited_from: memoryId },
        update_mode: "replace",
      }],
    });
    if ((item.state ?? "valid") === "valid") {
      await client.updateMemoryState(bank, memoryId, { state: "invalidated", reason: "replaced by edited fact" }).catch(() => undefined);
    }
    await client.refreshDerived(bank, [memoryId]).catch(() => undefined);
    const created = await client.listMemories(bank, { documentId, limit: 5 }).catch(() => ({ items: [] as MemoryUnit[] }));
    const replacement = created.items[0];
    if (replacement) return mapMemory(replacement, suppressed);
    return { id: documentId, text: clean, state: "valid", tags: scope.tags, documentId };
  }

  async function deleteItem(bank: string, memoryId: string): Promise<{ deleted: boolean }> {
    await client.getMemory(bank, memoryId);
    await client.updateMemoryState(bank, memoryId, { state: "invalidated", reason: "deleted in settings" });
    await client.refreshDerived(bank, [memoryId]).catch(() => undefined);
    return { deleted: true };
  }

  async function exportBank(bank: string): Promise<Uint8Array> {
    return client.exportTransfer(bank);
  }

  async function importBank(bank: string, archive: Uint8Array, conflict: TransferConflictMode = "skip"): Promise<{ operationId: string; status: string }> {
    if (!(archive instanceof Uint8Array) || archive.byteLength === 0) throw new MemoryAdminError("a non-empty archive is required");
    const submitted = await client.importTransfer(bank, archive, { documentConflict: conflict });
    const operation = await waitOperation(bank, submitted.operationId);
    return { operationId: submitted.operationId, status: operation.status };
  }

  async function health(): Promise<{ ok: boolean; status?: string; error?: string }> {
    try {
      const result = await client.health();
      const status = typeof result.status === "string" ? result.status : typeof result.health === "string" ? result.health : "ok";
      return { ok: !/down|error|unhealthy/i.test(status), status };
    } catch (error) {
      return { ok: false, error: memoryHealthError(error) };
    }
  }

  return {
    corePage,
    refreshCorePage,
    counts,
    listItems,
    listDocuments,
    getDocument,
    createDocument,
    editDocument,
    deleteDocument,
    updateItemState,
    editItem,
    deleteItem,
    exportBank,
    importBank,
    health,
  };
}

export type MemoryAdmin = ReturnType<typeof createMemoryAdmin>;
