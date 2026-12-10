import type { InternalStage } from "./request.ts";
import type { WebhookRequestService } from "../../webhook-requests.ts";
import { DATA_DIR } from "../../config.ts";
import { appendDecision } from "../../decision-log.ts";
import { OUTSIDE_STAYS_HERE } from "../../host/outside-lineage.ts";
import { parseTriggerRequest, triggerTarget } from "../../trigger-tools.ts";
import { addressFor } from "../../webhook-address.ts";
import { WebhookRequestError } from "../../webhook-requests.ts";
import { dispatchRoutes } from "../table.ts";
import { z } from "zod";

export const requestsStage: InternalStage = async (request) => {
  const { req, res, url, path, method, auth, json, readBody, readInternalBody, internalCapability, internalSender, routines } = request;
  const { connectorThread, cloudGuestDriven, outsideDrivenThread, internalCapabilityIsActive, appTriggers, skillBurgerRuns, store, proposalPersistence, webhookRequests, webhooks, webhookIngressStatus, outsideWorkStaysHere, outsideLineage, cloudRoutineIsOwners, activeRoutineRunForThread, cloudRoutineRunIsOwners, cloudRoutineAuthors, CLOUD_OWNER_KEY, routineRequests, cloudOwnerApplied, CLOUD_OUTSIDE_KEY, CLOUD_NOBODY_KEY, profileRequests, modelRequests, CLOUD_HOME, cloudOwnerOnlyThread } = request.deps;

  const triggerContext = { from: internalSender, threadId: internalCapability.threadId, ownsThread: (botId: string, threadId: string) => Boolean(connectorThread(botId, threadId)), guestDriven: cloudGuestDriven(internalCapability.threadId), outsideDriven: () => outsideDrivenThread(internalCapability.threadId), canCommit: () => internalCapabilityIsActive(internalCapability), routineShown: () => true };
  if (await dispatchRoutes([appTriggers.internalRoutes(triggerContext), skillBurgerRuns.routesFor(internalCapability, req.headers.authorization)], { req, res, url, path, method, auth, json, readBody })) return;
  if (method === "POST" && path === "/api/internal/trigger-requests") {
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    const owner = connectorThread(from.id, fromThreadId);
    if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
    const request = parseTriggerRequest(await readInternalBody(), (id) => routines!.listRoutines().some((routine) => routine.id === id) ? "schedule" : appTriggers.isApp(id) ? "app" : "webhook");
    if (!request.ok) return json(res, 400, { error: request.error });
            const target = triggerTarget(from, request.forBotId, (id) => store.bot(id));
    if ("error" in target) return json(res, target.status, { error: target.error });
    const forBot = target.forBot;
    const persistence = proposalPersistence(from.id, fromThreadId, false);
    if (!persistence.ok) {
      return json(res, persistence.status, { error: persistence.error });
    }
    const sender = owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined;
    if (request.kind === "app") return appTriggers.submit(res, json, { ...triggerContext, operation: request.operation, forBot, sender });
    if (request.kind === "webhook") {
      // Its calls start the owner's bot: a turn the Cloud's owner did not drive cannot add or change one.
      if (cloudGuestDriven(fromThreadId)) return json(res, 403, { error: "Only the Cloud's owner can set up or change webhook triggers. Tell the person to ask from their own conversation." });
      let applied: ReturnType<WebhookRequestService["submit"]>;
      try {
        applied = webhookRequests.submit({ botId: from.id, threadId: fromThreadId, operation: { ...request.operation, forBot }, from: sender, canCommit: () => internalCapabilityIsActive(internalCapability) });
      } catch (error) {
        return json(res, error instanceof WebhookRequestError ? error.status : (error as { status?: number }).status ?? 400, { error: error instanceof Error ? error.message : String(error) });
      }
      appendDecision(DATA_DIR, { threadId: fromThreadId, requestId: applied.requestId, botId: from.id, botName: from.name,
        tool: applied.action === "create" ? "create_trigger" : "manage_trigger", summary: applied.summary, decision: "auto-approved", source: "routine" });
      const hookOwner = store.bot(forBot?.botId ?? from.id);
      return json(res, 201, { ...applied, ...(applied.action === "create" && hookOwner ? addressFor({ from, owner: hookOwner, guestDriven: false, outsideDriven: outsideDrivenThread(fromThreadId) }, webhooks, applied.resultId, webhookIngressStatus().baseUrl) : {}) });
    }
    const proposedInput = { ...request.proposal, forBot };
    if (proposedInput.action !== "create" && (proposedInput.action === "update" ? outsideWorkStaysHere(fromThreadId) : cloudGuestDriven(fromThreadId)) && !outsideLineage.routineRunsConfined(String(proposedInput.routineId))) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
    const wasOwners = proposedInput.action !== "create" && typeof proposedInput.routineId === "string" ? cloudRoutineIsOwners(proposedInput.routineId) : false;
    const run = activeRoutineRunForThread(fromThreadId), othersWait = run?.eventSource === "wait" && run.waitSetBy !== "owner"; // a wait's follow-up is the owner's only when the turn that set the wait was
    const outside = Boolean(CLOUD_HOME) && (outsideDrivenThread(fromThreadId) || outsideWorkStaysHere(fromThreadId));
    const ownersTurn = !outside && !othersWait && (cloudOwnerOnlyThread(fromThreadId) || cloudRoutineRunIsOwners(run, from.id, fromThreadId));
    const ownersLevel = !outside && !othersWait && CLOUD_HOME && !cloudGuestDriven(fromThreadId) && (proposedInput.action === "create" ||
      cloudRoutineAuthors?.writer(String(proposedInput.routineId)) === CLOUD_OWNER_KEY) && run?.threadId === fromThreadId;
    const proposed = await routineRequests.submit({
      botId: from.id,
      threadId: fromThreadId,
      proposal: proposedInput,
      from: sender,
      canCommit: () => internalCapabilityIsActive(internalCapability),
    });
    const proposedCard = store.messagesFor(fromThreadId).find((message) => message.id === proposed.messageId)?.card;
      // Applied at once: in the owner's proven conversation the routine is theirs; elsewhere it runs at that conversation's level (ownersLevel: only the owner spoke, whatever bots posted).
    const applied = CLOUD_HOME && proposed.state === "applied" && "result" in proposed ? proposed.result : undefined;
    if (applied?.resultId && ownersTurn) cloudOwnerApplied(applied.action, applied.resultId, wasOwners);
    else if (applied?.resultId && (applied.action === "create" || applied.action === "update")) {
      cloudRoutineAuthors?.forget(applied.resultId);
      cloudRoutineAuthors?.wrote(applied.resultId, outside ? CLOUD_OUTSIDE_KEY : ownersLevel ? CLOUD_OWNER_KEY! : CLOUD_NOBODY_KEY);
    }
    if (applied && wasOwners && proposedCard?.autoApplied && proposedCard.routineRequest?.undo) {
      store.patchMessage(fromThreadId, proposed.messageId, { card: { ...proposedCard,
        routineRequest: { ...proposedCard.routineRequest, undo: { ...proposedCard.routineRequest.undo, ownersBefore: true } } } });
    }
    appendDecision(DATA_DIR, {
      threadId: fromThreadId,
      requestId: proposed.requestId,
      botId: from.id,
      botName: from.name,
      tool: proposedCard?.tool,
        // Audit what the human was shown, not the shorter tool response the model got.
      summary: proposedCard?.subtitle ?? proposed.summary,
      decision: "auto-approved",
      source: proposed.appliedBy ?? "routine",
    });
    return json(res, 201, proposed);
  }

  if (method === "POST" && path === "/api/internal/profile-requests") {
    const parsed = z.object({
      fromBotId: z.string().min(1).max(128),
      fromThreadId: z.string().min(1).max(128),
      forBotId: z.string().max(128).optional(),
      changes: z.unknown(),
      reason: z.unknown(),
    }).strict().safeParse(await readInternalBody());
    if (!parsed.success) return json(res, 400, { error: "invalid profile proposal" });
    const body = parsed.data;
    const from = store.bot(body.fromBotId);
    if (!from) return json(res, 403, { error: "unknown sender" });
    const owner = connectorThread(from.id, body.fromThreadId);
    if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
    const targetBotId = body.forBotId?.trim() || from.id;
    const proposed = profileRequests.submit({
      botId: from.id,
      threadId: body.fromThreadId,
      targetBotId,
      changes: body.changes,
      reason: body.reason,
      from: owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined,
    });
    appendDecision(DATA_DIR, {
      threadId: body.fromThreadId, requestId: proposed.requestId, botId: from.id, botName: from.name,
      tool: "update_profile", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
      source: proposed.state === "applied" ? proposed.appliedBy ?? "full-access" : "profile",
    });
    return json(res, 201, proposed);
  }
  if (method === "POST" && path === "/api/internal/model-requests") {
    const parsed = z.object({
      fromBotId: z.string().min(1).max(128),
      fromThreadId: z.string().min(1).max(128),
      forBotId: z.string().max(128).optional(),
      modelSelection: z.unknown(),
      reason: z.unknown(),
    }).strict().safeParse(await readInternalBody());
    if (!parsed.success) return json(res, 400, { error: "invalid model proposal" });
    const body = parsed.data;
    const from = store.bot(body.fromBotId);
    if (!from) return json(res, 403, { error: "unknown sender" });
    const owner = connectorThread(from.id, body.fromThreadId);
    if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
    const proposed = modelRequests.submit({
      botId: from.id,
      threadId: body.fromThreadId,
      targetBotId: body.forBotId?.trim() || from.id,
      selection: body.modelSelection,
      reason: body.reason,
      from: owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined,
    });
    appendDecision(DATA_DIR, {
      threadId: body.fromThreadId, requestId: proposed.requestId, botId: from.id, botName: from.name,
      tool: "update_model", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
      source: proposed.state === "applied" ? proposed.appliedBy ?? "full-access" : "model",
    });
    return json(res, 201, proposed);
  }
};
