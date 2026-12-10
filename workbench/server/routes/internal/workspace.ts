import type { InternalStage } from "./request.ts";
import { managedConnectorUnavailableReason } from "../../../shared/connector-availability.ts";
import { readBotFile } from "../../bot-attachment.ts";
import { LINK_APP_WRITE_REFUSAL } from "../../bot-link/far-side.ts";
import * as composio from "../../composio.ts";
import { dataEngine, compileChart, validateVegaLite, chartRenderer } from "../../data/deps.ts";
import { DATA_INTERNAL_MCP_PATH, dataRpc } from "../../data/rpc.ts";
import { DataFailure } from "../../data/types.ts";
import { EMAIL_INTERNAL_MCP_PATH } from "../../email/host.ts";
import { lentScreenResult } from "../../lent-screen-guidance.ts";
import { ownServerLendingRefusal } from "../../own-server-lending-refusal.ts";
import { peerStatus, peerStatusWords } from "../../peer-roster.ts";
import { OWN_SERVER_LENDER } from "../../person-key.ts";
import { createAppFindRoute } from "../../routes/app-suggestions.ts";
import { createInternalThreadRoutes } from "../../routes/internal-threads.ts";
import { createToolTimingRoute } from "../../routes/usage.ts";
import { sharedComputerOperation } from "../../shared-computers.ts";
import { queuedThreadPosition } from "../../steer-queue.ts";
import { dispatchRoutes } from "../table.ts";

