// Ordinary retain documents for chat turns: deterministic per-message document ids, strict chat scopes and
// delivery idempotency, never a whole-thread document that is reprocessed on every delivery.
import { redactSecretsInText } from "../redact.ts";
import { chatScope, assertScopeIntegrity } from "./policy.ts";
import type { SuppressedPolicy } from "./suppressed.ts";
import type { HindsightClient } from "./http-client.ts";
import type { RetainItem, RetainResponse } from "./types.ts";

export interface MemoryLedger {
  has(key: string): boolean;
  mark(key: string): void;
}

export interface MemoryLedgerWithJSON extends MemoryLedger {
  toJSON(): string[];
}

export function createMemoryLedger(initial: Iterable<string> = []): MemoryLedgerWithJSON {
  const keys = new Set(initial);
  return {
    has: (key) => keys.has(key),
    mark: (key) => {
      keys.add(key);
    },
    toJSON: () => [...keys],
  };
}

function checkedPart(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || /\s/.test(value)) throw new Error(`${label} must be a non-empty id without whitespace`);
  return value;
}

export function chatDocumentId(threadId: string, messageId: string): string {
  return `chat:${checkedPart(threadId, "threadId")}:${checkedPart(messageId, "messageId")}`;
}

export interface ChatMessageInput {
  messageId: string;
  role?: "user" | "assistant" | "system" | "tool" | string;
  content: string;
  turnId?: string;
  at?: string;
}

export interface ChatTurnInput {
  botId: string;
  threadId: string;
  turnId?: string;
  messages: readonly ChatMessageInput[];
}

export function buildChatRetainItem(botId: string, threadId: string, message: ChatMessageInput, turnId?: string): RetainItem {
  const scope = chatScope(threadId);
  assertScopeIntegrity(scope);
  const documentId = chatDocumentId(threadId, message.messageId);
  const metadata: Record<string, string> = {
    botId,
    threadId,
    messageId: message.messageId,
    ...(turnId || message.turnId ? { turnId: turnId ?? message.turnId ?? "" } : {}),
    ...(message.role ? { role: message.role } : {}),
    ...(message.at ? { at: message.at } : {}),
  };
  return {
    content: message.content,
    document_id: documentId,
    tags: scope.tags,
    observation_scopes: scope.observationScopes,
    metadata,
    ...(message.at ? { timestamp: message.at } : {}),
  };
}

export interface ChatRetainDeps {
  client: Pick<HindsightClient, "retain">;
  /** Returns the turn's mem-<layer> bank, or null when memory is off/unavailable (then no HTTP call is made). */
  bankFor(botId: string, threadId: string): string | null;
  suppressed?: SuppressedPolicy;
  ledger?: MemoryLedger;
  log?: (line: string) => void;
}

export interface ChatRetainResult {
  retained: number;
  skipped: number;
  blocked: string[];
  disabled?: boolean;
  error?: string;
  documentIds: string[];
  response?: RetainResponse;
}

export async function retainChatTurn(deps: ChatRetainDeps, turn: ChatTurnInput): Promise<ChatRetainResult> {
  const resolvedBank = deps.bankFor(turn.botId, turn.threadId);
  if (!resolvedBank) return { retained: 0, skipped: 0, blocked: [], disabled: true, documentIds: [] };
  const bank: string = resolvedBank;
  if (!Array.isArray(turn.messages) || turn.messages.length === 0) throw new Error("a chat turn needs at least one message");
  const ledger = deps.ledger ?? createMemoryLedger();
  const items: RetainItem[] = [];
  const documentIds: string[] = [];
  const blocked: string[] = [];
  const pendingKeys: string[] = [];
  let skipped = 0;
  const safeLog = (line: string) => deps.log?.(deps.suppressed ? deps.suppressed.scrubLog(line) : line);
  for (const message of turn.messages) {
    const checkedId = checkedPart(message.messageId, "messageId");
    const documentId = chatDocumentId(turn.threadId, checkedId);
    const key = `${bank}:${documentId}`;
    if (ledger.has(key) || pendingKeys.includes(key)) {
      skipped += 1;
      continue;
    }
    const raw = typeof message.content === "string" ? message.content : "";
    const content = redactSecretsInText(raw).trim();
    if (!content) {
      blocked.push(checkedId);
      continue;
    }
    if (deps.suppressed && (deps.suppressed.matches(raw) || deps.suppressed.matches(content))) {
      blocked.push(checkedId);
      continue;
    }
    const item = buildChatRetainItem(turn.botId, turn.threadId, { ...message, content }, turn.turnId);
    assertScopeIntegrity({ tags: item.tags, observationScopes: item.observation_scopes });
    items.push(item);
    documentIds.push(documentId);
    pendingKeys.push(key);
  }
  if (items.length === 0) {
    safeLog(`chat retain skipped: bank=${bank} skipped=${skipped} blocked=${blocked.length}`);
    return { retained: 0, skipped, blocked, documentIds: [], ...(documentIds.length ? { documentIds } : {}) };
  }
  const response = await deps.client.retain(bank, { items });
  for (const key of pendingKeys) ledger.mark(key);
  safeLog(`chat retain: bank=${bank} retained=${items.length} skipped=${skipped} blocked=${blocked.length}`);
  return { retained: items.length, skipped, blocked, documentIds, response };
}
