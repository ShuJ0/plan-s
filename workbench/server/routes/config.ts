import { PASS, type RouteHandler } from "./table.ts";
import type { ConfigService } from "./config-service.ts";

export type { BusyFlag, ConfigStatus, ModelSelectionCheck, RemoteComputerProvider } from "./config-service.ts";
export { createConfigService } from "./config-service.ts";

export function createConfigRoutes(service: ConfigService): RouteHandler {
  return async (ctx) => {
    const { path, method } = ctx;
    if (method === "GET" && path === "/api/config") return service.read(ctx);
    if ((method === "PUT" || method === "PATCH") && path === "/api/config") return service.save(ctx);
    return PASS;
  };
}
