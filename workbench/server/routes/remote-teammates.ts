// Teammates on other servers (server/remote-teammates.ts): list, add, check and remove.
//
// Security: none of these paths is in CLIENT_ALLOW (server/request-auth.ts), so only the owner and admins reach them. A
// saved key lets this server call a bot elsewhere, and no answer ever carries it back.
import { checkRemote, RemoteTeammateError, type RemoteCallOptions, type RemoteTeammates } from "../remote-teammates.ts";
import type { RouteContext, RouteEntry } from "./table.ts";

export interface RemoteTeammateRouteDeps {
  teammates: RemoteTeammates;
  fetch?: RemoteCallOptions["fetch"];
}

const ONE = /^\/api\/remote-teammates\/([0-9a-f-]{36})(\/check)?$/;

export function createRemoteTeammateRoutes(deps: RemoteTeammateRouteDeps): RouteEntry[] {
  return [
    {
      method: "GET",
      path: "/api/remote-teammates",
      handler: async ({ res, json }) => json(res, 200, { teammates: deps.teammates.list() }),
    },
    {
      method: "POST",
      path: "/api/remote-teammates",
      handler: async ({ req, res, json, readBody }) => {
        try {
          return json(res, 201, { teammate: deps.teammates.add(await readBody(req, 16_000)) });
        } catch (error) {
          return refused(res, json, error);
        }
      },
    },
    {
      method: "*",
      path: "/api/remote-teammates",
      handler: async ({ res, json }) => json(res, 405, { error: "use GET or POST" }),
    },
    {
      method: "*",
      path: ONE,
      handler: async ({ res, method, json }, match) => {
        const m = match!;
        if (m[2]) {
          if (method !== "POST") return json(res, 405, { error: "use POST" });
          const teammate = deps.teammates.get(m[1]!);
          if (!teammate) return json(res, 404, { error: "no such teammate" });
          return json(res, 200, await checkRemote(teammate, { fetch: deps.fetch }));
        }
        if (method !== "DELETE") return json(res, 405, { error: "use DELETE" });
        try {
          return deps.teammates.remove(m[1]!) ? json(res, 200, { removed: true }) : json(res, 404, { error: "no such teammate" });
        } catch (error) {
          return refused(res, json, error);
        }
      },
    },
  ];
}

function refused(res: RouteContext["res"], json: RouteContext["json"], error: unknown): void {
  if (error instanceof RemoteTeammateError) return json(res, error.status, { error: error.message });
  const status = (error as { status?: unknown })?.status;
  if (typeof status === "number" && status >= 400 && status < 500) return json(res, status, { error: error instanceof Error ? error.message : "bad request" });
  throw error;
}
