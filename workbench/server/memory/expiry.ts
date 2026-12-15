// expires_at parsing, local three-column index, daily invalidation and restore semantics.
import type { MemoryUnit } from "./types.ts";

export interface ExpiryParseResult {
  valid: boolean;
  raw: string;
  date?: string;
  warning?: string;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseExpiresAt(value: unknown): ExpiryParseResult {
  const raw = typeof value === "string" ? value.trim() : "";
  const match = DATE.exec(raw);
  if (!match) return { valid: false, raw, warning: "expires_at must be a YYYY-MM-DD calendar date; kept as written and not scheduled" };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { valid: false, raw, warning: "expires_at is not a real calendar date; kept as written and not scheduled" };
  }
  return { valid: true, raw, date: raw };
}

/** The expiry date itself is visible; the fact is expired from the following day. */
export function isExpired(expiresAt: string | null | undefined, today: string): boolean {
  const expiry = parseExpiresAt(expiresAt);
  const now = parseExpiresAt(today);
  if (!expiry.valid || !now.valid) return false;
  return now.date! > expiry.date!;
}

export function expiryMetadata(expiresAt: string | undefined): Record<string, string> {
  if (expiresAt === undefined) return {};
  return { expires_at: expiresAt.trim() };
}

export interface ExpiryIndexEntry {
  bank: string;
  document_id: string;
  expires_at: string;
}

/** Optional local schedule index: exactly (bank, document_id, expires_at), never content. */
export class ExpiryIndex {
  private readonly entriesByKey = new Map<string, ExpiryIndexEntry>();

  record(entry: ExpiryIndexEntry): void {
    if (!entry.bank || !entry.document_id || !parseExpiresAt(entry.expires_at).valid) return;
    this.entriesByKey.set(`${entry.bank}\u0000${entry.document_id}`, {
      bank: entry.bank,
      document_id: entry.document_id,
      expires_at: entry.expires_at,
    });
  }

  entries(): ExpiryIndexEntry[] {
    return [...this.entriesByKey.values()].map((entry) => ({ ...entry }));
  }

  remove(bank: string, documentId: string): boolean {
    return this.entriesByKey.delete(`${bank}\u0000${documentId}`);
  }

  toJSON(): ExpiryIndexEntry[] {
    return this.entries();
  }

  static fromJSON(value: unknown): ExpiryIndex {
    const index = new ExpiryIndex();
    if (!Array.isArray(value)) return index;
    for (const raw of value) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Partial<ExpiryIndexEntry>;
      if (typeof entry.bank === "string" && typeof entry.document_id === "string" && typeof entry.expires_at === "string") {
        index.record({ bank: entry.bank, document_id: entry.document_id, expires_at: entry.expires_at });
      }
    }
    return index;
  }
}

export interface ExpiryClient {
  listMemories(bank: string, query?: { limit?: number; offset?: number }): Promise<{ items: MemoryUnit[]; total?: number }>;
  updateMemoryState(bank: string, memoryId: string, request: { state: "valid" | "invalidated"; reason?: string }): Promise<MemoryUnit>;
  refreshDerived(bank: string, memoryIds: readonly string[]): Promise<unknown>;
}

export interface ExpiryWarning {
  bank: string;
  memoryId: string;
  raw: string;
  warning: string;
}

export interface ExpiryInvalidation {
  bank: string;
  memoryId: string;
  documentId: string;
  expires_at: string;
}

export interface ExpirySweepResult {
  today: string;
  invalidated: ExpiryInvalidation[];
  warnings: ExpiryWarning[];
  refreshedBanks: string[];
}

export interface ExpiryServiceDeps {
  client: ExpiryClient;
  index?: ExpiryIndex;
  onWarning?: (warning: ExpiryWarning) => void;
  log?: (line: string) => void;
}

async function allMemories(client: ExpiryClient, bank: string): Promise<MemoryUnit[]> {
  const items: MemoryUnit[] = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const page = await client.listMemories(bank, { limit, offset });
    items.push(...page.items);
    if (page.items.length < limit) break;
    if (typeof page.total === "number" && items.length >= page.total) break;
  }
  return items;
}

export function createExpiryService(deps: ExpiryServiceDeps) {
  return {
    async sweep(today: string, banks: readonly string[]): Promise<ExpirySweepResult> {
      const now = parseExpiresAt(today);
      if (!now.valid) throw new Error("expiry sweep needs a valid YYYY-MM-DD today");
      const invalidated: ExpiryInvalidation[] = [];
      const warnings: ExpiryWarning[] = [];
      const refreshedBanks: string[] = [];
      for (const bank of banks) {
        const ids: string[] = [];
        for (const memory of await allMemories(deps.client, bank)) {
          const raw = memory.metadata?.expires_at;
          if (typeof raw !== "string" || !raw.trim()) continue;
          const parsed = parseExpiresAt(raw);
          if (!parsed.valid) {
            const warning: ExpiryWarning = { bank, memoryId: memory.id, raw: parsed.raw, warning: parsed.warning ?? "invalid expires_at" };
            warnings.push(warning);
            deps.onWarning?.(warning);
            continue;
          }
          deps.index?.record({ bank, document_id: memory.document_id ?? "", expires_at: parsed.date! });
          if (memory.state === "invalidated" || !isExpired(parsed.date, today)) continue;
          await deps.client.updateMemoryState(bank, memory.id, { state: "invalidated", reason: "expires_at" });
          ids.push(memory.id);
          invalidated.push({ bank, memoryId: memory.id, documentId: memory.document_id ?? "", expires_at: parsed.date! });
        }
        if (ids.length > 0) {
          await deps.client.refreshDerived(bank, ids);
          refreshedBanks.push(bank);
        }
      }
      deps.log?.(`expiry sweep ${today}: invalidated=${invalidated.length} warnings=${warnings.length}`);
      return { today, invalidated, warnings, refreshedBanks };
    },

    async restore(bank: string, memoryId: string): Promise<{ restored: boolean; bank: string; memoryId: string; refreshed: unknown }> {
      await deps.client.updateMemoryState(bank, memoryId, { state: "valid" });
      const refreshed = await deps.client.refreshDerived(bank, [memoryId]);
      deps.log?.(`expiry restore: bank=${bank} memory=${memoryId}`);
      return { restored: true, bank, memoryId, refreshed };
    },
  };
}
