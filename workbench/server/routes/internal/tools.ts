import type { InternalStage } from "./request.ts";
import { COMPUTER_OFF_REFUSAL, computerPickRefusal } from "../../agents-turn.ts";
import { ATTACHMENTS_DIR } from "../../attachments.ts";
import { browserProfileLabel } from "../../bot-browser-profile.ts";
import { BROWSER_UPLOAD_TOOL } from "../../browser-runtime.ts";
import { stepContext } from "../../browser-steps.ts";
import { uploadableFiles, BrowserUploadRefusal } from "../../browser-upload.ts";
import { createAgentCard } from "../../chat-widgets.ts";
import { chosenPlace, pickComputer } from "../../computer-selection.ts";
import { builtInBrowserEnabled } from "../../config.ts";
import { handoffSurface, HANDOFF_BROWSER_ONLY } from "../../host/handoff-browser.ts";
import { internalBodyRefusal } from "../../host/internal-body-ids.ts";
import { OUTSIDE_STAYS_HERE } from "../../host/outside-lineage.ts";
import { ownersOwnAsk } from "../../memory-forget.ts";
import { parseSurface, surfaceLabel } from "../../surface.ts";
import { scopedMemoryUpdate } from "../../thread-notes.ts";
import { TOOL_RESULT_MAX_CHARS } from "../../tool-results.ts";
import { TURN_ENDED_REFUSAL } from "../../turn-dispatch-guard.ts";
import { memorySourceLabel, appendMemoryLog } from "../../workspace.ts";

