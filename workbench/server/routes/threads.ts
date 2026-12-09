import { PASS, type RouteHandler } from "./table.ts";
import type { ThreadService } from "./threads-service.ts";

export type { MessagePage, ThreadServiceDeps } from "./threads-service.ts";
export { createThreadService } from "./threads-service.ts";

export function createThreadRoutes(service: ThreadService): RouteHandler {
  return async (ctx) => {
    if (await service.jobs(ctx) !== PASS) return;
    const { path, method, url } = ctx;
    let m: RegExpMatchArray | null = null;
    if (method === "GET" && path === "/api/bots") return service.bots(ctx);
    m = path.match(/^\/api\/bots\/([\w-]+)$/);
    if (m && method === "GET") return service.bots(ctx, m);
    m = path.match(/^\/api\/threads\/([\w-]+)\/goals$/);
    if (m && method === "GET") return service.goals(ctx, m);
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages$/);
    if (m && method === "GET") return service.messages(ctx, m);
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/image$/);
    if (m && method === "GET") return service.messageBytes(ctx, m, "image");
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/tool$/);
    if (m && method === "GET") return service.messageBytes(ctx, m, "tool");
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/file$/);
    const streamsMessageImage = Boolean(m && method === "GET" && url.searchParams.get("preview") === "1");
    const mediaId = m && method === "GET" && !streamsMessageImage ? url.searchParams.get("media") : null;
    if (m && (method === "POST" || streamsMessageImage || mediaId)) {
      return service.messageBytes(ctx, m, "file", streamsMessageImage, mediaId);
    }
    if (method === "POST" && path === "/api/attachments") return service.upload(ctx, "image");
    if (method === "POST" && path === "/api/files") return service.upload(ctx, "file");
    if (path === "/api/attachment-storage") return service.attachments(ctx);
    m = path.match(/^\/api\/attachments\/([\w.-]+)$/);
    if (m && (method === "GET" || method === "DELETE")) return service.attachments(ctx, m);
    if (method === "GET" && path === "/api/search") return service.search(ctx);
    m = path.match(/^\/api\/threads\/([\w-]+)\/export$/);
    if (m && method === "GET") return service.exportThread(ctx, m);
    return PASS;
  };
}
