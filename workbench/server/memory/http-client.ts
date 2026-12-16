// HTTP-only Hindsight client: baseUrl + bearer token, injectable fetch, and no Python or in-process assumption.
import { assertFilteredRecallRequest, assertScopeIntegrity } from "./policy.ts";
import type {
  ClearObservationsResponse,
  ConsolidationResponse,
  CreatePageRequest,
  CreatePageResponse,
  DocumentResponse,
  HindsightOperation,
  ListDocumentsQuery,
  ListDocumentsResponse,
  ListMemoriesQuery,
  ListMemoriesResponse,
  MemoryUnit,
  PageResponse,
  PageTreeResponse,
  RecallRequest,
  RecallResponse,
  ReflectRequest,
  ReflectResponse,
  RefreshResponse,
  RetainRequest,
  RetainResponse,
  TransferConflictMode,
  TransferImportSubmitResponse,
  UpdateMemoryStateRequest,
} from "./types.ts";

export type HindsightFetch = (input: string, init?: RequestInit) => Promise<Response>;

export class HindsightHttpError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;

  constructor(status: number, method: string, path: string, detail: string) {
    super(`Hindsight ${method} ${path} failed with HTTP ${status}${detail ? `: ${detail}` : ""}`);
    this.name = "HindsightHttpError";
    this.status = status;
    this.method = method;
    this.path = path;
  }
}

export class HindsightRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HindsightRequestError";
  }
}

export interface HindsightClientOptions {
  baseUrl: string;
  token: string;
  fetch?: HindsightFetch;
  timeoutMs?: number;
}

type QueryValue = string | number | boolean | undefined | readonly string[] | null;

function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const entry of value) params.append(key, String(entry));
    } else {
      params.set(key, String(value));
    }
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

function validateRetainRequest(request: RetainRequest): void {
  if (!request || !Array.isArray(request.items) || request.items.length === 0) throw new HindsightRequestError("retain requires at least one item");
  for (const item of request.items) {
    if (typeof item.content !== "string" || !item.content.trim()) throw new HindsightRequestError("retain item content must be non-empty");
    if (typeof item.document_id !== "string" || !item.document_id.trim()) throw new HindsightRequestError("retain item document_id is required");
    if (!Array.isArray(item.tags) || item.tags.length === 0) throw new HindsightRequestError("retain item tags are required; untagged documents are forbidden");
    if (!Array.isArray(item.observation_scopes) || item.observation_scopes.length === 0) {
      throw new HindsightRequestError("retain item observation_scopes are required; shared/untagged scopes are forbidden");
    }
    try {
      assertScopeIntegrity({ tags: item.tags, observationScopes: item.observation_scopes });
    } catch (error) {
      throw new HindsightRequestError(error instanceof Error ? error.message : "invalid memory scope");
    }
  }
}

export interface RefreshDerivedResult {
  clearedObservations: string[];
  consolidation: ConsolidationResponse;
  refreshedPages: string[];
}

export interface HindsightRequestOptions {
  signal?: AbortSignal;
}

