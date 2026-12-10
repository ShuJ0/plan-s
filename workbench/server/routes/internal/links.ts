import type { InternalStage } from "./request.ts";
import type { CoordinateBotsCall, HandoffOptions, HandoffView, Coordinator } from "../../coordinator.ts";
import type { PeerDeliveryReceipt } from "../../peer-delivery.ts";
import type { RoomPostAttempt } from "../../room-post-budget.ts";
import type { BotRecord, TaskRecord, GroupRecord, Message } from "../../store.ts";
import { levelWithin } from "../../../shared/approval-mode.ts";
import { assignmentReadRefusal } from "../../assignment-read.ts";
import { inMyFolderCwd } from "../../bot-cwd.ts";
import { linkHandOnRefusal } from "../../bot-link/far-side.ts";
import { fitsOnOneLine } from "../../bot-profile.ts";
import { maxConcurrentBotThreads, botThreadsHost } from "../../bot-thread-limits.ts";
import { chiefLevel } from "../../chief-level.ts";
import { DATA_DIR } from "../../config.ts";
import { sameTurnReturns } from "../../coordinator.ts";
import { withPerson } from "../../host/acting-person.ts";
import { retriedMessage } from "../../host/chief-notices.ts";
import { reopenHandedThread, keepHandedThread } from "../../host/finished-work.ts";
import { writeHandedLine, postHandedLine } from "../../host/handed-line.ts";
import { handoffFilesSchema } from "../../host/handoff-files.ts";
import { outsideRoomNote, sentRow } from "../../host/handoff-sent.ts";
import { lookedAfterBy } from "../../host/looked-after.ts";
import { OUTSIDE_STAYS_HERE } from "../../host/outside-lineage.ts";
import { selfThreadRefusal } from "../../host/self-threads.ts";
import { coordinateResultMessage } from "../../host/teammate-prompts.ts";
import { leaveThreadPost, postToThread, threadWaitsOn } from "../../host/thread-posts.ts";
import { personDriven } from "../../host/unattended-turns.ts";
import { workThreadFor, besideBusy } from "../../host/work-thread.ts";
import { peerDeliveryReceipt, refusalsOnlyInstructions } from "../../peer-delivery.ts";
import { resolveTeammate, canManage, canReach } from "../../peer-roster.ts";
import { OWN_SERVER_LENDER } from "../../person-key.ts";
import { redactSecretsInText } from "../../redact.ts";
import { decideRoomPost, emptyRoomPostBudget } from "../../room-post-budget.ts";
import { roomPostRefusal } from "../../same-name-mentions.ts";
import { serverLine } from "../../server-lines.ts";
import { personAsks as personAskAt } from "../../thread-presence.ts";
import { coordinateMessageMax, coordinateTooLong, reportBackTooLong } from "../../too-long.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export const linksStage: InternalStage = async (request) => {
  const { res, url, path, method, json, internalCapability, internalSender, readInternalBody, requireActiveInternalCapability, delegatedThisTurn } = request;
  const { CLOUD_HOME, CLOUD_TEAM, EXTERNAL_RUNTIME_GENERATION, MAX_ROOM_POSTS_PER_TURN, MAX_THREADS_OPENED_PER_TURN, ROOM_POST_MAX_CHARS, actingPeople, activeGroupTurnForBot, activeRoutineRunForThread, approvalModeForTurn, asksActingPerson, attachmentVmForTurn, automationReports, botAtThreadCapacity, botLink, cfg, checkedModelSelection, cloudGuestDriven, cloudPlanTier, connectorThread, coordinator, delegatedLevel, directChatOf, directRequestOwners, handedInUnproven, handedLines, handoffFiles, handoffOpener, handoffStatus, handsOnLending, isUnattended, lastHumanRoomMessageAt, lendingMemory, linkLimits, liveTurnByThread, openerFrom, outsideLineage, outsideWorkStaysHere, ownThreads, personalReach, placesElsewhere, questionRouting, queuedStatus, refusedHandoffs, remoteHandoff, retryThread, roomHandoffProblem, roomHandoffTarget, roomJobs, roomPostBudgets, roomPostEligibility, saveTurnFile, sharedComputerPrincipal, startOrQueueOpenedThread, store, teamConnections, teamHost, teammatePrompts, threadBusy, threadLanguage, threadReadableFrom, threadStarters, titleHandedThread, turnAttachmentKey, turnAttachmentsByTurn, turnOrigin, usageTrace } = request.deps;

  const EXTERNAL = internalCapability.generation === EXTERNAL_RUNTIME_GENERATION;
  const linkSourceProblem = (botId: string, threadId: string) => { const source = store.groupByThread(threadId); return source && (source.dm || !source.memberIds.includes(botId)) ? "Coordination needs a room you are a member of, or your own conversation." : roomHandoffProblem({ groupId: source?.id, threadId, botId }); }; const coordinateHere = async (call: CoordinateBotsCall): Promise<{ status: number; body: Record<string, unknown> }> => {
    const refuse = (status: number, error: string, more: Record<string, unknown> = {}) => ({ status, body: { error, ...more } });
    const source = store.groupByThread(internalCapability.threadId);
    if (source && (source.dm || !source.memberIds.includes(internalSender.id))) {
      return refuse(403, "Coordination needs a room you are a member of, or your own conversation.");
    }
    const address = { groupId: source?.id, threadId: internalCapability.threadId, botId: internalSender.id };
    const problem = roomHandoffProblem(address);
    if (problem) return refuse(403, problem);
    if (call.consult && call.reply === "none") return refuse(400, "consult asks a question whose answer comes back to you; leave reply out");
    const groupId = call.groupId ?? source?.id;
    const destination = groupId ? store.group(groupId) : undefined;
    if (groupId && !destination) return refuse(404, "No such room; use list_room_targets.");
    if (destination && destination.id !== source?.id && !outsideLineage.mayReach(address.threadId, destination.threadId)) return refuse(403, OUTSIDE_STAYS_HERE);
    const botIds: string[] = [], alsoNamed: string[] = [];
    for (const raw of call.botIds) {
      const resolved = resolveTeammate(store.bots, internalSender, raw, (name) => botLink.explain(name, placesElsewhere), (bot) => (CLOUD_TEAM ? lookedAfterBy(bot, teamHost.personName) : null), { reaches: (bot) => personalReach.listed(internalSender, bot, address.threadId), hides: (bot) => personalReach.hides(internalSender, bot), refusal: (bot) => personalReach.refusal(internalSender, bot, address.threadId) });
      if ("error" in resolved) return refuse(403, resolved.error);
      botIds.push(resolved.id); if (resolved.byName) alsoNamed.push(placesElsewhere.alsoNamed(store.bot(resolved.id)?.name ?? ""));
    }
    if (new Set(botIds).size !== botIds.length) return refuse(400, "bot_ids name the same teammate twice — send each teammate once");
    const addressedRoom = destination && { id: destination.id, name: destination.name, here: destination.id === source?.id };
    const roomThreadId = destination && (addressedRoom?.here ? address.threadId : destination.threadId);
    const targets = botIds.map(botId => roomHandoffTarget({ groupId: destination?.id, threadId: roomThreadId ?? store.bot(botId)?.threadId ?? "", botId }, address));
    const direct = targets.some(target => !target.groupId), fresh = direct && call.thread === "new";
    if (fresh && !EXTERNAL && internalCapability.openedThreads >= MAX_THREADS_OPENED_PER_TURN) {
      return refuse(429, `You have already opened ${MAX_THREADS_OPENED_PER_TURN} threads this turn, which is the limit. Do not retry — finish your turn and tell the person which threads you still wanted to open, so they can open them or ask you again.`);
    }
    const steersOwn = !destination && botIds.length === 1 && botIds[0] === internalSender.id && ownThreads.steersOwn(call.thread, internalSender.id, address.threadId), { post } = call, postsOwn = Boolean(post) && botIds[0] === internalSender.id, toSelf = Boolean(call.ownThread) || steersOwn || postsOwn || ownThreads.answersOwn(call.answers, internalSender.id); if (linkLimits.held(internalCapability.threadId)) { const why = linkHandOnRefusal({ ...(call.answers ? { answers: call.answers } : {}), ...(post ? { post } : {}) }, linkLimits.farSide); if (why) return refuse(403, why); }
    for (const target of targets) {
        // Echo only the id the caller sent, never a bot's name.
      const addressed = store.bot(target.botId);
      const eligibility =
        target.botId === internalSender.id && !toSelf ? "Choose a teammate, not yourself"
        : !addressed ? `No bot with id "${target.botId}" — call list_bots and copy the exact id from the result`
        : addressed.hidden ? `The bot with id "${target.botId}" is no longer available — call list_bots for the ones you can reach`
        : roomHandoffProblem(target, address) ?? personalReach.handOnProblem(internalSender, addressed, address.threadId, internalCapability.generation);
      if (eligibility) return refuse(403, eligibility);
    }
    const requestBatchKey = destination ? randomUUID() : undefined, fanOut = targets.length > 1 ? randomUUID() : undefined, handOnFor = CLOUD_TEAM ? teamConnections.handOnFor(internalCapability.threadId, internalCapability.generation) : null;
    const generation = EXTERNAL ? randomUUID() : internalCapability.generation;
    if (EXTERNAL) {
      const opener = handoffOpener(internalCapability, address.threadId);
      const running = store.projectBotForTask(internalSender.id, address.threadId) ?? internalSender;
      coordinator.beginTurn({ id: generation, address, brief: call.message, level: approvalModeForTurn(running, true, address.threadId), ...(opener ? { opener } : {}) });
    }
    const mode: NonNullable<HandoffOptions["mode"]> = call.consult ? "consult" : call.reply === "none" ? "notify" : "work";
    const reply: NonNullable<HandoffOptions["reply"]> = call.reply === "none" ? "none" : EXTERNAL ? "poll" : "resume";
    const returns = reply === "none" ? "nothing comes back from it" : reply === "poll" ? "read its result with assignment_status" : "its result will resume you";
    const inRoom = targets.filter(target => target.groupId).length, lanes = inRoom > 0 && Boolean(addressedRoom?.here) && roomJobs.useLanes(destination!, roomThreadId!, inRoom, mode);
    const receipts: PeerDeliveryReceipt[] = [];
    const refused: string[] = [];
    const answeredForPerson = new Set<PeerDeliveryReceipt>();
    for (const target of targets) {
      let createdThread: string | undefined;
      const room = target.groupId ? destination : undefined;
      try {
        requireActiveInternalCapability();
        const recipient = store.bot(target.botId);
        if (!recipient) throw new Error("The recipient no longer exists");
        // Work a person's request hands on opens in the receiving bot's chat with them when it may use their own apps.
        const bridged = personalReach.bridgeOnly(internalSender, recipient), folder = inMyFolderCwd(call.inMyFolder, { outsideRoom: !room, bridged }, store.taskByThread(internalSender.id, address.threadId)?.cwd, DATA_DIR), opener = personalReach.opener(internalSender, recipient, (room ? null : handOnFor) ?? openerFrom(address.threadId)); if (!room) personalReach.checkHandOn(internalSender, recipient, address.threadId, opener, call.answers ? { threadId: coordinator.node(call.answers)?.threadId } : undefined);
        // A Chief answers, for the person, the question a teammate it manages waits on in a thread the Chief did not open.
        if (CLOUD_HOME && !bridged && mode === "work") await lendingMemory?.prime(internalCapability.botId); let lends = !bridged && mode === "work" && (CLOUD_HOME ? handsOnLending(internalCapability) : !store.groupByThread(internalCapability.threadId) && sharedComputerPrincipal(internalCapability) === OWN_SERVER_LENDER); const forPerson = EXTERNAL || room || fresh || post || call.answers || linkLimits.held(internalCapability.threadId) || mode !== "work" || call.thread === "standing" || !teammatePrompts.actsForPerson(internalSender, internalCapability.threadId) || !canManage(internalSender, recipient) || !threadReadableFrom(internalCapability.threadId)(call.thread) || !asksActingPerson(internalCapability.threadId, store.groupByThread(internalCapability.threadId) ? internalCapability.generation : undefined)(call.thread, recipient.id) ? undefined : await questionRouting.answerForPerson({ lends, sender: internalSender, senderThreadId: address.threadId, target: recipient, threadId: call.thread, message: call.message });
        if (forPerson) { if (forPerson.outcome === "failed") refused.push(forPerson.detail); else answeredForPerson.add(forPerson); receipts.push(forPerson); continue; }
        const startedHere = (task: TaskRecord) => !CLOUD_TEAM || threadStarters.get(task.threadId) === opener, reachable = (task: TaskRecord) => outsideLineage.mayReach(address.threadId, task.threadId), standing = room || fresh ? undefined : workThreadFor(store, { botId: target.botId, botName: recipient.name, fromBotId: internalSender.id, fromThreadId: address.threadId, thread: call.thread, notice: mode === "notify", any: Boolean(post),
          answering: coordinator.answersTo(internalCapability.roomHandoffId ?? generation), also: startedHere, reach: reachable });
        const continued = standing && !post && !call.answers && !call.rework && call.thread === "standing" ? besideBusy(store, standing, { botId: target.botId, fromBotId: internalSender.id, fromThreadId: address.threadId, fits: (task) => startedHere(task) && reachable(task), busy: (threadId) => threadBusy(target.botId, threadId), idle: (threadId) => !threadBusy(target.botId, threadId) && !coordinator.active().some((node) => node.botId === target.botId && node.threadId === threadId), full: botAtThreadCapacity(target.botId, undefined, true) || Boolean(activeGroupTurnForBot(target.botId)), keeps: (threadId) => [...internalCapability.delegatedThisTurn ?? []].some((id) => coordinator.node(id)?.threadId === threadId) || coordinator.outstandingDirect(address.threadId).some((node) => node.botId === target.botId && node.threadId === threadId) }) : standing; const relayed = EXTERNAL || post || (!call.answers && (room || fresh || mode === "consult")) ? undefined : await questionRouting.relay({ lends, sender: internalSender, senderThreadId: address.threadId,
          senderNode: coordinator.node(internalCapability.roomHandoffId ?? generation), target: recipient, message: call.message, ...(call.answers ? { answers: call.answers } : {}), ...(standing ? { threadId: (continued ?? standing).threadId, ...(steersOwn ? { selected: true } : {}) } : {}),
          ...(internalCapability.delegatedThisTurn ? { sentThisTurn: internalCapability.delegatedThisTurn } : {}) });
        if (relayed) { if (relayed.outcome === "failed") refused.push(relayed.detail); receipts.push(relayed); continue; } if (post && !post.wake && standing) { receipts.push(leaveThreadPost(store, { from: internalSender, fromThreadId: address.threadId, deliveryId: post.deliveryId, text: call.message, to: recipient, task: standing, label: serverLine(threadLanguage(standing.threadId), "server.threads.posted", { bot: internalSender.name }) })); continue; } // no turn starts: its next run reads it
        const lane = room && lanes ? roomJobs.openLane(room, target.threadId, target.botId, internalSender, call.message) : undefined;
        const via = lane ? "lane" : room ? "room" : "direct";
        if (lane?.created) createdThread = lane.threadId;
        if (lane) delegatedLevel.apply(internalSender, internalCapability.threadId, internalCapability.roomHandoffId ?? generation, recipient, lane.threadId);
        if (!room) {
          const opened = { botId: internalSender.id, name: internalSender.name, threadId: address.threadId, at: Date.now(), ...(lends ? { forOwner: true as const } : {}) }, startedFor = (created: { threadId: string }) => threadStarters.set(created.threadId, opener), level = call.ownThread ? call.ownThread.approvalMode : EXTERNAL || mode === "consult" ? undefined : ownThreads.levelFor(recipient, undefined, address);
          const task = continued ?? (fresh
            ? store.createTask(target.botId, call.title ?? (call.message.replace(/\s+/g, " ").trim().slice(0, 60) || `From ${internalSender.name}`), false, call.projectId, call.oneShot ? { ...opened, oneShot: true as const } : opened, level, call.ownThread?.modelSelection, folder.cwd, startedFor)
            : store.createTask(target.botId, `@${internalSender.name} · work`, false, undefined, { ...opened, kind: "work" }, level, undefined, folder.cwd, startedFor));
          if (!task) throw new Error("The recipient no longer exists");
          target.threadId = task.threadId;
          if (!continued) createdThread = task.threadId;
          delegatedLevel.apply(internalSender, internalCapability.threadId, internalCapability.roomHandoffId ?? generation, recipient, target.threadId, !continued); if (lends && !levelWithin(approvalModeForTurn(store.projectBotForTask(recipient.id, target.threadId) ?? recipient, true, target.threadId), approvalModeForTurn(store.projectBotForTask(internalSender.id, address.threadId) ?? internalSender, internalCapability.depth > 0, address.threadId))) { lends = false; handedInUnproven(target.threadId); }
        }
        const routed = lane ? { botId: target.botId, threadId: lane.threadId } : target;
        outsideLineage.carry(address.threadId, routed.threadId);
        const { node, duplicate } = coordinator.enqueue(address, generation, internalCapability.roomHandoffId, routed, call.message, {
          mode, reply, thread: lane || fresh || steersOwn || postsOwn ? "new" : "standing", rework: call.rework, ...(lane ? {} : { requestBatchKey }), ...(fanOut ? { fanOut } : {}), ...(call.ownThread || steersOwn || postsOwn ? { ownThread: true } : {}),
          ...(call.doneWhen ? { doneWhen: call.doneWhen } : {}),
        });
        usageTrace.link(node.id, node.parentId, { threadId: internalCapability.threadId, turnId: liveTurnByThread.get(internalCapability.threadId) ?? "" }); if (!duplicate) { actingPeople.handOn(internalCapability, node, lends, CLOUD_HOME ? undefined : OWN_SERVER_LENDER, bridged); if (!lends && !room && !lane) handedInUnproven(routed.threadId); }
        if (!duplicate && call.files?.length) handoffFiles.sent(node.id, { botId: internalSender.id, name: internalSender.name }, call.files);
        if (!duplicate && continued) reopenHandedThread(store, target.botId, continued); if (duplicate && createdThread) store.deleteTask(target.botId, createdThread);
        else if (createdThread) {
          threadStarters.set(createdThread, opener); if (via === "direct" && !(fresh && call.title)) titleHandedThread(target.botId, createdThread, call.message, fresh ? "" : `@${internalSender.name} · `);
          if (fresh && !EXTERNAL) internalCapability.openedThreads += 1;
        }
        createdThread = undefined;
        const title = via === "room" ? undefined : store.taskByThread(node.botId, node.threadId)?.title;
        const finished: Partial<Record<HandoffView["status"], string>> = {
          completed: "it already finished and its result stands; send it with rework=true to run it again",
          failed: "it failed; send it with rework=true to retry", cancelled: "it was cancelled; send it with rework=true to retry",
        };
        const notSent = duplicate && finished[node.status] ? `not sent again: ${finished[node.status]}` : undefined;
        if (notSent) refused.push(notSent);
        receipts.push(peerDeliveryReceipt({
          botId: node.botId,
          botName: recipient.name,
          outcome: notSent ? "failed" : !duplicate || node.status === "queued" ? "queued" : "injected",
          detail: notSent ?? (duplicate
            ? `already sent: it is ${node.status === "queued" ? "queued" : "under way"} and ${returns}`
            : lane
              ? `runs in its own thread "${lane.title}", in parallel with the other room jobs; its result posts in this room and ${returns}`
              : title
                ? `${outsideRoomNote(addressedRoom, via)}sent to "${title}"; it runs after anything still running there${folder.ownFolder ? "; it works in its own folder, since in_my_folder shares yours only with bots shared with the same people" : ""}`
                : "handed to the coordinator; the teammate's turn has not started yet"),
          requestId: node.id,
          ...(via === "room" ? {} : { threadId: node.threadId }),
        }));
        if (!duplicate) {
          if (!EXTERNAL) delegatedThisTurn(node.id); if (handedLines && via === "direct" && !post && !call.answers && recipient.id !== internalSender.id) writeHandedLine(() => postHandedLine(handedLines, { botId: recipient.id, threadId: node.threadId, from: { botId: internalSender.id, name: internalSender.name }, text: call.message, ...(call.title ? { title: call.title } : {}) }), (line) => console.error(line));
          const sentRowId = post ? undefined : store.appendMessage(address.threadId, sentRow({ sender: internalSender, recipient, threadId: node.threadId, room: addressedRoom, via, language: threadLanguage(address.threadId),
            reason: call.reason, doneWhen: call.doneWhen ? redactSecretsInText(call.doneWhen) : undefined, title: store.taskByThread(recipient.id, node.threadId)?.title, ...handoffFiles.sentWith(node.id) })).id; if (sentRowId && via !== "room") handoffStatus.track(node.id, address.threadId, sentRowId);
        }
      } catch (error) {
        if (createdThread) store.deleteTask(target.botId, createdThread);
        const said = error instanceof Error ? error.message : String(error);
        refused.push(said);
          // A bot hidden since the call was admitted is not the sender's to see: keep the id, no current name.
        const current = store.bot(target.botId);
        receipts.push(peerDeliveryReceipt({ botId: target.botId, ...(current && !current.hidden ? { botName: current.name } : {}), outcome: "failed", detail: said }));
      }
    }
    const sent = refused.length < receipts.length;
    const answeredOnly = answeredForPerson.size > 0 && receipts.every((receipt) => receipt.outcome === "failed" || answeredForPerson.has(receipt));
    const lead = destination && sent ? roomJobs.describeRoomJobs(destination, roomThreadId!, receipts,
      { senderId: internalSender.id, returns, lanes, awaited: reply !== "none" }) : "";
    if (EXTERNAL) coordinator.endTurn(generation, { ok: sent, text: sent ? "" : refused.join("; ") });
    const message = coordinateResultMessage(reply, answeredOnly, receipts.map((receipt) => receipt.outcome));
    return { status: sent ? 200 : 409, body: { receipts, ...(sent ? { message: [lead, message, ...alsoNamed].filter(Boolean).join(" ") } : { error: refused.join("; "), ...(refusalsOnlyInstructions(refused, receipts) ? { instructionOnly: true } : {}) }),
      ...(EXTERNAL && sent ? { rootId: generation } : {}) } };
  }, handoffContext = { sender: internalSender, address: { groupId: store.groupByThread(internalCapability.threadId)?.id, threadId: internalCapability.threadId, botId: internalSender.id }, generation: internalCapability.generation, parentId: internalCapability.roomHandoffId, external: EXTERNAL, handed: delegatedThisTurn, problem: linkSourceProblem(internalSender.id, internalCapability.threadId) }, coordinateBots = (call: CoordinateBotsCall) => remoteHandoff.coordinate(call, handoffContext, (rest) => botLink.link.coordinate(rest, handoffContext, coordinateHere));
  if (method === "GET" && path === "/api/internal/assignment-status") {
    const id = url.searchParams.get("id")?.trim() ?? "";
    const fromThreadId = internalCapability.threadId;
    if (!connectorThread(internalSender.id, fromThreadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
    type Row = NonNullable<ReturnType<Coordinator["status"]>>["assignment"];
    const queuedWaiting = (id: string) => { const node = coordinator.node(id); return node?.status === "queued" ? { waiting: queuedStatus(node) } : {}; };
    const shape = (a: Row) => ({
      id: a.id, botId: a.assignee.botId, botName: store.bot(a.assignee.botId)?.name ?? a.assignee.botId, status: a.status,
      ...(a.outcome !== undefined ? { outcome: a.outcome } : {}), ...(a.outcomeDetail !== undefined ? { outcomeDetail: a.outcomeDetail } : {}),
      result: a.result, ...(a.question !== undefined ? { question: a.question } : {}), mode: a.mode, reply: a.reply, ...queuedWaiting(a.id),
      createdAt: a.createdAt, ...(a.startedAt !== undefined ? { startedAt: a.startedAt } : {}), ...(a.finishedAt !== undefined ? { finishedAt: a.finishedAt } : {}),
    });
    const readRefusal = (a: Row) => assignmentReadRefusal(fromThreadId, coordinator.node(a.rootId)?.threadId, { ownChat: (threadId) => directChatOf(internalSender.id, threadId), guest: cloudGuestDriven, audienceOf: teamHost.audienceOf });
    const reachable = (a: Row) => { const target = store.bot(a.assignee.botId); return !target || target.id === internalSender.id || canReach(internalSender, target) || personalReach.reaches(internalSender, target, fromThreadId) || personalReach.crossDepartment(internalSender, target); };
    if (!id) {
      const outstanding = coordinator.outstandingFor(fromThreadId).flatMap(n => { const row = coordinator.status(n.id)?.assignment; return row && reachable(row) ? [shape(row)] : []; });
      return json(res, 200, { outstanding });
    }
    if (internalCapability.delegatedThisTurn?.has(id)) {
      return json(res, 409, { error: `Assignment ${id} was handed out during this turn. Finish your response now so the teammate can work; ${sameTurnReturns(coordinator.status(id)?.assignment.reply)}. Do not check or wait for it until a later turn.`, sentThisTurn: true });
    }
    const waitMs = Math.min(Math.max(Number(url.searchParams.get("wait_ms")) || 0, 0), 240_000);
    const deadline = Date.now() + waitMs;
    const settled = new Set(["completed", "failed", "cancelled"]);
    for (;;) {
      requireActiveInternalCapability();
      const status = coordinator.status(id);
      if (!status) return json(res, 404, { error: "unknown assignment id" });
      const refused = readRefusal(status.assignment); if (refused) return json(res, 403, { error: refused });
      if (!reachable(status.assignment)) return json(res, 403, { error: "Result withheld: team access changed while the teammate was working" });
      if (settled.has(status.assignment.status) || Date.now() >= deadline) {
        const sentHere = coordinator.node(status.assignment.rootId)?.threadId === fromThreadId; // only the sending conversation takes its results
        if (EXTERNAL && !status.assignment.parentId && sentHere) {
          const lanes = new Map<string, { botId?: string; threadId?: string; runId?: string }>();
          for (const item of status.inbox) {
            if (item.deliveredAt !== undefined) continue;
            lanes.set(`${item.ownerBotId}\u0000${item.ownerThreadId}\u0000${item.ownerRunId}`, {
              ...(item.ownerBotId !== undefined ? { botId: item.ownerBotId } : {}),
              ...(item.ownerThreadId !== undefined ? { threadId: item.ownerThreadId } : {}),
              ...(item.ownerRunId !== undefined ? { runId: item.ownerRunId } : {}),
            });
          }
          for (const lane of lanes.values()) coordinator.poll(lane);
        }
        const current = coordinator.status(id) ?? status;
        return json(res, 200, { assignment: shape(current.assignment), children: current.children.map(shape), inbox: current.inbox, ...(sentHere ? {} : { sentElsewhere: true }) });
      }
      await new Promise((wake) => setTimeout(wake, 500));
    }
  }
  if (method === "POST" && path === "/api/internal/coordinate-bots") {
    const parsed = z.object({
      groupId: z.string().min(1).max(128).optional(),
      botIds: z.array(z.string().min(1).max(128)).min(1).max(4).refine(ids => new Set(ids).size === ids.length),
      message: z.string().trim().min(1).max(coordinateMessageMax),
      reason: z.string().trim().max(200).optional(),
      rework: z.boolean().default(false),
      thread: z.string().trim().min(1).max(128).default("standing"), title: z.string().trim().max(80).refine(fitsOnOneLine).optional(),
      reply: z.enum(["resume", "none"]).default("resume"),
      consult: z.boolean().default(false),
      inMyFolder: z.boolean().optional(),
      done_when: z.string().trim().max(1000).optional(), answers: z.string().trim().min(1).max(128).optional(), files: handoffFilesSchema,
    }).safeParse(await readInternalBody());
    if (!parsed.success) return json(res, 400, { error: coordinateTooLong(parsed.error.issues) ?? `Provide 1-4 distinct botIds and a message of 1-${coordinateMessageMax} characters; thread is standing, new or the id of a thread you opened on that teammate, title one line of at most 80 characters, reply is resume or none, consult is a boolean, done_when at most 1000 characters, files at most 5 paths.` });
    const { groupId, botIds, message, reason, rework, thread, title, reply, consult, inMyFolder, done_when: doneWhen, answers, files: paths } = parsed.data;
    const callRun = activeRoutineRunForThread(internalCapability.threadId) ?? undefined, result = await handoffFiles.coordinate({ paths, answers, senderId: internalSender.id, recipients: botIds.length, saveOne: async (path) => saveTurnFile(internalCapability, internalSender.id, await attachmentVmForTurn(internalCapability), path, undefined, true),
      send: (files) => coordinateBots({ groupId, botIds, message, reason: reason || undefined, rework, thread, title: title || undefined, reply, consult, inMyFolder, doneWhen: doneWhen || undefined, ...(answers ? { answers } : {}), ...(files ? { files } : {}), ...(thread === "new" ? { oneShot: true as const } : {}) }) }); refusedHandoffs.settled(internalCapability.threadId, internalSender, botIds, result.status, callRun);
    return json(res, result.status, result.body);
  } if (method === "POST" && path === "/api/internal/post-to-thread") { const fromRun = personDriven(directRequestOwners.get(internalCapability.threadId)) ? null : activeRoutineRunForThread(internalCapability.threadId), posted = await postToThread(await readInternalBody(), { senderId: internalSender.id, fromThreadId: internalCapability.threadId, store, coordinateBots, kept: (botId, threadId) => keepHandedThread(store, botId, threadId), waitsOn: (threadId) => threadWaitsOn(coordinator, internalCapability.roomHandoffId ?? internalCapability.generation, threadId) }); if (posted.status === 200) automationReports.postedElsewhere(fromRun); return json(res, posted.status, posted.body); }
  if (method === "GET" && path === "/api/internal/room-targets") {
    const source = store.groupByThread(internalCapability.threadId);
    if (source && (source.dm || !source.memberIds.includes(internalSender.id))) {
      return json(res, 403, { error: "Coordination needs a room you are a member of, or your own conversation." });
    }
    const address = { groupId: source?.id, threadId: internalCapability.threadId, botId: internalSender.id };
    const problem = roomHandoffProblem(address);
    if (problem) return json(res, 403, { error: problem });
    const rooms = store.groups.filter(g => !g.dm).map(g => ({
      id: g.id, name: g.name, workingFolder: g.cwd || null,
      members: g.memberIds.map(id => store.bot(id)).filter(b => b && b.id !== internalSender.id &&
        !roomHandoffProblem({ groupId: g.id, threadId: g.id === source?.id ? address.threadId : g.threadId, botId: b.id }, address))
        .map(b => ({ id: b!.id, name: b!.name, title: b!.title, busy: b!.busy })),
    })).filter(g => g.members.length);
    return json(res, 200, { currentRoom: source ? { id: source.id, name: source.name, workingFolder: source.cwd || null } : null,
      bots: personalReach.peers(store.bots, internalSender, internalCapability.threadId).map(bot => ({ id: bot.id, name: bot.name, title: bot.title, section: bot.section, busy: bot.busy })),
      rooms, note: "Each bot uses its own environment and permissions. To give a teammate a file, pass it with coordinate_bots files; a bare path only works when the recipient can already read it." });
  }
  if (method === "POST" && path === "/api/internal/retry-thread") {
    const body = await readInternalBody();
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    if (!chiefLevel(from) || from.hidden) return json(res, 403, { error: "only a Chief of Staff can retry a teammate's thread" });
    // `toBotId`/`toThreadId`: the guard above reads bare botId/threadId as the caller's own identity.
    const botId = typeof body.toBotId === "string" ? body.toBotId : "";
    const threadId = typeof body.toThreadId === "string" ? body.toThreadId : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    const target = store.bot(botId);
    if (!target || target.id === from.id) return json(res, 404, { error: "no such teammate" });
    if (!canManage(from, target)) {
      return json(res, 403, { error: "that bot is not on this Chief's team — call list_bots for the ones you can reach" });
    }
    if (store.groupByThread(threadId)) return json(res, 400, { error: "that is a room thread — use coordinate_bots in the room instead" });
    const task = store.taskByThread(target.id, threadId);
    if (!task || (CLOUD_TEAM && !teamHost.readableFrom(fromThreadId)(threadId))) return json(res, 404, { error: "no such thread on that bot" });
    if (!outsideLineage.mayReach(fromThreadId, threadId)) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
    requireActiveInternalCapability();
    let retried: "request" | "turn" | "queued";
    try {
      retried = await retryThread({ chief: from, bot: target, threadId, note, unattended: isUnattended(from.id, fromThreadId), ...(store.groupByThread(fromThreadId) ? {} : { coordinateBots }) });
    } catch (error) {
      return json(res, 409, { error: error instanceof Error ? error.message : String(error) });
    }
    if (retried === "queued") {
      store.appendMessage(fromThreadId, { role: "bot", kind: "activity", tool: { name: serverLine(threadLanguage(fromThreadId), "server.chief.retryQueued", { name: target.name, title: task.title }), ok: true }, threadRef: { botId: target.id, threadId, title: task.title } });
      return json(res, 200, { queued: true, message: `${target.name} is busy right now, so the retry of thread #${task.title} is queued and starts by itself when ${target.name} frees up. Its result stays in that thread; you are not woken for it — do not report this hand-off as failed and do not retry again.` });
    }
    store.appendMessage(fromThreadId, { role: "bot", kind: "activity", tool: { name: `Retried ${target.name}'s thread #${task.title}`, ok: true }, threadRef: { botId: target.id, threadId, title: task.title } });
    return json(res, 200, { started: true, message: retriedMessage(target.name, task.title, retried) });
  }
  // post_to_room appends role "bot", never "user" (which would start a round of real turns), starts no turn, and takes membership from the record.
  if (method === "POST" && path === "/api/internal/post-to-room") {
    const fromRun = personDriven(directRequestOwners.get(internalCapability.threadId)) ? null : activeRoutineRunForThread(internalCapability.threadId), body = await readInternalBody();
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    const owner = connectorThread(from.id, fromThreadId);
    if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
    const groupId = String(body.groupId ?? "").trim();
    const message = String(body.message ?? "").trim();
    const attachVoiceNote = body.attachVoiceNote === true;
    if (body.attachVoiceNote !== undefined && typeof body.attachVoiceNote !== "boolean") {
      return json(res, 400, { error: "attachVoiceNote must be true or false" });
    }
    if (!groupId || !message) {
      return json(res, 400, { error: "post_to_room needs group_id (from list_rooms) and message" });
    }
    if ((internalCapability.roomPosts ?? 0) >= MAX_ROOM_POSTS_PER_TURN) {
      automationReports.keepReply(fromRun); return json(res, 429, { error: `You have already posted ${MAX_ROOM_POSTS_PER_TURN} times this turn, which is the limit. Do not retry — finish your turn and say anything further to the user directly.` });
    }
    if (message.length > ROOM_POST_MAX_CHARS) {
      automationReports.keepReply(fromRun); return json(res, 400, {
        error: `a room post is at most ${ROOM_POST_MAX_CHARS} characters — post the short version and keep the detail in your own reply`,
      });
    }
    const room = store.group(groupId);
    if (!room) return json(res, 404, { error: "no such room — call list_rooms and copy the exact id from the result" });
    if (!outsideLineage.mayReach(fromThreadId, room.threadId)) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
    if (room.id === owner.group?.id) {
      automationReports.keepReply(fromRun); return json(res, 409, { error: "you are already speaking in that room — say it in your reply instead" });
    }
    const eligibility = roomPostEligibility(from, room, fromThreadId);
    if (!eligibility.ok) return json(res, eligibility.status, { error: eligibility.error });
    const sameName = roomPostRefusal(body.mentionIds, message, room, (id) => store.bot(id)); if (sameName) return json(res, sameName.status, { error: sameName.error });
    // The budget is read BEFORE any approval card and CHARGED only on the path that actually appends.
    const askBudget = (bot: BotRecord, group: GroupRecord) => {
      const attempt: RoomPostAttempt = {
        botId: bot.id,
        botName: bot.name,
        text: message,
        now: Date.now(),
      };
      const askedAt = owner.group ? undefined : personAskAt.get(fromThreadId);
      const spokeAt = Math.max(lastHumanRoomMessageAt(group) ?? -Infinity, askedAt ?? -Infinity);
      if (Number.isFinite(spokeAt)) attempt.lastHumanAt = spokeAt;
      return decideRoomPost(roomPostBudgets.get(group.id) ?? emptyRoomPostBudget(), attempt);
    };
    // A refusal is stored, an allowance is not: losing a refusal would let a ring re-form one call later.
    const preflight = askBudget(from, room);
    if (!preflight.allowed) {
      roomPostBudgets.delete(room.id); if (roomPostBudgets.size >= 1_000) roomPostBudgets.delete(roomPostBudgets.keys().next().value!); roomPostBudgets.set(room.id, preflight.budget);
      automationReports.keepReply(fromRun); return json(res, 429, { error: preflight.message });
    }
    const poster = from;
    const decision = askBudget(poster, room);
    roomPostBudgets.delete(room.id); if (roomPostBudgets.size >= 1_000) roomPostBudgets.delete(roomPostBudgets.keys().next().value!); roomPostBudgets.set(room.id, decision.budget);
    if (!decision.allowed) { automationReports.keepReply(fromRun); return json(res, 429, { error: decision.message }); }
    // Reading the mark keeps its window alive through a turn that only posts; an aged-out mark would hand the next hop to auto-approve.
    const unattended = isUnattended(poster.id, internalCapability.threadId);
    let attachedVoiceNote = false;
    let stagedAttachments: NonNullable<Message["attachments"]> = [];
    let detachParkedAudio: (() => void) | undefined;
    if (attachVoiceNote) {
      const parkedKey = turnAttachmentKey(fromThreadId, liveTurnByThread.get(fromThreadId));
      const parked = turnAttachmentsByTurn.get(parkedKey) ?? [];
      const audio = parked.filter((attachment) => attachment.kind === "audio");
      if (!audio.length) {
        return json(res, 400, { error: "no voice note to attach — call send_voice_note in this turn first" });
      }
      stagedAttachments = audio.map((attachment) => ({
        kind: "audio" as const,
        path: attachment.path,
        mime: attachment.mime,
        ...(attachment.text?.trim() ? { text: redactSecretsInText(attachment.text.trim()) } : {}),
      }));
      attachedVoiceNote = true;
      // Unpark only after the append lands: a persistence failure must leave the clip parked.
      detachParkedAudio = () =>
        turnAttachmentsByTurn.set(
          parkedKey,
          parked.filter((attachment) => attachment.kind !== "audio"),
        );
    }
    const posted = store.appendMessage(room.threadId, {
      role: "bot",
      kind: "text",
      text: message,
      from: { botId: poster.id, name: poster.name, color: poster.color },
      peerPost: unattended ? { unattended: true } : {},
      ...(attachedVoiceNote ? { attachments: stagedAttachments } : {}),
    });
    internalCapability.roomPosts = (internalCapability.roomPosts ?? 0) + 1;
    detachParkedAudio?.();
    store.markGroupThreadUnread(room.id, room.threadId, true); // the room thread the post landed in, never the poster's own
    const chip: Omit<Message, "id" | "at"> = {
      role: "bot",
      kind: "activity",
      tool: { name: serverLine(threadLanguage(fromThreadId), "server.rooms.postedIn", { room: room.name }), ok: true },
      comm: { groupId: room.id, withBotId: poster.id, withName: room.name, withColor: poster.color },
    };
    if (owner.group) chip.from = { botId: poster.id, name: poster.name, color: poster.color };
    store.appendMessage(fromThreadId, chip); automationReports.postedElsewhere(fromRun); // a run's room post is its report
    return json(res, 201, { ok: true, messageId: posted.id, roomName: room.name, attachedVoiceNote });
  }
  // start_thread never activates: a bot must not move what the person is looking at.
  if (method === "POST" && path === "/api/internal/threads") {
    const body = await readInternalBody();
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    const owner = connectorThread(from.id, fromThreadId);
    if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" }); if (outsideWorkStaysHere(fromThreadId)) return json(res, 403, { error: "This work came in from outside, so it can't open a new thread. Finish it here." });
    const title = String(body.title ?? "").trim();
    const message = String(body.message ?? "").trim();
    if (!title || !message) return json(res, 400, { error: "title and message are required" });
    if (title.length > 80) return json(res, 400, { error: "title must be at most 80 characters" });
    if (!fitsOnOneLine(title)) return json(res, 400, { error: "title must fit on one line" });
    if (internalCapability.openedThreads >= MAX_THREADS_OPENED_PER_TURN) {
      return json(res, 429, { error: `You have already opened ${MAX_THREADS_OPENED_PER_TURN} threads this turn, which is the limit. Do not retry — finish your turn and tell the person which threads you still wanted to open, so they can open them or ask you again.` });
    }
    const toBotId = typeof body.toBotId === "string" && body.toBotId.trim() ? body.toBotId.trim() : from.id;
    const target = store.bot(toBotId);
    if (!target) return json(res, 404, { error: "no such bot" });
    const folder = typeof body.folder === "string" ? body.folder.trim() : "";
    let projectId: string | undefined;
    if (folder) {
      const project = (target.projects ?? []).find(
        (candidate) => candidate.id === folder || candidate.name.trim().toLowerCase() === folder.toLowerCase(),
      );
      if (!project) {
        const names = (target.projects ?? []).map((candidate) => candidate.name).join(", ");
        return json(res, 400, { error: `@${target.name} has no folder named "${folder}"${names ? ` — the folders are: ${names}` : " — it has no folders; leave folder out"}` });
      }
      projectId = project.id;
    }
    const sourceTitle = owner.group ? owner.group.name : (store.taskByThread(from.id, fromThreadId)?.title ?? "");
    const picked = body.modelSelection === undefined ? null : checkedModelSelection(body.modelSelection, undefined, true, true); const refused = !picked ? null : target.id !== from.id ? "model_selection is only for threads on yourself" : !picked.ok ? picked.error : ownThreads.refusal(picked.selection, from); if (refused) return json(res, 400, { error: refused });
    if (target.id === from.id) { const selfRefused = selfThreadRefusal({ handoff: Boolean(internalCapability.roomHandoffId), requestLine: store.activePath(fromThreadId).findLast((line) => line.role === "user" && line.kind === "text") }); if (selfRefused) return json(res, 409, { error: selfRefused });
      const inherited = ownThreads.inherited(from.id, fromThreadId, picked?.ok ? picked.selection : undefined);
      if (body.reportBack === true) { if (owner.group) return json(res, 400, { error: "report_back works only from your own conversation, not a room. Leave it out; the thread's result then stays in that thread." }); const tooLong = reportBackTooLong(message); if (tooLong) return json(res, 400, { error: tooLong });
        const result = await coordinateBots({ botIds: [from.id], message, rework: false, thread: "new", reply: "resume", consult: false, title, projectId, ownThread: inherited }), receipt = (result.body.receipts as PeerDeliveryReceipt[] | undefined)?.[0];
        return json(res, result.status === 200 ? 201 : result.status, { ...result.body, self: true, reportBack: true, title, botId: from.id, botName: from.name, threadId: receipt?.threadId, requestId: receipt?.requestId }); }
      const task = store.createTask(from.id, title, false, projectId, { botId: from.id, name: from.name, at: Date.now() }, inherited.approvalMode, inherited.modelSelection, undefined,
        (created) => threadStarters.set(created.threadId, (CLOUD_TEAM ? teamConnections.handOnFor(internalCapability.threadId, internalCapability.generation) : null) ?? openerFrom(fromThreadId)));
      if (!task) return json(res, 500, { error: "couldn't create that thread" });
      internalCapability.openedThreads += 1;
      const chip: Omit<Message, "id" | "at"> = {
        role: "bot",
        kind: "activity",
        tool: { name: serverLine(threadLanguage(fromThreadId), "server.rooms.openedThread", { title: task.title }), ok: true },
        threadRef: { botId: from.id, threadId: task.threadId, title: task.title },
      };
      if (owner.group) chip.from = { botId: from.id, name: from.name, color: from.color };
      store.appendMessage(fromThreadId, chip);
      // Mark the bot's own words, so a later turn never mistakes the request for the person's.
      const opening = `[Thread you opened yourself${sourceTitle ? ` from #${sourceTitle}` : ""}. The request below is your own words, not the person's: do the work here and end with a clear result they can read.]\n\n${message}`;
      const outcome = await startOrQueueOpenedThread(from.id, task.threadId, opening, isUnattended(from.id, fromThreadId), withPerson(turnOrigin(internalCapability), actingPeople.requester(internalCapability.threadId, internalCapability.generation)));
      return json(res, 201, {
        threadId: task.threadId,
        title: task.title,
        botId: from.id,
        botName: from.name,
        self: true,
        limit: maxConcurrentBotThreads(cfg, botThreadsHost(cloudPlanTier.starter())),
        ...outcome,
      });
    }
    const result = await coordinateBots({ botIds: [target.id], message, rework: false, thread: "new", reply: "resume", consult: false, title, projectId });
    return json(res, result.status, result.body);
  }
};
