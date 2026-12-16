// Offline fake HTTP Hindsight double for adapter tests. It listens on loopback and speaks the v1.3.2 routes.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { MemoryUnit, TagGroupNode, TagMatch } from "../memory/types.ts";

export interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  headers: IncomingMessage["headers"];
  body: unknown;
}

export interface FakeDocument {
  id: string;
  original_text: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  memory_unit_count: number;
}

export interface FakePage {
  id: string;
  name: string;
  tags: string[];
  description: string;
  body: string;
  markdown: string;
  mental_model_id: string;
}

export interface SeedMemoryInput {
  id?: string;
  text: string;
  type?: "world" | "experience" | "observation";
  tags?: string[];
  metadata?: Record<string, string>;
  document_id?: string;
  state?: "valid" | "invalidated";
  mentioned_at?: string;
  occurred_start?: string | null;
  occurred_end?: string | null;
  source_memory_ids?: string[];
  context?: string;
}

interface StoredMemory extends MemoryUnit {
  text: string;
  type: "world" | "experience" | "observation";
  tags: string[];
  metadata: Record<string, string>;
  document_id: string;
  state: "valid" | "invalidated";
  mentioned_at: string;
}

interface BankState {
  memories: Map<string, StoredMemory>;
  documents: Map<string, FakeDocument>;
  pages: Map<string, FakePage>;
}

function tagsMatch(tags: readonly string[], match: TagMatch, wanted: readonly string[]): boolean {
  const normalizedTags = tags.map((tag) => tag.toLowerCase());
  const wantedLower = wanted.map((tag) => tag.toLowerCase());
  const hasAll = wantedLower.every((tag) => normalizedTags.includes(tag));
  const hasAny = wantedLower.some((tag) => normalizedTags.includes(tag));
  switch (match) {
    case "any_strict":
      return tags.length > 0 && hasAny;
    case "any":
      return tags.length === 0 || hasAny;
    case "all_strict":
      return tags.length > 0 && hasAll;
    case "all":
      return tags.length === 0 ? wantedLower.length === 0 : hasAll;
    case "exact":
      return tags.length === wantedLower.length && hasAll;
  }
}

function matchesGroup(node: TagGroupNode, tags: readonly string[]): boolean {
  if ("tags" in node) return tagsMatch(tags, node.match, node.tags);
  if ("or" in node) return node.or.some((child) => matchesGroup(child, tags));
  if ("and" in node) return node.and.every((child) => matchesGroup(child, tags));
  return !matchesGroup(node.not, tags);
}

function matchesGroups(groups: readonly TagGroupNode[] | undefined, tags: readonly string[]): boolean {
  if (!groups || groups.length === 0) return true;
  return groups.every((group) => matchesGroup(group, tags));
}

function queryMatches(query: string | null | undefined, text: string, context = ""): boolean {
  if (!query || !query.trim()) return true;
  const needle = query.trim().toLowerCase();
  const haystack = `${text} ${context}`.toLowerCase();
  if (haystack.includes(needle)) return true;
  const terms = needle.split(/\s+/).filter((term) => term.length > 0);
  if (terms.length > 1) return terms.some((term) => term.length >= 2 && haystack.includes(term));
  return false;
}

function asyncHandler(handler: (req: IncomingMessage, res: ServerResponse, body: string) => Promise<void> | void) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      void Promise.resolve()
        .then(() => handler(req, res, Buffer.concat(chunks).toString("utf8")))
        .catch((error: unknown) => {
          if (!res.headersSent) {
            res.writeHead(500, { "content-type": "application/json" });
            res.end(JSON.stringify({ detail: error instanceof Error ? error.message : String(error) }));
          }
        });
    });
  };
}

export class FakeHindsight {
  readonly token: string;
  readonly requests: RecordedRequest[] = [];
  private server: Server | null = null;
  private currentBaseUrl = "";
  private readonly banks = new Map<string, BankState>();
  private sequence = 0;

  constructor(options: { token?: string } = {}) {
    this.token = options.token ?? "test-bearer-token";
  }

  private bank(bankId: string): BankState {
    let state = this.banks.get(bankId);
    if (!state) {
      state = { memories: new Map(), documents: new Map(), pages: new Map() };
      this.banks.set(bankId, state);
    }
    return state;
  }

