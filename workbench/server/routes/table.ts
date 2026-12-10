// server/index.ts runs this right after the auth gate, so every handler here is already authenticated.
import { licenseRoutes } from "./license.ts";
import { ownMcpHttpRoutes } from "./own-mcp-http.ts";
import {
  dispatchRoutes, PASS, type Route, type RouteContext, type RouteEntry, type RouteEntryHandler, type RouteHandler,
  type RouteMatch, type RouteMethod, type RoutePath,
} from "./pass.ts";
import { webPanelRoutes } from "./web-panels.ts";
import { placeProxyRoutes } from "../places/place-proxy.ts";

export {
  dispatchRoutes, PASS, type Route, type RouteContext, type RouteEntry, type RouteEntryHandler, type RouteHandler,
  type RouteMatch, type RouteMethod, type RoutePath,
};

/** Modules with no wiring from index.ts are listed here; index.ts pushes the rest. */
export const ROUTES: Route[] = [placeProxyRoutes, ...ownMcpHttpRoutes, ...webPanelRoutes, ...licenseRoutes];