export const toolsStage: InternalStage = async (request) => {
  const { req, res, url, path, method, json, readBody, readInternalBody, requireActiveInternalCapability, internalCapability, internalSender } = request;
  const { store, internalCapabilityIsActive, computerSelectionTurns, directRequestOwners, CLOUD_HOME, cloudHomePlaceRefusal, selectableComputers, computerPreviewSurface, cfg, CLOUD_TEAM, autoVmClaims, selectTurnPlace, lateToolResults, ingestEngineHook, toolResults, connectorThread, chatApps, messageFileRootsForThread, attachmentVmForTurn, cloudGuestDriven, handoffs, CLOUD_PERSONAL, cloudHomeOwnTurnRefusal, cloudLendingTurn, outsideWrites, roomFeedsBot, lendingMemory, teamHost, aboutMeFacts, personPreference, threadScoped, threadSaveLines, browserIntegration, browserSeats, claimTurnResource, uploadPaths, attachmentNameInThread, browserRuntime, currentBrowserSession, liveTurnByThread } = request.deps;

  const memorySource = (): string => memorySourceLabel({
    room: store.groupByThread(internalCapability.threadId),
    task: store.taskByThread(internalSender.id, internalCapability.threadId),
    threadId: internalCapability.threadId,
  });
  if (path === "/api/internal/computer/select" && (method === "GET" || method === "POST")) {
    const source = computerSelectionTurns.get(internalCapability.threadId);
    const bot = store.projectBotForTask(internalSender.id, internalCapability.threadId);
    const canSelect = Boolean(source && source.generation === internalCapability.generation && bot && bot.computer !== "off");
    if (!bot) return json(res, 403, { error: "Computer selection belongs to a direct bot conversation." });
    const asked = method === "POST" ? (await readInternalBody()).surface : undefined, browserOnly = canSelect && Boolean(source?.handoff);
    if (browserOnly && method === "POST" && !handoffSurface(asked)) return json(res, 403, { error: HANDOFF_BROWSER_ONLY }); const requested = browserOnly && method === "POST" ? handoffSurface(asked) : asked;
    const request = directRequestOwners.get(internalCapability.threadId);
    const refusal = canSelect ? undefined : bot.computer === "off" ? COMPUTER_OFF_REFUSAL : computerPickRefusal(request?.generation === internalCapability.generation ? request.kind : undefined);
    if (method === "POST" && refusal) return json(res, 403, { error: refusal });
    if (method === "POST" && requested !== "auto" && !parseSurface(requested)) {
      return json(res, 400, { error: "surface must be auto, cloud, vm, local, or browser" });
    }
    const unoffered = CLOUD_HOME && method === "POST" && requested !== "auto" ? cloudHomePlaceRefusal(parseSurface(requested)!) : undefined;
    const options = (await selectableComputers(bot)).filter(option => !browserOnly || option.surface === "browser"), chosen = browserOnly ? undefined : chosenPlace(store.taskByThread(bot.id, internalCapability.threadId), bot.computer);
    const current = source ? source.mounted ?? "off" : await computerPreviewSurface(bot, bot.threadId);
    requireActiveInternalCapability();
    if (method === "GET") return json(res, 200, { current, canSelect, browserProfile: { id: bot.browserProfile ?? "", name: browserProfileLabel(bot.browserProfile, cfg.browserProfiles ?? []), changedBy: "the person, in this bot's Browser tab; a Chief of Staff can set it for an idle teammate with propose_profile" }, ...(refusal ? { why: refusal } : browserOnly ? { why: HANDOFF_BROWSER_ONLY } : {}), ...(chosen ? { chosen, chosenNote: `The person chose ${surfaceLabel(chosen)} for this conversation, and auto keeps it while it is available. Select another place only when they ask for one or it is unavailable.` } : {}), options });
    if (computerSelectionTurns.get(internalCapability.threadId) !== source) return json(res, 409, { error: "The user request ended before its computer was selected." });
    if (unoffered) return json(res, 409, { error: unoffered, options });
    const claim = autoVmClaims.get(internalCapability.threadId);
    const startsOnFirstCall = claim?.owner.generation === internalCapability.generation && claim.startsComputer === true && !claim.failed;
    const picked = pickComputer(options, requested, current, startsOnFirstCall, chosen);
    const option = picked.option;
    if (!option?.available) return json(res, 409, { error: option?.reason ?? "No configured computer or browser is available. Open the Screen panel to set one up.", options });
    if (!source!.selected && picked.current) {
      return json(res, 200, { status: "ready", surface: current, message: option.ready
        ? "This computer is already selected. Use its mounted tools."
        : "This computer is already selected. It starts on its first call; use its mounted tools." });
    }
    if (!selectTurnPlace(internalCapability, option.surface, option.canCreate && !option.ready && !option.canStart)) return json(res, 409, { error: "A computer switch is already pending. End this turn to continue there." });
    return json(res, 200, { status: "pending", surface: option.surface,
      message: `End this turn now without using the previous computer tools. Workbench will continue the original request on ${option.label} with a fresh tool connection.` });
  }
  if (method === "POST" && path === "/api/internal/hook") {
    const body = await readBody(req), turnEnded = !internalCapabilityIsActive(internalCapability); if (turnEnded && !lateToolResults.holder(req.headers.authorization)) return json(res, 401, { error: TURN_ENDED_REFUSAL });
    const refused = internalBodyRefusal(body, internalSender.id, internalCapability.threadId); if (refused) return json(res, refused.status, { error: refused.error });
    return json(res, 200, ingestEngineHook(internalCapability, body, req.headers.authorization, turnEnded));
  }
  if (method === "POST" && path === "/api/internal/tool-result") {
    const body = await readInternalBody();
    if (!body || typeof body.text !== "string" || !body.text || body.text.length > TOOL_RESULT_MAX_CHARS ||
      (body.truncated !== undefined && typeof body.truncated !== "boolean")) {
      return json(res, 400, { error: "Expected bounded text and an optional truncated boolean." });
    }
    return json(res, 201, toolResults.save(internalCapability, body.text, body.truncated));
  }
  if (method === "GET" && path === "/api/internal/tool-result") {
    const id = url.searchParams.get("id") ?? "";
    const offset = Number(url.searchParams.get("offset") ?? "0");
    if (!/^r-[0-9a-f-]{36}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0) {
      return json(res, 400, { error: "Expected a saved result id and a non-negative integer offset." });
    }
    const result = toolResults.read(internalCapability, id, offset);
    return result ? json(res, 200, result) : json(res, 404, { error: "Saved result unavailable in this bot's conversation, expired, or offset out of range. Do not repeat an action to retrieve its output." });
  }
  if (method === "POST" && path === "/api/internal/options-card") {
    if (!connectorThread(internalSender.id, internalCapability.threadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const body = await readInternalBody();
    requireActiveInternalCapability();
    const result = await createAgentCard({
      store,
      bot: internalSender, apps: chatApps, folders: async () => ({ roots: messageFileRootsForThread(internalSender.id, internalCapability.threadId).filter((root) => root !== ATTACHMENTS_DIR), vmWorkspace: (await attachmentVmForTurn(internalCapability))?.workspaceDir ?? null }),
      threadId: internalCapability.threadId,
      input: (body?.tool === "show_html" || body?.tool === "update_html") && cloudGuestDriven(internalCapability.threadId) ? { ...body, frameless: false } : body, authored: (id) => handoffs.authored(internalCapability.threadId, internalCapability.generation, id),
    });
    return result.ok
      ? json(res, 201, { messageId: result.messageId, ...("masked" in result && result.masked ? { masked: true } : {}), ...("leftOut" in result && result.leftOut ? { leftOut: result.leftOut } : {}) })
      : json(res, result.status, { error: result.error });
  }
  // Notes from a room fewer people can see than this bot would carry its words to everyone who can see the bot.
  if ((path === "/api/internal/memory" || path === "/api/internal/memory/log") && method === "POST") {
    // On a Cloud home only a provably-owner conversation writes memory: it loads into the owner's turns and can reach a lent Mac.
    if (CLOUD_PERSONAL && cloudHomeOwnTurnRefusal(cloudLendingTurn(internalCapability)) !== null) {
      return json(res, 403, { error: "Notes can only be saved from a conversation that only the owner of this Cloud has written in." });
    }
    if (internalSender.memoryEnabled === false) {
      return json(res, 403, { error: "Memory is disabled for this bot." });
    }
    if (cloudGuestDriven(internalCapability.threadId)) {
      const proposed = path.endsWith("/log") ? { status: 403, body: { error: OUTSIDE_STAYS_HERE } } : outsideWrites.submitMemory(internalSender, internalCapability.threadId, await readInternalBody());
      return json(res, proposed.status, proposed.body);
    }
    const room = store.groupByThread(internalCapability.threadId);
    if (room && !roomFeedsBot(room, internalSender)) {
      return json(res, 403, { error: "This room is visible to fewer people than you are, so notes from it can't go into your memory. Keep them in the room." });
    }
  }
  const ownersWrite = async <T,>(write: () => T): Promise<T> => lendingMemory ? lendingMemory.trustedWriteLater(internalSender.id, write) : write();
  if (method === "POST" && path === "/api/internal/memory") {
    const body = await readInternalBody();
    const ownersAsk = CLOUD_TEAM || (!store.groupByThread(internalCapability.threadId) && ownersOwnAsk(store.activePath(internalCapability.threadId)));
    const result = await ownersWrite(() => scopedMemoryUpdate(teamHost.layer(internalSender.id, internalCapability.threadId), body, { source: memorySource(), aboutMe: ownersAsk ? aboutMeFacts : null,
      prefer: body?.action === "prefer" ? personPreference.target(internalCapability, internalSender) : null }, threadScoped(internalSender.id, internalCapability.threadId) ? { botId: internalSender.id, threadId: internalCapability.threadId } : null)); if (result.ok && "scope" in result) threadSaveLines.saved(internalCapability.threadId);
    return json(res, result.ok ? 200 : result.code === "conflict" ? 409 : 400, result);
  }
  if (method === "POST" && path === "/api/internal/memory/log") {
    const body = await readInternalBody();
    const result = await ownersWrite(() => appendMemoryLog(teamHost.layer(internalSender.id, internalCapability.threadId), body.text, { source: memorySource() }));
    return json(res, result.ok ? 200 : 400, result);
  }
  if (method === "POST" && path === "/api/internal/browser/mcp") {
    const body = await readInternalBody();
    const bot = store.bot(internalCapability.botId);
    if (!bot || bot.browser === false || bot.computer === "off" || !builtInBrowserEnabled(cfg)) {
      return json(res, 403, { error: "browser tools are not enabled for this bot" });
    }
    let browser = await browserIntegration(bot.id, bot.browserProfile, undefined, teamHost.browserAudience(internalCapability.threadId));
    if (!browser || browser.session !== internalCapability.browserSession) {
      return json(res, 409, { error: "this browser profile changed; start a new turn" });
    }
    if (body?.method !== "tools/list" && body?.method !== "tools/call") {
      return json(res, 400, { error: "unsupported browser method" });
    }
    if (body.method === "tools/call") {
      const abort = new AbortController(); res.once("close", () => { if (!res.writableEnded) abort.abort(); });
      const refused = await browserSeats.take(internalCapability, browser.session, abort.signal); requireActiveInternalCapability();
      if (refused) return json(res, 200, { result: { isError: true, content: [{ type: "text", text: refused }] } }); if (!claimTurnResource(internalCapability, `browser:${browser.session}`)) throw Object.assign(new Error("another thread is using this browser — pause browser work until that thread finishes"), { status: 409 }); browser = (await browserIntegration(bot.id, bot.browserProfile, undefined, teamHost.browserAudience(internalCapability.threadId), { opening: String(body?.params?.name ?? "") || null, params: body?.params })) ?? browser; // Only now, past the seat and the claim, may it open the Cloud's browser sandbox: a refused call never spends a start.
    }
    let params = body.params;
    if (body.method === "tools/call" && params?.name === BROWSER_UPLOAD_TOOL) {
      const upload = uploadableFiles(params.arguments?.files, messageFileRootsForThread(bot.id, internalCapability.threadId));
      if ("error" in upload) return json(res, 200, { result: { isError: true, content: [{ type: "text", text: upload.error }] } });
      try {
        params = { ...params, arguments: { ...params.arguments, files: await uploadPaths(upload.files.map((file, i) => ({ file, name: attachmentNameInThread(internalCapability.threadId, params.arguments.files[i]) })), browser.session, browser.spec) } };
      } catch (error) { requireActiveInternalCapability(); if (!(error instanceof BrowserUploadRefusal)) throw error; return json(res, 200, { result: { isError: true, content: [{ type: "text", text: error.message }] } }); }
    }
    const result = await browserRuntime.agentRpc(browser.session, browser.spec, body.method, params, () => {
      requireActiveInternalCapability();
      const current = store.bot(bot.id);
      if (!current || current.browser === false || current.computer === "off" || !builtInBrowserEnabled(cfg) ||
          currentBrowserSession(current.id, current.browserProfile, teamHost.browserAudience(internalCapability.threadId)) !== browser.session) {
        throw Object.assign(new Error("Browser access changed while connecting."), { status: 409 });
      }
      if (body.method === "tools/call" && !claimTurnResource(internalCapability, `browser:${browser.session}`)) {
        throw Object.assign(new Error("another thread is using this browser — pause browser work until that thread finishes"), { status: 409 });
      }
    }, stepContext(bot, internalCapability, () => liveTurnByThread.get(internalCapability.threadId) ?? null));
    requireActiveInternalCapability(); if (body.method === "tools/call") browserSeats.used(internalCapability, browser.session);
    return json(res, 200, { result });
  }
  // The turn's capability names its cloud computer; its provider credential stays here.
};