export const workspaceStage: InternalStage = async (request) => {
  const { req, res, url, path, method, auth, json, readBody, internalCapability, internalSender, readInternalBody, requireActiveInternalCapability } = request;
  const { savedSteps, appSuggestions, managedPolicy, teamConnections, cfg, dataSheets, messageFileRootsForThread, dataExportRoots, store, emailHost, linkLimits, turnFile, attachmentVmForTurn, botLending, sharedComputerPrincipal, sharedComputers, CLOUD_HOME_LENDER, cloudLendingRefusalNotice, ownHome, cloudLendingRefusalForBot, turnPlaces, thisComputerSwitchFor, personalReach, botLink, linkedRoster, remoteHandoff, placesElsewhere, cloudLendingView, cloudOwnerOnlyThread, queuedStatus, proactive, botApiThread, teamHost, threadBusy, mainThreadTasks, coordinator, usageTrace, internalCapabilityIsActive, lendingMemory, CLOUD_HOME, CLOUD_TEAM, connectorThread } = request.deps;

  if (await dispatchRoutes([savedSteps.journalRoutes({ capability: internalCapability, readBody: readInternalBody }), createAppFindRoute({ host: appSuggestions, botId: internalSender.id, readBody: readInternalBody, bot: (botId) => { const bot = connectorThread(botId, internalCapability.threadId)?.bot; return bot && bot.composio !== false && composio.configured(cfg) ? bot : null; }, refusal: (slug) => managedConnectorUnavailableReason(composio.connectionMode(cfg), slug) ?? managedPolicy.appRefusal(slug) ?? teamConnections.connectRefusal(internalCapability, [slug]) })], { req, res, url, path, method, auth, json, readBody })) return; 
  // DuckDB runs here on the bot's own database; the agent process holds only the turn's capability.
  if (method === "POST" && path === DATA_INTERNAL_MCP_PATH) {
    const body = await readInternalBody();
    const unavailable = dataEngine.unavailable();
    if (unavailable !== null) return json(res, 503, { error: `Data tools are unavailable: ${unavailable}` });
    const abort = new AbortController();
    res.once("close", () => { if (!res.writableEnded) abort.abort(); });
    let database;
    try {
      database = await dataEngine.forBot(internalSender.id);
    } catch (error) {
      if (error instanceof DataFailure) return json(res, 503, { error: error.message });
      throw error;
    }
    requireActiveInternalCapability();
    return json(res, 200, { result: await dataRpc(body, {
      database, sheet: dataSheets.for(internalSender.id), cwd: messageFileRootsForThread(internalSender.id, internalCapability.threadId)[0],
      compileChart, validateVegaLite, renderer: chartRenderer,
      exportRoots: () => dataExportRoots(internalSender),
      signal: abort.signal, assertActive: requireActiveInternalCapability,
      onShow: (card) => {
        store.appendMessage(internalCapability.threadId, {
          role: "bot", kind: "activity", tool: { name: "data_show", ok: true },
          dataResult: { botId: internalSender.id, cardId: card.id, title: card.title, kind: card.kind, sql: card.sql },
          ...(store.groupByThread(internalCapability.threadId)
            ? { from: { botId: internalSender.id, name: internalSender.name, color: internalSender.color } } : {}),
        });
      },
    }) });
  }
  // The mail passwords stay here; the agent process holds only the turn's capability, and every call gets the live bot's verdict.
  if (method === "POST" && path === EMAIL_INTERNAL_MCP_PATH) { return json(res, 200, { result: await emailHost.handle(await readInternalBody(), internalCapability, requireActiveInternalCapability, linkLimits.held(internalCapability.threadId) ? LINK_APP_WRITE_REFUSAL : undefined, async (path) => readBotFile(turnFile(internalCapability, internalSender.id, await attachmentVmForTurn(internalCapability), path))) }); }
  // Off: a 404 like a route that never existed. On: a turn sees only the computers of the person it provably acts for.
  if (method === "GET" && path === "/api/internal/shared-computers" && botLending()) {
    await lendingMemory?.prime(internalCapability.botId); const principal = sharedComputerPrincipal(internalCapability); await sharedComputers.settledAfterWake(principal, () => internalCapabilityIsActive(internalCapability)); await lendingMemory?.prime(internalCapability.botId);
    // `say` too: the bot says why instead of asking the person to open Workbench, which can't help while the computer is lent already.
    const why = CLOUD_HOME && !principal && (CLOUD_TEAM || sharedComputers.status(CLOUD_HOME_LENDER).length > 0) ? cloudLendingRefusalNotice(internalCapability) : null, ownRefusal = !CLOUD_HOME && !principal && ownHome.ownServer() ? ownServerLendingRefusal(sharedComputers.known(OWN_SERVER_LENDER).filter((computer) => computer.lent)) : null;
    return json(res, 200, { computers: sharedComputers.list(principal), ...sharedComputers.away(principal), ...sharedComputers.screenNotLent(principal), ...(why ? { unavailable: cloudLendingRefusalForBot(internalCapability, false), say: why } : ownRefusal ?? {}), ...(!CLOUD_HOME && turnPlaces.get(internalCapability.threadId)?.place !== "local" ? { thisComputer: `This computer itself is never in this list and needs no sharing. ${thisComputerSwitchFor(internalCapability, internalSender)}` } : {}) });
  }
  if (method === "POST" && path === "/api/internal/shared-computers" && botLending()) {
    const parsed = sharedComputerOperation.safeParse(await readInternalBody());
    if (!botLending()) return json(res, 404, { error: "unknown internal endpoint" });
    if (!parsed.success) return json(res, 400, { error: "Invalid shared computer operation" });
    // The bot's own "no computer" setting holds on a lent screen too.
    if (["computer_tools", "computer_call"].includes(parsed.data.action) && store.bot(internalCapability.botId)?.computer === "off") {
      return json(res, 403, { error: "This bot has no computer: its Works on is Off. Change Works on in Bot's screen to use a shared computer's apps and screen." });
    }
    await lendingMemory?.prime(internalCapability.botId); const principal = sharedComputerPrincipal(internalCapability);
    const why = (CLOUD_TEAM ? managedPolicy.computerRefusal("thisComputer") : null) ?? (CLOUD_HOME && !principal ? cloudLendingRefusalForBot(internalCapability) : null);
    if (why) return json(res, 403, { error: why });
    return json(res, 200, { result: lentScreenResult(parsed.data, await sharedComputers.request(parsed.data, principal, () => botLending() && internalCapabilityIsActive(internalCapability), store.bot(internalCapability.botId))) });
  }
  if (method === "GET" && path === "/api/internal/agents") {
    const sender = internalSender;
    const bots = personalReach.peers(store.bots, sender, internalCapability.threadId)
      .map((b) => {
        const status = peerStatus(b.activity, b.busy);
        return {
          id: b.id,
          name: b.name,
          section: b.section?.trim() || "",
          model: b.modelSelection.model,
          busy: !!b.busy,
          status,
          statusText: peerStatusWords(status),
          title: b.title || undefined,
          description: b.description || undefined,
        };
      });
    return json(res, 200, { bots: [...bots, ...botLink.link.agents().filter((one) => linkedRoster.reaches(sender, one.id)), ...remoteHandoff.agents()], elsewhere: placesElsewhere.roster("tool", botLink.reaches) || undefined });
  }
  if (await dispatchRoutes([...createInternalThreadRoutes({
    store, coordinator, from: internalSender, fromThreadId: internalCapability.threadId,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)), mainThreadTasks,
    shown: (id) => !proactive.fence.confines(id) && !botApiThread(id) && (CLOUD_TEAM ? teamHost.readableFrom(internalCapability.threadId)(id) : cloudLendingView(internalCapability) ? cloudOwnerOnlyThread(id) : true),
    threadBusy, queuedThreadPosition, queuedReason: queuedStatus, readBody: readInternalBody,
  }), createToolTimingRoute(usageTrace, internalCapability.threadId)], { req, res, url, path, method, auth, json, readBody })) return;
};
