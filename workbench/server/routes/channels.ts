import type { ChannelService } from "./channels-service.ts";
import { type RouteEntry } from "./table.ts";

export type { MessagePage } from "./channels-service.ts";
export { createChannelService } from "./channels-service.ts";

export function createChannelRoutes(service: ChannelService): RouteEntry[] {
  return [
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/forks$/, handler: (ctx, m) => service.createTask(ctx, m!, "fork") },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/tasks$/, handler: (ctx, m) => service.createTask(ctx, m!, "new") },
    { method: "GET", path: /^\/api\/groups\/([\w-]+)\/threads\/summary$/, handler: (ctx, m) => service.taskSummary(ctx, m!) },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/tasks\/delete$/, handler: (ctx, m) => service.deleteTasks(ctx, m!) },
    { method: "GET", path: /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/owners$/, handler: (ctx, m) => service.taskOwners(ctx, m!) },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/, handler: (ctx, m) => service.task(ctx, m!) },
    { method: "PATCH", path: /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/, handler: (ctx, m) => service.task(ctx, m!) },
    { method: "DELETE", path: /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/, handler: (ctx, m) => service.task(ctx, m!) },
    { method: "PATCH", path: /^\/api\/groups\/([\w-]+)$/, handler: (ctx, m) => service.channelSettings(ctx, m!, "patch") },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/read$/, handler: (ctx, m) => service.channelSettings(ctx, m!, "read") },
    { method: "DELETE", path: /^\/api\/groups\/([\w-]+)$/, handler: (ctx, m) => service.channelSettings(ctx, m!, "delete") },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/messages$/, handler: (ctx, m) => service.sendMessage(ctx, m!) },
    { method: "DELETE", path: /^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)$/, handler: (ctx, m) => service.queued(ctx, m!, "cancel") },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)\/steer$/, handler: (ctx, m) => service.queued(ctx, m!, "steer") },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/members\/([\w-]+)\/compact$/, handler: (ctx, m) => service.compactMember(ctx, m!) },
    { method: "POST", path: /^\/api\/groups\/([\w-]+)\/interrupt$/, handler: (ctx, m) => service.interrupt(ctx, m!) },
  ];
}
