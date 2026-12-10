import { routineVisible, type VisibleSet } from "../bot-visibility.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { NeedsYouItem } from "../../shared/today.ts";
import { needsYouNow, todayReport, type TodaySources, type TodayViewer } from "../today.ts";
import type { RouteEntry } from "./table.ts";

export interface TodayRouteDeps {
  sources: () => TodaySources;
  visibleFor: (auth: RequestAuth) => VisibleSet;
  /** A Team Cloud: whether an ask in this conversation is this session's person's. */
  asks?: (auth: RequestAuth, botId: string | undefined, threadId: string) => boolean;
  /** A Team Cloud: the teammate tags and passed messages waiting for this session's person, after everything else. */
  messages?: (auth: RequestAuth) => NeedsYouItem[];
  now?: () => number;
}

/** GET /api/today?since=<epoch ms>: `since` is the viewer's local midnight, or the start of a longer window.
 * GET /api/needs-you: only what needs this person now. */
export function createTodayRoutes(deps: TodayRouteDeps): RouteEntry[] {
  const viewerFor = (auth: RequestAuth): TodayViewer => {
    const visible = deps.visibleFor(auth);
    const asks = deps.asks;
    return {
      admin: auth.scopes.includes("admin"),
      thread: (threadId) => visible.thread(threadId),
      routine: (run) => routineVisible(run, visible),
      ...(asks ? { asks: (botId: string | undefined, threadId: string) => asks(auth, botId, threadId) } : {}),
    };
  };
  const methodNotAllowed = async ({ res, json }: Parameters<RouteEntry["handler"]>[0]) => json(res, 405, { error: "method not allowed" });
  return [
    {
      method: "GET",
      path: "/api/needs-you",
      handler: async ({ res, auth, json }) =>
        json(res, 200, { items: [...needsYouNow(deps.sources(), viewerFor(auth), deps.now?.() ?? Date.now()), ...(deps.messages?.(auth) ?? [])] }),
    },
    {
      method: "GET",
      path: "/api/today",
      handler: async ({ res, url, auth, json }) => {
        const since = Number(url.searchParams.get("since") ?? Number.NaN);
        if (!Number.isFinite(since)) return json(res, 400, { error: "since must be a time in milliseconds" });
        const report = todayReport(deps.sources(), viewerFor(auth), since, deps.now?.() ?? Date.now());
        return json(res, 200, { ...report, needsYou: [...report.needsYou, ...(deps.messages?.(auth) ?? [])] });
      },
    },
    { method: "*", path: "/api/needs-you", handler: methodNotAllowed },
    { method: "*", path: "/api/today", handler: methodNotAllowed },
  ];
}