  seedMemory(bankId: string, input: SeedMemoryInput): StoredMemory {
    const state = this.bank(bankId);
    const id = input.id ?? `seed-${++this.sequence}`;
    const memory: StoredMemory = {
      id,
      text: input.text,
      type: input.type ?? "world",
      tags: input.tags ? [...input.tags] : ["scope:bot"],
      metadata: { ...input.metadata },
      document_id: input.document_id ?? `doc-${id}`,
      state: input.state ?? "valid",
      mentioned_at: input.mentioned_at ?? "2026-12-15T10:00:00.000Z",
      ...(input.occurred_start !== undefined ? { occurred_start: input.occurred_start } : {}),
      ...(input.occurred_end !== undefined ? { occurred_end: input.occurred_end } : {}),
      ...(input.source_memory_ids ? { source_memory_ids: [...input.source_memory_ids] } : {}),
      ...(input.context !== undefined ? { context: input.context } : {}),
    };
    state.memories.set(id, memory);
    const doc = state.documents.get(memory.document_id);
    if (doc) {
      doc.memory_unit_count += 1;
    } else {
      state.documents.set(memory.document_id, {
        id: memory.document_id,
        original_text: input.text,
        tags: [...memory.tags],
        created_at: memory.mentioned_at,
        updated_at: memory.mentioned_at,
        memory_unit_count: 1,
      });
    }
    return memory;
  }

  seedDocument(bankId: string, doc: FakeDocument): void {
    this.bank(bankId).documents.set(doc.id, { ...doc, tags: [...doc.tags] });
  }

  seedPage(bankId: string, page: Partial<FakePage> & { name?: string; tags?: string[]; body?: string }): FakePage {
    const state = this.bank(bankId);
    const id = page.id ?? `page-${++this.sequence}`;
    const mentalModelId = page.mental_model_id ?? `mm-${++this.sequence}`;
    const stored: FakePage = {
      id,
      name: page.name ?? "Core memory",
      tags: page.tags ?? ["scope:bot"],
      description: page.description ?? "What do I remember?",
      body: page.body ?? "",
      markdown: page.markdown ?? page.body ?? "",
      mental_model_id: mentalModelId,
    };
    state.pages.set(id, stored);
    return stored;
  }

  memory(bankId: string, id: string): StoredMemory | undefined {
    return this.bank(bankId).memories.get(id);
  }

  memories(bankId: string): StoredMemory[] {
    return [...this.bank(bankId).memories.values()];
  }

  documents(bankId: string): FakeDocument[] {
    return [...this.bank(bankId).documents.values()];
  }

  pages(bankId: string): FakePage[] {
    return [...this.bank(bankId).pages.values()];
  }

  requestsMatching(method: string, pathPart: string): RecordedRequest[] {
    return this.requests.filter((request) => request.method === method && `${request.path}${request.search}`.includes(pathPart));
  }

  resetRequests(): void {
    this.requests.length = 0;
  }

  get baseUrl(): string {
    if (!this.currentBaseUrl) throw new Error("fake Hindsight has not started");
    return this.currentBaseUrl;
  }

  async start(): Promise<{ baseUrl: string; token: string }> {
    this.server = createServer(asyncHandler((req, res, rawBody) => this.handle(req, res, rawBody)));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", () => resolve()));
    const address = this.server.address() as AddressInfo;
    this.currentBaseUrl = `http://127.0.0.1:${address.port}`;
    return { baseUrl: this.currentBaseUrl, token: this.token };
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }

  private json(res: ServerResponse, status: number, payload: unknown): void {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  }

