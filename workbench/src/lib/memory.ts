// Hindsight memory admin API client: Core Page, facts, documents, About me/learned, export/import, health.
import { ApiError, api } from "@/state/store";
import { intlLocale, t } from "@/lib/i18n";
import { serverErrorText } from "@/lib/server-error";
import { serverFetch } from "./relay-server";

export interface MemoryMetrics {
  httpCalls: number;
  errors: number;
  timeouts: number;
  decisions: Record<string, number>;
  lastError?: string;
}

export interface MemoryRuntimeStatus {
  configured: boolean;
  baseUrl?: string;
  metrics: MemoryMetrics;
  suppressedTerms: number;
  expiryEntries: number;
  chatLedgerEntries: number;
}

export interface MemoryHealth {
  ok: boolean;
  status?: string;
  error?: string;
}

export interface CorePage {
  id: string;
  name: string;
  body: string;
  timestamp?: string;
}

export interface MemoryCounts {
  memories: number;
  invalidated: number;
  documents: number;
}

export interface MemoryOverview {
  botId: string;
  bank: string;
  backend: "hindsight";
  memoryEnabled: boolean;
  configured: boolean;
  status: MemoryRuntimeStatus | null;
  health: MemoryHealth;
  counts: MemoryCounts;
  corePage: CorePage | null;
}

export interface MemoryItem {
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

export interface MemoryDocument {
  id: string;
  text?: string;
  tags: string[];
  memoryCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface LearnedFact {
  id: string;
  text: string;
  botName: string;
  at: number;
}

export interface MemoryList<T> {
  items: T[];
  total?: number;
}

const memoryPath = (botId: string, mine: boolean, suffix = "") => `/api/bots/${encodeURIComponent(botId)}/memory${mine ? "/mine" : ""}${suffix}`;

export function fetchMemoryOverview(botId: string, mine = false, signal?: AbortSignal): Promise<MemoryOverview> {
  return api(memoryPath(botId, mine), signal ? { signal } : undefined);
}

export function fetchMemoryStatus(botId: string, mine = false): Promise<{ botId: string; bank: string; backend: "hindsight"; configured: boolean; status: MemoryRuntimeStatus | null; health: MemoryHealth }> {
  return api(memoryPath(botId, mine, "/status"));
}

export function fetchMemoryItems(botId: string, options: { q?: string; state?: "valid" | "invalidated"; limit?: number; offset?: number } = {}, mine = false): Promise<MemoryList<MemoryItem>> {
  const params = new URLSearchParams();
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.state) params.set("state", options.state);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const query = params.toString();
  return api(memoryPath(botId, mine, `/items${query ? `?${query}` : ""}`));
}

export async function updateMemoryItem(botId: string, id: string, state: "valid" | "invalidated", mine = false): Promise<MemoryItem> {
  const result = await api<{ item: MemoryItem }>(memoryPath(botId, mine, `/items/${encodeURIComponent(id)}`), { method: "PATCH", body: JSON.stringify({ state }) });
  return result.item;
}

export async function editMemoryItem(botId: string, id: string, text: string, mine = false): Promise<MemoryItem> {
  const result = await api<{ item: MemoryItem }>(memoryPath(botId, mine, `/items/${encodeURIComponent(id)}`), { method: "PUT", body: JSON.stringify({ text }) });
  return result.item;
}

export function deleteMemoryItem(botId: string, id: string, mine = false): Promise<{ deleted: boolean }> {
  return api(memoryPath(botId, mine, `/items/${encodeURIComponent(id)}`), { method: "DELETE" });
}

export function fetchMemoryDocuments(botId: string, options: { q?: string; limit?: number; offset?: number } = {}, mine = false): Promise<MemoryList<MemoryDocument>> {
  const params = new URLSearchParams();
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.limit) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const query = params.toString();
  return api(memoryPath(botId, mine, `/documents${query ? `?${query}` : ""}`));
}

export async function fetchMemoryDocument(botId: string, documentId: string, mine = false): Promise<MemoryDocument> {
  const result = await api<{ document: MemoryDocument }>(memoryPath(botId, mine, `/documents/${encodeURIComponent(documentId)}`));
  return result.document;
}

