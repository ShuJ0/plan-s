// The owner/session auth endpoints and the test-only capability mints; dispatched behind the HTTP gate.
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import type { LoopbackSessionResponse, SignedInSessionResponse } from "../../shared/wire.ts";
import type { AppConfig } from "../config.ts";
import type { Coordinator } from "../coordinator.ts";
import type { Reactor } from "../reactions.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { SessionRecord } from "../sessions.ts";
import type { BotRecord } from "../store.ts";
import { phonePairingLink } from "../../shared/pairing-link.ts";
import { sharedComputersEnabled } from "../config.ts";
import { OWNER_LENDING, environmentDescriptor } from "../environment.ts";
import { createCloudTeamHost } from "../host/cloud-team-host.ts";
import { createConversationShares } from "../host/conversation-shares.ts";
import { ManagedDesktopPolicy } from "../managed-policy.ts";
import { OrgLibrary } from "../org-library.ts";
import { pairingLinkBase } from "../pairing-base.ts";
import { requestWorkOrigin } from "../peer-provenance.ts";
import { clearSessionCookie, requestOrigin } from "../request-auth.ts";
import { pairingRequest, formatPairingCode, SessionRegistry } from "../sessions.ts";
import { SharedComputerControl } from "../shared-computer-control.ts";
import { Store } from "../store.ts";
import { ThreadStarters } from "../thread-starters.ts";
import { userErrorFields } from "../user-errors.ts";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { GroupRecord } from "../store.ts";
import type { HandoffOpener } from "../coordinator.ts";
import type { InternalCapability } from "../internal-capability.ts";
import { PASS, type RouteEntry } from "./table.ts";

export interface AuthRouteDeps {
  ENVIRONMENT_ID: string;
  HOSTED_WORKSPACE: boolean;
  CLOUD_HOME: any;
  ownHome: { owner: (auth: RequestAuth) => auth is Extract<RequestAuth, { kind: "session"; }>; ownServer: () => import("../person-key.ts").OwnServer; takesMove: () => boolean; here: () => boolean; };
  ownerLends: () => boolean;
  teamHost: ReturnType<typeof createCloudTeamHost>;
  threadStarters: ThreadStarters;
  actorKey: (auth: RequestAuth & { kind: "session"; }) => string;
  conversationShares: ReturnType<typeof createConversationShares>;
  CLOUD_PERSONAL: boolean;
  cloudOwnerSession: (auth: RequestAuth) => boolean;
  reactorFor: (auth: RequestAuth) => Reactor;
  sessions: SessionRegistry;
  SESSION_COOKIE: string;
  publicUrl: () => string | null;
  cfg: AppConfig;
  TEAM_LABEL: { label: any; } | { label?: undefined; };
  DESKTOP_MANAGED: boolean;
  sharedComputerControl: SharedComputerControl;
  managedPolicy: ManagedDesktopPolicy;
  sessionPersonName: (session: SessionRecord) => string;
  orgLibrary: OrgLibrary | null;
  MAX_COMMS_DEPTH: 1;
  store: Store;
  activeInternalGenerationByThread: Map<string, string>;
  coordinator: Coordinator;
  ENDED: ReadonlySet<import("../coordinator.ts").HandoffStatus>;
  standInRoots: Set<string>;
  beginInternalCapabilityGeneration: (threadId: string, generation?: `${string}-${string}-${string}-${string}-${string}`) => string;
  connectorThread: (botId: string, threadId: string) => { bot: BotRecord; group: undefined; } | { bot: BotRecord; group: GroupRecord; } | null;
  handoffOpener: (capability: Pick<InternalCapability, "botId" | "threadId" | "externalRuntime">, threadId: string) => HandoffOpener | undefined;
  delegatedLevel: { apply: (from: BotRecord, fromThreadId: string, fromNodeId: string | undefined, target: BotRecord, threadId: string, opened?: boolean) => void; roomTurn: (bot: BotRecord, threadId: string, source: import("../host/delegated-level.ts").Hop | undefined) => ApprovalMode; levelOf: (target: import("../coordinator.ts").RoomAddress, source: import("../host/delegated-level.ts").Hop | undefined) => { level: ApprovalMode; chief?: ApprovalMode; driverKind?: string; }; };
  approvalModeForTurn: (bot: BotRecord, peerInitiated?: boolean, threadId?: string) => ApprovalMode;
  mintInternalCapability: (capability: Omit<InternalCapability, "orphanExpiresAt" | "turnStartedAt">, { perTurn }?: { perTurn?: boolean | undefined; }) => string;
}

