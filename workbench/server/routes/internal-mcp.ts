import { PASS, type RouteHandler } from "./table.ts";
import type { InternalMcpService } from "./internal-mcp-service.ts";

export { createInternalMcpService } from "./internal-mcp-service.ts";

const PATH = "/api/internal/mcp-servers";
const OWNER_ONLY = "MCP servers are managed by the owner.";

/** Only dispatch inside the internal capability gate, with its guarded body reader. The global route table must never
 * register this endpoint. */
export function createInternalMcpRoutes(service: InternalMcpService, readBody: () => Promise<Record<string, unknown>>): RouteHandler {
  return async ({ res, path, method, json }) => {
    if (path !== PATH || (method !== "GET" && method !== "POST")) return PASS;
    if (service.guestDriven()) return json(res, 403, { error: OWNER_ONLY });
    const controller = new AbortController();
    const disconnect = () => { if (!res.writableEnded) controller.abort(); };
    res.once("close", disconnect);
    try {
      const outcome = method === "GET" ? service.list() : await service.act(await readBody(), controller.signal);
      if ("error" in outcome) return json(res, outcome.status, { error: outcome.error });
      return json(res, outcome.status, { text: outcome.text, ...(outcome.dropped?.length ? { dropped: outcome.dropped } : {}) });
    } finally {
      res.off("close", disconnect);
    }
  };
}
