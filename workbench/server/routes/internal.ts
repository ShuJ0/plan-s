import type { ServerResponse } from "node:http";
import type { InternalCapability } from "../internal-capability.ts";
import { json, readBody } from "../harness/http.ts";
import { PASS, type RouteHandler } from "./table.ts";
import { dispatchInternalStages, type InternalStage, type InternalRequest } from "./internal/request.ts";
import type { InternalRouteDeps } from "./internal/deps.ts";
import { toolLeavesStage } from "./internal/tool-leaves.ts";
import { toolsStage } from "./internal/tools.ts";
import { workspaceStage } from "./internal/workspace.ts";
import { filesStage } from "./internal/files.ts";
import { requestsStage } from "./internal/requests.ts";
import { checksStage } from "./internal/checks.ts";
import { linksStage } from "./internal/links.ts";
import { roomsStage } from "./internal/rooms.ts";
import { hostingStage } from "./internal/hosting.ts";
import { COMPUTER_JOURNAL_PATH } from "../saved-steps/saved-steps.ts";
import { DATA_INTERNAL_MCP_PATH } from "../data/rpc.ts";
import { EMAIL_INTERNAL_MCP_PATH } from "../email/host.ts";
import { READ_AND_DRAFT_REFUSAL } from "../read-and-draft.ts";
import { TURN_ENDED_REFUSAL } from "../turn-dispatch-guard.ts";
import { botApiRouteRefused, BOT_API_REFUSAL } from "../bot-api-fence.ts";
import { internalBodyRefusal } from "../host/internal-body-ids.ts";
import { isLentMcpPath } from "../lent-mcp.ts";
import { linkRouteRefused, LINK_ROUTE_REFUSAL } from "../bot-link/far-side.ts";
import { outsideRouteRefused, OUTSIDE_REFUSAL } from "../host/outside-fence.ts";

export type { InternalRouteDeps };

// The ordered stages of the /api/internal dispatcher: the first that answers a request ends the walk.
export const INTERNAL_STAGES: readonly InternalStage[] = [
  toolLeavesStage, toolsStage, workspaceStage, filesStage, requestsStage, checksStage, linksStage, roomsStage, hostingStage,
];

export function createInternalRoutes(deps: InternalRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth }) => {
    if (!path.startsWith("/api/internal/")) return PASS;
    const routines = deps.routines();
    const { authorizedInternalCapability, lateToolResults, store, EXTERNAL_RUNTIME_GENERATION, externalRuntimeMayCall, proactive, botApiThread, cloudGuestDriven, linkLimits, usageTrace, internalCapabilityIsActive, turnCallSignals } = deps;
    const internalCapability: InternalCapability | null = authorizedInternalCapability(req.headers.authorization) ?? lateToolResults.endedTurnCapability(req.headers.authorization);
    if (!internalCapability) {
      return json(res, 401, { error: "unauthorized" });
    }
    const internalSender = store.bot(internalCapability.botId);
    if (!internalSender) {
      return json(res, 401, { error: "unauthorized" });
    }
    if (internalCapability.generation === EXTERNAL_RUNTIME_GENERATION && !externalRuntimeMayCall(method, path)) {
      return json(res, 403, { error: "an external runtime can only list its peers, hand them work with coordinate_bots and read assignment_status" });
    }
    if (proactive.fence.refusesRoute(internalSender, internalCapability.threadId, method, path)) return json(res, 403, { error: READ_AND_DRAFT_REFUSAL }); if (botApiThread(internalCapability.threadId) && botApiRouteRefused(method, path)) return json(res, 403, { error: BOT_API_REFUSAL });
    if (cloudGuestDriven(internalCapability.threadId) && outsideRouteRefused(method, path)) return json(res, 403, { error: OUTSIDE_REFUSAL }); if (linkLimits.held(internalCapability.threadId) && linkRouteRefused(method, path)) return json(res, 403, { error: LINK_ROUTE_REFUSAL });
    const requiredCapabilityKind = path === "/api/internal/hook"
      ? "hooks"
      : path === "/api/internal/browser/mcp"
      ? "browser"
      : path === DATA_INTERNAL_MCP_PATH
      ? "data"
      : path === EMAIL_INTERNAL_MCP_PATH ? "email"
      : isLentMcpPath(path) ? "lent"
      : path.startsWith("/api/internal/connectors/")
      ? "connectors"
      : path === "/api/internal/computer-control" || path === "/api/internal/computer/mcp" || path === COMPUTER_JOURNAL_PATH
        ? "computer"
        : "agents";
    if (internalCapability.kind !== requiredCapabilityKind) {
      return json(res, 403, { error: "this internal capability cannot access that service" });
    }
    if (requiredCapabilityKind !== "agents" && requiredCapabilityKind !== "hooks") usageTrace.timeServed(req, res, internalCapability.threadId);
    // The opaque bearer is the authority: refuse disagreeing sender ids, so a Full bot cannot reuse its token to impersonate a peer.
    for (const key of ["self", "fromBotId", "botId"] as const) {
      const claimed = url.searchParams.get(key);
      if (claimed !== null && claimed !== internalSender.id) {
        return json(res, 403, { error: "the internal capability belongs to a different bot" });
      }
    }
    const claimedThread = url.searchParams.get("fromThreadId");
    if (claimedThread !== null && claimedThread !== internalCapability.threadId) {
      return json(res, 403, { error: "the internal capability belongs to a different conversation" });
    }
    const readInternalBody = async () => {
      const body = await readBody(req);
      // Authorization at header time is not a lease: if the owning turn settled meanwhile, die before any side effect.
      if (!internalCapabilityIsActive(internalCapability)) {
        throw Object.assign(new Error(TURN_ENDED_REFUSAL), { status: 401 });
      }
      const refused = internalBodyRefusal(body, internalSender.id, internalCapability.threadId);
      if (refused) throw Object.assign(new Error(refused.error), { status: refused.status });
      return body;
    };
    const requireActiveInternalCapability = () => {
      if (!internalCapabilityIsActive(internalCapability)) {
        throw Object.assign(new Error(TURN_ENDED_REFUSAL), { status: 401 });
      }
    };

    let answered = false;
    const answer = ((target: ServerResponse, status: number, body: unknown) => { answered = true; json(target, status, body); }) as typeof json;
    let callSignal: AbortSignal | null = null;
    const request: InternalRequest = {
      req, res, url, path, method, auth, json: answer, readBody,
      internalCapability, internalSender, routines, deps,
      readInternalBody, requireActiveInternalCapability,
      callSignal: () => (callSignal ??= turnCallSignals.signal(internalCapability, res)),
      delegatedThisTurn: (taskId) => { (internalCapability.delegatedThisTurn ??= new Set()).add(taskId); },
      answered: () => answered,
    };
    if (await dispatchInternalStages(INTERNAL_STAGES, request)) return;
    return json(res, 404, { error: "unknown internal endpoint" });
  };
}
