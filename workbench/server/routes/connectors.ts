// The app/connector settings endpoints and their connect cards; dispatched behind the HTTP gate.
import type { AppConfig } from "../config.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { Message } from "../store.ts";
import * as composio from "../composio.ts";
import { createConnectCardSettle } from "../host/connect-card-settle.ts";
import { isGithubSignInCard } from "../host/github-sign-in-cards.ts";
import { isMcpSignInCard } from "../host/mcp-sign-in-cards.ts";
import { ManagedDesktopPolicy } from "../managed-policy.ts";
import { createSettingsApps } from "../routes/settings-own-apps.ts";
import { RoutineManager } from "../routines.ts";
import { Store } from "../store.ts";
import { userError } from "../user-errors.ts";
import { IncomingMessage } from "node:http";
import { type RouteEntry } from "./table.ts";

export interface ConnectorRouteDeps {
  cfg: AppConfig;
  emailHost: { mounts: (bot: import("../email/host.ts").EmailBot) => boolean; available: () => boolean; integration(bot: import("../email/host.ts").EmailBot, mint: () => string, harnessUrl: string): { command: string; args: string[]; env: Record<string, string>; } | null; prompt(bot: import("../email/host.ts").EmailBot): string; toolListing: () => { email: { name: "EMAIL_LIST_MAILBOXES" | "EMAIL_LIST_MESSAGES" | "EMAIL_SEARCH_MESSAGES" | "EMAIL_READ_MESSAGE" | "EMAIL_SEND_MESSAGE" | "EMAIL_SAVE_DRAFT" | "EMAIL_MOVE_MESSAGES"; description: string; }[]; } | null; handle(body: unknown, capability: { botId: string; threadId: string; }, assertActive: () => void, readOnly?: string, openFile?: import("../email/host.ts").EmailFileReader): Promise<{ tools: import("../email/tools.ts").EmailTool[]; instructions: string; } | import("../email/tools.ts").EmailToolResult>; health(base: Promise<Record<string, { connected: boolean; pending?: boolean; }>> | null): Promise<Record<string, { connected: boolean; pending?: boolean; }>> | Promise<{ email: { connected: boolean; }; } | { email: { connected: boolean; }; }> | null; };
  connectCardSettle: ReturnType<typeof createConnectCardSettle>;
  settingsApps: ReturnType<typeof createSettingsApps>;
  managedPolicy: ManagedDesktopPolicy;
  routineHolds: { attach(manager: Pick<RoutineManager, "holdFor">): void; review: () => void; engines(away: boolean): void; plan(cancelled: boolean): void; connections: (change: "removed" | "added" | "recheck") => Promise<void>; causes: () => import("../../shared/routines.ts").RoutineHoldCause[]; } | null;
  connectionHealth: { toolStep(step: { threadId: string; generation?: string; tool: string; ok?: boolean; output?: string; }): Promise<void>; appCall(call: { person?: string; slugs: readonly string[]; status: number; bytes: Uint8Array; contentType: string; }): void; refreshed(person: string | null, name: string, outcome: import("../mcp-oauth.ts").McpRefreshOutcome): void; tested(name: string, result: import("../mcp-probe.ts").McpProbeResult): Promise<void>; added(kind: "app" | "mcp", id: string, email: string | null): void; removed(kind: "app" | "mcp", id: string): void; connectedAgain(ref: import("../connection-health.ts").ConnectionRef): void; forgetPerson(person: string): void; adminRead(summary: import("../cloud-team-admin.ts").TeamAdminSummary): Promise<import("../cloud-team-admin.ts").TeamAdminSummary>; start(): void; stop(): void; checkNow: () => Promise<string | null>; };
  connectorMessage: (botId: string, threadId: string, messageId: string) => Message | null;
  githubSignInCards: { raise(at: { bot: { id: string; name: string; }; threadId: string; generation?: string; from?: import("../../shared/wire.ts").WireMessage["from"]; }, failure: import("../host/github-sign-in-cards.ts").GithubSignInFailure): Promise<import("../host/github-sign-in-cards.ts").GithubCardRaised>; route(action: string, method: string, at: { auth: RequestAuth; threadId: string; message: import("../../shared/wire.ts").WireMessage; }): Promise<{ status: number; body: Record<string, unknown>; }>; };
  mcpSignInCards: { request(at: { bot: { name: string; }; threadId: string; from?: import("../../shared/wire.ts").WireMessage["from"]; }, name: string, server: import("../mcp-registry.ts").StoredRemoteMcpServer): { posted: true; } | { status: number; error: string; }; route(action: string, method: string, at: { auth: RequestAuth; req: IncomingMessage; threadId: string; message: import("../../shared/wire.ts").WireMessage; }): Promise<{ status: number; body: Record<string, unknown>; }>; settled(name: string, phase: import("../mcp-oauth.ts").McpSignInPhase, owner: string): void; parkedAnswer(card: import("../../shared/connector-card.ts").ConnectorCardData): string | null; };
  store: Store;
  maybeResumeConnectors: (threadId: string, resumeKey: string) => boolean;
  releaseCardNode: (threadId: string, messageId: string, reason: string) => void;
}

