import type { VideoRouteContext, VideoToolService } from "./video-tools-service.ts";

export { createVideoToolService, generateVideoForTurn, VIDEO_MESSAGES } from "./video-tools-service.ts";
export type { VideoRouteContext, VideoToolDeps } from "./video-tools-service.ts";

export function createVideoToolRoutes(service: VideoToolService) {
  return {
    async internal(ctx: VideoRouteContext): Promise<boolean> {
      if (ctx.method !== "POST" || ctx.path !== "/api/internal/videos/generate") return false;
      await service.generate(ctx);
      return true;
    },
  };
}
