// Hindsight-only memory routes: admin UI reads/writes the mem-* and user-* banks through the adapter.
// No legacy memory files are read or written here.
import { HindsightHttpError } from "../memory/http-client.ts";
import { MemoryAdminError, memoryHealthError, type CorePageView, type MemoryOverviewCounts } from "../memory/admin.ts";
import { isHindsightRuntime } from "../memory/runtime-guard.ts";
import { memBank } from "../memory/policy.ts";
import type { MemoryRuntime } from "../memory/runtime.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteEntry, type RouteEntryHandler } from "./table.ts";

export interface BotMemoryRouteDeps {
  bot(id: string): { id: string; memoryEnabled?: boolean } | null | undefined;
  memoryRuntime: MemoryRuntime;
  /** Team Cloud only: the signed-in person's own layer id for `/memory/mine`. */
  ownLayer?(auth: RequestAuth, botId: string): string | null;
  /** The user bank that holds this request's About me / learned facts (personal: user-owner; Team: the member's own). */
  learnedBank?(auth: RequestAuth): string;
}

const botBase = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?$/;
const itemsPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/items$/;
const itemPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/items\/([^/]+)$/;
const docsPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/documents$/;
const docPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/documents\/([^/]+)$/;
const coreRefreshPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/core\/refresh$/;
const statusPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/status$/;
const exportPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/export$/;
const importPath = /^\/api\/bots\/([\w-]+)\/memory(\/mine)?\/import$/;

