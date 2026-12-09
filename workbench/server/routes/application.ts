import { dispatchRoutes, type Route, type RouteContext } from "./table.ts";

/** The process's one ordered route table: server/index.ts pushes its wiring in boot order, then freezes it here. */
export interface ApplicationRouter {
  readonly routes: readonly Route[];
  handle(ctx: RouteContext): Promise<boolean>;
}

export function createApplicationRouter(routes: readonly Route[]): ApplicationRouter {
  const table = Object.freeze([...routes]);
  return { routes: table, handle: (ctx) => dispatchRoutes(table, ctx) };
}