export interface HindsightClient {
  readonly baseUrl: string;
  retain(bank: string, request: RetainRequest): Promise<RetainResponse>;
  recall(bank: string, request: RecallRequest, options?: HindsightRequestOptions): Promise<RecallResponse>;
  reflect(bank: string, request: ReflectRequest): Promise<ReflectResponse>;
  listMemories(bank: string, query?: ListMemoriesQuery): Promise<ListMemoriesResponse>;
  getMemory(bank: string, memoryId: string): Promise<MemoryUnit>;
  updateMemoryState(bank: string, memoryId: string, request: UpdateMemoryStateRequest): Promise<MemoryUnit>;
  clearMemoryObservations(bank: string, memoryId: string): Promise<ClearObservationsResponse>;
  consolidate(bank: string): Promise<ConsolidationResponse>;
  listDocuments(bank: string, query?: ListDocumentsQuery): Promise<ListDocumentsResponse>;
  getDocument(bank: string, documentId: string, options?: HindsightRequestOptions): Promise<DocumentResponse>;
  deleteDocument(bank: string, documentId: string): Promise<{ deleted?: boolean }>;
  getPage(bank: string, pageId: string, options?: HindsightRequestOptions): Promise<PageResponse>;
  pageTree(bank: string, options?: HindsightRequestOptions): Promise<PageTreeResponse>;
  refreshMentalModel(bank: string, mentalModelId: string): Promise<RefreshResponse>;
  createPage(bank: string, request: CreatePageRequest): Promise<CreatePageResponse>;
  refreshDerived(bank: string, memoryIds: readonly string[]): Promise<RefreshDerivedResult>;
  importTransfer(bank: string, archive: Uint8Array, options?: { documentConflict?: TransferConflictMode }): Promise<{ status: number; operationId: string }>;
  exportTransfer(bank: string): Promise<Uint8Array>;
  health(): Promise<{ status?: string; [key: string]: unknown }>;
  getOperation(bank: string, operationId: string): Promise<HindsightOperation>;
}

function flattenPages(nodes: readonly PageTreeResponse["roots"][number][], out: PageTreeResponse["roots"] = []): PageTreeResponse["roots"] {
  for (const node of nodes) {
    out.push(node);
    if (node.children?.length) flattenPages(node.children, out);
  }
  return out;
}

