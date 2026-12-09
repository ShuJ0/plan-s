import type { ChannelService } from "./channels-service.ts";
import { PASS, type RouteHandler } from "./table.ts";

export type { MessagePage } from "./channels-service.ts";
export { createChannelService } from "./channels-service.ts";

export function createChannelRoutes(service: ChannelService): RouteHandler {
  return async (ctx) => {
    const { path, method } = ctx;
    let m: RegExpMatchArray | null = null;
    m = path.match(/^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/forks$/);
    if (m && method === "POST") return service.createTask(ctx, m, "fork");
    m = path.match(/^\/api\/groups\/([\w-]+)\/tasks$/);
    if (m && method === "POST") return service.createTask(ctx, m, "new");
    m = path.match(/^\/api\/groups\/([\w-]+)\/threads\/summary$/);
    if (m && method === "GET") return service.taskSummary(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)\/tasks\/delete$/);
    if (m && method === "POST") return service.deleteTasks(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/owners$/);
    if (m && method === "GET") return service.taskOwners(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/);
    if (m && (method === "POST" || method === "PATCH" || method === "DELETE")) return service.task(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)$/);
    if (m && method === "PATCH") return service.channelSettings(ctx, m, "patch");
    m = path.match(/^\/api\/groups\/([\w-]+)\/read$/);
    if (m && method === "POST") return service.channelSettings(ctx, m, "read");
    m = path.match(/^\/api\/groups\/([\w-]+)$/);
    if (m && method === "DELETE") return service.channelSettings(ctx, m, "delete");
    m = path.match(/^\/api\/groups\/([\w-]+)\/messages$/);
    if (m && method === "POST") return service.sendMessage(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)$/);
    if (m && method === "DELETE") return service.queued(ctx, m, "cancel");
    m = path.match(/^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)\/steer$/);
    if (m && method === "POST") return service.queued(ctx, m, "steer");
    m = path.match(/^\/api\/groups\/([\w-]+)\/members\/([\w-]+)\/compact$/);
    if (m && method === "POST") return service.compactMember(ctx, m);
    m = path.match(/^\/api\/groups\/([\w-]+)\/interrupt$/);
    if (m && method === "POST") return service.interrupt(ctx, m);
    return PASS;
  };
}
