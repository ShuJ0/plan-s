import { type RouteEntry } from "./table.ts";
import type { BotCreateService } from "./bots-create-service.ts";

export type { BotCreateServiceDeps, ModelSelectionCheck } from "./bots-create-service.ts";
export { createBotCreateService, keptBotIds } from "./bots-create-service.ts";

export function createBotCreateRoutes(service: BotCreateService): RouteEntry[] {
  return [{ method: "POST", path: "/api/bots", handler: (ctx) => service.create(ctx) }];
}
