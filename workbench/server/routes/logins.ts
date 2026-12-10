import type { RouteEntry, RouteEntryHandler } from "./table.ts";
import { isJson, LOGIN_ERRORS, LOGIN_ID, type BitwardenOp, type LoginService } from "./logins-service.ts";

export {
  createLoginService, isJson, LOGIN_ERRORS, parseBitwardenCredentials, parseBitwardenSecretsCredentials, parseBots, parseLoginFields, parseTotpField,
  type LoginService, type LoginServiceDeps,
} from "./logins-service.ts";

const LOGINS_PATH = "/api/logins";
const LOGINS_PREFIX = /^\/api\/logins\//;
const ONE_PASSWORD = "/api/logins/1password";
const BITWARDEN = "/api/logins/bitwarden";
const BITWARDEN_SECRETS = "/api/logins/bitwarden-secrets";
const VAULT = /^\/api\/logins\/1password\/vaults\/([\w-]{1,128})$/u;
const ITEMS = "/api/logins/1password/items";
const ITEM = /^\/api\/logins\/1password\/items\/([\w-]{1,128})\/([\w-]{1,128})$/u;

function providerOp(path: string, base: string, method: string): BitwardenOp {
  if (path === base + "/refresh" && method === "POST") return "refresh";
  if (path === base && method === "DELETE") return "disconnect";
  if (path === base && method === "POST") return "connect";
  return "other";
}

export function createLoginRoutes(service: LoginService): RouteEntry[] {
  const handle: RouteEntryHandler = async (ctx) => {
    const { req, res, path, method, json } = ctx;
    res.setHeader("cache-control", "no-store");
    if (path === "/api/logins" && method === "GET") return service.list(ctx);
    // JSON only, so a form posted from another local page cannot add or change one.
    if (method !== "GET" && method !== "DELETE" && !isJson(req)) return json(res, 415, { error: "content-type must be application/json" });
    // 1Password's own paths, ahead of the /api/logins/:id pattern they would match.
    if (path === ONE_PASSWORD && method === "POST") return service.onePassword(ctx, "connect");
    if (path === ONE_PASSWORD + "/check" && method === "POST") return service.onePassword(ctx, "check");
    if (path === ONE_PASSWORD + "/refresh" && method === "POST") return service.onePassword(ctx, "refresh");
    if (path === BITWARDEN_SECRETS || path.startsWith(BITWARDEN_SECRETS + "/")) return service.bitwardenSecrets(ctx, providerOp(path, BITWARDEN_SECRETS, method));
    if (path === BITWARDEN || path.startsWith(BITWARDEN + "/")) return service.bitwarden(ctx, providerOp(path, BITWARDEN, method));
    if (path === ONE_PASSWORD && method === "DELETE") return service.onePassword(ctx, "disconnect");
    const vault = VAULT.exec(path);
    if (vault && method === "PATCH") return service.vault(ctx, vault[1]!);
    const item = ITEM.exec(path);
    if (item && method === "PATCH") return service.item(ctx, item[1]!, item[2]!);
    if (path === ITEMS && method === "PUT") return service.items(ctx);
    if (path === ONE_PASSWORD || path.startsWith(ONE_PASSWORD + "/")) return json(res, 405, { error: "method not allowed" });
    if (path === "/api/logins" && method === "POST") return service.create(ctx);
    const id = path.slice("/api/logins/".length);
    if (/^1password(?::|%3a)/iu.test(id)) return json(res, 409, { error: LOGIN_ERRORS.readOnly });
    if (/^bitwarden(?::|%3a)/iu.test(id)) return json(res, 409, { error: LOGIN_ERRORS.bitwardenReadOnly });
    if (/^bitwarden-secrets(?::|%3a)/iu.test(id)) return json(res, 409, { error: LOGIN_ERRORS.bitwardenSecretsReadOnly });
    if (!LOGIN_ID.test(id)) return json(res, 404, { error: "no such login" });
    if (method === "DELETE") return service.remove(ctx, id);
    if (method !== "PATCH") return json(res, 405, { error: "method not allowed" });
    return service.update(ctx, id);
  };
  return [
    { method: "*", path: LOGINS_PATH, handler: handle },
    { method: "*", path: LOGINS_PREFIX, handler: handle },
  ];
}
