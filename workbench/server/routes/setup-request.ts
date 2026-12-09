// The setup card under a new bot's greeting (server/setup-request.ts): POST is a pick (with its words) or "Something
// else" (without), DELETE the x on the card or its chip. Open to anyone who may write in that conversation (client
// scope, like sending a message): a pick does nothing a typed /setup could not.
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import { askForSetup, cancelSetupRequest, type SetupRequestStore } from "../setup-request.ts";
import type { Message } from "../store.ts";
import type { RouteContext, RouteEntry } from "./table.ts";
import { refusalBody, userError } from "../user-errors.ts";

export interface SetupRequestRouteDeps {
  store: SetupRequestStore;
  /** The language the server writes the bot's lines in. */
  language(): string | undefined;
  /** Why this caller may not write in this conversation (a Cloud guest in the owner's chat), or null. */
  sendRefusal(auth: RequestAuth, threadId: string): string | null;
  /** Who this caller is where several people share the place (their reactor key); undefined where one person does. */
  presser(auth: RequestAuth): string | undefined;
  /** The conversation's AI has the tools a bot sets itself up with. */
  canSetUp(botId: string, threadId: string): boolean;
  /** Sends the caller's words in this conversation exactly as a typed message, starting (or queueing) its turn. A
   * refusal throws an error with its HTTP status. */
  send(auth: RequestAuth, botId: string, threadId: string, text: string): Promise<{ ok: true; message?: Message }>;
}

const PATH = /^\/api\/bots\/([\w-]+)\/setup-request$/;
const ID = /^[\w-]{1,128}$/;
const PICK_LIMIT = 500;

export function createSetupRequestRoutes(deps: SetupRequestRouteDeps): RouteEntry[] {
  /** Conversations whose pick is on its way: a second tap, a letter key or another tab must not send it twice. */
  const picking = new Set<string>();
  /** The body both methods read, and the conversation it names; null once it has written the refusal. */
  const read = async ({ req, res, auth, json, readBody }: RouteContext, botId: string) => {
    const body = await readBody(req, 2048);
    const threadId = typeof body?.threadId === "string" ? body.threadId : "";
    if (!ID.test(threadId)) { json(res, 400, { error: "threadId is required" }); return null; }
    if (!deps.store.bot(botId)) { json(res, 404, { error: "no such bot" }); return null; }
    const refused = deps.sendRefusal(auth, threadId);
    if (refused) { json(res, 403, { error: refused }); return null; }
    return { body, threadId };
  };
  return [
    {
      method: "POST",
      path: PATH,
      handler: async (ctx, match) => {
        const botId = match![1];
        const asked = await read(ctx, botId);
        if (!asked) return;
        const { body, threadId } = asked;
        const picked = body?.text === undefined ? undefined : typeof body.text === "string" ? body.text.trim() : "";
        if (picked !== undefined && (!picked || picked.length > PICK_LIMIT)) {
          return ctx.json(ctx.res, 400, { error: `text must be the words of a choice, at most ${PICK_LIMIT} characters` });
        }
        if (deps.store.taskByThread(botId, threadId) && !deps.canSetUp(botId, threadId)) return ctx.json(ctx.res, 409, userError("serverError.setup.noTools"));
        const key = `${botId}:${threadId}`;
        if (picking.has(key)) return ctx.json(ctx.res, 409, { ...userError("serverError.chat.answerSent") });
        const offered = askForSetup(deps.store, botId, threadId, deps.language(), deps.presser(ctx.auth), picked !== undefined);
        if (!offered.ok) return ctx.json(ctx.res, offered.status, refusalBody(offered));
        if (picked === undefined) return ctx.json(ctx.res, 200, offered);
        picking.add(key);
        try {
          const sent = await deps.send(ctx.auth, botId, threadId, picked);
          return ctx.json(ctx.res, 200, { ok: true, ...(sent.message ? { message: sent.message } : {}) });
        } catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          if (typeof status !== "number") throw error;
          deps.store.patchTask(botId, threadId, { setupRequest: undefined });
          return ctx.json(ctx.res, status, { error: error instanceof Error ? error.message : String(error) });
        } finally {
          picking.delete(key);
        }
      },
    },
    {
      method: "DELETE",
      path: PATH,
      handler: async (ctx, match) => {
        const asked = await read(ctx, match![1]);
        if (!asked) return;
        // An owner or admin may clear someone else's, so one never strands the chat.
        const outcome = cancelSetupRequest(deps.store, match![1], asked.threadId, deps.presser(ctx.auth), { admin: ownerOrAdmin(ctx.auth) });
        if (outcome === "unknown") return ctx.json(ctx.res, 404, userError("serverError.setup.missingConversation"));
        if (outcome === "refused") return ctx.json(ctx.res, 403, userError("serverError.setup.stopOwner"));
        return ctx.json(ctx.res, 200, { ok: true });
      },
    },
  ];
}