export function createBotMemoryRoutes(deps: BotMemoryRouteDeps): RouteEntry[] {
  const runtime = deps.memoryRuntime;
  const admin = runtime && isHindsightRuntime(runtime) ? runtime.admin : null;
  const bankFor = (auth: RequestAuth, botId: string, mine: string | undefined): string | null => {
    if (!mine) return memBank(botId);
    const layer = deps.ownLayer?.(auth, botId) ?? null;
    return layer ? memBank(layer) : null;
  };
  const decode = (value: string) => decodeURIComponent(value);
  const boundedInt = (value: string | null, fallback: number, max = 500) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.trunc(parsed), max) : fallback;
  };
  const handle = (fn: RouteEntryHandler): RouteEntryHandler => async (ctx, match) => {
    try {
      return await fn(ctx, match);
    } catch (error) {
      if (error instanceof MemoryAdminError) return ctx.json(ctx.res, error.status, { error: error.message });
      if (error instanceof HindsightHttpError) return ctx.json(ctx.res, error.status === 404 ? 404 : 502, { error: error.message });
      return ctx.json(ctx.res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  };
  const checkBot = (ctx: Parameters<RouteEntryHandler>[0], match: RegExpExecArray): { botId: string; bank: string } | null => {
    const bot = deps.bot(match[1]);
    if (!bot) { ctx.json(ctx.res, 404, { error: "no such bot" }); return null; }
    const bank = bankFor(ctx.auth, bot.id, match[2]);
    if (!bank) { ctx.json(ctx.res, 404, { error: "no such bot memory layer" }); return null; }
    return { botId: bot.id, bank };
  };
  const statusPayload = (botId: string, bank: string, bot?: { memoryEnabled?: boolean } | null) => ({
    botId,
    bank,
    backend: "hindsight" as const,
    memoryEnabled: bot ? bot.memoryEnabled !== false : true,
    configured: Boolean(runtime && isHindsightRuntime(runtime) && runtime.configured),
    status: runtime && isHindsightRuntime(runtime) ? runtime.status() : null,
  });
  return [
    {
      method: "GET",
      path: botBase,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        const bot = deps.bot(target.botId);
        if (!admin) {
          return ctx.json(ctx.res, 200, {
            ...statusPayload(target.botId, target.bank, bot),
            health: { ok: false, error: "Hindsight memory is not configured" },
            counts: { memories: 0, invalidated: 0, documents: 0 },
            corePage: null,
          });
        }
        let health = await admin.health();
        let counts: MemoryOverviewCounts = { memories: 0, invalidated: 0, documents: 0 };
        let corePage: CorePageView | null = null;
        if (health.ok) {
          try {
            [counts, corePage] = await Promise.all([admin.counts(target.bank), admin.corePage(target.bank)]);
          } catch (error) {
            health = { ok: false, error: memoryHealthError(error) };
          }
        }
        return ctx.json(ctx.res, 200, { ...statusPayload(target.botId, target.bank, bot), health, counts, corePage });
      }),
    },
    {
      method: "GET",
      path: statusPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        const health = admin ? await admin.health() : { ok: false, error: "Hindsight memory is not configured" };
        return ctx.json(ctx.res, 200, { ...statusPayload(target.botId, target.bank, deps.bot(target.botId)), health });
      }),
    },
    {
      method: "POST",
      path: coreRefreshPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const corePage = await admin.refreshCorePage(target.bank);
        return ctx.json(ctx.res, 200, { corePage });
      }),
    },
    {
      method: "GET",
      path: itemsPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 200, { items: [] });
        const q = ctx.url.searchParams.get("q") ?? undefined;
        const rawState = ctx.url.searchParams.get("state");
        const state = rawState === "valid" || rawState === "invalidated" ? rawState : undefined;
        const limit = boundedInt(ctx.url.searchParams.get("limit"), 100);
        const offset = boundedInt(ctx.url.searchParams.get("offset"), 1);
        const result = await admin.listItems(target.bank, { ...(q ? { q } : {}), ...(state ? { state } : {}), limit, offset: offset - 1 });
        return ctx.json(ctx.res, 200, result);
      }),
    },
    {
      method: "PATCH",
      path: itemPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const body = await ctx.readBody(ctx.req, 64_000);
        const item = await admin.updateItemState(target.bank, decode(match![3]), body?.state, typeof body?.reason === "string" ? body.reason : undefined);
        return ctx.json(ctx.res, 200, { item });
      }),
    },
    {
      method: "PUT",
      path: itemPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const body = await ctx.readBody(ctx.req, 64_000);
        const item = await admin.editItem(target.bank, decode(match![3]), body?.text);
        return ctx.json(ctx.res, 200, { item });
      }),
    },
    {
      method: "DELETE",
      path: itemPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        return ctx.json(ctx.res, 200, await admin.deleteItem(target.bank, decode(match![3])));
      }),
    },
    {
      method: "GET",
      path: docsPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 200, { items: [] });
        const q = ctx.url.searchParams.get("q") ?? undefined;
        const result = await admin.listDocuments(target.bank, {
          ...(q ? { q } : {}),
          limit: boundedInt(ctx.url.searchParams.get("limit"), 100),
          offset: Math.max(boundedInt(ctx.url.searchParams.get("offset"), 1) - 1, 0),
        });
        return ctx.json(ctx.res, 200, result);
      }),
    },
    {
      method: "POST",
      path: docsPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const body = await ctx.readBody(ctx.req, 512_000);
        const documentId = typeof body?.documentId === "string" && body.documentId.trim() ? body.documentId : `ui:${Date.now()}`;
        const document = await admin.createDocument(target.bank, documentId, body?.text);
        return ctx.json(ctx.res, 201, { document });
      }),
    },
    {
      method: "GET",
      path: docPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 404, { error: "Hindsight memory is not configured" });
        const document = await admin.getDocument(target.bank, decode(match![3]));
        return document ? ctx.json(ctx.res, 200, { document }) : ctx.json(ctx.res, 404, { error: "no such document" });
      }),
    },
    {
      method: "PUT",
      path: docPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const body = await ctx.readBody(ctx.req, 512_000);
        const document = await admin.editDocument(target.bank, decode(match![3]), body?.text);
        return ctx.json(ctx.res, 200, { document });
      }),
    },
    {
      method: "DELETE",
      path: docPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        return ctx.json(ctx.res, 200, await admin.deleteDocument(target.bank, decode(match![3])));
      }),
    },
    {
      method: "GET",
      path: exportPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const archive = await admin.exportBank(target.bank);
        ctx.res.writeHead(200, {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="${target.bank}.zip"`,
          "content-length": String(archive.byteLength),
        });
        ctx.res.end(Buffer.from(archive));
      }),
    },
    {
      method: "POST",
      path: importPath,
      handler: handle(async (ctx, match) => {
        const target = checkBot(ctx, match!);
        if (!target) return;
        if (!admin) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        const body = await ctx.readBody(ctx.req, 32_000_000);
        if (typeof body?.archiveBase64 !== "string" || !body.archiveBase64) return ctx.json(ctx.res, 400, { error: "archiveBase64 is required" });
        const archive = new Uint8Array(Buffer.from(body.archiveBase64, "base64"));
        const conflict = body.documentConflict === "replace" || body.documentConflict === "new-id" ? body.documentConflict : "skip";
        const result = await admin.importBank(target.bank, archive, conflict);
        return ctx.json(ctx.res, 200, result);
      }),
    },
    {
      method: "GET",
      path: "/api/profile/about-me",
      handler: handle(async (ctx) => {
        const bank = deps.learnedBank?.(ctx.auth) ?? "user-owner";
        const aboutMe = runtime && isHindsightRuntime(runtime) ? await runtime.readUserText(bank, "about-me") : "";
        return ctx.json(ctx.res, 200, { aboutMe });
      }),
    },
    {
      method: "PUT",
      path: "/api/profile/about-me",
      handler: handle(async (ctx) => {
        const bank = deps.learnedBank?.(ctx.auth) ?? "user-owner";
        const body = await ctx.readBody(ctx.req, 128_000);
        if (typeof body?.aboutMe !== "string") return ctx.json(ctx.res, 400, { error: "aboutMe must be text" });
        if (body.aboutMe.length > 48_000) return ctx.json(ctx.res, 400, { error: "About me is too long" });
        if (!runtime || !isHindsightRuntime(runtime)) return ctx.json(ctx.res, 503, { error: "Hindsight memory is not configured" });
        await runtime.writeUserDocument(bank, "about-me", body.aboutMe);
        const aboutMe = await runtime.readUserText(bank, "about-me");
        return ctx.json(ctx.res, 200, { aboutMe });
      }),
    },
    {
      method: "GET",
      path: "/api/profile/learned",
      handler: handle(async (ctx) => {
        const bank = deps.learnedBank?.(ctx.auth) ?? "user-owner";
        return ctx.json(ctx.res, 200, { learned: runtime && isHindsightRuntime(runtime) ? await runtime.listLearned(bank) : [] });
      }),
    },
    {
      method: "POST",
      path: /^\/api\/profile\/learned\/([\w-]+)\/remove$/,
      handler: handle(async (ctx, match) => {
        const bank = deps.learnedBank?.(ctx.auth) ?? "user-owner";
        const id = decodeURIComponent(match![1]!);
        const result = runtime && isHindsightRuntime(runtime)
          ? await runtime.removeLearned(id, bank)
          : { ok: false, error: "Hindsight memory is not configured", learned: [], aboutMe: "" };
        if (!result.ok) return ctx.json(ctx.res, 404, { error: result.error ?? "no such learned fact", aboutMe: result.aboutMe, learned: result.learned });
        return ctx.json(ctx.res, 200, { aboutMe: result.aboutMe, learned: result.learned });
      }),
    },
    {
      method: "*",
      path: botBase,
      handler: async (ctx, match) => {
        if (!deps.bot(match![1])) return ctx.json(ctx.res, 404, { error: "no such bot" });
        if (match![2] && !deps.ownLayer?.(ctx.auth, match![1])) return ctx.json(ctx.res, 404, { error: "no such bot memory layer" });
        return PASS;
      },
    },
  ];
}
