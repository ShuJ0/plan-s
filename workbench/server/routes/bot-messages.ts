import { PASS, type RouteHandler } from "./table.ts";
import type { BotMessageService } from "./bot-messages-service.ts";

export { createBotMessageService } from "./bot-messages-service.ts";

export function createBotMessageRoutes(service: BotMessageService): RouteHandler {
  return async (ctx) => {
    const { path, method } = ctx;
    let m: RegExpMatchArray | null = null;
    m = path.match(/^\/api\/bots\/([\w-]+)\/messages(?:\/(guarded))?$/);
    if (m && method === "POST") return service.send(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)$/);
    if (m && method === "DELETE") return service.queued(ctx, m, "cancel");
    m = path.match(/^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)\/steer$/);
    if (m && method === "POST") return service.queued(ctx, m, "steer");
    m = path.match(/^\/api\/bots\/([\w-]+)\/helper-followup$/);
    if (m && method === "POST") return service.followUp(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/compact$/);
    if (m && method === "POST") return service.compact(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/start-fresh$/);
    if (m && method === "POST") return service.startFresh(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/context$/);
    if (m && method === "POST") return service.context(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/messages\/([\w-]+)\/edit$/);
    if (m && method === "POST") return service.edit(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/active-branch$/);
    if (m && method === "POST") return service.activeBranch(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/respond$/);
    if (m && method === "POST") return service.answerCard(ctx, m, "bot");
    m = path.match(/^\/api\/threads\/([\w-]+)\/respond$/);
    if (m && method === "POST") return service.answerCard(ctx, m, "thread");
    m = path.match(/^\/api\/bots\/([\w-]+)\/interrupt$/);
    if (m && method === "POST") return service.interrupt(ctx, m);
    return PASS;
  };
}
