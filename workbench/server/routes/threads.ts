import { PASS, type RouteEntry } from "./table.ts";
import type { ThreadService } from "./threads-service.ts";

export type { MessagePage, ThreadServiceDeps } from "./threads-service.ts";
export { createThreadService } from "./threads-service.ts";

const BOT = /^\/api\/bots\/([\w-]+)$/;
const GOALS = /^\/api\/threads\/([\w-]+)\/goals$/;
const MESSAGES = /^\/api\/threads\/([\w-]+)\/messages$/;
const MESSAGE_IMAGE = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/image$/;
const MESSAGE_TOOL = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/tool$/;
// Only a file this exact stored message grants; deliberately not a general path reader.
const MESSAGE_FILE = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/file$/;
// Name-locked to the attachments dir: readAttachment refuses anything but a bare generated filename.
const ATTACHMENT = /^\/api\/attachments\/([\w.-]+)$/;
const EXPORT = /^\/api\/threads\/([\w-]+)\/export$/;

export function createThreadRoutes(service: ThreadService): RouteEntry[] {
  const attachmentStorage: RouteEntry[] = service.attachmentsAvailable ? [
    { method: "GET", path: "/api/attachment-storage", handler: async (ctx) => service.attachments(ctx) },
    { method: "POST", path: "/api/attachment-storage", handler: async (ctx) => service.attachments(ctx) },
  ] : [];
  return [
    // The job routes come first, as they did when this module dispatched them itself.
    ...service.jobs,
    { method: "GET", path: "/api/bots", handler: (ctx) => service.bots(ctx) },
    { method: "GET", path: BOT, handler: (ctx, m) => service.bots(ctx, m) },
    { method: "GET", path: GOALS, handler: (ctx, m) => service.goals(ctx, m!) },
    { method: "GET", path: MESSAGES, handler: (ctx, m) => service.messages(ctx, m!) },
    { method: "GET", path: MESSAGE_IMAGE, handler: (ctx, m) => service.messageBytes(ctx, m!, "image") },
    { method: "GET", path: MESSAGE_TOOL, handler: (ctx, m) => service.messageBytes(ctx, m!, "tool") },
    {
      method: "GET",
      path: MESSAGE_FILE,
      handler: async (ctx, m) => {
        const streamsImage = ctx.url.searchParams.get("preview") === "1";
        // A <video> element can only GET, so a POST first trades its body for a link id.
        const mediaId = streamsImage ? null : ctx.url.searchParams.get("media");
        if (!streamsImage && !mediaId) return PASS;
        return service.messageBytes(ctx, m!, "file", streamsImage, mediaId);
      },
    },
    {
      method: "POST",
      path: MESSAGE_FILE,
      handler: (ctx, m) => service.messageBytes(ctx, m!, "file"),
    },
    // Raw bytes, not base64 JSON; retrying a UUID uploadId returns the same committed path.
    { method: "POST", path: "/api/attachments", handler: (ctx) => service.upload(ctx, "image") },
    // Raw bytes; a UUID uploadId is stable across retries, and the quota rejects rather than delete files old prompts reference.
    { method: "POST", path: "/api/files", handler: (ctx) => service.upload(ctx, "file") },
    ...attachmentStorage,
    { method: "GET", path: ATTACHMENT, handler: (ctx, m) => service.attachments(ctx, m!) },
    { method: "DELETE", path: ATTACHMENT, handler: (ctx, m) => service.attachments(ctx, m!) },
    { method: "GET", path: "/api/search", handler: (ctx) => service.search(ctx) },
    { method: "GET", path: EXPORT, handler: (ctx, m) => service.exportThread(ctx, m!) },
  ];
}
