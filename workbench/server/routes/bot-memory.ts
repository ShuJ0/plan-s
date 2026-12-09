import { z } from "zod";
import type { ServerResponse } from "node:http";

import { json } from "../harness/http.ts";
import {
  MEMORY_INDEX,
  MemoryStoreError,
  deleteMemoryDoc,
  memoryCapacity,
  memoryOverview,
  openMemoryLocation,
  parseMemoryPath,
  readMemoryDoc,
  threadNotesPath,
  writeMemoryDoc,
} from "../memory-store.ts";
import {
  flushMemoryJournal,
  journalMemoryDelete,
  journalMemoryWrite,
  readMemoryJournal,
  revertMemoryChange,
  type MemoryJournalEntry,
} from "../memory-journal.ts";
import { upkeepEnabled, type MemoryUpkeep } from "../memory-upkeep.ts";
import { listLearnedFacts, removeLearned } from "../profile-learned.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext, type RouteEntry } from "./table.ts";

export interface BotMemoryRouteDeps {
  bot(id: string): { id: string; memoryUpkeep?: boolean } | null | undefined;
  taskByThread(botId: string, threadId: string): { title?: string } | undefined;
  upkeep: Pick<MemoryUpkeep, "status" | "tidy">;
  /** The caller's About me: the server's profile's, or on a Team Cloud the signed-in person's own. */
  aboutMe(auth: RequestAuth): string;
  saveAboutMe(text: string, auth: RequestAuth): void;
  /** Cloud home only. A review may come only from one of the owner's own devices (`owner`). */
  lendingReview?: {
    needed(botId: string): { token: string; changed: string[] } | null;
    /** Settles what `needed` reads without holding the event loop, just before it is asked. */
    ready?(botId: string): Promise<void>;
    accept(botId: string, token: string): boolean | Promise<boolean>;
    owner(auth: RequestAuth): boolean;
  };
  ownersWrite?: <T>(auth: RequestAuth, botId: string, write: () => T) => T | Promise<T>;
  /** Team Cloud only: the signed-in person's own layer of this bot's memory (`/memory/mine`); null for anyone else. */
  ownLayer?(auth: RequestAuth, botId: string): string | null;
  /** A conversation's own notes (`/memory/thread/<thread>`): `owns` when it is one of this bot's conversations, `scoped`
   * when its saves default to its notes. */
  threadNotes?: { owns(botId: string, threadId: string): boolean; scoped(botId: string, threadId: string): boolean };
}

/** A conversation's notes are kept out of the journal, which outlives a deleted conversation and travels in a move. */
function isThreadNotes(path: string): boolean {
  try {
    return parseMemoryPath(path).kind === "thread";
  } catch {
    return false;
  }
}