export function createConnectorRoutes(deps: ConnectorRouteDeps): RouteEntry[] {
  const { cfg, emailHost, connectCardSettle, settingsApps, managedPolicy, routineHolds } = deps;
  const { connectionHealth, connectorMessage, githubSignInCards, mcpSignInCards, store, maybeResumeConnectors } = deps;
  const { releaseCardNode } = deps;
  const TOOLS = "/api/connectors/tools";
  const LIST = "/api/connectors";
  const AUTHORIZE = /^\/api\/connectors\/([\w-]+)\/authorize$/;
  const ACCOUNT = /^\/api\/connectors\/([\w-]+)\/accounts\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;
  const SERVICE = /^\/api\/connectors\/([\w-]+)$/;
  const CARD = /^\/api\/bots\/([\w-]+)\/connector-cards\/([\w-]+)\/(authorize|status|resume|dismiss)$/;
  return [
    {
      method: "GET",
      path: TOOLS,
      handler: async ({ res, json }) => {
        const availability = composio.connectorAvailability(cfg);
        const nativeTools = { ...emailHost.toolListing() };
        if (availability !== "configured") {
          return json(res, 200, { configured: Object.keys(nativeTools).length > 0, services: nativeTools });
        }
        try {
          return json(res, 200, { configured: true, services: { ...await composio.listConnectorTools(cfg), ...nativeTools } });
        } catch (e) {
          return json(res, 502, { configured: true, services: {}, error: e instanceof Error ? e.message : String(e) });
        }
      },
    },
    {
      method: "GET",
      path: LIST,
      handler: async ({ res, url, auth, json }) => {
        const services = (url.searchParams.get("services") ?? "").split(",").filter(Boolean);
        const availability = composio.connectorAvailability(cfg);
        if (availability !== "configured") {
          return json(res, 200, {
            configured: false,
            credentialStore: availability === "unreadable" ? "unavailable" : "ok",
            services: {},
          });
        }
        const status = await composio.connectionStatus(cfg, services.length ? services : composio.CURATED_SLUGS); if (services.length) connectCardSettle.services(status); // Settings polls these after Connect: older open cards stop waiting.
        return json(res, 200, { configured: true, ...(await settingsApps.status(auth, status)) });
      },
    },
    {
      method: "POST",
      path: AUTHORIZE,
      handler: async ({ req, res, auth, json, readBody }, m) => {
        const body = await readBody(req); const refused = managedPolicy.appRefusal(m![1]); if (refused) return json(res, 403, { error: refused, code: "managed_policy" });
        const own = await settingsApps.authorize(auth, m![1], body.alias); if (own) return json(res, own.status, own.body); const started = await composio.authorizeService(cfg, m![1], body.alias); void routineHolds?.connections("added"); connectionHealth.added("app", m![1], auth.kind === "session" ? auth.session.email ?? null : null); return json(res, 200, started);
      },
    },
    {
      method: "DELETE",
      path: ACCOUNT,
      handler: async ({ res, auth, json }, m) => {
        const own = await settingsApps.remove(auth, m![1]); if (own) return json(res, own.status, own.body); const removed = await composio.removeAccount(cfg, m![1], m![2]); void routineHolds?.connections("removed"); return json(res, 200, removed);
      },
    },
    {
      method: "DELETE",
      path: SERVICE,
      handler: async ({ res, auth, json }, m) => {
        const own = await settingsApps.remove(auth, m![1]); if (own) return json(res, own.status, own.body); const removed = await composio.removeService(cfg, m![1]); void routineHolds?.connections("removed"); connectionHealth.removed("app", m![1]); return json(res, 200, removed);
      },
    },
    {
      method: "*",
      path: CARD,
      handler: async ({ req, res, url, method, auth, json, readBody }, m) => {
        const body = method === "POST" ? await readBody(req) : {};
        const threadId = String(method === "GET" ? url.searchParams.get("threadId") ?? "" : body.threadId ?? "");
        const message = connectorMessage(m![1], threadId, m![2]);
        if (!message?.connector) return json(res, 404, { error: "no such connection request" });
        if (isGithubSignInCard(message)) { res.setHeader("Cache-Control", "no-store"); const answer = await githubSignInCards.route(m![3], method, { auth, threadId, message }); return json(res, answer.status, answer.body); } if (isMcpSignInCard(message)) {
          res.setHeader("Cache-Control", "no-store");
          const answer = await mcpSignInCards.route(m![3], method, { auth, req, threadId, message });
          return json(res, answer.status, answer.body);
        }
        const connector = message.connector;
        // Members reach authorize for an MCP server's Sign in card; connecting an app stays an admin's.
        if (m![3] === "authorize" && !auth.scopes.includes("admin")) return json(res, 403, userError("serverError.auth.lacksScope", { scope: "admin" }));
        if (m![3] === "authorize" && method === "POST") { const refused = managedPolicy.appRefusal(connector.slug); if (refused) return json(res, 403, { error: refused, code: "managed_policy" });
          const alias = composio.normalizeAccountAlias(typeof body.alias === "string" ? body.alias : undefined) ?? connector.alias;
          store.patchMessage(threadId, message.id, { connector: { ...connector, alias, status: "authorizing", error: undefined, dismissed: false } });
          try {
            const started = await composio.authorizeService(cfg, connector.slug, alias); void routineHolds?.connections("added"); connectionHealth.added("app", connector.slug, auth.kind === "session" ? auth.session.email ?? null : null); return json(res, 200, started);
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            store.patchMessage(threadId, message.id, {
              connector: { ...connector, status: "failed", error: detail.slice(0, 180) },
            });
            throw error;
          }
        }
        if (m![3] === "status" && method === "GET") {
          const service = (await composio.connectionStatus(cfg, [connector.slug]))[connector.slug];
          // A different active account must never complete a second-account card; missing alias metadata stays pending.
          const account = connector.alias
            ? service?.accounts?.find((item) => item.alias?.trim().toLowerCase() === connector.alias!.toLowerCase())
            : undefined;
          const state = connector.alias ? {
            connected: /^active$/i.test(account?.status ?? ""),
            pending: /^(initiated|initializing|pending)$/i.test(account?.status ?? ""),
            status: account?.status ?? "not_connected",
          } : service;
          const failed = /failed|expired|revoked|error/i.test(state?.status ?? "");
          const next = {
            ...connector,
            status: state?.connected ? ("connected" as const) : failed ? ("failed" as const) : ("authorizing" as const),
            error: failed ? `Connection ${state?.status ?? "failed"}` : undefined,
          };
          store.patchMessage(threadId, message.id, { connector: next });
          if (state?.connected) { maybeResumeConnectors(threadId, connector.resumeKey); connectCardSettle.card(connector.slug, connector.alias); }
          return json(res, 200, { connected: Boolean(state?.connected), pending: Boolean(state?.pending), status: state?.status });
        }
        if (m![3] === "resume" && method === "POST") {
          const resumed = maybeResumeConnectors(threadId, connector.resumeKey);
          return resumed
            ? json(res, 200, { resumed: true })
            : json(res, 409, { error: "finish connecting every requested app first" });
        }
        if (m![3] === "dismiss" && method === "POST") {
          store.patchMessage(threadId, message.id, { connector: { ...connector, dismissed: true } });
          releaseCardNode(threadId, message.id, "The connection request was dismissed");
          return json(res, 200, { dismissed: true });
        }
        return json(res, 405, { error: "method not allowed" });
      },
    },
  ];
}
