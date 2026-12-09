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
    // Only a file this exact stored message grants; deliberately not a general path reader.
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/file$/);
    const streamsMessageImage = Boolean(m && method === "GET" && url.searchParams.get("preview") === "1");
    // A <video> element can only GET, so a POST first trades its body for a link id.
    const mediaId = m && method === "GET" && !streamsMessageImage ? url.searchParams.get("media") : null;
    if (m && (method === "POST" || streamsMessageImage || mediaId)) {
      return service.messageBytes(ctx, m, "file", streamsMessageImage, mediaId);
    }
    // Raw bytes, not base64 JSON; retrying a UUID uploadId returns the same committed path.
    if (method === "POST" && path === "/api/attachments") return service.upload(ctx, "image");
    // Raw bytes; a UUID uploadId is stable across retries, and the quota rejects rather than delete files old prompts reference.
    if (method === "POST" && path === "/api/files") return service.upload(ctx, "file");
    // Not under /api/attachments/: that GET is open to clients. This path keeps the default admin scope.
    if (path === "/api/attachment-storage") return service.attachments(ctx);
    // Name-locked to the attachments dir: readAttachment refuses anything but a bare generated filename.
    m = path.match(/^\/api\/attachments\/([\w.-]+)$/);
    if (m && (method === "GET" || method === "DELETE")) return service.attachments(ctx, m);
    if (method === "GET" && path === "/api/search") return service.search(ctx);
    m = path.match(/^\/api\/threads\/([\w-]+)\/export$/);
    if (m && method === "GET") return service.exportThread(ctx, m);
    return PASS;
  };
}
