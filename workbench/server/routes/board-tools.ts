import { PASS, type RouteHandler } from "./table.ts";
import { BOARD_TOOL_PATH, type BoardToolService } from "./board-tools-service.ts";

export { BOARD_TOOL_PATH, createBoardToolService } from "./board-tools-service.ts";
export type { BoardRoom, BoardToolServiceDeps } from "./board-tools-service.ts";

export function createBoardToolRoutes(service: BoardToolService): RouteHandler {
  return async (ctx) => {
    const { path, method } = ctx;
    if (path !== BOARD_TOOL_PATH && !path.startsWith(`${BOARD_TOOL_PATH}/`)) return PASS;
    if (method !== "POST") return service.wrongMethod(ctx);
    if (path === `${BOARD_TOOL_PATH}/add`) return service.add(ctx);
    if (path === `${BOARD_TOOL_PATH}/list`) return service.list(ctx);
    if (path === `${BOARD_TOOL_PATH}/update`) return service.update(ctx);
    return service.unknown(ctx);
  };
}
