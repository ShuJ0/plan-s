// Runtime wiring for the Hindsight memory adapter: one HTTP client, persistent policy/ledger/expiry files,
// turn-scoped tool execution, filtered injection reads, auto-recall, chat-document retain and metrics.
// Nothing here touches the frozen legacy memory files.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasCjk } from "../cjk-search.ts";
import { HindsightHttpError, createHindsightClient, type HindsightClient, type HindsightFetch } from "./http-client.ts";
import { retainChatTurn, createMemoryLedger, type ChatMessageInput, type ChatRetainResult, type MemoryLedger } from "./chat.ts";
import { ExpiryIndex, createExpiryService, type ExpiryIndexEntry, type ExpirySweepResult } from "./expiry.ts";
import { createTurnMemoryScope, memBank, memoryTagGroups, userBank, userTagGroups, type MemoryBankHost } from "./policy.ts";
import { readCorePage, readUserDocument } from "./read.ts";
import { renderRecall, recallQuery, type RecallLine } from "./prompt.ts";
import { createSuppressedFileStore, createSuppressedPolicy, type SuppressedPolicy } from "./suppressed.ts";
import { createMemoryAdmin } from "./admin.ts";
import { createMemoryTools, type ForgetArgs, type ForgetResult, type MemoryToolContext, type MessageStore, type RecallArgs, type RecallResult, type ReflectResult, type RememberArgs, type RememberResult, type SessionSearchArgs, type SessionSearchResult } from "./tools.ts";
import type { MemoryUnit, RecallRequest, RetainItem, TagGroup } from "./types.ts";

export interface MemoryRuntimeBots {
  id: string;
  memoryEnabled?: boolean;
}

export interface MemoryRuntimeBanks {
  bots?: () => readonly MemoryRuntimeBots[];
  banks?: () => readonly string[];
}

export interface MemoryRuntimeOptions extends MemoryRuntimeBanks {
  dataDir: string;
  host: MemoryBankHost;
  hindsight?: {
    baseUrl?: string;
    token?: string;
    autoRecallTimeoutMs?: number;
    requestTimeoutMs?: number;
  };
  env?: Record<string, string | undefined>;
  fetch?: HindsightFetch;
  log?: (line: string) => void;
  now?: () => Date;
}

export interface MemoryRuntimeMetrics {
  httpCalls: number;
  errors: number;
  timeouts: number;
  decisions: Record<string, number>;
  lastError?: string;
}

export interface MemoryRuntimeStatus {
  configured: boolean;
  baseUrl?: string;
  memoryEnabled?: never;
  metrics: MemoryRuntimeMetrics;
  suppressedTerms: number;
  expiryEntries: number;
  chatLedgerEntries: number;
}

export interface RuntimeToolCallOptions {
  botId: string;
  threadId: string;
  memoryEnabled?: boolean;
  chatThreadIds?: readonly string[];
  now?: Date;
  messages?: MessageStore;
}

export interface AutoRecallInput {
  botId: string;
  threadId: string;
  message: string;
  chatThreadIds: readonly string[];
  label?: (threadId: string) => string;
  memoryEnabled?: boolean;
  now?: Date;
  signal?: AbortSignal;
}

export interface AutoRecallResult {
  text: string;
  notes: number;
  conversations: number;
}

export interface ChatRetainInput {
  botId: string;
  threadId: string;
  turnId?: string;
  messages: readonly ChatMessageInput[];
  memoryEnabled?: boolean;
}

function localDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function readJsonFile<T>(path: string, fallback: T): T {
  try {
    if (!existsSync(path)) return fallback;
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temp, path);
}

function errorKind(error: unknown): "timeout" | "error" {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
  const message = error instanceof Error ? error.message : String(error);
  return name === "AbortError" || /aborted|timeout/i.test(message) ? "timeout" : "error";
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

function transportError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network|aborted|timeout/i.test(message);
}

function unavailableError<T extends { ok: boolean; disabled?: boolean; error?: string }>(result: T): T {
  if (result.ok || result.disabled || !result.error || !transportError(result.error)) return result;
  return { ...result, error: `Hindsight memory is unavailable: ${result.error}` };
}

