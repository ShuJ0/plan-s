import type { RouteEntry, RouteEntryHandler } from "./table.ts";
import type { InstanceService } from "./instances-service.ts";

export type { InstanceServiceDeps } from "./instances-service.ts";
export { createInstanceService } from "./instances-service.ts";

const INSTANCE_PREFIX = /^\/api\/instances\/[\s\S]*$/;

export function createInstanceRoutes(service: InstanceService): RouteEntry[] {
  /** Everything else under /api/instances/: mutations, sign-ins, own sign-ins and the CLI working on one engine. */
  const underInstances: RouteEntryHandler = async (ctx) => {
    const { path, method, res, json } = ctx;
    if (await service.refuseMutation(ctx)) return;
    let m = /^\/api\/instances\/([\w.-]+)\/icon$/.exec(path);
    if (method === "PATCH" && m) return service.change(ctx, "icon", m);
    if (method === "POST" && path === "/api/instances/chatgpt-accounts") return service.add(ctx, "chatgpt");
    if (method === "POST" && path === "/api/instances/openai-compat") return service.add(ctx, "openai-compat");
    if (method === "POST" && (path === "/api/instances/claude-endpoint" || path === "/api/instances/codex-endpoint")) {
      return service.add(ctx, path.endsWith("/codex-endpoint") ? "codex-endpoint" : "claude-endpoint");
    }
    m = /^\/api\/instances\/([\w.-]+)\/(claude|codex)-endpoint$/.exec(path);
    if (method === "PATCH" && m) return service.change(ctx, "endpoint", m);
    if (method === "POST" && path === "/api/instances/claude-bedrock") return service.add(ctx, "bedrock");
    m = /^\/api\/instances\/([\w.-]+)\/claude-bedrock$/.exec(path);
    if (method === "PATCH" && m) return service.change(ctx, "bedrock", m);
    if (method === "POST" && path === "/api/instances/claude-accounts") return service.add(ctx, "claude-account");
    if (await service.ownSignIn(ctx)) return;
    m = /^\/api\/instances\/([\w.-]+)\/auth\/status$/.exec(path);
    if (method === "GET" && m) return service.signIn(ctx, "status", m);
    m = /^\/api\/instances\/([\w.-]+)\/install$/.exec(path);
    if (method === "GET" && m) return service.signIn(ctx, "install", m);
    m = /^\/api\/instances\/([\w.-]+)\/auth\/terminal$/.exec(path);
    if (method === "GET" && m) return service.signIn(ctx, "terminal", m);
    m = /^\/api\/instances\/([\w.-]+)\/(refresh-models|install|check|auth\/start|auth\/complete|auth\/cancel|auth\/sign-out|auth\/terminal)$/.exec(path);
    if (method === "POST" && m) return service.signIn(ctx, "action", m);
    m = /^\/api\/instances\/([\w.-]+)\/claude-update$/.exec(path);
    if (method === "POST" && m) return service.cli(ctx, "update", m);
    m = /^\/api\/instances\/([\w.-]+)$/.exec(path);
    if (method === "PATCH" && m) return service.change(ctx, "instance", m);
    if (method === "DELETE" && m) return service.remove(ctx, m);
    return json(res, 404, { error: `no route: ${method} ${path}` });
  };
  return [
    { method: "GET", path: "/api/instances/hidden", handler: (ctx) => service.read(ctx, "hidden") },
    { method: "GET", path: "/api/instances", handler: (ctx) => service.read(ctx, "list") },
    { method: "GET", path: "/api/instances/ollama", handler: (ctx) => service.ollama(ctx) },
    { method: "GET", path: "/api/health/engines", handler: (ctx) => service.health(ctx) },
    { method: "GET", path: "/api/cli-candidates", handler: (ctx) => service.cli(ctx, "candidates") },
    { method: "POST", path: "/api/cli-test", handler: (ctx) => service.cli(ctx, "test") },
    { method: "*", path: INSTANCE_PREFIX, handler: underInstances },
  ];
}
