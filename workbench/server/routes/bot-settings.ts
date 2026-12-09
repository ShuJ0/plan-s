import { type RouteEntry } from "./table.ts";
import type { BotSettingsService } from "./bot-settings-service.ts";

export { createBotSettingsService } from "./bot-settings-service.ts";

export function createBotSettingsRoutes(service: BotSettingsService): RouteEntry[] {
  return [
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/avatar\/generate$/, handler: (ctx, m) => service.generateAvatar(ctx, m!) },
    { method: "PATCH", path: /^\/api\/bots\/([\w-]+)\/profile$/, handler: (ctx, m) => service.patchProfile(ctx, m!) },
    { method: "PATCH", path: /^\/api\/bots\/([\w-]+)\/model$/, handler: (ctx, m) => service.patchModel(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/read$/, handler: (ctx, m) => service.markRead(ctx, m!) },
    { method: "GET", path: /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/, handler: (ctx, m) => service.commandAllowlist(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/, handler: (ctx, m) => service.commandAllowlist(ctx, m!) },
    { method: "DELETE", path: /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/, handler: (ctx, m) => service.commandAllowlist(ctx, m!) },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/always-allow$/, handler: (ctx, m) => service.alwaysAllow(ctx, m!) },
  ];
}
