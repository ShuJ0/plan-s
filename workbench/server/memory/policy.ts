// Bank, tag and read-scope policy for the Hindsight memory adapter (v4 §2.2).
import type { MemoryScope, StrictTagMatch, TagGroup, TagGroupNode, TagLeaf } from "./types.ts";

export const MEMORY_SCOPE_KINDS = ["bot", "log", "thread", "chat", "user"] as const;
export type MemoryScopeKind = (typeof MEMORY_SCOPE_KINDS)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_TAGS = new Set(["shared", "scope:shared"]);

function checkedId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || /\s/.test(value)) throw new Error(`${label} must be a non-empty id without whitespace`);
  return value;
}

function checkedDay(day: string): string {
  if (!DAY.test(day)) throw new Error("log scope needs a YYYY-MM-DD day");
  return day;
}

export function botMemoryScope(): MemoryScope {
  return { tags: ["scope:bot"], observationScopes: [["scope:bot"]] };
}

export function logScope(day: string): MemoryScope {
  const value = checkedDay(day);
  return { tags: ["scope:log", `day:${value}`], observationScopes: [["scope:log", "day:*"]] };
}

export function threadNoteScope(threadId: string): MemoryScope {
  const id = checkedId(threadId, "threadId");
  return { tags: ["scope:thread", `tnote:${id}`], observationScopes: [["scope:thread", "tnote:*"]] };
}

export function chatScope(threadId: string): MemoryScope {
  const id = checkedId(threadId, "threadId");
  return { tags: ["scope:chat", `chat:${id}`], observationScopes: [["scope:chat", "chat:*"]] };
}

export function userScope(options: { learned?: boolean } = {}): MemoryScope {
  return {
    tags: options.learned ? ["scope:user", "kind:learned"] : ["scope:user"],
    observationScopes: [["scope:user"]],
  };
}

/** Rejects untagged scopes and the shared observation scope; only the five v4 data kinds pass. */
export function assertScopeIntegrity(scope: MemoryScope): void {
  if (!scope || !Array.isArray(scope.tags) || scope.tags.length === 0) throw new Error("memory scope tags are required");
  if (!Array.isArray(scope.observationScopes) || scope.observationScopes.length === 0) throw new Error("memory observation_scopes are required");
  const tags = scope.tags;
  if (tags.some((tag) => typeof tag !== "string" || !tag || FORBIDDEN_TAGS.has(tag))) throw new Error("memory scope may not be untagged or shared");
  const primary = tags.filter((tag) => tag.startsWith("scope:"));
  if (primary.length !== 1) throw new Error("memory scope needs exactly one scope: tag");
  const kind = primary[0]!.slice("scope:".length);
  if (!(MEMORY_SCOPE_KINDS as readonly string[]).includes(kind)) throw new Error(`unknown memory scope kind: ${kind}`);
  for (const entry of scope.observationScopes) {
    if (!Array.isArray(entry) || entry.length === 0 || entry.some((tag) => typeof tag !== "string" || !tag || tag === "shared" || tag === "scope:shared")) {
      throw new Error("observation_scopes entries must be non-empty tag lists and never shared");
    }
    if (!entry.some((tag) => tag.startsWith("scope:"))) throw new Error("observation_scopes entries need a scope: tag");
  }
  const own = scope.observationScopes[0]!;
  switch (kind) {
    case "bot":
      if (tags.length !== 1 || tags[0] !== "scope:bot" || scope.observationScopes.length !== 1 || own.length !== 1 || own[0] !== "scope:bot") {
        throw new Error("invalid bot memory scope");
      }
      break;
    case "log": {
      const day = tags.find((tag) => tag.startsWith("day:"));
      if (tags.length !== 2 || !day || !DAY.test(day.slice("day:".length)) || scope.observationScopes.length !== 1 || own.join("|") !== "scope:log|day:*") {
        throw new Error("invalid log memory scope");
      }
      break;
    }
    case "thread": {
      const note = tags.find((tag) => tag.startsWith("tnote:"));
      if (tags.length !== 2 || !note || note.length <= "tnote:".length || scope.observationScopes.length !== 1 || own.join("|") !== "scope:thread|tnote:*") {
        throw new Error("invalid thread note scope");
      }
      break;
    }
    case "chat": {
      const chat = tags.find((tag) => tag.startsWith("chat:"));
      if (tags.length !== 2 || !chat || chat.length <= "chat:".length || scope.observationScopes.length !== 1 || own.join("|") !== "scope:chat|chat:*") {
        throw new Error("invalid chat memory scope");
      }
      break;
    }
    case "user": {
      const allowed = tags.length === 1 || (tags.length === 2 && tags.includes("kind:learned"));
      if (!allowed || !tags.includes("scope:user") || scope.observationScopes.length !== 1 || own.length !== 1 || own[0] !== "scope:user") {
        throw new Error("invalid user memory scope");
      }
      break;
    }
  }
}

export function memBank(memoryId: string): string {
  const id = checkedId(memoryId, "memoryId");
  if (id.startsWith("mem-") || id.startsWith("user-")) throw new Error("memoryId must be a Workbench memory id, not a bank id");
  return `mem-${id}`;
}

/** Personal version (no member identity) uses the fixed `user-owner` bank; Team Cloud passes the existing personKey. */
export function userBank(person?: string | null): string {
  return person && person.trim() ? `user-${checkedId(person.trim(), "personKey")}` : "user-owner";
}

