// /api/shared-computers: a desktop lending its computer to this server (on a Cloud home, to My Cloud). A main-process-only
// secret binds poll, results and the device link to that desktop; with the feature off the family 404s like a build
// without it.
import type { DeviceLinks } from "../device-links.ts";
import { requestSource, type RequestAuth } from "../request-auth.ts";
import type { SessionRecord } from "../sessions.ts";
import { desktopPresence, type Answerer, type ComputerAsks } from "../computer-asks.ts";
import { responseGone, sharedComputerRegistration, type SharedComputers } from "../shared-computers.ts";
import { PASS, type RouteContext, type RouteEntry } from "./table.ts";
import type { Upgrades } from "./upgrades.ts";

const BASE = "/api/shared-computers";
const LINK = /^\/api\/shared-computers\/([\w-]+)\/link$/;
const ACTION = /^\/api\/shared-computers\/([\w-]+)\/(poll|lease|result|disconnect)$/;
const FAMILY = /^\/api\/shared-computers(?:\/.*)?$/;

export function createSharedComputerRoutes(deps: {
  /** For this request: the maintainer flag, a Cloud home or a moved home; or, on a server only its one owner signs in to, that owner. */
  enabled: (auth: RequestAuth) => boolean;
  computers: SharedComputers;
  sessionLive: (id: string) => boolean;
  environmentId: string;
  /** On a Cloud home every lent computer is the owner's, under this one name. */
  cloudHomeLender: string | null;
  principal: (auth: RequestAuth) => string | null;
  personKey: (session: SessionRecord) => string;
  /** A Cloud home's device links (a lent computer's internet connection); null elsewhere, where the path 404s. */
  links: DeviceLinks | null;
  upgrades: Upgrades;
  /** On the person's own Cloud: what its bots ask of their computer, and the app there saying how it is. */
  asks?: Pick<ComputerAsks, "present"> | null;
  answerer?: (auth: RequestAuth) => Answerer;
}): RouteEntry[] {
  deps.upgrades.route((path) => LINK.test(path));

  const prepare = async ({ req, res, path, method, auth, json, readBody }: RouteContext): Promise<{ body: unknown; secret: string; session: SessionRecord } | typeof PASS | void> => {
    if (path === BASE || !deps.enabled(auth)) return PASS;
    if (auth.kind !== "session") return void json(res, 403, { error: "Pair this desktop first" });
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return void json(res, 415, { error: "JSON required" });
    const body = await readBody(req, 4_000_000);
    if (!deps.enabled(auth)) return void json(res, 404, { error: `no route: ${method} ${path}` });
    if (!deps.sessionLive(auth.session.id)) return void json(res, 401, { error: "Session ended" });
    return { body, secret: String(req.headers["x-omb-computer-secret"] ?? ""), session: auth.session };
  };

  return [
    {
      method: "GET",
      path: BASE,
      handler: async ({ res, auth, json }) => {
        if (!deps.enabled(auth)) return PASS;
        return json(res, 200, { computers: deps.computers.status(deps.principal(auth)), known: deps.computers.known(deps.principal(auth)) });
      },
    },
    {
      method: "GET",
      path: LINK,
      handler: async ({ req, res, auth, json }, match) => {
        if (!deps.enabled(auth) || !deps.links) return PASS;
        const pending = deps.upgrades.pending(req);
        if (!pending) return json(res, 426, { error: "WebSocket upgrade required" });
        if (auth.kind !== "session") return json(res, 403, { error: "Pair this desktop first" });
        if (!deps.sessionLive(auth.session.id)) return json(res, 401, { error: "Session ended" });
        const computer = deps.computers.linkable(match![1]!, auth.session.id, String(req.headers["x-omb-computer-secret"] ?? ""));
        if (pending.socket.destroyed) return;
        pending.release();
        deps.links.accept({ req, socket: pending.socket, head: pending.head }, { ...computer, seenAs: requestSource(req) }, null);
        res.detachSocket(pending.socket);
        return;
      },
    },
    {
      method: "POST",
      path: BASE + "/connect",
      handler: async (ctx) => {
        const { res, auth, json } = ctx;
        const prepared = await prepare(ctx);
        if (prepared === PASS) return PASS;
        if (!prepared) return;
        const parsed = sharedComputerRegistration.safeParse(prepared.body);
        if (!parsed.success) return json(res, 400, { error: "Invalid computer registration" });
        const registration = parsed.data;
        if (registration.environmentId !== deps.environmentId) return json(res, 409, { error: "Workspace identity changed. Pair again before sharing this computer." });
        if (deps.cloudHomeLender && !auth.scopes.includes("admin")) return json(res, 403, { error: "Only your own computers can be shared with the Cloud. On this computer, choose Open the Cloud in Settings → Plan & billing first." });
        deps.computers.register(registration, { session: prepared.session.id, person: deps.cloudHomeLender ?? deps.personKey(prepared.session) }, prepared.secret);
        return json(res, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: BASE + "/asks",
      handler: async (ctx) => {
        const { res, auth, json } = ctx;
        const prepared = await prepare(ctx);
        if (prepared === PASS) return PASS;
        if (!prepared) return;
        if (!deps.asks || !deps.cloudHomeLender) return json(res, 404, { error: "not found" });
        if (!auth.scopes.includes("admin")) return json(res, 403, { error: "Only your own computers can answer the Cloud's bots." });
        const parsed = desktopPresence.safeParse(prepared.body);
        if (!parsed.success) return json(res, 400, { error: "Invalid computer state" });
        const { heard, answers, ...state } = parsed.data;
        const news = await deps.asks.present(state, answers, deps.answerer?.(auth) ?? { kind: "worker" }, heard,
          responseGone(res));
        return json(res, 200, news);
      },
    },
    {
      method: "POST",
      path: ACTION,
      handler: async (ctx, match) => {
        const { res, json } = ctx;
        const prepared = await prepare(ctx);
        if (prepared === PASS) return PASS;
        if (!prepared) return;
        const [, id, action] = match!;
        const { body, secret } = prepared;
        if (action === "poll") {
          const job = await deps.computers.poll(id!, prepared.session.id, secret, responseGone(res),
            deps.cloudHomeLender ?? deps.personKey(prepared.session));
          return json(res, 200, { job });
        }
        if (action === "lease") return json(res, 200, { active: deps.computers.liveJob(id!, prepared.session.id, secret, String((body as { jobId?: unknown } | null)?.jobId)) });
        if (action === "result") deps.computers.complete(id!, prepared.session.id, secret, String((body as { jobId?: unknown } | null)?.jobId), (body as { result?: unknown } | null)?.result);
        if (action === "disconnect") deps.computers.disconnect(id!, prepared.session.id, secret, (body as { paused?: unknown } | null)?.paused === true);
        return json(res, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: FAMILY,
      handler: async (ctx) => {
        const prepared = await prepare(ctx);
        if (prepared === PASS) return PASS;
        if (!prepared) return;
        return ctx.json(ctx.res, 404, { error: "not found" });
      },
    },
  ];
}