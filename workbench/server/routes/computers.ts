import { PASS, type RouteHandler } from "./table.ts";
import type { ComputerService } from "./computers-service.ts";

export type { ComputerServiceDeps } from "./computers-service.ts";
export { createComputerService } from "./computers-service.ts";

export function createComputerRoutes(service: ComputerService): RouteHandler {
  return async (context) => {
    if (await service.usage(context) !== PASS) return;
    if (await service.screens(context) !== PASS) return;
    if (await service.computerBots(context) !== PASS) return;
    if (await service.browsing(context) !== PASS) return;
    const { path, method } = context;
    let m: RegExpMatchArray | null = null;
    // Team computers have real ownership, never a hidden bot or an arbitrary provider id. Admin-only.
    if (path === "/api/team-computers" && method === "GET") return service.teamComputers(context);
    m = path.match(/^\/api\/team-computers(?:\/([\w-]+)(?:\/(provision|join|sleep|control))?)?$/);
    if (m) return service.teamComputers(context, m);
    // Read-only; lifecycle changes are revalidated against a fresh provider listing. The path keeps its /boxes segment.
    if (method === "GET" && path === "/api/computers/boxes") return service.cloudBoxes(context);
    m = path.match(/^\/api\/computers\/boxes\/([\w-]+)\/(sleep|delete)$/);
    if (m && method === "POST") return service.cloudBoxes(context, m);
    if (method === "GET" && path === "/api/computers/vps") return service.cloudVps(context);
    m = path.match(/^\/api\/computers\/vps\/([\w-]+)\/remove$/);
    if (m && method === "POST") return service.cloudVps(context, m);
    if (method === "GET" && path === "/api/local-computer") return service.localComputer(context, "status");
    if (method === "GET" && path === "/api/local-computer/instances") return service.localComputer(context, "instances");
    m = path.match(/^\/api\/local-computer\/(pull|run|start|stop|remove)$/);
    if (m && method === "POST") return service.localComputer(context, "action", m);
    if (method === "POST" && path === "/api/local-computer/screenshot") return service.localComputer(context, "screenshot");
    m = path.match(/^\/api\/bots\/([\w-]+)\/local-computer$/);
    if (m && method === "GET") return service.botLocalComputer(context, "status", m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/local-computer\/(run|start|stop|remove)$/);
    if (m && method === "POST") return service.botLocalComputer(context, "action", m);
    m = path.match(/^\/api\/bots\/([\w-]+)\/local-computer\/screenshot$/);
    if (m && method === "POST") return service.botLocalComputer(context, "screenshot", m);
    // Granted only to the control lease holding this bot's computer, and only with admin scope. The loopback companion
    // sidecar gets the noVNC address (VNC password included); a directly paired phone gets only the lease-bound proxy.
    m = path.match(/^\/api\/bots\/([\w-]+)\/local-computer\/join$/);
    if (m && method === "POST") return service.botLocalComputer(context, "join", m);
    return PASS;
  };
}
