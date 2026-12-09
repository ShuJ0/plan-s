import { type RouteEntry } from "./table.ts";
import type { ConfigService } from "./config-service.ts";

export type { BusyFlag, ConfigStatus, ModelSelectionCheck, RemoteComputerProvider } from "./config-service.ts";
export { createConfigService } from "./config-service.ts";

export function createConfigRoutes(service: ConfigService): RouteEntry[] {
  return [
    { method: "GET", path: "/api/config", handler: (ctx) => service.read(ctx) },
    { method: "PUT", path: "/api/config", handler: (ctx) => service.save(ctx) },
    { method: "PATCH", path: "/api/config", handler: (ctx) => service.save(ctx) },
  ];
}