export function createBotMemoryRoutes(deps: BotMemoryRouteDeps): RouteEntry[] {
  /** 400 path, 409 conflict (with what is on disk now), 413 too large; anything else goes to the catch-all. */
  function replyMemoryError(res: ServerResponse, error: unknown) {
    if (!(error instanceof MemoryStoreError)) throw error;
    if (error.code === "conflict") {
      return json(res, error.status, { error: error.message, code: error.code, currentHash: error.currentHash, current: error.current });
    }
    return json(res, error.status, { error: error.message, code: error.code });
  }

  function journalEntryForClient(botId: string, entry: MemoryJournalEntry) {
    const { before: _before, ...visible } = entry;
    const threadTitle = entry.threadId ? deps.taskByThread(botId, entry.threadId)?.title : undefined;
    return threadTitle ? { ...visible, threadTitle } : visible;
  }

  const write = async <T>(ctx: RouteContext, botId: string, change: () => T): Promise<T> => deps.ownersWrite ? deps.ownersWrite(ctx.auth, botId, change) : change();
  /** One memory file of `id`, a bot's own folder or a layer of it. */
  const serveFile = async (ctx: RouteContext, id: string, guarded: <T>(change: () => T) => T | Promise<T>) => {
    const { req, res, url, method, json, readBody } = ctx;
    if (isThreadNotes(url.searchParams.get("path") ?? "")) return json(res, 400, { error: "a conversation's notes are at /memory/thread/<thread id>", code: "path" });
    if (method === "GET") {
      try {
        return json(res, 200, readMemoryDoc(id, url.searchParams.get("path") ?? MEMORY_INDEX));
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    if (method === "PUT") {
      const parsed = z
        .object({ path: z.string().default(MEMORY_INDEX), text: z.string(), expectedHash: z.string().optional() })
        .safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "text must be a string; path and expectedHash are optional strings" });
      if (isThreadNotes(parsed.data.path)) return json(res, 400, { error: "a conversation's notes are at /memory/thread/<thread id>", code: "path" });
      try {
        const { doc, entry } = await guarded(() => journalMemoryWrite(id, parsed.data.path, parsed.data.text, {
          actor: "person",
          via: "ui",
          expectedHash: parsed.data.expectedHash,
        }));
        return json(res, 200, { ok: true, ...doc, entry: entry ? journalEntryForClient(id, entry) : null, overview: memoryOverview(id) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    const file = url.searchParams.get("path") ?? "";
    try {
      const entry = await guarded(() => journalMemoryDelete(id, file, { actor: "person", via: "ui" }));
      return json(res, 200, { ok: true, path: file, entry: entry ? journalEntryForClient(id, entry) : null, overview: memoryOverview(id) });
    } catch (error) {
      return replyMemoryError(res, error);
    }
  };
  return [
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory$/,
      handler: async ({ res, json }, match) => {
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      try {
        const overview = memoryOverview(m[1]);
        // `text` and `truncated` stay one release for clients of the old whole-file shape.
        await deps.lendingReview?.ready?.(m[1]);
        const review = deps.lendingReview?.needed(m[1]);
        return json(res, 200, { ...overview, text: readMemoryDoc(m[1], MEMORY_INDEX).text, truncated: overview.index.truncated,
          ...(review ? { lendingReview: review } : {}) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
      },
    },
    {
      method: "PUT",
      path: /^\/api\/bots\/([\w-]+)\/memory$/,
      handler: async (ctx, match) => {
      const { req, res, json, readBody } = ctx;
      const m = match!;
      // The old whole-file write, kept one release: no hash check, so it can overwrite a note the bot just wrote.
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ text: z.string() }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "text must be a string" });
      try {
        const botId = m[1];
        const { doc } = await write(ctx, botId, () => journalMemoryWrite(botId, MEMORY_INDEX, parsed.data.text, { actor: "person", via: "api" }));
        return json(res, 200, { ok: true, hash: doc.hash, truncated: memoryCapacity(doc.text).truncated });
      } catch (error) {
        // The old route answered 400 for an oversized body; its callers keep that.
        if (error instanceof MemoryStoreError && error.code === "too-large") return json(res, 400, { error: error.message });
        return replyMemoryError(res, error);
      }
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/memory\/reviewed$/,
      handler: async ({ req, res, auth, json, readBody }, match) => {
      const m = match!;
      if (!(deps.lendingReview)) return PASS;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      if (!deps.lendingReview.owner(auth)) {
        return json(res, 403, { error: "Only the owner of this Cloud can review this bot's memory, from one of their own devices." });
      }
      // Bound to what the owner was shown: anything changed since is shown again.
      const parsed = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "token is required: the lendingReview token the Memory panel was shown" });
      if (!await deps.lendingReview.accept(m[1], parsed.data.token)) {
        await deps.lendingReview.ready?.(m[1]);
        return json(res, 409, { error: "This bot's memory changed since you looked. Review it again.", code: "changed",
          lendingReview: deps.lendingReview.needed(m[1]) });
      }
      return json(res, 200, { ok: true, lendingReview: false });
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/file$/,
      handler: async (ctx, match) => {
      const { res, json } = ctx;
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const botId = m[1];
      return serveFile(ctx, botId, (change) => write(ctx, botId, change));
      },
    },
    {
      method: "PUT",
      path: /^\/api\/bots\/([\w-]+)\/memory\/file$/,
      handler: async (ctx, match) => {
      const { res, json } = ctx;
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const botId = m[1];
      return serveFile(ctx, botId, (change) => write(ctx, botId, change));
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/bots\/([\w-]+)\/memory\/file$/,
      handler: async (ctx, match) => {
      const { res, json } = ctx;
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const botId = m[1];
      return serveFile(ctx, botId, (change) => write(ctx, botId, change));
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine$/,
      handler: async (ctx, match) => {
      const { res, method, auth, json } = ctx;
      const m = match!;
      const layer = deps.bot(m[1]) ? deps.ownLayer?.(auth, m[1]) ?? null : null;
      if (!layer) return json(res, 404, { error: "no such bot" });
      if (!m[2]) return json(res, 200, memoryOverview(layer));
      if (!["GET", "PUT", "DELETE"].includes(method)) return PASS;
      return serveFile(ctx, layer, (change) => change());
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/,
      handler: async (ctx, match) => {
      const { res, method, auth, json } = ctx;
      const m = match!;
      const layer = deps.bot(m[1]) ? deps.ownLayer?.(auth, m[1]) ?? null : null;
      if (!layer) return json(res, 404, { error: "no such bot" });
      if (!["GET", "PUT", "DELETE"].includes(method)) return PASS;
      return serveFile(ctx, layer, (change) => change());
      },
    },
    {
      method: "PUT",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/,
      handler: async (ctx, match) => {
      const { res, method, auth, json } = ctx;
      const m = match!;
      const layer = deps.bot(m[1]) ? deps.ownLayer?.(auth, m[1]) ?? null : null;
      if (!layer) return json(res, 404, { error: "no such bot" });
      if (!["GET", "PUT", "DELETE"].includes(method)) return PASS;
      return serveFile(ctx, layer, (change) => change());
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/,
      handler: async (ctx, match) => {
      const { res, method, auth, json } = ctx;
      const m = match!;
      const layer = deps.bot(m[1]) ? deps.ownLayer?.(auth, m[1]) ?? null : null;
      if (!layer) return json(res, 404, { error: "no such bot" });
      if (!["GET", "PUT", "DELETE"].includes(method)) return PASS;
      return serveFile(ctx, layer, (change) => change());
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/thread\/([\w-]+)$/,
      handler: async (ctx, match) => {
      const { req, res, method, json, readBody } = ctx;
      const m = match!;
      const botId = m[1]!, threadId = m[2]!;
      if (!deps.bot(botId) || !deps.threadNotes?.owns(botId, threadId)) return json(res, 404, { error: "no such conversation" });
      const notesPath = threadNotesPath(threadId), scoped = deps.threadNotes.scoped(botId, threadId);
      try {
        if (method === "GET") return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        if (method === "DELETE") {
          await write(ctx, botId, () => deleteMemoryDoc(botId, notesPath));
          return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        }
        const parsed = z.object({ text: z.string(), expectedHash: z.string().optional() }).safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "text must be a string; expectedHash is an optional string" });
        await write(ctx, botId, () => writeMemoryDoc(botId, notesPath, parsed.data.text, { expectedHash: parsed.data.expectedHash }));
        return json(res, 200, { ok: true, ...readMemoryDoc(botId, notesPath), scoped });
      } catch (error) {
        return replyMemoryError(res, error);
      }
      },
    },
    {
      method: "PUT",
      path: /^\/api\/bots\/([\w-]+)\/memory\/thread\/([\w-]+)$/,
      handler: async (ctx, match) => {
      const { req, res, method, json, readBody } = ctx;
      const m = match!;
      const botId = m[1]!, threadId = m[2]!;
      if (!deps.bot(botId) || !deps.threadNotes?.owns(botId, threadId)) return json(res, 404, { error: "no such conversation" });
      const notesPath = threadNotesPath(threadId), scoped = deps.threadNotes.scoped(botId, threadId);
      try {
        if (method === "GET") return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        if (method === "DELETE") {
          await write(ctx, botId, () => deleteMemoryDoc(botId, notesPath));
          return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        }
        const parsed = z.object({ text: z.string(), expectedHash: z.string().optional() }).safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "text must be a string; expectedHash is an optional string" });
        await write(ctx, botId, () => writeMemoryDoc(botId, notesPath, parsed.data.text, { expectedHash: parsed.data.expectedHash }));
        return json(res, 200, { ok: true, ...readMemoryDoc(botId, notesPath), scoped });
      } catch (error) {
        return replyMemoryError(res, error);
      }
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/bots\/([\w-]+)\/memory\/thread\/([\w-]+)$/,
      handler: async (ctx, match) => {
      const { req, res, method, json, readBody } = ctx;
      const m = match!;
      const botId = m[1]!, threadId = m[2]!;
      if (!deps.bot(botId) || !deps.threadNotes?.owns(botId, threadId)) return json(res, 404, { error: "no such conversation" });
      const notesPath = threadNotesPath(threadId), scoped = deps.threadNotes.scoped(botId, threadId);
      try {
        if (method === "GET") return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        if (method === "DELETE") {
          await write(ctx, botId, () => deleteMemoryDoc(botId, notesPath));
          return json(res, 200, { ...readMemoryDoc(botId, notesPath), scoped });
        }
        const parsed = z.object({ text: z.string(), expectedHash: z.string().optional() }).safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "text must be a string; expectedHash is an optional string" });
        await write(ctx, botId, () => writeMemoryDoc(botId, notesPath, parsed.data.text, { expectedHash: parsed.data.expectedHash }));
        return json(res, 200, { ok: true, ...readMemoryDoc(botId, notesPath), scoped });
      } catch (error) {
        return replyMemoryError(res, error);
      }
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/journal$/,
      handler: async ({ res, url, json }, match) => {
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      // A row a save queued a moment ago may not have reached disk yet.
      await flushMemoryJournal(m[1]);
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
      const botId = m[1];
      return json(res, 200, { entries: readMemoryJournal(botId, limit).map((entry) => journalEntryForClient(botId, entry)) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/memory\/journal\/([\w-]+)\/revert$/,
      handler: async (ctx, match) => {
      const { res, json } = ctx;
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      await flushMemoryJournal(m[1]);
      const botId = m[1], changeId = m[2];
      const result = await write(ctx, botId, () => revertMemoryChange(botId, changeId));
      if (!result.ok) return json(res, result.status, { error: result.error });
      return json(res, 200, { ok: true, ...result.doc, entry: result.entry ? journalEntryForClient(m[1], result.entry) : null, overview: memoryOverview(m[1]) });
      },
    },
    {
      method: "GET",
      path: "/api/profile/learned",
      handler: async ({ res, json }) => {
      return json(res, 200, { learned: listLearnedFacts() });
      },
    },
    {
      method: "POST",
      path: /^\/api\/profile\/learned\/([\w-]+)\/remove$/,
      handler: async ({ res, auth, json }, match) => {
      const m = match!;
      const removed = removeLearned(m[1], deps.aboutMe(auth), (text) => deps.saveAboutMe(text, auth));
      if (!removed) return json(res, 404, { error: "That fact was already removed." });
      return json(res, 200, { ok: true, aboutMe: deps.aboutMe(auth), learned: listLearnedFacts() });
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/upkeep$/,
      handler: async ({ res, json }, match) => {
      const m = match!;
      const bot = deps.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      return json(res, 200, { enabled: upkeepEnabled(bot), ...deps.upkeep.status(bot.id) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/memory\/tidy$/,
      handler: async ({ res, json }, match) => {
      const m = match!;
      const bot = deps.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (!upkeepEnabled(bot)) return json(res, 409, { error: "Switch on Memory upkeep for this bot first." });
      const report = await deps.upkeep.tidy(bot.id);
      await flushMemoryJournal(bot.id);
      return json(res, 200, { report, overview: memoryOverview(bot.id) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/memory\/open$/,
      handler: async ({ req, res, auth, json, readBody }, match) => {
      const m = match!;
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ target: z.enum(["obsidian", "folder"]) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "target must be obsidian or folder" });
      const workspacePath = memoryOverview(m[1]).workspacePath;
      if (auth.kind !== "loopback") {
        return json(res, 403, { error: `This only works on the computer running Workbench. The memory folder there is ${workspacePath}`, workspacePath });
      }
      const opened = await openMemoryLocation(m[1], parsed.data.target);
      if (!opened.ok) return json(res, 500, { error: opened.error, workspacePath: opened.workspacePath });
      return json(res, 200, opened);
      },
    },
  ];
}