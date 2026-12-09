import { PASS } from "./table.ts";
import type { VideoRouteContext, VideoToolService } from "./video-tools-service.ts";

export { createVideoToolService, generateVideoForTurn, VIDEO_MESSAGES } from "./video-tools-service.ts";
export type { VideoRouteContext, VideoToolDeps } from "./video-tools-service.ts";

export function createVideoToolRoutes(service: VideoToolService) {
  return {
    async internal(ctx: VideoRouteContext): Promise<typeof PASS | void> {
      if (ctx.method !== "POST" || ctx.path !== "/api/internal/videos/generate") return PASS;
      return service.generate(ctx);
    },
  };
}
