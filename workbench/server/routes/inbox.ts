import { userError } from "../user-errors.ts";
import type { InboxView } from "../../shared/inbox.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RouteContext, RouteEntry } from "./table.ts";

export interface InboxRouteDeps {
  /** This viewer's inbox; null for someone on a team without one. */
  view(auth: RequestAuth): InboxView | null;
  /** How many of its lines wait on them; null for someone on a team without one. */
  count(auth: RequestAuth): number | null;
  markDone(auth: RequestAuth, id: string): "done" | "unknown" | "an ask";
  markRead(auth: RequestAuth, id: string, read?: boolean): boolean;
  /** Every line of this viewer's inbox read, asks included but none answered; null for someone on a team without one. */
  markAllRead(auth: RequestAuth): number | null;
}

const INBOX = "/api/inbox";
const COUNT = "/api/inbox/count";
const READ_ALL = "/api/inbox/read-all";
const LINE = /^\/api\/inbox\/([\w-]+)\/(read|unread|done)$/;

/** GET /api/inbox: this viewer's inbox as its panel lists it. GET /api/inbox/count: how many of its lines wait on them. POST /api/inbox/read-all: all of its lines read, and POST /api/inbox/<line>/read, /unread and /done: one of its
 * lines read, unread again, or news they need nothing more from; each answers with the inbox as it lists them now. */
export function createInboxRoutes(deps: InboxRouteDeps): RouteEntry[] {
  const answerView = async ({ res, auth, json }: RouteContext) => {
    const view = deps.view(auth);
    return view ? json(res, 200, view) : json(res, 404, { ...userError("serverError.inbox.missing") });
  };
  const methodNotAllowed = async ({ res, json }: RouteContext) => json(res, 405, { error: "method not allowed" });

  return [
    { method: "GET", path: INBOX, handler: answerView },
    { method: "*", path: INBOX, handler: methodNotAllowed },
    {
      method: "GET",
      path: COUNT,
      handler: async ({ res, auth, json }) => {
        const count = deps.count(auth);
        return count === null ? json(res, 404, { error: "There is no inbox here." }) : json(res, 200, { count });
      },
    },
    { method: "*", path: COUNT, handler: methodNotAllowed },
    {
      method: "POST",
      path: READ_ALL,
      handler: async (ctx) => {
        if (deps.markAllRead(ctx.auth) === null) return ctx.json(ctx.res, 404, { ...userError("serverError.inbox.missing") });
        return answerView(ctx);
      },
    },
    { method: "*", path: READ_ALL, handler: methodNotAllowed },
    {
      method: "POST",
      path: LINE,
      handler: async (ctx, match) => {
        const { res, auth, json } = ctx;
        const marked = match![2] === "done" ? deps.markDone(auth, match![1]!) : deps.markRead(auth, match![1]!, match![2] === "read") ? "done" : "unknown";
        if (marked === "unknown") return json(res, 404, { ...userError("serverError.inbox.lineMissing") });
        if (marked === "an ask") return json(res, 409, { ...userError("serverError.inbox.answerRequired") });
        return answerView(ctx);
      },
    },
    { method: "*", path: LINE, handler: methodNotAllowed },
  ];
}