export function createMemoryRuntime(options: MemoryRuntimeOptions) {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.log(line));
  const nowFn = options.now ?? (() => new Date());
  const baseUrl = (env.OMB_HINDSIGHT_URL ?? options.hindsight?.baseUrl ?? "").trim();
  const token = (env.OMB_HINDSIGHT_TOKEN ?? options.hindsight?.token ?? "").trim();
  const configured = Boolean(baseUrl && token);
  const requestTimeoutMs = options.hindsight?.requestTimeoutMs ?? 30_000;
  const autoRecallTimeoutMs = options.hindsight?.autoRecallTimeoutMs ?? 2_500;
  const metrics: MemoryRuntimeMetrics = { httpCalls: 0, errors: 0, timeouts: 0, decisions: {} };
  const corePageIds = new Map<string, string>();
  const userDocCache = new Map<string, string>();
  const memoryDir = join(options.dataDir, "hindsight");
  mkdirSync(memoryDir, { recursive: true, mode: 0o700 });

  const count = (key: string) => {
    metrics.decisions[key] = (metrics.decisions[key] ?? 0) + 1;
  };
  const note = (op: string, decision: string, extra: Record<string, string | number | undefined> = {}) => {
    count(`${op}:${decision}`);
    if (decision === "error") metrics.errors += 1;
    if (decision === "timeout") { metrics.timeouts += 1; metrics.errors += 1; }
    const fields = Object.entries(extra)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(" ");
    log(`[memory] op=${op} decision=${decision}${fields ? ` ${fields}` : ""}`);
  };

  const trackedFetch: HindsightFetch = async (input, init) => {
    metrics.httpCalls += 1;
    return (options.fetch ?? ((url: string, opts?: RequestInit) => fetch(url, opts)))(input, init);
  };

  let client: HindsightClient | null = null;
  let autoClient: HindsightClient | null = null;
  if (configured) {
    client = createHindsightClient({ baseUrl, token, timeoutMs: requestTimeoutMs, fetch: trackedFetch });
    autoClient = createHindsightClient({ baseUrl, token, timeoutMs: autoRecallTimeoutMs, fetch: trackedFetch });
  }

  const suppressedStore = createSuppressedFileStore(join(memoryDir, "suppressed.json"));
  const suppressed: SuppressedPolicy = createSuppressedPolicy({ store: suppressedStore });

  const ledgerPath = join(memoryDir, "ledger.json");
  const loadedLedger = readJsonFile<unknown>(ledgerPath, []);
  const ledgerKeys = new Set<string>(Array.isArray(loadedLedger) ? loadedLedger.filter((key): key is string => typeof key === "string") : []);
  const saveLedger = () => writeJsonFile(ledgerPath, [...ledgerKeys]);
  const ledger: MemoryLedger = {
    has: (key) => ledgerKeys.has(key),
    mark: (key) => {
      if (!ledgerKeys.has(key)) {
        ledgerKeys.add(key);
        saveLedger();
      }
    },
  };

  const expiryPath = join(memoryDir, "expiry-index.json");
  const expiryIndex = ExpiryIndex.fromJSON(readJsonFile<unknown>(expiryPath, []));
  const saveExpiry = () => writeJsonFile(expiryPath, expiryIndex.toJSON());
  const persistentExpiryIndex = {
    record: (entry: ExpiryIndexEntry) => { expiryIndex.record(entry); saveExpiry(); },
    remove: (bank: string, documentId: string) => { const removed = expiryIndex.remove(bank, documentId); if (removed) saveExpiry(); return removed; },
    entries: () => expiryIndex.entries(),
    toJSON: () => expiryIndex.toJSON(),
  };

  const botEnabled = (botId: string, explicit?: boolean): boolean => {
    if (explicit === false) return false;
    const bots = options.bots?.();
    if (!bots) return true;
    const bot = bots.find((candidate) => candidate.id === botId);
    return bot ? bot.memoryEnabled !== false : true;
  };

  const baseCtx = (input: RuntimeToolCallOptions, enabled: boolean): MemoryToolContext => {
    const now = input.now ?? nowFn();
    return {
      botId: input.botId,
      threadId: input.threadId,
      now: now.toISOString(),
      today: localDay(now),
      memoryEnabled: enabled,
      host: options.host,
      chatThreadIds: [...new Set(input.chatThreadIds?.length ? input.chatThreadIds : [input.threadId])],
    };
  };

  let tools: ReturnType<typeof createMemoryTools> | null = null;
  const getTools = () => {
    if (!client) return null;
    if (!tools) {
      tools = createMemoryTools({
        client,
        suppressed,
        ledger,
        expiryIndex: persistentExpiryIndex as unknown as ExpiryIndex,
        log: (line) => log(`[memory] ${suppressed.scrubLog(line)}`),
      });
    }
    return tools;
  };

  const unavailable = <T extends { ok: boolean; disabled?: boolean; error?: string }>(op: string, result: T, input: { botId: string; memoryEnabled?: boolean }): T => {
    if (!botEnabled(input.botId, input.memoryEnabled)) {
      note(op, "skipped", { reason: "disabled" });
      return { ...result, ok: false, disabled: true, error: "memory is disabled" };
    }
    if (!configured) {
      note(op, "skipped", { reason: "unconfigured" });
      return { ...result, ok: false, disabled: true, error: "Hindsight memory is not configured" };
    }
    return result;
  };

  const emptyRecall = { ok: false, error: "", results: [], count: 0 } as RecallResult;
  const emptyReflect = { ok: false, error: "", banks: [] } as ReflectResult;
  const emptyForget = { ok: false, error: "", deletedDocuments: [], invalidatedMemories: [], refreshedBanks: [], verified: false } as ForgetResult;
  const emptySession = { ok: false, error: "", hits: [], count: 0 } as SessionSearchResult;

  async function remember(args: RememberArgs, input: RuntimeToolCallOptions): Promise<RememberResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) {
      note("remember", "skipped", { reason: "disabled" });
      return { ok: false, disabled: true, error: "memory is disabled" };
    }
    const active = getTools();
    if (!active) {
      note("remember", "skipped", { reason: "unconfigured" });
      return { ok: false, disabled: true, error: "Hindsight memory is not configured" };
    }
    const started = Date.now();
    const result = unavailableError(await active.remember(args, baseCtx(input, true)));
    note("remember", result.ok ? "ok" : "error", { ms: Date.now() - started, ...(result.blocked ? { blocked: 1 } : {}) });
    return result;
  }

  async function recall(args: RecallArgs, input: RuntimeToolCallOptions): Promise<RecallResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) return unavailable("recall", emptyRecall, input);
    const active = getTools();
    if (!active) return unavailable("recall", emptyRecall, input);
    const started = Date.now();
    const result = unavailableError(await active.recall(args, baseCtx(input, true)));
    note("recall", result.ok ? "ok" : "error", { ms: Date.now() - started, results: result.count });
    return result;
  }

  async function reflect(args: RecallArgs, input: RuntimeToolCallOptions): Promise<ReflectResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) return unavailable("reflect", emptyReflect, input);
    const active = getTools();
    if (!active) return unavailable("reflect", emptyReflect, input);
    const started = Date.now();
    const result = unavailableError(await active.reflect(args, baseCtx(input, true)));
    note("reflect", result.ok ? "ok" : "error", { ms: Date.now() - started });
    return result;
  }

  async function forget(args: ForgetArgs, input: RuntimeToolCallOptions): Promise<ForgetResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) return unavailable("forget", emptyForget, input);
    const active = getTools();
    if (!active) return unavailable("forget", emptyForget, input);
    const started = Date.now();
    const result = unavailableError(await active.forget(args, baseCtx(input, true)));
    note("forget", result.ok ? "ok" : "error", { ms: Date.now() - started, verified: result.verified ? 1 : 0 });
    return result;
  }

  async function sessionSearch(args: SessionSearchArgs, input: RuntimeToolCallOptions): Promise<SessionSearchResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) return unavailable("session_search", emptySession, input);
    const active = getTools();
    if (!active) return unavailable("session_search", emptySession, input);
    const started = Date.now();
    const ctx = baseCtx(input, true);
    if (input.messages) {
      // createMemoryTools captures deps.messages once; pass the per-call store through a thin proxy context.
      const perCall = createMemoryTools({ client: client!, suppressed, ledger, expiryIndex: persistentExpiryIndex as unknown as ExpiryIndex, messages: input.messages });
      const result = await perCall.sessionSearch(args, ctx);
      const adjusted = unavailableError(result);
      note("session_search", adjusted.ok ? "ok" : "error", { ms: Date.now() - started, hits: adjusted.count });
      return adjusted;
    }
    const result = await active.sessionSearch(args, ctx);
    const adjusted = unavailableError(result);
    note("session_search", adjusted.ok ? "ok" : "error", { ms: Date.now() - started, hits: adjusted.count });
    return adjusted;
  }

  function bankLabel(chatThreadIds: readonly string[], label?: (threadId: string) => string): (threadId: string) => string {
    return (threadId) => label?.(threadId) ?? (threadId === chatThreadIds[0] ? "this conversation" : `chat ${threadId}`);
  }

  async function autoRecall(input: AutoRecallInput): Promise<AutoRecallResult | null> {
    if (!botEnabled(input.botId, input.memoryEnabled)) {
      note("auto_recall", "skipped", { reason: "disabled" });
      return null;
    }
    if (!configured || !autoClient || !client) {
      note("auto_recall", "skipped", { reason: "unconfigured" });
      return null;
    }
    const query = recallQuery(input.message, hasCjk);
    if (!query) {
      note("auto_recall", "skipped", { reason: "short" });
      return null;
    }
    const now = input.now ?? nowFn();
    const scope = createTurnMemoryScope(options.host, input.botId, input.threadId, true);
    const allowed = [...new Set([input.threadId, ...input.chatThreadIds])];
    const groups = memoryTagGroups({ threadId: input.threadId, chatThreadIds: allowed });
    const calls: Array<{ bank: string; groups: TagGroup[]; max: number; about: boolean }> = scope.readBanks.map((bank) => ({ bank, groups, max: 1400, about: false }));
    if (scope.aboutBank) calls.push({ bank: scope.aboutBank, groups: userTagGroups(), max: 1000, about: true });
    const started = Date.now();
    const settled = await Promise.all(calls.map(async (call) => {
      try {
        const request: RecallRequest = {
          query,
          max_tokens: call.max,
          prefer_observations: true,
          query_timestamp: now.toISOString(),
          tag_groups: call.groups,
          types: ["world", "experience", "observation"],
        };
        return { call, response: await autoClient!.recall(call.bank, request, input.signal ? { signal: input.signal } : undefined), error: null as unknown };
      } catch (error) {
        return { call, response: null, error };
      }
    }));
    const lines: RecallLine[] = [];
    const seen = new Set<string>();
    const seenNotes = new Set<string>();
    let failures = 0;
    let timedOut = false;
    const formatChat = bankLabel(allowed, input.label);
    for (const entry of settled) {
      if (entry.error || !entry.response) {
        failures += 1;
        if (errorKind(entry.error) === "timeout") { timedOut = true; metrics.timeouts += 1; metrics.errors += 1; }
        else metrics.errors += 1;
        const kind = errorKind(entry.error);
        log(`[memory] op=auto_recall decision=bank_${kind} bank=${entry.call.bank} error=${errorMessage(entry.error).slice(0, 120)}`);
        continue;
      }
      const filtered = suppressed.filterRecallResults(entry.response.results ?? []);
      for (const item of filtered) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const documentId = item.document_id ?? "";
        const isChat = documentId.startsWith("chat:") || (item.tags ?? []).includes("scope:chat");
        if (!isChat) {
          const noteKey = item.text.trim().replace(/\s+/g, " ").toLowerCase();
          if (seenNotes.has(noteKey)) continue;
          seenNotes.add(noteKey);
        }
        let threadId = input.threadId;
        if (isChat) {
          const fromMeta = item.metadata?.threadId;
          if (typeof fromMeta === "string" && fromMeta) threadId = fromMeta;
          else {
            const rest = documentId.startsWith("chat:") ? documentId.slice("chat:".length) : "";
            const split = rest.indexOf(":");
            if (split > 0) threadId = rest.slice(0, split);
          }
        }
        if (isChat && !allowed.includes(threadId)) continue;
        lines.push({
          source: isChat ? "conversation" : "memory",
          label: isChat ? formatChat(threadId) : entry.call.about ? "your profile memory" : entry.call.bank,
          type: item.type,
          at: item.mentioned_at ?? item.occurred_start ?? undefined,
          text: item.text,
        });
      }
    }
    const rendered = renderRecall(lines);
    if (!rendered) {
      note("auto_recall", timedOut ? "timeout" : failures === calls.length ? "error" : "empty", { ms: Date.now() - started, banks: calls.length, failures });
      return null;
    }
    note("auto_recall", timedOut ? "partial_timeout" : "ok", { ms: Date.now() - started, banks: calls.length, notes: rendered.notes, conversations: rendered.conversations, failures });
    return rendered;
  }

  async function memoryPrompt(input: { botId: string; threadId: string; memoryEnabled?: boolean; now?: Date; signal?: AbortSignal }): Promise<string> {
    if (!botEnabled(input.botId, input.memoryEnabled)) {
      note("inject", "skipped", { reason: "disabled" });
      return "";
    }
    if (!configured || !client) {
      note("inject", "skipped", { reason: "unconfigured" });
      return "";
    }
    const scope = createTurnMemoryScope(options.host, input.botId, input.threadId, true);
    const sections: string[] = Array.from({ length: scope.readBanks.length + 2 }, () => "");
    // Bounded reads: the injection client uses the short auto-recall timeout, and every source is read in parallel.
    const activeClient = autoClient ?? client;
    const requestOptions = input.signal ? { signal: input.signal } : undefined;
    const logReadError = (op: string, bank: string, error: unknown) => {
      metrics.errors += 1;
      const kind = errorKind(error);
      if (kind === "timeout") metrics.timeouts += 1;
      log(`[memory] op=${op} decision=${kind} bank=${bank} error=${errorMessage(error).slice(0, 120)}`);
    };
    const pageTasks = scope.readBanks.map(async (bank, index) => {
      try {
        let page = null;
        const cachedId = corePageIds.get(bank);
        if (cachedId) {
          page = await readCorePage(activeClient, suppressed, bank, cachedId, requestOptions);
          if (!page) corePageIds.delete(bank);
        }
        if (!page) {
          const tree = await activeClient.pageTree(bank, requestOptions);
          const flatten = (nodes: typeof tree.roots): typeof tree.roots => nodes.flatMap((node) => [node, ...(node.children ? flatten(node.children) : [])]);
          const pageNode = flatten(tree.roots).find((node) => node.kind === "page" && (node.name === "Core memory" || (node.name.toLowerCase() === "core memory" && (node.tags ?? []).includes("scope:bot"))));
          if (!pageNode) return;
          corePageIds.set(bank, pageNode.id);
          page = await readCorePage(activeClient, suppressed, bank, pageNode.id, requestOptions);
        }
        const body = (page?.body ?? page?.markdown ?? "").trim();
        if (body) sections[index] = `### Core memory — ${bank}\n${body}`;
      } catch (error) {
        corePageIds.delete(bank);
        logReadError("inject_page", bank, error);
      }
    });
    const aboutIndex = scope.readBanks.length;
    const userTasks = scope.aboutBank ? [
      (async () => {
        try {
          const about = await readUserDocument(activeClient, suppressed, scope.aboutBank!, "about-me", requestOptions);
          if (about?.original_text?.trim()) sections[aboutIndex] = `### About the person\n${about.original_text.trim()}`;
        } catch (error) { logReadError("inject_about", scope.aboutBank!, error); }
      })(),
      (async () => {
        try {
          const prefs = await readUserDocument(activeClient, suppressed, scope.aboutBank!, "preferences", requestOptions);
          if (prefs?.original_text?.trim()) sections[aboutIndex + 1] = `### Preferences\n${prefs.original_text.trim()}`;
        } catch (error) { logReadError("inject_preferences", scope.aboutBank!, error); }
      })(),
    ] : [];
    await Promise.all([...pageTasks, ...userTasks]);
    const cleaned = sections.filter(Boolean);
    sections.length = 0;
    sections.push(...cleaned);
    if (!sections.length) {
      note("inject", "empty", { banks: scope.readBanks.length, about: scope.aboutBank ? 1 : 0 });
      return "";
    }
    note("inject", "ok", { banks: scope.readBanks.length, about: scope.aboutBank ? 1 : 0, sections: sections.length });
    return `\n\nMemory (Hindsight):\n${sections.join("\n\n")}`;
  }

  async function retainChat(input: ChatRetainInput): Promise<ChatRetainResult> {
    if (!botEnabled(input.botId, input.memoryEnabled)) {
      note("chat_retain", "skipped", { reason: "disabled" });
      return { retained: 0, skipped: 0, blocked: [], disabled: true, documentIds: [] };
    }
    if (!configured || !client) {
      note("chat_retain", "skipped", { reason: "unconfigured" });
      return { retained: 0, skipped: 0, blocked: [], disabled: true, documentIds: [] };
    }
    const started = Date.now();
    try {
      const result = await retainChatTurn({
        client,
        bankFor: (botId, threadId) => botEnabled(botId, input.memoryEnabled) ? memBank(options.host.layer(botId, threadId)) : null,
        suppressed,
        ledger,
        log: (line) => log(`[memory] chat_retain ${line}`),
      }, {
        botId: input.botId,
        threadId: input.threadId,
        ...(input.turnId ? { turnId: input.turnId } : {}),
        messages: input.messages,
      });
      note("chat_retain", result.disabled ? "skipped" : "ok", { ms: Date.now() - started, retained: result.retained, skipped: result.skipped, blocked: result.blocked.length });
      return result;
    } catch (error) {
      const kind = errorKind(error);
      note("chat_retain", kind === "timeout" ? "timeout" : "error", { ms: Date.now() - started, error: errorMessage(error).slice(0, 120) });
      return { retained: 0, skipped: 0, blocked: [], documentIds: [], error: transportError(error) ? `Hindsight memory is unavailable: ${errorMessage(error)}` : errorMessage(error) };
    }
  }

  async function sweepExpiry(today?: string, banks?: readonly string[]): Promise<ExpirySweepResult | null> {
    if (!configured || !client) {
      note("expiry", "skipped", { reason: "unconfigured" });
      return null;
    }
    const day = today ?? localDay(nowFn());
    const targets = [...new Set(banks ?? [
      ...(options.banks?.() ?? []),
      ...persistentExpiryIndex.entries().map((entry) => entry.bank),
      ...(options.bots?.() ?? []).filter((bot) => bot.memoryEnabled !== false).map((bot) => memBank(bot.id)),
      userBank(null),
    ])].filter((bank) => bank.startsWith("mem-") || bank.startsWith("user-"));
    const started = Date.now();
    const service = createExpiryService({
      client,
      index: persistentExpiryIndex as unknown as ExpiryIndex,
      onWarning: (warning) => log(`[memory] expiry_warning bank=${warning.bank} memory=${warning.memoryId} raw=${warning.raw}`),
      log: (line) => log(`[memory] ${suppressed.scrubLog(line)}`),
    });
    try {
      const result = await service.sweep(day, targets);
      note("expiry", "ok", { ms: Date.now() - started, banks: targets.length, invalidated: result.invalidated.length, warnings: result.warnings.length });
      return result;
    } catch (error) {
      note("expiry", errorKind(error) === "timeout" ? "timeout" : "error", { ms: Date.now() - started, error: errorMessage(error).slice(0, 120) });
      return null;
    }
  }

  async function restoreExpired(bank: string, memoryId: string): Promise<unknown> {
    if (!configured || !client) return null;
    const service = createExpiryService({ client, index: persistentExpiryIndex as unknown as ExpiryIndex, log: (line) => log(`[memory] ${suppressed.scrubLog(line)}`) });
    return service.restore(bank, memoryId);
  }

  async function ensureCorePage(bank: string, opts: { refresh?: boolean } = {}): Promise<{ pageId: string; created: boolean } | null> {
    if (!configured || !client) return null;
    const tree = await client.pageTree(bank);
    const flatten = (nodes: typeof tree.roots): typeof tree.roots => nodes.flatMap((node) => [node, ...(node.children ? flatten(node.children) : [])]);
    const existing = flatten(tree.roots).find((node) => node.kind === "page" && node.name === "Core memory");
    const activeClient = client;
    const waitOp = async (operationId?: string | null): Promise<void> => {
      if (!operationId) return;
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        const operation = await activeClient.getOperation(bank, operationId);
        if (operation.status === "completed") return;
        if (operation.status === "failed" || operation.status === "cancelled") throw new Error(`Hindsight page operation ${operation.status}: ${operation.error_message ?? ""}`.trim());
        await new Promise((done) => setTimeout(done, 500));
      }
      throw new Error("Hindsight page operation timed out");
    };
    if (existing) {
      corePageIds.set(bank, existing.id);
      if (opts.refresh && existing.mental_model_id) {
        const refresh = await activeClient.refreshMentalModel(bank, existing.mental_model_id);
        await waitOp(refresh.operation_id);
      }
      return { pageId: existing.id, created: false };
    }
    const created = await activeClient.createPage(bank, {
      name: "Core memory",
      source_query: "Summarize the durable facts, preferences and decisions that matter for future work in at most 6 short bullet points (under 500 characters total). No preamble, no table, no secrets.",
      tags: ["scope:bot"],
      max_tokens: 2000,
    });
    await waitOp(created.operation_id);
    corePageIds.set(bank, created.page_id);
    if (opts.refresh && created.mental_model_id) {
      const refresh = await activeClient.refreshMentalModel(bank, created.mental_model_id);
      await waitOp(refresh.operation_id);
    }
    return { pageId: created.page_id, created: true };
  }

  async function writeUserDocument(bank: string, documentId: string, content: string): Promise<boolean> {
    if (!configured || !client) return false;
    const clean = suppressed.filterText(content.trim());
    if (!clean) {
      try {
        await client.deleteDocument(bank, documentId);
      } catch (error) {
        if (!(error instanceof HindsightHttpError && error.status === 404)) throw error;
      }
      userDocCache.set(`${bank}\u0000${documentId}`, "");
      return true;
    }
    const item: RetainItem = {
      content: clean,
      document_id: documentId,
      tags: ["scope:user"],
      observation_scopes: [["scope:user"]],
      metadata: { kind: "profile-document", source: "user-document" },
      timestamp: nowFn().toISOString(),
      update_mode: "replace",
    };
    await client.retain(bank, { items: [item] });
    userDocCache.set(`${bank}\u0000${documentId}`, clean);
    return true;
  }

  async function readUserText(bank: string, documentId: string): Promise<string> {
    if (!configured || !client) return "";
    try {
      const document = await readUserDocument(client, suppressed, bank, documentId);
      const text = document?.original_text ?? "";
      userDocCache.set(`${bank}\u0000${documentId}`, text);
      return text;
    } catch {
      return "";
    }
  }

  function cachedUserText(bank: string, documentId: string): string {
    return userDocCache.get(`${bank}\u0000${documentId}`) ?? "";
  }

  interface LearnedFact { id: string; text: string; botName: string; at: number }
  const isLearned = (item: MemoryUnit): boolean => {
    const tags = item.tags ?? [];
    return tags.includes("scope:user") && tags.includes("kind:learned");
  };
  const learnedIdOf = (item: MemoryUnit): string => {
    const meta = item.metadata ?? {};
    return typeof meta.learned_id === "string" && meta.learned_id.trim() ? meta.learned_id : item.document_id ?? item.id;
  };
  async function allBankMemories(bank: string): Promise<MemoryUnit[]> {
    const items: MemoryUnit[] = [];
    for (let offset = 0; ; offset += 200) {
      const page = await client!.listMemories(bank, { limit: 200, offset });
      items.push(...page.items);
      if (page.items.length < 200 || (typeof page.total === "number" && items.length >= page.total)) return items;
    }
  }
  async function listLearned(bank = userBank(null)): Promise<LearnedFact[]> {
    if (!configured || !client) return [];
    try {
      const byId = new Map<string, LearnedFact>();
      for (const item of await allBankMemories(bank)) {
        if (!isLearned(item) || item.state === "invalidated") continue;
        const meta = item.metadata ?? {}, id = learnedIdOf(item);
        if (byId.has(id)) continue;
        const at = Date.parse(typeof meta.learned_at === "string" ? meta.learned_at : item.mentioned_at ?? "");
        byId.set(id, { id, text: suppressed.filterText(item.text ?? ""), botName: typeof meta.bot_name === "string" ? meta.bot_name : "", at: Number.isFinite(at) ? at : 0 });
      }
      return [...byId.values()].sort((a, b) => b.at - a.at);
    } catch (error) {
      note("learned_list", "error", { error: errorMessage(error).slice(0, 120) });
      return [];
    }
  }
  async function removeLearned(id: string, bank = userBank(null)): Promise<{ ok: boolean; error?: string; learned: LearnedFact[]; aboutMe: string }> {
    if (!configured || !client) return { ok: false, error: "Hindsight memory is not configured", learned: [], aboutMe: "" };
    try {
      const matching = (await allBankMemories(bank)).filter((item) => isLearned(item) && (item.metadata?.learned_id === id || item.document_id === `learned:${id}` || item.document_id === id || item.id === id));
      if (!matching.length) return { ok: false, error: "no such learned fact", learned: await listLearned(bank), aboutMe: await readUserText(bank, "about-me") };
      const documents = [...new Set(matching.map((item) => item.document_id).filter((doc): doc is string => Boolean(doc)))];
      for (const item of matching) if (item.text) suppressed.add(item.text);
      for (const documentId of documents) {
        try { await client.deleteDocument(bank, documentId); } catch (error) { if (!(error instanceof HindsightHttpError && error.status === 404)) throw error; }
      }
      const documentSet = new Set(documents), memoryIds: string[] = [];
      for (const item of matching) {
        if (item.document_id && documentSet.has(item.document_id)) continue;
        try { await client.updateMemoryState(bank, item.id, { state: "invalidated", reason: "learned removed" }); } catch (error) { if (!(error instanceof HindsightHttpError && error.status === 404)) throw error; }
        memoryIds.push(item.id);
      }
      await client.refreshDerived(bank, memoryIds);
      const remaining = await listLearned(bank);
      if (remaining.some((entry) => entry.id === id)) return { ok: false, error: "learned fact is still present", learned: remaining, aboutMe: await readUserText(bank, "about-me") };
      return { ok: true, learned: remaining, aboutMe: await readUserText(bank, "about-me") };
    } catch (error) {
      return { ok: false, error: errorMessage(error), learned: [], aboutMe: "" };
    }
  }

  function status(): MemoryRuntimeStatus {
    return {
      configured,
      ...(baseUrl ? { baseUrl } : {}),
      metrics: { ...metrics, decisions: { ...metrics.decisions } },
      suppressedTerms: suppressed.terms().length,
      expiryEntries: expiryIndex.entries().length,
      chatLedgerEntries: ledgerKeys.size,
    };
  }

  const admin = configured && client ? createMemoryAdmin(client, suppressed) : null;

  return {
    configured,
    client,
    admin,
    suppressed,
    ledger,
    expiryIndex: persistentExpiryIndex,
    remember,
    recall,
    reflect,
    forget,
    sessionSearch,
    autoRecall,
    memoryPrompt,
    retainChat,
    sweepExpiry,
    restoreExpired,
    ensureCorePage,
    writeUserDocument,
    readUserText,
    cachedUserText,
    listLearned,
    removeLearned,
    status,
  };
}

export type MemoryRuntime = ReturnType<typeof createMemoryRuntime>;
export { createMemoryLedger };
