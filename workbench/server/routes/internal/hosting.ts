import type { InternalStage } from "./request.ts";
import type { OutboundHoldAnswer } from "../../outbound-hold.ts";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import { connectorCallsIn, outboundCallsIn } from "../../../shared/outbound.ts";
import { connectorAccessDecision } from "../../../shared/connector-scopes.ts";
import { describeTool } from "../../activity.ts";
import { ATTACHMENTS_DIR, saveAudio } from "../../attachments.ts";
import { LINK_APP_WRITE_REFUSAL, linkAppWriteRefused } from "../../bot-link/far-side.ts";
import { chiefLevel } from "../../chief-level.ts";
import * as composio from "../../composio.ts";
import { DATA_DIR } from "../../config.ts";
import { accountsByApp, withAccountHint } from "../../connector-account-hint.ts";
import { connectorFileDeps, connectorFileScope, prepareConnectorFiles, withMissingFileHint } from "../../connector-files.ts";
import { withScopeHint } from "../../connector-scope-hint.ts";
import { appSandboxRule, connectorCallFromFrame, connectorRefusalText, connectorScopeRefusalText, connectorUnrecognizedText, evaluateConnectorTools } from "../../connector-verdict.ts";
import { VM_WORKSPACE_GUEST } from "../../container-computer.ts";
import { appendDecision } from "../../decision-log.ts";
import { deciderReady } from "../../decider/index.ts";
import { draftIdsIn, showDraftAnswer } from "../../email-draft-card.ts";
import { reserveGmailDrafts } from "../../gmail-draft-policy.ts";
import { OUTSIDE_STAYS_HERE } from "../../host/outside-lineage.ts";
import { openRoomThread } from "../../host/room-new-thread.ts";
import { reachablePeers } from "../../peer-roster.ts";
import { READ_AND_DRAFT_REFUSAL, recordsAnswer } from "../../read-and-draft.ts";
import { redactSecretsInText } from "../../redact.ts";
import { createInternalAppSettingsRoutes } from "../../routes/app-settings.ts";
import { createInternalMcpRoutes, createInternalMcpService } from "../../routes/internal-mcp.ts";
import { createInternalCredentialRequestRoutes } from "../../routes/secret-cards.ts";
import { createInternalSignInRoutes } from "../../routes/sign-in.ts";
import { conversationLanguage } from "../../server-lines.ts";
import { sectionKey } from "../../store.ts";
import { voiceNoteFailure } from "../../tts/errors.ts";
import * as tts from "../../tts/index.ts";
import { yourComputerCallFrom } from "../../your-computer-consent.ts";
import { dispatchRoutes } from "../table.ts";