export async function saveMemoryDocument(botId: string, documentId: string, text: string, mine = false): Promise<MemoryDocument> {
  const result = await api<{ document: MemoryDocument }>(memoryPath(botId, mine, `/documents/${encodeURIComponent(documentId)}`), { method: "PUT", body: JSON.stringify({ text }) });
  return result.document;
}

export async function createMemoryDocument(botId: string, documentId: string, text: string, mine = false): Promise<MemoryDocument> {
  const result = await api<{ document: MemoryDocument }>(memoryPath(botId, mine, "/documents"), { method: "POST", body: JSON.stringify({ documentId, text }) });
  return result.document;
}

export function deleteMemoryDocument(botId: string, documentId: string, mine = false): Promise<{ deleted: boolean }> {
  return api(memoryPath(botId, mine, `/documents/${encodeURIComponent(documentId)}`), { method: "DELETE" });
}

export async function refreshCoreMemory(botId: string, mine = false): Promise<CorePage | null> {
  const result = await api<{ corePage: CorePage | null }>(memoryPath(botId, mine, "/core/refresh"), { method: "POST" });
  return result.corePage;
}

export async function exportMemoryArchive(botId: string, mine = false): Promise<Blob> {
  const response = await serverFetch(memoryPath(botId, mine, "/export"));
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(serverErrorText(body, typeof body.error === "string" ? body.error : `${response.status} ${response.statusText}`), response.status);
  }
  return await response.blob();
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function importMemoryArchive(botId: string, file: Blob, mine = false, documentConflict: "skip" | "replace" | "new-id" = "skip"): Promise<{ operationId: string; status: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new Error("The archive is empty");
  return api(memoryPath(botId, mine, "/import"), {
    method: "POST",
    body: JSON.stringify({ archiveBase64: bytesToBase64(bytes), documentConflict }),
  });
}

export async function fetchAboutMe(): Promise<string> {
  const result = await api<{ aboutMe?: string }>("/api/profile/about-me");
  return typeof result.aboutMe === "string" ? result.aboutMe : "";
}

export async function saveAboutMe(aboutMe: string): Promise<string> {
  const result = await api<{ aboutMe?: string }>("/api/profile/about-me", { method: "PUT", body: JSON.stringify({ aboutMe }) });
  return typeof result.aboutMe === "string" ? result.aboutMe : "";
}

export async function fetchLearnedFacts(): Promise<LearnedFact[]> {
  const result = await api<{ learned?: LearnedFact[] }>("/api/profile/learned");
  return Array.isArray(result.learned) ? result.learned : [];
}

export function removeLearnedFact(id: string): Promise<{ aboutMe: string; learned: LearnedFact[] }> {
  return api(`/api/profile/learned/${encodeURIComponent(id)}/remove`, { method: "POST" });
}

export interface SoulChangeRow {
  id: string;
  at: number;
  botId: string;
  path: string;
  actor: "bot" | "person" | "import" | "upkeep";
  via: string;
  kind: "created" | "edited" | "deleted";
  beforeHash: string | null;
  afterHash: string | null;
  diff: string;
  added: number;
  removed: number;
  canRevert: boolean;
  revertUnavailableReason?: string;
  threadTitle?: string;
}

export function fetchSoulChanges(botId: string): Promise<{ rows: SoulChangeRow[]; revision: string }> {
  return api(`/api/bots/${botId}/history?view=changes&limit=20`);
}

export function undoSoulChange(botId: string, id: string, expectedRevision: string): Promise<unknown> {
  return api(`/api/bots/${botId}/history/rollback`, { method: "POST", body: JSON.stringify({ id, expectedRevision }) });
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${new Intl.NumberFormat(intlLocale(), { useGrouping: false }).format(Math.round(bytes / 102.4) / 10)} KB`;
}

export function relativeTime(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return t("remote.time.justNow");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("remote.time.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { count: hours });
  const days = Math.round(hours / 24);
  if (days === 1) return t("time.yesterday");
  if (days < 7) return t("time.daysAgo", { count: days });
  return new Date(at).toLocaleDateString(intlLocale(), { month: "short", day: "numeric" });
}