export interface MemoryBankHost {
  readonly team: unknown | null;
  layer(botId: string, threadId: string): string;
  memoryIds(botId: string, threadId: string): string[];
  /** The person whose own private conversation this is; null for team/room/share conversations and off a team. */
  ownerOf(threadId: string): string | null;
  /** Optional: whether this conversation has an About-me bank at all (false for rooms/share threads on a personal install). */
  hasAboutMe?(threadId: string): boolean;
}

export interface TurnMemoryScope {
  enabled: boolean;
  botId: string;
  threadId: string;
  layer: string | null;
  writeBank: string | null;
  readBanks: string[];
  aboutBank: string | null;
}

/** Mirrors teamHost.layer / memoryIds / profileFor: personal writes and reads only mem-<botId>; a team layer
 * writes mem-<layer> and reads [mem-<layer>, mem-<botId>]; About me exists only for personal (user-owner) or a
 * member's own private chat (user-<person>), never for a team/room/share thread. */
export function createTurnMemoryScope(host: MemoryBankHost, botId: string, threadId: string, memoryEnabled = true): TurnMemoryScope {
  checkedId(botId, "botId");
  checkedId(threadId, "threadId");
  if (!memoryEnabled) return { enabled: false, botId, threadId, layer: null, writeBank: null, readBanks: [], aboutBank: null };
  const layer = host.layer(botId, threadId);
  const writeBank = memBank(layer);
  const readBanks = [...new Set(host.memoryIds(botId, threadId).map(memBank))];
  const person = host.team ? host.ownerOf(threadId) : null;
  const aboutAllowed = host.hasAboutMe ? host.hasAboutMe(threadId) : true;
  const aboutBank = !aboutAllowed ? null : host.team ? (person ? userBank(person) : null) : userBank(null);
  return { enabled: true, botId, threadId, layer, writeBank, readBanks, aboutBank };
}

export interface ThreadCandidateInput {
  threadId: string;
  tasks?: readonly { threadId: string }[];
  roomThreadIds?: readonly string[];
}

/** The candidate set the old recall path built from recallThreadIds (current thread, its tasks, readable room threads). */
export function threadCandidates(input: ThreadCandidateInput): string[] {
  return [...new Set([
    checkedId(input.threadId, "threadId"),
    ...(input.tasks ?? []).map((task) => checkedId(task.threadId, "task.threadId")),
    ...(input.roomThreadIds ?? []).map((id) => checkedId(id, "roomThreadId")),
  ])];
}

export interface ReadableThreadsInput {
  threadId: string;
  candidates: readonly string[];
  /** Per-thread readability from threadReadableFrom: no confined/bot-api threads, team audience mayRead, Cloud Home owner-only. */
  readableFrom(other: string): boolean;
  /** outsideLineage.mayReach(other, currentThreadId): external-driven threads never flow into another thread. */
  mayReach(other: string, current: string): boolean;
}

/** The allowed chat thread list for auto-recall and session_search. The current thread is always included. */
export function readableChatThreads(input: ReadableThreadsInput): string[] {
  const current = checkedId(input.threadId, "threadId");
  const allowed: string[] = [current];
  for (const other of input.candidates) {
    if (!other || other === current || allowed.includes(other)) continue;
    if (input.readableFrom(other) && input.mayReach(other, current)) allowed.push(other);
  }
  return allowed;
}

export interface MemoryTagGroupsInput {
  threadId: string;
  chatThreadIds: readonly string[];
  /** Only explicit recall may ask for log days; default turn/auto-recall excludes logs. */
  logDays?: readonly string[];
}

function strictLeaf(tags: string[], match: StrictTagMatch): TagLeaf {
  return { tags, match };
}

/** Always returns a non-empty tag_groups tree; every leaf is strict, so untagged/shared memories can never match. */
export function memoryTagGroups(input: MemoryTagGroupsInput): TagGroup[] {
  const threadId = checkedId(input.threadId, "threadId");
  const leaves: TagGroupNode[] = [
    strictLeaf(["scope:bot"], "any_strict"),
    strictLeaf(["scope:thread", `tnote:${threadId}`], "all_strict"),
  ];
  for (const chatThread of new Set(input.chatThreadIds)) {
    const id = checkedId(chatThread, "chatThreadId");
    leaves.push(strictLeaf(["scope:chat", `chat:${id}`], "all_strict"));
  }
  for (const day of new Set(input.logDays ?? [])) {
    leaves.push(strictLeaf(["scope:log", `day:${checkedDay(day)}`], "all_strict"));
  }
  return [{ or: leaves }];
}

export function userTagGroups(): TagGroup[] {
  return [{ or: [strictLeaf(["scope:user"], "all_strict")] }];
}

/** session_search recall filter: only chat documents of the allowed threads. */
export function chatTagGroups(threadIds: readonly string[]): TagGroup[] {
  const ids = [...new Set(threadIds.map((id) => checkedId(id, "threadId")))];
  if (ids.length === 0) throw new Error("chat recall requires at least one allowed thread");
  return [{ or: ids.map((id) => strictLeaf(["scope:chat", `chat:${id}`], "all_strict")) }];
}

export function assertFilteredRecallRequest(request: { tag_groups?: TagGroupNode[] }): void {
  if (!Array.isArray(request.tag_groups) || request.tag_groups.length === 0) throw new Error("recall/reflect requires non-empty tag_groups");
}
