// Wire types for the Hindsight 1.3.2 HTTP surface used by the memory adapter. No runtime dependency on Hindsight.

export type MemoryFactType = "world" | "experience" | "observation";

export type TagMatch = "any" | "all" | "any_strict" | "all_strict" | "exact";

export type StrictTagMatch = "any_strict" | "all_strict";

export interface TagLeaf {
  tags: string[];
  match: StrictTagMatch;
}

export type TagGroupNode = TagLeaf | { or: TagGroupNode[] } | { and: TagGroupNode[] } | { not: TagGroupNode };

export type TagGroup = TagGroupNode;

export interface MemoryScope {
  tags: string[];
  observationScopes: string[][];
}

export interface RetainItem {
  content: string;
  document_id: string;
  tags: string[];
  observation_scopes: string[][];
  metadata?: Record<string, string>;
  timestamp?: string;
  context?: string;
  update_mode?: "replace" | "append";
}

export interface RetainRequest {
  items: RetainItem[];
}

export interface RetainResponse {
  success: boolean;
  bank_id?: string;
  items_count?: number;
  async?: boolean;
  operation_id?: string | null;
  operation_ids?: string[] | null;
}

export interface RecallRequest {
  query: string;
  max_tokens?: number;
  prefer_observations?: boolean;
  query_timestamp?: string;
  tag_groups: TagGroupNode[];
  types?: MemoryFactType[];
  budget?: string;
  temporal_window?: { start?: string; end?: string };
}

export interface RecallResultItem {
  id: string;
  text: string;
  type?: string;
  entities?: string[];
  context?: string;
  occurred_start?: string | null;
  occurred_end?: string | null;
  mentioned_at?: string | null;
  document_id?: string | null;
  metadata?: Record<string, string>;
  tags?: string[];
  source_fact_ids?: string[];
  proof_count?: number;
  scores?: Record<string, number | null>;
}

export interface RecallResponse {
  results: RecallResultItem[];
  trace?: Record<string, unknown>;
  total?: number;
}

export interface ReflectRequest {
  query: string;
  max_tokens?: number;
  tag_groups: TagGroupNode[];
  budget?: string;
}

export interface ReflectResponse {
  text: string;
  based_on?: { memories?: RecallResultItem[]; [key: string]: unknown };
  usage?: Record<string, unknown>;
  trace?: unknown;
}

export type MemoryState = "valid" | "invalidated";

export interface MemoryUnit {
  id: string;
  text: string;
  context?: string;
  type?: string;
  /** Hindsight's /memories/list returns the type under fact_type; single GET uses type. */
  fact_type?: string;
  state?: MemoryState;
  metadata?: Record<string, unknown>;
  tags?: string[];
  observation_scopes?: string[][] | string | null;
  document_id?: string | null;
  mentioned_at?: string | null;
  occurred_start?: string | null;
  occurred_end?: string | null;
  source_memory_ids?: string[];
  source_fact_ids?: string[];
  invalidation_reason?: string | null;
  consolidation_state?: string | null;
}

export interface ListMemoriesQuery {
  q?: string;
  tags?: string[];
  tagsMatch?: TagMatch;
  state?: MemoryState;
  type?: string;
  documentId?: string;
  limit?: number;
  offset?: number;
}

export interface ListMemoriesResponse {
  items: MemoryUnit[];
  total?: number;
  limit?: number;
  offset?: number;
}

export interface DocumentListItem {
  id: string;
  original_text?: string | null;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
  memory_unit_count?: number;
}

export interface ListDocumentsQuery {
  q?: string;
  tags?: string[];
  tagsMatch?: TagMatch;
  tagGroups?: TagGroupNode[];
  limit?: number;
  offset?: number;
}

export interface ListDocumentsResponse {
  items: DocumentListItem[];
  total?: number;
  limit?: number;
  offset?: number;
}

export interface DocumentResponse extends DocumentListItem {
  bank_id?: string;
  content_hash?: string | null;
  document_metadata?: Record<string, unknown> | null;
}

export interface PageResponse {
  id: string;
  name: string;
  tags?: string[];
  description?: string | null;
  timestamp?: string | null;
  body?: string | null;
  markdown?: string;
  mental_model_id?: string | null;
}

export interface PageNode {
  id: string;
  kind: "folder" | "page";
  name: string;
  parent_id?: string | null;
  mental_model_id?: string | null;
  tags?: string[];
  description?: string | null;
  children?: PageNode[];
}

export interface PageTreeResponse {
  roots: PageNode[];
}

export interface ClearObservationsResponse {
  deleted_count?: number;
}

export interface ConsolidationResponse {
  operation_id?: string;
  deduplicated?: boolean;
}

export interface RefreshResponse {
  operation_id?: string;
  status?: string;
}

export interface CreatePageRequest {
  name: string;
  source_query: string;
  tags?: string[];
  max_tokens?: number;
  trigger?: Record<string, unknown>;
}

export interface CreatePageResponse {
  page_id: string;
  mental_model_id: string;
  operation_id?: string | null;
}

export interface UpdateMemoryStateRequest {
  state: MemoryState;
  reason?: string;
}

export type TransferConflictMode = "skip" | "replace" | "new-id";

export interface TransferImportSubmitResponse {
  operation_id: string;
}

export interface HindsightOperation {
  id?: string;
  operation_id?: string;
  status: "pending" | "running" | "completed" | "failed" | "cancelled" | string;
  operation_type?: string;
  result_metadata?: Record<string, unknown> | null;
  error_message?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  progress?: unknown;
  [key: string]: unknown;
}