export function createHindsightClient(options: HindsightClientOptions): HindsightClient {
  const rawBase = options.baseUrl.trim().replace(/\/+$/, "");
  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBase);
  } catch {
    throw new HindsightRequestError("baseUrl must be a valid http(s) URL");
  }
  if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") throw new HindsightRequestError("baseUrl must use http or https");
  const token = options.token.trim();
  if (!token) throw new HindsightRequestError("a non-empty bearer token is required");
  const baseUrl = rawBase;
  const fetchImpl: HindsightFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function request<T>(method: string, path: string, input: { query?: Record<string, QueryValue>; body?: unknown } = {}, options?: HindsightRequestOptions): Promise<T> {
    const url = `${baseUrl}${path}${buildQuery(input.query)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    const signal = options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(input.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
        signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const record = payload && typeof payload === "object" ? payload as { detail?: unknown; error?: unknown } : null;
      const detail = typeof record?.detail === "string" ? record.detail : typeof record?.error === "string" ? record.error : "";
      throw new HindsightHttpError(response.status, method, path, detail.slice(0, 300));
    }
    return (payload ?? {}) as T;
  }

  const bankPath = (bank: string) => {
    if (typeof bank !== "string" || !bank.trim()) throw new HindsightRequestError("bank id is required");
    return `/v1/default/banks/${encodeURIComponent(bank)}`;
  };
  const one = (segment: string, label: string) => {
    if (typeof segment !== "string" || !segment.trim()) throw new HindsightRequestError(`${label} is required`);
    return encodeURIComponent(segment);
  };

  const client: HindsightClient = {
    baseUrl,
    async retain(bank, requestBody) {
      validateRetainRequest(requestBody);
      return request<RetainResponse>("POST", `${bankPath(bank)}/memories`, { body: requestBody });
    },
    async recall(bank, requestBody, options) {
      if (!requestBody || typeof requestBody.query !== "string" || !requestBody.query.trim()) throw new HindsightRequestError("recall query must be non-empty");
      try {
        assertFilteredRecallRequest(requestBody);
      } catch (error) {
        throw new HindsightRequestError(error instanceof Error ? error.message : "recall requires tag_groups");
      }
      if (Object.prototype.hasOwnProperty.call(requestBody, "tags")) throw new HindsightRequestError("recall must use tag_groups, not tags");
      return request<RecallResponse>("POST", `${bankPath(bank)}/memories/recall`, { body: requestBody }, options);
    },
    async reflect(bank, requestBody) {
      if (!requestBody || typeof requestBody.query !== "string" || !requestBody.query.trim()) throw new HindsightRequestError("reflect query must be non-empty");
      try {
        assertFilteredRecallRequest(requestBody);
      } catch (error) {
        throw new HindsightRequestError(error instanceof Error ? error.message : "reflect requires tag_groups");
      }
      if (Object.prototype.hasOwnProperty.call(requestBody, "tags")) throw new HindsightRequestError("reflect must use tag_groups, not tags");
      return request<ReflectResponse>("POST", `${bankPath(bank)}/reflect`, { body: requestBody });
    },
    async listMemories(bank, query = {}) {
      return request<ListMemoriesResponse>("GET", `${bankPath(bank)}/memories/list`, {
        query: {
          q: query.q,
          tags: query.tags,
          tags_match: query.tagsMatch,
          state: query.state,
          type: query.type,
          document_id: query.documentId,
          limit: query.limit,
          offset: query.offset,
        },
      });
    },
    async getMemory(bank, memoryId) {
      return request<MemoryUnit>("GET", `${bankPath(bank)}/memories/${one(memoryId, "memoryId")}`);
    },
    async updateMemoryState(bank, memoryId, update) {
      if (update.state !== "invalidated" && update.state !== "valid") throw new HindsightRequestError("memory state must be invalidated or valid");
      const body: Record<string, string> = { state: update.state };
      if (update.reason?.trim()) body.reason = update.reason.trim();
      return request<MemoryUnit>("PATCH", `${bankPath(bank)}/memories/${one(memoryId, "memoryId")}`, { body });
    },
    async clearMemoryObservations(bank, memoryId) {
      return request<ClearObservationsResponse>("DELETE", `${bankPath(bank)}/memories/${one(memoryId, "memoryId")}/observations`);
    },
    async consolidate(bank) {
      return request<ConsolidationResponse>("POST", `${bankPath(bank)}/consolidate`, { body: {} });
    },
    async listDocuments(bank, query = {}) {
      return request<ListDocumentsResponse>("GET", `${bankPath(bank)}/documents`, {
        query: {
          q: query.q,
          tags: query.tags,
          tags_match: query.tagsMatch,
          tag_groups: query.tagGroups ? JSON.stringify(query.tagGroups) : undefined,
          limit: query.limit,
          offset: query.offset,
        },
      });
    },
    async getDocument(bank, documentId, options) {
      return request<DocumentResponse>("GET", `${bankPath(bank)}/documents/${one(documentId, "documentId")}`, {}, options);
    },
    async deleteDocument(bank, documentId) {
      return request<{ deleted?: boolean }>("DELETE", `${bankPath(bank)}/documents/${one(documentId, "documentId")}`);
    },
    async getPage(bank, pageId, options) {
      return request<PageResponse>("GET", `${bankPath(bank)}/pages/${one(pageId, "pageId")}`, {}, options);
    },
    async pageTree(bank, options) {
      return request<PageTreeResponse>("GET", `${bankPath(bank)}/pages/tree`, {}, options);
    },
    async refreshMentalModel(bank, mentalModelId) {
      return request<RefreshResponse>("POST", `${bankPath(bank)}/mental-models/${one(mentalModelId, "mentalModelId")}/refresh`, { body: { mode: "full" } });
    },
    async createPage(bank, requestBody) {
      return request<CreatePageResponse>("POST", `${bankPath(bank)}/pages`, { body: requestBody });
    },
    async refreshDerived(bank, memoryIds) {
      const clearedObservations: string[] = [];
      for (const memoryId of new Set(memoryIds)) {
        await client.clearMemoryObservations(bank, memoryId);
        clearedObservations.push(memoryId);
      }
      const consolidation = await client.consolidate(bank);
      const refreshedPages: string[] = [];
      const tree = await client.pageTree(bank).catch((error: unknown) => {
        if (error instanceof HindsightHttpError && error.status === 404) return { roots: [] };
        throw error;
      });
      for (const node of flattenPages(tree.roots)) {
        if (node.kind !== "page" || !node.mental_model_id) continue;
        if (node.name !== "Core memory" && !(node.tags ?? []).includes("scope:bot")) continue;
        await client.refreshMentalModel(bank, node.mental_model_id);
        refreshedPages.push(node.id);
      }
      return { clearedObservations, consolidation, refreshedPages };
    },
    async importTransfer(bank, archive, opts = {}) {
      const conflict: TransferConflictMode = opts.documentConflict ?? "skip";
      if (conflict !== "skip" && conflict !== "replace" && conflict !== "new-id") throw new HindsightRequestError("documentConflict must be skip, replace or new-id");
      if (!(archive instanceof Uint8Array) || archive.byteLength === 0) throw new HindsightRequestError("a non-empty transfer archive is required");
      const path = `${bankPath(bank)}/transfer/import`;
      const url = `${baseUrl}${path}?mode=merge&document_conflict=${encodeURIComponent(conflict)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(timeoutMs, 120_000));
      timer.unref?.();
      const form = new FormData();
      form.append("file", new Blob([Buffer.from(archive)], { type: "application/zip" }), "transfer.zip");
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
          body: form,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      const text = await response.text();
      let payload: unknown = null;
      if (text) {
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          payload = null;
        }
      }
      if (!response.ok) {
        const record = payload && typeof payload === "object" ? payload as { detail?: unknown; error?: unknown } : null;
        const detail = typeof record?.detail === "string" ? record.detail : typeof record?.error === "string" ? record.error : "";
        throw new HindsightHttpError(response.status, "POST", path, detail.slice(0, 300));
      }
      const operationId = (payload as TransferImportSubmitResponse | null)?.operation_id;
      if (typeof operationId !== "string" || !operationId.trim()) throw new HindsightRequestError("transfer import response is missing operation_id");
      return { status: response.status, operationId };
    },
    async exportTransfer(bank) {
      const path = `${bankPath(bank)}/transfer/export`;
      const submitted = await request<{ operation_id?: string }>("POST", path, {
        query: { include_data: true, include_bank_config: true, include_history: false },
        body: {},
      });
      const operationId = submitted.operation_id;
      if (typeof operationId !== "string" || !operationId.trim()) throw new HindsightRequestError("transfer export response is missing operation_id");
      const deadline = Date.now() + 120_000;
      let downloadUrl = "";
      while (Date.now() < deadline) {
        const operation = await client.getOperation(bank, operationId);
        if (operation.status === "completed") {
          const meta = (operation.result_metadata ?? {}) as Record<string, unknown>;
          const url = typeof meta.download_url === "string" ? meta.download_url : typeof meta.archive_url === "string" ? meta.archive_url : "";
          if (!url) throw new HindsightRequestError("transfer export completed without download_url");
          downloadUrl = url;
          break;
        }
        if (operation.status === "failed" || operation.status === "cancelled") {
          throw new HindsightHttpError(502, "POST", path, `export ${operation.status}: ${operation.error_message ?? ""}`.trim());
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!downloadUrl) throw new HindsightRequestError("transfer export timed out");
      const url = downloadUrl.startsWith("http") ? downloadUrl : `${baseUrl}${downloadUrl}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120_000);
      timer.unref?.();
      let response: Response;
      try {
        response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/zip" }, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw new HindsightHttpError(response.status, "GET", "/transfer/export/download", "");
      return new Uint8Array(await response.arrayBuffer());
    },
    async health() {
      return request<{ status?: string; [key: string]: unknown }>("GET", "/health");
    },
    async getOperation(bank, operationId) {
      return request<HindsightOperation>("GET", `${bankPath(bank)}/operations/${one(operationId, "operationId")}`);
    },
  };
  return client;
}
