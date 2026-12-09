// POST /api/bots/<bot>/sign-in-cards/<message>/(done|cancel|save-login) with {threadId, note?}, and GET .../save-login?threadId=
// for where a login saved from the card would fill. GET .../saved-logins?threadId= names the saved logins for the card's
// site its bot may not use yet, and POST .../use-login with {threadId, loginId} lets it use one and answers the card.
// A saved password goes into the encrypted store and no route ever returns it.
import type { RequestAuth } from "../request-auth.ts";
import type { SignInVaultChoices } from "../vault/choices.ts";
import type { RouteContext, RouteEntry } from "./table.ts";

export type SignInOutcome = "done" | "cancelled";

type Answer = { status: number; body: Record<string, unknown> };

export interface SignInCardRouteDeps {
  /** `note`: the person's own words sent with the answer, passed to the bot. */
  settle(botId: string, threadId: string, messageId: string, outcome: SignInOutcome, saved?: undefined, note?: unknown): Answer;
  saveLogin(botId: string, threadId: string, messageId: string, body: Record<string, unknown>, auth: RequestAuth): Promise<Answer>;
  saveTarget(botId: string, threadId: string, messageId: string): Promise<Answer>;
  /** A member reaches a card only in a thread shown to them, which in a room can be narrower than the bot. */
  threadVisible(auth: RequestAuth, threadId: string): boolean;
  /** "Use a saved login". Its paths are an admin's (not in CLIENT_ALLOW), like the Vault itself. */
  vault?: SignInVaultChoices;
}

const HIDDEN: Answer = { status: 404, body: { error: "no such sign-in request" } };

const SAVE_LOGIN = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/save-login$/u;
const SAVED_LOGINS = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/saved-logins$/u;
const USE_LOGIN = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/use-login$/u;
const SETTLED = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/(done|cancel)$/u;

/** JSON only, so a form posted from another local page cannot save one. */
const jsonFields = async ({ req, readBody }: RouteContext) => {
  const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if (mediaType !== "application/json") return null;
  const body = await readBody(req, 16_384);
  return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
};

export function createSignInCardRoutes(deps: SignInCardRouteDeps): RouteEntry[] {
  return [
    {
      method: "GET",
      path: SAVE_LOGIN,
      handler: async ({ res, url, auth, json }, match) => {
        const [, botId, messageId] = match!;
        const threadId = url.searchParams.get("threadId") ?? "";
        const result = deps.threadVisible(auth, threadId) ? await deps.saveTarget(botId, threadId, messageId) : HIDDEN;
        return json(res, result.status, result.body);
      },
    },
    {
      method: "GET",
      path: SAVED_LOGINS,
      handler: async ({ res, url, auth, json }, match) => {
        const [, botId, messageId] = match!;
        const threadId = url.searchParams.get("threadId") ?? "";
        res.setHeader("cache-control", "no-store");
        const result = deps.vault && deps.threadVisible(auth, threadId) ? deps.vault.list(botId, threadId, messageId) : { status: 200, body: { choices: [] } };
        return json(res, result.status, result.body);
      },
    },
    {
      method: "POST",
      path: SAVE_LOGIN,
      handler: async (ctx, match) => {
        const [, botId, messageId] = match!;
        const fields = await jsonFields(ctx);
        if (!fields) return ctx.json(ctx.res, 415, { error: "content-type must be application/json" });
        const threadId = String(fields.threadId ?? "");
        const result = deps.threadVisible(ctx.auth, threadId) ? await deps.saveLogin(botId, threadId, messageId, fields, ctx.auth) : HIDDEN;
        return ctx.json(ctx.res, result.status, result.body);
      },
    },
    {
      method: "POST",
      path: USE_LOGIN,
      handler: async (ctx, match) => {
        const [, botId, messageId] = match!;
        const fields = await jsonFields(ctx);
        if (!fields) return ctx.json(ctx.res, 415, { error: "content-type must be application/json" });
        const threadId = String(fields.threadId ?? "");
        const used = deps.vault && deps.threadVisible(ctx.auth, threadId) ? deps.vault.use(botId, threadId, messageId, fields.loginId) : HIDDEN;
        return ctx.json(ctx.res, used.status, used.body);
      },
    },
    {
      method: "POST",
      path: SETTLED,
      handler: async ({ req, res, auth, json, readBody }, match) => {
        const [, botId, messageId, action] = match!;
        const body = await readBody(req);
        const threadId = String(body.threadId ?? "");
        const result = deps.threadVisible(auth, threadId) ? deps.settle(botId, threadId, messageId, action === "done" ? "done" : "cancelled", undefined, body.note) : HIDDEN;
        return json(res, result.status, result.body);
      },
    },
  ];
}
