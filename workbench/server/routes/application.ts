import { dispatchRoutes, type RouteContext, type RouteHandler } from "./table.ts";

/** The process's one ordered route table: server/index.ts pushes its wiring in boot order, then freezes it here. */
export interface ApplicationRouter {
  readonly routes: readonly RouteHandler[];
  handle(ctx: RouteContext): Promise<boolean>;
}

export function createApplicationRouter(routes: readonly RouteHandler[]): ApplicationRouter {
  const table = Object.freeze([...routes]);
  return { routes: table, handle: (ctx) => dispatchRoutes(table, ctx) };
}
