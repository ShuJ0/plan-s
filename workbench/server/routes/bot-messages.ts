import { type RouteEntry } from "./table.ts";
import type { BotMessageService } from "./bot-messages-service.ts";

export { createBotMessageService } from "./bot-messages-service.ts";

export function createBotMessageRoutes(service: BotMessageService): RouteEntry[] {
  return [
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/messages(?:\/(guarded))?$/, handler: (ctx, m) => service.send(ctx, m!) },
    { method: "DELETE", path: /^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)$/, handler: (ctx, m) => service.queued(ctx, m!, "cancel") },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)\/steer$/, handler: (ctx, m) => service.queued(ctx, m!, "steer") },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/helper-followup$/, handler: (ctx, m) => service.followUp(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/compact$/, handler: (ctx, m) => service.compact(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/start-fresh$/, handler: (ctx, m) => service.startFresh(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/context$/, handler: (ctx, m) => service.context(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/messages\/([\w-]+)\/edit$/, handler: (ctx, m) => service.edit(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/active-branch$/, handler: (ctx, m) => service.activeBranch(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/respond$/, handler: (ctx, m) => service.answerCard(ctx, m!, "bot") },
    { method: "POST", path: /^\/api\/threads\/([\w-]+)\/respond$/, handler: (ctx, m) => service.answerCard(ctx, m!, "thread") },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/interrupt$/, handler: (ctx, m) => service.interrupt(ctx, m!) },
  ];
}
