import type { RequestAuth } from "../request-auth.ts";
import { type RouteEntry } from "./table.ts";

export const CUSTOM_DOMAIN_PATH = "/api/settings/custom-domain";

/** Admin-only by request-auth's default deny; only future pairing links change. */
export function createCustomDomainRoutes(deps: {
  desktopManaged: boolean;
  status(): Record<string, unknown>;
  /** Checks the domain's DNS and HTTPS live; throws a refusal the person reads. */
  verify(domain: string): Promise<{ origin: string }>;
  save(origin: string): void;
  sessionEnded(auth: RequestAuth): boolean;
}): RouteEntry[] {
  let revision = 0;
  const save = (origin: string) => { deps.save(origin); revision++; };
  const common = (res: Parameters<RouteEntry["handler"]>[0]["res"]) => res.setHeader?.("cache-control", "no-store");
  const jsonOnly = (req: Parameters<RouteEntry["handler"]>[0]["req"]) => /^application\/json\b/i.test(String(req.headers["content-type"] ?? ""));
  return [
    {
      method: "GET",
      path: CUSTOM_DOMAIN_PATH,
      handler: async ({ res, json }) => {
        common(res);
        return json(res, 200, deps.status());
      },
    },
    {
      method: "DELETE",
      path: CUSTOM_DOMAIN_PATH,
      handler: async ({ req, res, json }) => {
        common(res);
        if (deps.desktopManaged) return json(res, 409, { error: "Custom domains are configured on a self-hosted Workbench server, not the desktop companion." });
        if (!jsonOnly(req)) return json(res, 415, { error: "content-type must be application/json" });
        save("");
        return json(res, 200, deps.status());
      },
    },
    {
      method: "POST",
      path: CUSTOM_DOMAIN_PATH,
      handler: async ({ req, res, auth, json, readBody }) => {
        common(res);
        if (deps.desktopManaged) return json(res, 409, { error: "Custom domains are configured on a self-hosted Workbench server, not the desktop companion." });
        if (!jsonOnly(req)) return json(res, 415, { error: "content-type must be application/json" });
        const body = await readBody(req, 4096);
        if (typeof body?.domain !== "string") return json(res, 400, { error: "Enter your domain name." });
        const started = revision;
        const verified = await deps.verify(body.domain);
        if (deps.sessionEnded(auth)) return json(res, 401, { error: "Your session ended. Sign in again before connecting a domain." });
        if (started !== revision) return json(res, 409, { error: "Domain settings changed during verification. Try again." });
        save(verified.origin);
        return json(res, 200, deps.status());
      },
    },
  ];
}
