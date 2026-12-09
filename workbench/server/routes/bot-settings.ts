import { PASS, type RouteHandler } from "./table.ts";
import type { BotSettingsService } from "./bot-settings-service.ts";

export { createBotSettingsService } from "./bot-settings-service.ts";

export function createBotSettingsRoutes(service: BotSettingsService): RouteHandler {
  return async (ctx) => {
    const { path, method } = ctx;
    let m: RegExpMatchArray | null = null;
    m = path.match(/^\/api\/bots\/([\w-]+)\/avatar\/generate$/);
    if (m && method === "POST") return service.generateAvatar(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/profile$/);
    if (m && method === "PATCH") return service.patchProfile(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/model$/);
    if (m && method === "PATCH") return service.patchModel(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/read$/);
    if (m && method === "POST") return service.markRead(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/);
    if (m && ["GET", "POST", "DELETE"].includes(method)) return service.commandAllowlist(ctx, m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/always-allow$/);
    if (m && method === "POST") return service.alwaysAllow(ctx, m);
    return PASS;
  };
}