export function createAuthRoutes(deps: AuthRouteDeps): RouteEntry[] {
  const { ENVIRONMENT_ID, HOSTED_WORKSPACE, CLOUD_HOME, ownHome, ownerLends, teamHost } = deps;
  const { threadStarters, actorKey, conversationShares, CLOUD_PERSONAL, cloudOwnerSession, reactorFor } = deps;
  const { sessions, SESSION_COOKIE, publicUrl, cfg, TEAM_LABEL, DESKTOP_MANAGED } = deps;
  const { sharedComputerControl, managedPolicy, sessionPersonName, orgLibrary, MAX_COMMS_DEPTH, store } = deps;
  const { activeInternalGenerationByThread, coordinator, ENDED, standInRoots, beginInternalCapabilityGeneration, connectorThread } = deps;
  const { handoffOpener, delegatedLevel, approvalModeForTurn, mintInternalCapability } = deps;
  return [
    {
      method: "GET",
      path: "/api/auth/session",
      handler: async ({ res, auth, json }) => {
      return json(
        res,
        200,
        auth.kind === "loopback"
          ? { kind: "loopback", scopes: auth.scopes, environmentId: ENVIRONMENT_ID, ...(auth.trust ? { trust: auth.trust } : {}) } satisfies LoopbackSessionResponse
          : {
              kind: "session",
              id: auth.session.id,
              label: auth.session.label,
              scopes: auth.scopes,
              expiresAt: auth.session.expiresAt,
              via: auth.via,
              environmentId: ENVIRONMENT_ID,
              ...(auth.session.email ? { email: auth.session.email } : {}),
              ...(auth.session.owner ? { owner: auth.session.owner } : {}),
              ...(HOSTED_WORKSPACE ? { hosted: true } : {}),
              ...(CLOUD_HOME ? { cloudHome: true } : {}), ...(ownHome.owner(auth) ? { own: true, ...(ownerLends() ? { lending: OWNER_LENDING } : { lendingOff: true }) } : {}), ...(teamHost.sessionInfo(auth.session) ? { team: teamHost.sessionInfo(auth.session), openedThreads: threadStarters.threadsOf(actorKey(auth), 2_000).filter((threadId) => !conversationShares.get(threadId)) } : {}),
              ...(CLOUD_PERSONAL && !cloudOwnerSession(auth) ? { cloudGuest: true, openedThreads: threadStarters.threadsOf(actorKey(auth), 2_000) } : {}),
              ...(reactorFor(auth).by !== "user" ? { reactor: reactorFor(auth).by } : {}),
            } satisfies SignedInSessionResponse,
      );
      },
    },
    {
      method: "POST",
      path: "/api/auth/stream-ticket",
      handler: async ({ res, auth, json }) => {
      if (auth.kind === "loopback") return json(res, 200, { ticket: null, reason: "loopback needs no ticket" });
      return json(res, 200, sessions.issueStreamTicket(auth.session.id));
      },
    },
    {
      method: "POST",
      path: "/api/auth/logout",
      handler: async ({ res, auth, json }) => {
      if (auth.kind === "session") sessions.revoke(auth.session.id);
      res.setHeader("set-cookie", clearSessionCookie(SESSION_COOKIE));
      return json(res, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: "/api/auth/pairing",
      handler: async ({ req, res, auth, json, readBody }) => {
      const body = await readBody(req);
      // A session revoked while a slow client sends the body must not mint a replacement session.
      if (auth.kind === "session" && !sessions.isLive(auth.session.id)) {
        return json(res, 401, { error: "Your session ended. Sign in again before creating a pairing code." });
      }
      const requested = pairingRequest(body);
      if ("error" in requested) return json(res, 400, requested);
      let opened: ReturnType<typeof sessions.openPairing>;
      try {
        opened = sessions.openPairing(requested);
      } catch (error) {
        if ((error as { code?: unknown }).code === "cloud_personal") return json(res, 403, { error: (error as Error).message, code: "cloud_personal", ...userErrorFields(error) });
        throw error;
      }
      const base = pairingLinkBase(publicUrl(), auth.kind === "session" ? requestOrigin(req) : null);
      const code = formatPairingCode(opened.code);
      // `inviteUrl` is the custom scheme the native companion scanners accept; they cannot take a typed code.
      const serverName = cfg.computerName || environmentDescriptor({ environmentId: ENVIRONMENT_ID, ...TEAM_LABEL, desktopManaged: DESKTOP_MANAGED }).label;
      const invite = base ? phonePairingLink({ address: base, token: opened.credential, name: serverName }) : null;
      return json(res, 200, {
        id: opened.id,
        code,
        credential: opened.credential,
        expiresAt: opened.expiresAt,
        url: base ? `${base}/pair#code=${code}` : null,
        inviteUrl: invite,
        serverName,
        hint: base
          ? null
          : "this server has no public address to put in a link: set OMB_PUBLIC_URL, or open /pair on the address you use and type the code",
      });
      },
    },
    {
      method: "GET",
      path: "/api/auth/pairing",
      handler: async ({ res, json }) => {
        return json(res, 200, { pairings: sessions.openPairings(), publicUrl: publicUrl() });
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/auth\/pairing\/([\w-]+)$/,
      handler: async ({ res, json }, match) => {
      const m = match!;
      const cancelled = sessions.cancelPairing(m[1]);
      return json(res, cancelled ? 200 : 404, cancelled ? { ok: true } : { error: "no such pairing code" });
      },
    },
    {
      method: "POST",
      path: "/api/desktop/shared-computer-control",
      handler: async ({ req, res, path, method, auth, json, readBody }) => {
        if (!((sharedComputersEnabled(cfg) || DESKTOP_MANAGED))) return PASS;
      if (auth.kind !== "loopback") return json(res, 403, { error: "Local desktop only" });
      const body = await readBody(req, 1024);
      if (!sharedComputersEnabled(cfg) && !DESKTOP_MANAGED) return json(res, 404, { error: `no route: ${method} ${path}` });
      if (!z.string().uuid().safeParse(body?.id).success || !["acquire", "release", "renew"].includes(body?.action)) return json(res, 400, { error: "Invalid computer lease" });
      if (body.action === "release") sharedComputerControl.release(body.id);
      else if (body.action === "renew") sharedComputerControl.renew(body.id);
      else {
        const refusal = managedPolicy.computerRefusal("thisComputer");
        if (refusal) return json(res, 403, { error: refusal, code: "managed_policy" });
        const busy = sharedComputerControl.acquire(body.id); if (busy) return json(res, 409, { error: busy, code: "bot" });
      }
      return json(res, 200, { ok: true });
      },
    },
    {
      method: "GET",
      path: "/api/auth/sessions",
      handler: async ({ res, auth, json }) => {
      return json(res, 200, { sessions: sessions.list(sessionPersonName), current: auth.kind === "session" ? auth.session.id : null });
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/auth\/sessions\/([\w-]+)$/,
      handler: async ({ res, auth, json }, match) => {
      const m = match!;
      const revoked = sessions.revoke(m[1]);
      if (auth.kind === "session" && auth.session.id === m[1]) res.setHeader("set-cookie", clearSessionCookie(SESSION_COOKIE));
      return json(res, revoked ? 200 : 404, revoked ? { ok: true } : { error: "no such session" });
      },
    },
    {
      method: "POST",
      path: "/api/testing/org-library",
      handler: async ({ req, res, json, readBody }) => {
      const expected = Buffer.from(process.env.OMB_TEST_ORG_LIBRARY_KEY ?? "");
      const header = req.headers["x-openmausbot-test-org-library"];
      const actual = Buffer.from(Array.isArray(header) ? "" : String(header ?? ""));
      if (expected.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected) || !orgLibrary) {
        return json(res, 404, { error: "not found" });
      }
      const body = await readBody(req);
      const applied = orgLibrary.applyRelay(body?.library ?? null);
      await orgLibrary.settled();
      return json(res, applied.ok ? 200 : 400, { ...applied, report: orgLibrary.lastReport() });
      },
    },
    {
      method: "POST",
      path: "/api/testing/internal-capability",
      handler: async ({ req, res, json, readBody }) => {
      const expected = process.env.OMB_TEST_INTERNAL_CAPABILITY_KEY ?? "";
      const actual = Array.isArray(req.headers["x-openmausbot-test-capability"])
        ? ""
        : String(req.headers["x-openmausbot-test-capability"] ?? "");
      const expectedBytes = Buffer.from(expected);
      const actualBytes = Buffer.from(actual);
      if (
        !expected ||
        actualBytes.length !== expectedBytes.length ||
        !timingSafeEqual(actualBytes, expectedBytes)
      ) return json(res, 404, { error: "not found" });
      const parsed = z.object({
        botId: z.string().regex(/^[\w-]{1,128}$/),
        threadId: z.string().regex(/^[\w-]{1,128}$/),
        kind: z.enum(["agents", "connectors", "computer", "data", "email", "device"]).default("agents"),
        depth: z.number().int().min(0).max(MAX_COMMS_DEPTH).default(0),
        skillAuthoring: z.boolean().default(false),
        deliversSavedFiles: z.boolean().default(false),
      }).strict().safeParse(await readBody(req));
      if (!parsed.success || !store.bot(parsed.data.botId)) {
        return json(res, 400, { error: "invalid test capability" });
      }
      const live = activeInternalGenerationByThread.get(parsed.data.threadId);
      const liveRoot = live ? coordinator.node(live) : undefined;
      const generation = liveRoot && !ENDED.has(liveRoot.status) && !standInRoots.has(live!) ? live! : beginInternalCapabilityGeneration(parsed.data.threadId);
      if (generation !== live) {
        standInRoots.add(generation);
        const minted = store.bot(parsed.data.botId)!;
        const threadId = parsed.data.threadId;
        const owner = connectorThread(minted.id, threadId);
        const latestUser = [...store.activePath(threadId)].reverse().find((message) => message.role === "user" && message.kind === "text" && message.text);
        const opener = handoffOpener({ botId: minted.id, threadId }, threadId);
        coordinator.beginTurn({
          id: generation, address: { botId: minted.id, threadId, ...(owner?.group ? { groupId: owner.group.id } : {}) }, brief: latestUser?.text ?? "",
          level: owner?.group ? delegatedLevel.roomTurn(minted, threadId, undefined) : approvalModeForTurn(store.projectBotForTask(minted.id, threadId) ?? minted, false, threadId),
          ...(opener ? { opener } : {}), origin: requestWorkOrigin({ line: latestUser }),
        });
      }
      const { deliversSavedFiles, ...grants } = parsed.data;
      const token = mintInternalCapability({
        ...grants,
        ...(deliversSavedFiles ? { deliversSavedFiles } : {}),
        generation,
        createdBots: 0,
        openedThreads: 0,
      });
      return json(res, 201, { token });
      },
    },
  ];
}