export const hostingStage: InternalStage = async (request) => {
  const {
    req, res, url, path, method, auth, json, readBody,
    internalCapability, internalSender, readInternalBody, requireActiveInternalCapability, callSignal,
  } = request;
  const {
    store, cfg, connectorThread, createChannel, cloudGuestDriven, outsideWrites, updateChannel,
    phoneSecretSubmissions, mcpServerDeps, appSettings, secretCards, handoffRequests, fillLoginForTurn,
    botForThread, liveTurnByThread, turnAttachmentKey, turnAttachmentsByTurn, teamConnections, proactive,
    managedPolicy, roomTurnLevels, sourceApprovalMode, linkLimits, messageFileRootsForThread,
    localVmThreadTargets, outboundHold, internalCapabilityIsActive, draftGuard, connectionHealth,
    savedSteps, computerCallGate, connectorCardRequests,
  } = request.deps;
  if (method === "POST" && (path === "/api/internal/create-room" || path === "/api/internal/manage-room")) {
    const body = await readInternalBody();
    const chief = store.bot(internalCapability.botId)!;
    if (chief.hidden || !chiefLevel(chief) || !connectorThread(chief.id, internalCapability.threadId)) {
      return json(res, 403, { error: "only an active section Chief of Staff can manage rooms" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(res, 400, { error: "room request must be a JSON object" });
    }
    // A Chief gathers only bots it can reach; which department a room is filed in is the person's choice.
    const allowedIds = new Set([chief.id, ...reachablePeers(store.bots, chief).map((bot) => bot.id)]);
    const allowedRoster = (ids: string[]) => ids.includes(chief.id) && ids.every((id) => allowedIds.has(id));
    if (body.section !== undefined && (typeof body.section !== "string" || sectionKey(body.section) !== sectionKey(chief.section))) {
      return json(res, 403, { error: "rooms stay in your own department; ask the person to move them" });
    }
    if (path === "/api/internal/create-room") {
      if ((internalCapability.createdRooms ?? 0) >= 4) {
        return json(res, 429, { error: "you can create at most 4 rooms in one turn" });
      }
      const parsed = z.object({
        fromBotId: z.string().optional(), fromThreadId: z.string().optional(),
        name: z.string().trim().min(1).max(100), memberIds: z.array(z.string()).min(1).max(100),
        section: z.string().optional(), bulletin: z.string().max(12_000).optional(),
      }).strict().safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "provide a room name, memberIds, and optional bulletin (at most 12000 characters)" });
      const memberIds = [...new Set([chief.id, ...parsed.data.memberIds])];
      if (!allowedRoster(memberIds)) {
        return json(res, 403, { error: "include yourself and only active bots you can reach (list_bots)" });
      }
      const group = createChannel({
        name: redactSecretsInText(parsed.data.name), memberIds, section: chief.section,
        setup: {
          bulletin: redactSecretsInText(parsed.data.bulletin ?? ""),
          defaultResponder: deciderReady(cfg, "roomRouting") ? { kind: "auto", fallbackBotId: chief.id } : { kind: "member", botId: chief.id },
        },
      });
      internalCapability.createdRooms = (internalCapability.createdRooms ?? 0) + 1;
      return json(res, 201, { id: group.id, name: group.name, section: group.section || "General", memberIds: group.memberIds, memberCount: group.memberIds.length });
    }
    const parsed = z.object({
      fromBotId: z.string().optional(), fromThreadId: z.string().optional(),
      roomId: z.string(), action: z.enum(["add_members", "remove_members", "set_members", "rename", "set_bulletin", "new_thread"]),
      memberIds: z.array(z.string()).min(1).max(100).optional(),
      name: z.string().trim().min(1).max(100).optional(), bulletin: z.string().max(12_000).optional(),
    }).strict().safeParse(body);
    if (!parsed.success) return json(res, 400, { error: "provide roomId and a supported room action; section moves are user-only" });
    const room = store.group(parsed.data.roomId);
    if (!room || room.dm || sectionKey(room.section) !== sectionKey(chief.section) || !allowedRoster(room.memberIds)) {
      return json(res, 403, { error: "you can only manage rooms you belong to in your own department, whose members you can all reach; no bot needs adding to get work, since coordinate_bots reaches bots outside the room directly" });
    }
    const { action, memberIds, name, bulletin } = parsed.data;
    if (cloudGuestDriven(internalCapability.threadId)) {
      if (action !== "set_bulletin" || bulletin === undefined) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
      const proposed = outsideWrites.submitBulletin(chief, internalCapability.threadId, room, redactSecretsInText(bulletin));
      return json(res, proposed.status, proposed.body);
    }
    if (action === "new_thread") {
      const opened = openRoomThread({ store, turn: internalCapability, room, name, savingCredential: phoneSecretSubmissions.hasGroup(room.id) });
      return json(res, opened.status, opened.body);
    }
    const patch: Record<string, unknown> = {};
    if (action === "rename") {
      if (name === undefined) return json(res, 400, { error: "rename requires a name" });
      patch.name = redactSecretsInText(name);
    } else if (action === "set_bulletin") {
      if (bulletin === undefined) return json(res, 400, { error: "set_bulletin requires bulletin text; use an empty string to clear it" });
      patch.bulletin = redactSecretsInText(bulletin);
    } else {
      if (!memberIds || memberIds.some((id) => !allowedIds.has(id))) {
        return json(res, 403, { error: "memberIds must name only yourself or active bots you can reach (list_bots)" });
      }
      const next = action === "add_members" ? [...new Set([...room.memberIds, ...memberIds])]
        : action === "remove_members" ? room.memberIds.filter((id) => !memberIds.includes(id)) : memberIds;
      if (!allowedRoster(next)) return json(res, 403, { error: "keep yourself in the room; only the user can remove its managing Chief" });
      patch.memberIds = next;
    }
    const updated = updateChannel(room.id, patch);
    return json(res, 200, { ok: true, memberIds: updated.memberIds, memberCount: updated.memberIds.length, message: `Updated room “${updated.name}”.` });
  }
  if (await dispatchRoutes([...createInternalMcpRoutes(createInternalMcpService(mcpServerDeps(internalSender, internalCapability.threadId, internalCapability.generation)), readInternalBody), createInternalAppSettingsRoutes({ readBody: readInternalBody, handle: (body) => appSettings.handle(body, internalCapability) })], { req, res, url, path, method, auth, json, readBody })) return;
  if (await dispatchRoutes(createInternalCredentialRequestRoutes({ readBody: readInternalBody, request: (body) => secretCards.requestCredential(internalSender, internalCapability.threadId, body) }), { req, res, url, path, method, auth, json, readBody })) return;
  if (await dispatchRoutes(createInternalSignInRoutes({
    readBody: readInternalBody,
    request: (body) => handoffRequests.request(internalSender, internalCapability.threadId, body),
  }), { req, res, url, path, method, auth, json, readBody })) return;
  if (method === "POST" && path === "/api/internal/fill-login") {
    const body = await readInternalBody();
    const outcome = await fillLoginForTurn(internalSender, internalCapability, body.username, body.submit, body.email);
    // A turn stopped while the page was filled receives no answer.
    requireActiveInternalCapability();
    return json(res, 200, outcome);
  }

  if (method === "POST" && path === "/api/internal/voice-note") {
    const body = await readInternalBody();
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json(res, 400, { error: "text required" });
    if (text.length > 1000) return json(res, 413, { error: "voice notes are limited to 1000 characters" });
    // Advertisement is presentation only: re-check the capability here.
    const voiceBot = botForThread(internalSender.id, internalCapability.threadId) ?? internalSender;
    if (voiceBot.voiceNotes === false) {
      return json(res, 403, { error: "voice notes are turned off for this bot" });
    }
    try {
      const audio = await tts.speak(cfg, text, voiceBot.voice, undefined, callSignal());
      // Synthesis can outlive its turn: re-check before saving, so the clip never parks onto a later turn.
      requireActiveInternalCapability();
      const turnId = liveTurnByThread.get(internalCapability.threadId);
      if (!turnId) {
        return json(res, 409, { error: "this turn has not started yet or already ended" });
      }
      const saved = saveAudio(Buffer.from(audio.bytes), audio.mime);
      if (!existsSync(saved.path)) throw new Error("the voice note's audio file was not saved");
      const key = turnAttachmentKey(internalCapability.threadId, turnId);
      const current = turnAttachmentsByTurn.get(key) ?? [];
      current.push({ kind: "audio", path: saved.path, mime: saved.mime, text });
      turnAttachmentsByTurn.set(key, current); console.info(`[voice-note] parked thread=${internalCapability.threadId} turn=${turnId} file=${basename(saved.path)}`);
      return json(res, 201, { attached: true, file: basename(saved.path) });
    } catch (error) {
      const failure = voiceNoteFailure(error);
      if (failure) return json(res, failure.status, failure.body);
      throw error;
    }
  }
  if (method === "POST" && path === "/api/internal/connectors/mcp") {
    const body = await readInternalBody();
    // Re-read the live bot right before relay, so turning Connected Apps off wins over a request authenticated under the old value.
    let currentSender = store.bot(internalCapability.botId);
    if (!currentSender || currentSender.composio === false || !composio.configured(cfg)) {
      return json(res, 403, { error: "connected apps are not enabled for this bot" });
    }
    // Security: a member's own bridge reaches only their own installation, and only in their own turn.
    const actor = teamConnections.relayActor(internalCapability); if (actor.refusal) return json(res, 200, { jsonrpc: "2.0", id: (body as { id?: unknown }).id ?? null, result: { content: [{ type: "text", text: actor.refusal }], isError: true } });
    // Verdict every tools/call frame against connectorTools; a grants record makes every unrecognized shape a deny.
    const call = connectorCallFromFrame(body);
    let serviceSlugs: readonly string[] = [];
    if (call.kind === "unrecognized" && currentSender.connectorTools !== undefined) {
      appendDecision(DATA_DIR, {
        threadId: internalCapability.threadId,
        botId: currentSender.id,
        botName: currentSender.name,
        tool: call.invoked,
        summary: call.reason,
        decision: "auto-denied",
        source: "connector-scope",
        rule: "connectorTools",
      });
      const refusal = connectorUnrecognizedText(call.invoked, call.reason);
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: (body as { id?: unknown }).id ?? null,
        result: { content: [{ type: "text", text: refusal }], isError: true },
      }));
    }
    if (call.kind === "tools") {
      // Real connected-service slugs, so an underscored service (bland_ai) is not captured by a plain-prefix grant (bland).
      serviceSlugs = await composio.connectedServiceSlugs(...teamConnections.via(actor.access));
      requireActiveInternalCapability();
      currentSender = store.bot(internalCapability.botId);
      if (!currentSender || currentSender.composio === false || !composio.configured(cfg)) return json(res, 403, { error: "connected apps are no longer enabled for this bot" });
      const verdict = evaluateConnectorTools(call.names, currentSender.connectorTools, serviceSlugs);
      if (!verdict.allowed) {
        for (const denial of verdict.denials) {
          appendDecision(DATA_DIR, {
            threadId: internalCapability.threadId,
            botId: currentSender.id,
            botName: currentSender.name,
            tool: denial.tool,
            summary: denial.service === null
              ? "tool name does not name a service"
              : denial.onGrantedService
                ? "tool is not in this service's grant"
                : "service is not granted",
            decision: "auto-denied",
            source: "connector-scope",
            rule: denial.service ? "connectorTools." + denial.service : "connectorTools",
          });
        }
        const refusal = connectorRefusalText(verdict.denials);
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return void res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: (body as { id?: unknown }).id ?? null,
          result: { content: [{ type: "text", text: refusal }], isError: true },
        }));
      }
      appendDecision(DATA_DIR, {
        threadId: internalCapability.threadId,
        botId: currentSender.id,
        botName: currentSender.name,
        tool: call.names[0],
        summary: ("allowed " + call.names.join(", ")).slice(0, 240),
        decision: "auto-approved",
        source: "connector-scope",
        rule: verdict.rule,
      });
    }
    const rpc = body && typeof body === "object" && !Array.isArray(body)
      ? (body as { id?: unknown; method?: unknown; params?: unknown })
      : null;
    const rpcParams = rpc?.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
      ? (rpc.params as { name?: unknown; arguments?: unknown })
      : null;
    const outboundCalls = rpc?.method === "tools/call" && typeof rpcParams?.name === "string"
      ? outboundCallsIn(rpcParams.name, rpcParams.arguments)
      : [];
    const outboundTool = outboundCalls.length ? outboundCalls[0].slug : null;
    const refuseOutbound = (text: string) => {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc?.id ?? null, result: { content: [{ type: "text", text }], isError: true } }));
    };
    // An app this bot may not touch is refused outright, never turned into a question for the person.
    const connectorCalls = rpc?.method === "tools/call" && typeof rpcParams?.name === "string"
      ? connectorCallsIn(rpcParams.name, rpcParams.arguments)
      : [];
    if (proactive.fence.refusesConnectorCall(currentSender, internalCapability.threadId, body)) return refuseOutbound(READ_AND_DRAFT_REFUSAL);
    const scopeRefusal = managedPolicy.appsCallRefusal(connectorCalls, serviceSlugs) ?? await teamConnections.callRefusal(internalCapability, connectorCalls); if (scopeRefusal) return refuseOutbound(scopeRefusal);
    // A room turn can run at a Chief's delegated level, which only the room handoff carries.
    const sendsFreely = () => roomTurnLevels.forRequest(internalCapability.threadId, internalCapability.botId,
      () => sourceApprovalMode(internalCapability.botId, internalCapability.threadId)) === "full"; const sandbox = appSandboxRule(body, sendsFreely);
    const access = connectorAccessDecision(currentSender.connectorScopes, connectorCalls, serviceSlugs); if (linkLimits.held(internalCapability.threadId) && linkAppWriteRefused(connectorCalls, serviceSlugs)) return refuseOutbound(LINK_APP_WRITE_REFUSAL);
    if (!access.ok) {
      const described = describeTool(access.slug);
      const appName = described.app ?? access.toolkit;
      appendDecision(DATA_DIR, {
        threadId: internalCapability.threadId, botId: currentSender.id, botName: currentSender.name,
        tool: access.slug, decision: "auto-denied", source: "connector-scope", rule: `scope:${access.toolkit}:${access.reason}`,
      });
      return refuseOutbound(sandbox.direct ? sandbox.refusal : connectorScopeRefusalText(call, access.reason, currentSender.name, appName, described.label, access.allowed));
    }
    const opaque = connectorCalls.some(call => call.slug === "COMPOSIO_PROXY_EXECUTE");
    if (opaque && currentSender.connectorTools !== undefined && !sandbox.open(currentSender)) return refuseOutbound(sandbox.refusal);
    // Files the call names on this computer are read now and listed on its card; they go to Composio's storage (Composio runs the tool, never reading this disk) only after the last check below.
    const files = await prepareConnectorFiles(body, connectorFileDeps({ scope: connectorFileScope({ roots: messageFileRootsForThread(currentSender.id, internalCapability.threadId), attachmentStore: ATTACHMENTS_DIR, messages: store.messagesFor(internalCapability.threadId), appData: [DATA_DIR, process.env.OMB_USER_DATA], vm: localVmThreadTargets.get(internalCapability.threadId), guestRoot: VM_WORKSPACE_GUEST }), via: teamConnections.via(actor.access), serviceSlugs, appFor: (tool) => describeTool(tool).app })); if ("refusal" in files) return refuseOutbound(files.refusal);
    const fullAccess = outboundTool !== null && sendsFreely();
    const held: OutboundHoldAnswer = outboundTool
      ? await outboundHold.hold({
        bot: currentSender, threadId: internalCapability.threadId, tool: outboundTool, calls: files.cardCalls(outboundCalls), opaque, fullAccess,
        active: () => internalCapabilityIsActive(internalCapability),
      })
      : { ok: true, approved: false };
    if (!held.ok) return refuseOutbound(held.text);
    const outboundApproved = held.approved;
    if (outboundApproved) requireActiveInternalCapability();
    let dispatchRefusal: string | undefined;
    const refuseDispatch: (text: string) => never = (text) => {
      dispatchRefusal = text;
      throw new Error(text);
    };
    let upstream: Awaited<ReturnType<typeof composio.relayMcp>>;
    try { upstream = await draftGuard.run(draftIdsIn(connectorCalls), async () => { const answer = await composio.relayMcp(
      teamConnections.via(actor.access)[0],
      body,
      Array.isArray(req.headers["mcp-session-id"])
        ? req.headers["mcp-session-id"][0]
        : req.headers["mcp-session-id"],
      async () => {
        requireActiveInternalCapability();
        const fresh = store.bot(internalCapability.botId);
        if (!fresh || fresh.composio === false || !composio.configured(cfg) || managedPolicy.appsCallRefusal(connectorCalls, serviceSlugs)) refuseDispatch("Connected apps were disabled while this call waited.");
        const freshAccess = connectorAccessDecision(fresh.connectorScopes, connectorCalls, serviceSlugs);
        if (!freshAccess.ok || (opaque && fresh.connectorTools !== undefined && !sandbox.open(fresh)) ||
            (call.kind === "tools" && !evaluateConnectorTools(call.names, fresh.connectorTools, serviceSlugs).allowed) ||
            (call.kind === "unrecognized" && fresh.connectorTools !== undefined)) {
          refuseDispatch("This bot's connected-app permissions changed. The call was not run.");
        }
        const reservedDrafts = internalCapability.gmailDrafts ??= new Set();
        const nextDrafts = new Set(reservedDrafts);
        const draftReservation = reserveGmailDrafts(connectorCalls, nextDrafts);
        if (draftReservation) refuseDispatch(draftReservation);
        if (outboundTool) {
          try {
            outboundHold.beforeDispatch({
              bot: fresh, threadId: internalCapability.threadId, tool: outboundTool, opaque,
              fullAccess: fullAccess && sendsFreely(), approved: outboundApproved,
            });
          } catch (error) {
            refuseDispatch(error instanceof Error ? error.message : String(error));
          }
        }
        const sent = files.upload ? await files.upload().catch((error: unknown) => refuseDispatch(error instanceof Error ? error.message : String(error))) : undefined; requireActiveInternalCapability(); for (const key of nextDrafts) reservedDrafts.add(key); return sent as typeof body | undefined;
      }, undefined, teamConnections.via(actor.access)[1],
    ); if (answer.status === 200 && connectorCalls.length) showDraftAnswer(store, internalCapability.threadId, internalCapability.botId, connectorCalls, answer.bytes, rpc?.id, conversationLanguage(internalCapability.threadId)); return answer; }); } catch (error) {
      if (dispatchRefusal) return refuseOutbound(dispatchRefusal);
      throw error;
    }
    const headers: Record<string, string> = {
      "content-type": upstream.contentType,
      "cache-control": "no-store",
    };
    if (upstream.transportSessionId) headers["mcp-session-id"] = upstream.transportSessionId; if (connectorCalls.length) connectionHealth.appCall({ ...(internalCapability.connectorsFor ? { person: internalCapability.connectorsFor } : {}), slugs: connectorCalls.map((one) => one.slug), status: upstream.status, bytes: upstream.bytes, contentType: upstream.contentType });
    res.writeHead(upstream.status, headers);
    return void res.end(Buffer.from(await withAccountHint(withMissingFileHint(withScopeHint(proactive.fence.confines(internalCapability.threadId) ? recordsAnswer(upstream.bytes, upstream.contentType) : upstream.bytes, upstream.contentType, connectorCalls.map((call) => call.slug)), upstream.contentType, connectorCalls.map((call) => call.slug)), upstream.contentType, connectorCalls.map((call) => call.slug), () => composio.connectedServices(...teamConnections.via(actor.access)).then(accountsByApp))));
  }
  if (path === "/api/internal/computer-control") {
    const botId = url.searchParams.get("botId") ?? "";
    const bot = store.bot(botId);
    if (!bot) return json(res, 404, { error: "no such bot" });
    if (method === "GET") { savedSteps.gateChecked(internalCapability);
      const abort = new AbortController();
      res.once("close", () => { if (!res.writableEnded) abort.abort(); });
      return json(res, 200, await computerCallGate(internalCapability, abort.signal, yourComputerCallFrom(url.searchParams)));
    }
    return json(res, 405, { error: "method not allowed" });
  }
  if (method === "POST" && path === "/api/internal/connectors/request") {
    const answer = await connectorCardRequests.request(internalCapability, await readInternalBody(), requireActiveInternalCapability);
    return json(res, answer.status, answer.body);
  }
};
