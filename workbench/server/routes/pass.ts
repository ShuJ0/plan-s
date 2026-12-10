// Leaf contract shared by route handlers and the dispatch table so built-in
// routes do not form a circular ESM import with ./table.ts.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";

export const PASS: unique symbol = Symbol("route.pass");

export interface RouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  path: string;
  method: string;
  auth: RequestAuth;
  json: typeof json;
  readBody: typeof readBody;
}

/** Resolve with PASS to decline; anything else means the request was answered. */
export type RouteHandler = (ctx: RouteContext) => Promise<typeof PASS | void>;

/** A path a table entry answers: the exact path, or a pattern whose captures its handler reads. */
export type RoutePath = string | RegExp;

/** A pattern entry's path captures; null for a literal entry. */
export type RouteMatch = RegExpExecArray | null;

/** An entry already matched, so it still declines with PASS but not with another path. */
export type RouteEntryHandler = (ctx: RouteContext, match: RouteMatch) => Promise<typeof PASS | void>;

/** A method an entry answers: one, several, or "*" when its handler routes by method (its 405/404 stays there). */
export type RouteMethod = string | readonly string[] | "*";

/** One row of the route table: the method and path it answers, and its handler. */
export interface RouteEntry {
  readonly method: RouteMethod;
  readonly path: RoutePath;
  readonly handler: RouteEntryHandler;
}

/** A route module: today's whole-table handler, or its entries for the application's table. */
export type Route = RouteHandler | RouteEntry;

const wrote = (res: ServerResponse) => res.headersSent || res.writableEnded;

const answersMethod = (method: RouteMethod, asked: string): boolean =>
  typeof method === "string" ? method === "*" || method === asked : method.includes(asked);

/** True means stop routing. A handler that wrote a response but returned PASS still counts as answered. */
export async function dispatchRoutes(routes: readonly Route[], ctx: RouteContext): Promise<boolean> {
  for (const route of routes) {
    if (typeof route === "function") {
      const out = await route(ctx);
      if (out !== PASS || wrote(ctx.res)) return true;
      continue;
    }
    if (!answersMethod(route.method, ctx.method)) continue;
    let match: RouteMatch;
    if (route.path instanceof RegExp) {
      const found = route.path.exec(ctx.path);
      if (!found) continue;
      match = found;
    } else if (route.path === ctx.path) match = null;
    else continue;
    const out = await route.handler(ctx, match);
    if (out !== PASS || wrote(ctx.res)) return true;
  }
  return false;
}
