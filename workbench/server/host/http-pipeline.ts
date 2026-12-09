// The HTTP entry's fixed skeleton: URL setup, the auth gate, the process route
// table, then the 404 and the error answer. What a route does stays in
// server/index.ts's hooks until it moves to server/routes.
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";

import { BOT_HELD_CODE, BOT_PAUSED_CODE } from "../../shared/bot-limit.ts";
import { cloudLimitFields } from "../cloud-computer-provider.ts";
import { json, readBody } from "../harness/http.ts";
import { markRequestArrival } from "../perf/loop-stalls.ts";
import { parseCookies, requestOrigin, serializeSessionCookie, type RequestAuth, type RequestAuthResult } from "../request-auth.ts";
import { dispatchRoutes, type RouteHandler } from "../routes/table.ts";
import { cookieMaxAgeSeconds } from "../sessions.ts";
import { userErrorFields } from "../user-errors.ts";

export interface HttpRequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  path: string;
  method: string;
}

export interface AuthedHttpRequestContext extends HttpRequestContext {
  auth: RequestAuth;
}

export interface HttpPipelineDeps<Extras extends object = Record<string, never>> {
  baseOrigin: string;
  sessionCookieName: string;
  hostedWorkspace: boolean;
  loadBrand(): unknown;
  resolveAuth(req: IncomingMessage, url: URL): RequestAuthResult;
  routes: readonly RouteHandler[];
  holdBodyDeadline?(req: IncomingMessage, res: ServerResponse): void;
  onRequestArrived?(path: string, headers: IncomingHttpHeaders): void;
  onRequestAuthed?(path: string, headers: IncomingHttpHeaders, res: ServerResponse): void;
  beforeAuth?(ctx: HttpRequestContext): Promise<void>;
  afterAuth?(ctx: AuthedHttpRequestContext): Promise<Extras | void>;
  workspaceRequest?(path: string, method: string): (() => void) | undefined;
  standInRefusal?(method: string, url: URL): unknown;
  appRoutes?(ctx: AuthedHttpRequestContext & Extras): Promise<unknown>;
}

const answered = (res: ServerResponse): boolean => res.headersSent || res.writableEnded;

/** The answer every thrown route error gets, with the fields clients read. */
export function requestError(e: unknown): { status: number; body: Record<string, unknown> } {
  const status = (e as { status?: number })?.status ?? 500;
  const candidateCode = (e as { code?: unknown })?.code;
  const code = typeof candidateCode === "string" && ["guarded_busy", "guarded_branch", "guarded_permissions", "guarded_request_changed", "guarded_request_untracked", "outside_workspace", "file_too_large", "no_ai", BOT_PAUSED_CODE, BOT_HELD_CODE].includes(candidateCode)
    ? candidateCode : undefined;
  return {
    status,
    body: { error: e instanceof Error ? e.message : String(e), ...(code ? { code } : {}), ...userErrorFields(e), ...cloudLimitFields(e) },
  };
}

export function createRequestPipeline<Extras extends object = Record<string, never>>(deps: HttpPipelineDeps<Extras>) {
  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    markRequestArrival();
    deps.holdBodyDeadline?.(req, res);
    let url: URL;
    try {
      url = new URL(req.url ?? "/", deps.baseOrigin);
    } catch {
      return json(res, 400, { error: "invalid request URL" });
    }
    const path = url.pathname;
    const method = req.method ?? "GET";
    deps.onRequestArrived?.(path, req.headers); // a Cloud home's first request after a wake: what woke it
    let releaseWorkspaceRequest: (() => void) | undefined;
    try {
      await deps.beforeAuth?.({ req, res, url, path, method });
      if (answered(res)) return;
      const gate = deps.resolveAuth(req, url);
      // The session term slides on use, so re-issue the cookie on every cookie request; handlers that clear it later overwrite this header.
      if (gate.auth?.kind === "session" && gate.auth.via === "cookie") {
        const presented = parseCookies(req.headers.cookie).get(deps.sessionCookieName);
        if (presented) {
          const secure = deps.hostedWorkspace || requestOrigin(req)?.startsWith("https://") === true;
          res.setHeader("set-cookie", serializeSessionCookie(deps.sessionCookieName, presented, { secure, maxAgeSeconds: cookieMaxAgeSeconds(gate.auth.session) }));
        }
      }
      // Public reachability probe: a stranger learns only the app name; pid and the static flag stay behind the gate.
      if (method === "GET" && path === "/api/health" && !gate.auth) {
        return json(res, 200, { app: "openmausbot" });
      }
      // Public: the sign-in page needs the deployment's name and icon, and it holds nothing secret.
      if (method === "GET" && path === "/api/brand" && !gate.auth) {
        return json(res, 200, deps.loadBrand());
      }
      if (!gate.auth) return json(res, gate.status, { error: gate.error, ...userErrorFields(gate) });
      if (gate.auth.kind === "session") deps.onRequestAuthed?.(path, req.headers, res); // someone using a Cloud home keeps it awake
      const auth = gate.auth;
      const ctx: AuthedHttpRequestContext = { req, res, url, path, method, auth };
      const extras = await deps.afterAuth?.(ctx);
      if (answered(res)) return;
      const appCtx = (extras ? { ...ctx, ...extras } : ctx) as AuthedHttpRequestContext & Extras;
      // Count requests until their handler returns, not until the browser disconnects: a cancelled upload can still write.
      releaseWorkspaceRequest = deps.workspaceRequest?.(path, method);
      const standInRefused = deps.standInRefusal?.(method, url);
      if (standInRefused) {
        req.resume();
        return json(res, 409, standInRefused);
      }
      // Route modules are tried here, behind the gate; do not add route `if`s below.
      if (await dispatchRoutes(deps.routes, { req, res, url, path, method, auth, json, readBody })) return;
      await deps.appRoutes?.(appCtx);
      if (answered(res)) return;
      return json(res, 404, { error: `no route: ${method} ${path}` });
    } catch (e) {
      const { status, body } = requestError(e);
      return json(res, status, body);
    } finally {
      releaseWorkspaceRequest?.();
    }
  };
}
