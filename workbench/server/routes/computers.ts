import type { RouteEntry } from "./table.ts";
import type { ComputerService } from "./computers-service.ts";

export type { ComputerServiceDeps } from "./computers-service.ts";
export { createComputerService } from "./computers-service.ts";

const TEAM_COMPUTERS = /^\/api\/team-computers(?:\/([\w-]+)(?:\/(provision|join|sleep|control))?)?$/;
const BOXES_ONE = /^\/api\/computers\/boxes\/([\w-]+)\/(sleep|delete)$/;
const VPS_ONE = /^\/api\/computers\/vps\/([\w-]+)\/remove$/;
const LOCAL_ACTION = /^\/api\/local-computer\/(pull|run|start|stop|remove)$/;
const BOT_LOCAL = /^\/api\/bots\/([\w-]+)\/local-computer$/;
const BOT_LOCAL_ACTION = /^\/api\/bots\/([\w-]+)\/local-computer\/(run|start|stop|remove)$/;
const BOT_LOCAL_SCREENSHOT = /^\/api\/bots\/([\w-]+)\/local-computer\/screenshot$/;
const BOT_LOCAL_JOIN = /^\/api\/bots\/([\w-]+)\/local-computer\/join$/;

export function createComputerRoutes(service: ComputerService): RouteEntry[] {
  return [
    ...service.usage,
    ...service.screens,
    ...service.computerBots,
    ...service.browsing,
    // Team computers have real ownership, never a hidden bot or an arbitrary provider id. Admin-only.
    { method: "GET", path: "/api/team-computers", handler: async (ctx) => service.teamComputers(ctx) },
    { method: "*", path: TEAM_COMPUTERS, handler: async (ctx, m) => service.teamComputers(ctx, m) },
    // Read-only; lifecycle changes are revalidated against a fresh provider listing. The path keeps its /boxes segment.
    { method: "GET", path: "/api/computers/boxes", handler: async (ctx) => service.cloudBoxes(ctx) },
    { method: "POST", path: BOXES_ONE, handler: async (ctx, m) => service.cloudBoxes(ctx, m) },
    { method: "GET", path: "/api/computers/vps", handler: async (ctx) => service.cloudVps(ctx) },
    { method: "POST", path: VPS_ONE, handler: async (ctx, m) => service.cloudVps(ctx, m) },
    { method: "GET", path: "/api/local-computer", handler: async (ctx) => service.localComputer(ctx, "status") },
    { method: "GET", path: "/api/local-computer/instances", handler: async (ctx) => service.localComputer(ctx, "instances") },
    { method: "POST", path: LOCAL_ACTION, handler: async (ctx, m) => service.localComputer(ctx, "action", m!) },
    { method: "POST", path: "/api/local-computer/screenshot", handler: async (ctx) => service.localComputer(ctx, "screenshot") },
    { method: "GET", path: BOT_LOCAL, handler: async (ctx, m) => service.botLocalComputer(ctx, "status", m!) },
    { method: "POST", path: BOT_LOCAL_ACTION, handler: async (ctx, m) => service.botLocalComputer(ctx, "action", m!) },
    { method: "POST", path: BOT_LOCAL_SCREENSHOT, handler: async (ctx, m) => service.botLocalComputer(ctx, "screenshot", m!) },
    // Granted only to the control lease holding this bot's computer, and only with admin scope. The loopback companion
    // sidecar gets the noVNC address (VNC password included); a directly paired phone gets only the lease-bound proxy.
    { method: "POST", path: BOT_LOCAL_JOIN, handler: async (ctx, m) => service.botLocalComputer(ctx, "join", m!) },
  ];
}
