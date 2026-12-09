import { PASS, type RouteHandler } from "./table.ts";
import type { BotCreateService } from "./bots-create-service.ts";

export type { BotCreateServiceDeps, ModelSelectionCheck } from "./bots-create-service.ts";
export { createBotCreateService, keptBotIds } from "./bots-create-service.ts";

export function createBotCreateRoutes(service: BotCreateService): RouteHandler {
  return async (ctx) => {
    if (ctx.method === "POST" && ctx.path === "/api/bots") return service.create(ctx);
    return PASS;
  };
}