  private async handle(req: IncomingMessage, res: ServerResponse, rawBody: string): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    let body: unknown = null;
    if (rawBody) {
      try {
        body = JSON.parse(rawBody) as unknown;
      } catch {
        body = rawBody;
      }
    }
    const method = req.method ?? "GET";
    this.requests.push({ method, path: url.pathname, search: url.search, headers: req.headers, body });
    if (req.headers.authorization !== `Bearer ${this.token}`) {
      this.json(res, 401, { detail: "unauthorized" });
      return;
    }
    if (url.pathname === "/health" && method === "GET") {
      this.json(res, 200, { status: "ok" });
      return;
    }
    if (url.pathname.startsWith("/download/") && method === "GET") {
      res.writeHead(200, { "content-type": "application/zip" });
      res.end(Buffer.from("PK-fake-hindsight-export"));
      return;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments[0] !== "v1" || segments[1] !== "default" || segments[2] !== "banks" || !segments[3]) {
      this.json(res, 404, { detail: "not found" });
      return;
    }
    const bankId = decodeURIComponent(segments[3]);
    const rest = segments.slice(4).map((segment) => decodeURIComponent(segment));
    const tail = rest.join("/");
    if (tail === "memories" && method === "POST") return this.retain(bankId, body, res);
    if (tail === "memories/list" && method === "GET") return this.listMemories(bankId, url, res);
    if (tail === "memories/recall" && method === "POST") return this.recall(bankId, body, res);
    if (tail === "reflect" && method === "POST") return this.reflect(bankId, body, res);
    if (rest[0] === "memories" && rest[1] && rest[2] === "observations" && method === "DELETE") return this.clearObservations(bankId, rest[1], res);
    if (rest[0] === "memories" && rest[1] && rest.length === 2) {
      if (method === "GET") return this.getMemory(bankId, rest[1], res);
      if (method === "PATCH") return this.patchMemory(bankId, rest[1], body, res);
    }
    if (tail === "consolidate" && method === "POST") return this.json(res, 200, { operation_id: `op-${++this.sequence}`, deduplicated: false });
    if (tail === "documents" && method === "GET") return this.listDocuments(bankId, url, res);
    if (rest[0] === "documents" && rest[1]) {
      const docId = rest.slice(1).join("/");
      if (method === "GET") return this.getDocument(bankId, docId, res);
      if (method === "DELETE") return this.deleteDocument(bankId, docId, res);
      if (rest[rest.length - 1] === "reprocess" && method === "POST") {
        this.json(res, 200, { operation_id: `op-${++this.sequence}` });
        return;
      }
    }
    if (tail === "pages/tree" && method === "GET") return this.pageTree(bankId, res);
    if (tail === "pages" && method === "POST") return this.createPage(bankId, body, res);
    if (tail === "transfer/export" && method === "POST") return this.json(res, 200, { operation_id: `export-${bankId}` });
    if (tail === "transfer/import" && method === "POST") return this.json(res, 200, { operation_id: `import-${bankId}` });
    if (rest[0] === "operations" && rest[1] && method === "GET") {
      const id = rest[1];
      if (id.startsWith("export-")) return this.json(res, 200, { id, status: "completed", result_metadata: { download_url: `/download/${id}` } });
      return this.json(res, 200, { id, status: "completed", result_metadata: {} });
    }
    if (rest[0] === "pages" && rest[1] && method === "GET") return this.getPage(bankId, rest[1], res);
    if (rest[0] === "mental-models" && rest[1] && rest[2] === "refresh" && method === "POST") return this.refreshPage(bankId, rest[1], res);
    this.json(res, 404, { detail: "not found" });
  }

  private retain(bankId: string, rawBody: unknown, res: ServerResponse): void {
    const body = rawBody as { items?: Array<{ content?: string; document_id?: string; tags?: string[]; observation_scopes?: unknown; metadata?: Record<string, string>; timestamp?: string; update_mode?: string; context?: string }> };
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      this.json(res, 422, { detail: "items required" });
      return;
    }
    const state = this.bank(bankId);
    const now = new Date().toISOString();
    for (const item of body.items) {
      if (!item.content || !item.tags?.length || !Array.isArray(item.observation_scopes) || item.observation_scopes.length === 0) {
        this.json(res, 422, { detail: "tagged content with observation_scopes is required" });
        return;
      }
      const docId = item.document_id ?? `doc-${++this.sequence}`;
      const existing = state.documents.get(docId);
      let originalText = item.content;
      if (existing) {
        if (item.update_mode === "append") {
          originalText = `${existing.original_text}\n${item.content}`;
        } else {
          for (const [id, memory] of state.memories) if (memory.document_id === docId) state.memories.delete(id);
        }
      }
      const document: FakeDocument = {
        id: docId,
        original_text: originalText,
        tags: [...item.tags],
        created_at: existing?.created_at ?? item.timestamp ?? now,
        updated_at: item.timestamp ?? now,
        memory_unit_count: existing && item.update_mode === "append" ? existing.memory_unit_count : 0,
      };
      state.documents.set(docId, document);
      const memory: StoredMemory = {
        id: `mem-${++this.sequence}`,
        text: item.content,
        type: "world",
        tags: [...item.tags],
        metadata: { ...item.metadata },
        document_id: docId,
        state: "valid",
        mentioned_at: item.timestamp ?? now,
        ...(item.context !== undefined ? { context: item.context } : {}),
      };
      state.memories.set(memory.id, memory);
      document.memory_unit_count += 1;
    }
    this.json(res, 200, { success: true, bank_id: bankId, items_count: body.items.length, async: false });
  }

  private listMemories(bankId: string, url: URL, res: ServerResponse): void {
    const state = this.bank(bankId);
    const q = url.searchParams.get("q") ?? undefined;
    const wantedTags = url.searchParams.getAll("tags");
    const tagsMatchMode = (url.searchParams.get("tags_match") ?? "any") as TagMatch;
    const stateFilter = url.searchParams.get("state") ?? undefined;
    const typeFilter = url.searchParams.get("type") ?? undefined;
    const documentId = url.searchParams.get("document_id") ?? undefined;
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const items = [...state.memories.values()]
      .filter((memory) => (stateFilter ? memory.state === stateFilter : true))
      .filter((memory) => (typeFilter ? memory.type === typeFilter : true))
      .filter((memory) => (documentId ? memory.document_id === documentId : true))
      .filter((memory) => (wantedTags.length ? tagsMatch(memory.tags, tagsMatchMode, wantedTags) : true))
      .filter((memory) => queryMatches(q, memory.text, memory.context));
    this.json(res, 200, { items: items.slice(offset, offset + limit), total: items.length, limit, offset });
  }

  private recall(bankId: string, rawBody: unknown, res: ServerResponse): void {
    const body = rawBody as { query?: string; tag_groups?: TagGroupNode[] };
    if (!body?.tag_groups?.length) {
      this.json(res, 422, { detail: "tag_groups is required" });
      return;
    }
    const state = this.bank(bankId);
    const results = [...state.memories.values()]
      .filter((memory) => memory.state === "valid")
      .filter((memory) => matchesGroups(body.tag_groups, memory.tags))
      .filter((memory) => queryMatches(body.query, memory.text, memory.context))
      .map((memory) => ({
        id: memory.id,
        text: memory.text,
        type: memory.type,
        tags: [...memory.tags],
        metadata: { ...memory.metadata },
        document_id: memory.document_id,
        mentioned_at: memory.mentioned_at,
        ...(memory.context ? { context: memory.context } : {}),
        ...(memory.source_memory_ids ? { source_fact_ids: memory.source_memory_ids } : {}),
        ...(memory.occurred_start !== undefined ? { occurred_start: memory.occurred_start } : {}),
        ...(memory.occurred_end !== undefined ? { occurred_end: memory.occurred_end } : {}),
      }));
    this.json(res, 200, { results, total: results.length });
  }

  private reflect(bankId: string, rawBody: unknown, res: ServerResponse): void {
    const body = rawBody as { query?: string; tag_groups?: TagGroupNode[] };
    if (!body?.tag_groups?.length) {
      this.json(res, 422, { detail: "tag_groups is required" });
      return;
    }
    const state = this.bank(bankId);
    const matched = [...state.memories.values()]
      .filter((memory) => memory.state === "valid")
      .filter((memory) => matchesGroups(body.tag_groups, memory.tags))
      .filter((memory) => queryMatches(body.query, memory.text, memory.context));
    const memories = matched.map((memory) => ({
      id: memory.id,
      text: memory.text,
      type: memory.type,
      tags: [...memory.tags],
      metadata: { ...memory.metadata },
      document_id: memory.document_id,
      mentioned_at: memory.mentioned_at,
    }));
    this.json(res, 200, {
      text: memories.length ? memories.map((memory) => `- ${memory.text}`).join("\n") : "No matching memories.",
      based_on: { memories },
      usage: { total_tokens: 0 },
    });
  }

  private getMemory(bankId: string, id: string, res: ServerResponse): void {
    const memory = this.bank(bankId).memories.get(id);
    if (!memory) return this.json(res, 404, { detail: "memory not found" });
    this.json(res, 200, memory);
  }

  private patchMemory(bankId: string, id: string, rawBody: unknown, res: ServerResponse): void {
    const memory = this.bank(bankId).memories.get(id);
    if (!memory) return this.json(res, 404, { detail: "memory not found" });
    const body = rawBody as { state?: "valid" | "invalidated"; reason?: string };
    if (body.state !== "valid" && body.state !== "invalidated") return this.json(res, 422, { detail: "bad state" });
    memory.state = body.state;
    memory.invalidation_reason = body.state === "invalidated" ? body.reason ?? null : null;
    this.json(res, 200, memory);
  }

  private clearObservations(bankId: string, memoryId: string, res: ServerResponse): void {
    const state = this.bank(bankId);
    let deleted = 0;
    for (const [id, memory] of state.memories) {
      if (memory.type === "observation" && (memory.source_memory_ids ?? []).includes(memoryId)) {
        state.memories.delete(id);
        deleted += 1;
      }
    }
    this.json(res, 200, { deleted_count: deleted });
  }

  private listDocuments(bankId: string, url: URL, res: ServerResponse): void {
    const state = this.bank(bankId);
    const q = url.searchParams.get("q");
    const rawGroups = url.searchParams.get("tag_groups");
    let groups: TagGroupNode[] | undefined;
    if (rawGroups) {
      try {
        groups = JSON.parse(rawGroups) as TagGroupNode[];
      } catch {
        groups = undefined;
      }
    }
    const wantedTags = url.searchParams.getAll("tags");
    const tagsMatchMode = (url.searchParams.get("tags_match") ?? "any") as TagMatch;
    const items = [...state.documents.values()]
      .filter((doc) => queryMatches(q, doc.original_text || doc.id))
      .filter((doc) => (groups ? matchesGroups(groups, doc.tags) : true))
      .filter((doc) => (wantedTags.length ? tagsMatch(doc.tags, tagsMatchMode, wantedTags) : true));
    this.json(res, 200, { items, total: items.length, limit: 100, offset: 0 });
  }

  private getDocument(bankId: string, docId: string, res: ServerResponse): void {
    const doc = this.bank(bankId).documents.get(docId);
    if (!doc) return this.json(res, 404, { detail: "document not found" });
    this.json(res, 200, { ...doc, bank_id: bankId });
  }

  private deleteDocument(bankId: string, docId: string, res: ServerResponse): void {
    const state = this.bank(bankId);
    const existed = state.documents.delete(docId);
    if (!existed) return this.json(res, 404, { detail: "document not found" });
    for (const [id, memory] of state.memories) if (memory.document_id === docId) state.memories.delete(id);
    this.json(res, 200, { deleted: true });
  }

  private pageTree(bankId: string, res: ServerResponse): void {
    const state = this.bank(bankId);
    this.json(res, 200, {
      roots: [...state.pages.values()].map((page) => ({
        id: page.id,
        kind: "page",
        name: page.name,
        mental_model_id: page.mental_model_id,
        tags: [...page.tags],
        description: page.description,
      })),
    });
  }

  private createPage(bankId: string, rawBody: unknown, res: ServerResponse): void {
    const body = rawBody as { name?: string; source_query?: string; tags?: string[] };
    if (!body?.name || !body?.source_query) return this.json(res, 422, { detail: "name and source_query required" });
    const page = this.seedPage(bankId, { name: body.name, tags: body.tags ?? [], description: body.source_query, body: "" });
    this.json(res, 201, { page_id: page.id, mental_model_id: page.mental_model_id, operation_id: `op-${++this.sequence}` });
  }

  private getPage(bankId: string, pageId: string, res: ServerResponse): void {
    const page = this.bank(bankId).pages.get(pageId);
    if (!page) return this.json(res, 404, { detail: "page not found" });
    this.json(res, 200, page);
  }

  private refreshPage(bankId: string, mentalModelId: string, res: ServerResponse): void {
    const state = this.bank(bankId);
    const page = [...state.pages.values()].find((candidate) => candidate.mental_model_id === mentalModelId);
    if (!page) return this.json(res, 404, { detail: "mental model not found" });
    const texts = [...state.memories.values()]
      .filter((memory) => memory.state === "valid" && memory.type !== "observation")
      .filter((memory) => page.tags.length === 0 || tagsMatch(memory.tags, "all_strict", page.tags))
      .map((memory) => `- ${memory.text}`);
    page.body = texts.join("\n");
    page.markdown = `# ${page.name}\n\n${page.body}`;
    this.json(res, 200, { operation_id: `op-${++this.sequence}`, status: "queued" });
  }
}

export async function startFakeHindsight(options: { token?: string } = {}): Promise<FakeHindsight> {
  const fake = new FakeHindsight(options);
  await fake.start();
  return fake;
}
