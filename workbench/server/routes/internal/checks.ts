import type { InternalStage } from "./request.ts";
import type { BotRecord } from "../../store.ts";
import { isSkillSwitchAction } from "../../../shared/skill-request.ts";
import { roomSkillsRefusal } from "../../agents-turn.ts";
import { DATA_DIR, skillAuthoringEnabled } from "../../config.ts";
import { appendDecision } from "../../decision-log.ts";
import { ownSkillWriteApplies } from "../../direct-apply.ts";
import { gitAudience } from "../../github/git-access.ts";
import { withPerson } from "../../host/acting-person.ts";
import { burstProposalRefusal } from "../../host/burst-host.ts";
import { selfThreadRefusal } from "../../host/self-threads.ts";
import { recallMessages, recentMessages, readMessageText } from "../../message-db.ts";
import { claimRecallCrossings, recallCrossingLabel } from "../../recall-disclosure.ts";
import { parseSince, parseUntil } from "../../recent-work.ts";
import { createBurstProposalRoutes } from "../../routes/burst.ts";
import { createCheckBackToolRoutes, checkBackRefusal } from "../../routes/check-backs.ts";
import { createInternalModelRoutes } from "../../routes/internal-models.ts";
import { skillImportToken } from "../../skill-fetch.ts";
import { learnSource } from "../../skill-learn.ts";
import { skillWriteRequest } from "../../skill-patch.ts";
import { importedSkillRequest, parseSkillManageReferences } from "../../skill-request-card.ts";
import { personRuleSkillTexts } from "../../skills-index.ts";
import { listStagedSkillWrites, stageSkillWrite, rejectStagedSkillWrite } from "../../skills.ts";
import { reachThreads } from "../../thread-notes.ts";
import { TURN_ENDED_REFUSAL } from "../../turn-dispatch-guard.ts";
import { searchMemoryFiles } from "../../workspace.ts";
import { dispatchRoutes } from "../table.ts";
import { z } from "zod";

export const checksStage: InternalStage = async (request) => {
  const { req, res, url, path, method, auth, json, readBody, internalCapability, internalSender, readInternalBody, requireActiveInternalCapability, callSignal } = request;
  const { store, proactive, cloudGuestDriven, internalCapabilityIsActive, turnOrigin, CLOUD_TEAM, teamHost, actingPeople, connectorThread, cfg, lendingMemory, outsideDrivenThread, outsideWorkStaysHere, activeRoutineRunForThread, routineTimeZone, threadPersonKey, checkBackOwnerLine, teamBoard, burst, ownThreads, teamSetupRequests, threadLanguage, recallThreads, SESSION_READ_MAX_CHARS, skillsHost, listBotSkills, stagedSkillListing, readBotSkillFile, teammateSkills, appliesDirectly, allBotsSkills, skillSwitch, skillProposalPersistence, applyOwnStagedSkill, appendSkillRequestCard, checkBacks } = request.deps;
  if (await dispatchRoutes([createCheckBackToolRoutes({ ready: async () => { await lendingMemory?.prime(internalCapability.botId); }, checkBacks, requireActive: requireActiveInternalCapability, readBody: readInternalBody, botId: () => internalSender.id, threadId: () => internalCapability.threadId, zone: () => proactive.brief.timeZone() ?? routineTimeZone(), origin: () => { const origin = turnOrigin(internalCapability); return origin.kind === "user" ? withPerson(origin, origin.person ?? threadPersonKey(internalCapability.threadId)) : origin; }, ownerLine: () => checkBackOwnerLine(internalCapability), refusal: () => { const source = connectorThread(internalSender.id, internalCapability.threadId); return checkBackRefusal({ owned: source !== null, room: Boolean(source?.group), depth: internalCapability.depth, handedOff: Boolean(internalCapability.roomHandoffId), routineRun: Boolean(activeRoutineRunForThread(internalCapability.threadId)), outsideDriven: outsideDrivenThread(internalCapability.threadId) || outsideWorkStaysHere(internalCapability.threadId), personStarted: turnOrigin(internalCapability).kind === "user", guest: cloudGuestDriven(internalCapability.threadId) }); } }), teamBoard.toolRoutes({ requireActive: requireActiveInternalCapability, readBody: readInternalBody, botId: () => internalSender.id, threadId: () => internalCapability.threadId }), createBurstProposalRoutes({ requireActive: requireActiveInternalCapability, readBody: readInternalBody, refusal: () => burstProposalRefusal({ owner: connectorThread(internalSender.id, internalCapability.threadId), outside: outsideWorkStaysHere(internalCapability.threadId), self: selfThreadRefusal({ handoff: Boolean(internalCapability.roomHandoffId), requestLine: store.activePath(internalCapability.threadId).findLast((line) => line.role === "user" && line.kind === "text") }) }), model: () => burst.model(internalSender, internalCapability.threadId), propose: (plan) => burst.propose({ ...plan, botId: internalSender.id, threadId: internalCapability.threadId }) }), ...createInternalModelRoutes({ requireActive: requireActiveInternalCapability, menu: (search) => ownThreads.menu(internalCapability.botId, internalCapability.threadId, search) })], { req, res, url, path, method, auth, json, readBody })) return;
  if (method === "POST" && path === "/api/internal/team-setup-requests") {
    const parsed = z.object({ fromBotId: z.string().optional(), fromThreadId: z.string().optional(), plan: z.unknown() }).strict().safeParse(await readInternalBody());
    if (!parsed.success) return json(res, 400, { error: "Invalid team setup request" });
    const chief = store.bot(internalCapability.botId)!;
    const owner = connectorThread(chief.id, internalCapability.threadId);
    if (!owner) return json(res, 403, { error: "Source conversation no longer belongs to the Chief" });
    const proposed = await teamSetupRequests.submit({ botId: chief.id, threadId: internalCapability.threadId, plan: parsed.data.plan,
      canCommit: () => internalCapabilityIsActive(internalCapability),
      ...(owner.group ? { from: { botId: chief.id, name: chief.name, color: chief.color } } : {}) });
    if (proposed.state === "applied" || proposed.state === "pending") appendDecision(DATA_DIR, { threadId: internalCapability.threadId, requestId: proposed.requestId, botId: chief.id,
      tool: "set_up_team", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
      source: "appliedBy" in proposed ? proposed.appliedBy : "profile" });
    return json(res, 201, proposed);
  }
  if (method === "POST" && path === "/api/internal/bot-deletion-requests") {
    const parsed = z.object({ fromBotId: z.string().optional(), fromThreadId: z.string().optional(), targetBotId: z.string().min(1), reason: z.string().trim().min(1).max(500) }).strict().safeParse(await readInternalBody());
    if (!parsed.success) return json(res, 400, { error: "An exact bot id and deletion reason are required" });
    const chief = store.bot(internalCapability.botId)!;
    const owner = connectorThread(chief.id, internalCapability.threadId);
    if (!owner) return json(res, 403, { error: "Source conversation no longer belongs to the Chief" });
    const proposed = await teamSetupRequests.submitDeletion({ botId: chief.id, threadId: internalCapability.threadId, targetBotId: parsed.data.targetBotId, reason: parsed.data.reason,
      canCommit: () => internalCapabilityIsActive(internalCapability),
      ...(owner.group ? { from: { botId: chief.id, name: chief.name, color: chief.color } } : {}) });
    if (proposed.state === "applied" || proposed.state === "pending") appendDecision(DATA_DIR, { threadId: internalCapability.threadId, requestId: proposed.requestId, botId: chief.id,
      tool: "delete_bot", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
      source: "appliedBy" in proposed ? proposed.appliedBy : "profile" });
    return json(res, 201, proposed);
  }
  // session_search searches the calling bot's own threads only: search across bots would be an isolation change.
  const discloseRecall = (bot: BotRecord, roomThreadId: string, sourceThreadIds: readonly string[]): void => {
    const crossing = claimRecallCrossings(roomThreadId, sourceThreadIds);
    if (!crossing.count) return;
    store.appendMessage(roomThreadId, {
      role: "bot",
      kind: "activity",
      from: { botId: bot.id, name: bot.name, color: bot.color },
      tool: { name: recallCrossingLabel(bot.name, crossing.count, threadLanguage(roomThreadId)), ok: true },
    });
  };
  if (method === "GET" && path === "/api/internal/session-search") {
    const fromBotId = String(url.searchParams.get("fromBotId") ?? "");
    const from = store.bot(fromBotId);
    if (!from) return json(res, 403, { error: "unknown sender" });
    const fromThreadId = internalCapability.threadId;
    if (!connectorThread(from.id, fromThreadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const q = String(url.searchParams.get("q") ?? "").trim(); if (url.searchParams.get("scope") === "threads") { const reached = reachThreads({ botId: from.id, current: fromThreadId, query: q, threadId: url.searchParams.get("threadId") ?? undefined, before: url.searchParams.get("before") ?? undefined, limit: Number(url.searchParams.get("limit")) || undefined, notes: from.memoryEnabled !== false, messages: (threadId) => store.activePath(threadId), threads: recallThreads(from, internalCapability).ownThreads.flatMap((id) => { const task = store.taskByThread(from.id, id); return task ? [{ threadId: id, title: task.title, createdAt: task.createdAt, updatedAt: task.updatedAt }] : []; }) }); return json(res, 200, reached); }
    const now = Date.now();
    const sinceRaw = url.searchParams.get("since");
    const untilRaw = url.searchParams.get("until");
    const since = sinceRaw ? parseSince(sinceRaw, now) : null;
    const until = untilRaw ? parseUntil(untilRaw, now) : null;
    if (sinceRaw && since === null) return json(res, 400, { error: "since must be a date, or a span like 24h, 3d, today, yesterday" });
    if (untilRaw && until === null) return json(res, 400, { error: "until must be a date, or a span like 24h, 3d, today, yesterday" });
    if (!q && since === null) return json(res, 400, { error: "q or since is required" });
    const range = since !== null || until !== null
      ? { ...(since !== null ? { since } : {}), ...(until !== null ? { until } : {}) }
      : undefined;
    const rawLimit = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.trunc(rawLimit), 25) : 12;
    const scope = url.searchParams.get("scope") ?? "all";
    if (scope !== "all" && scope !== "conversations" && scope !== "memory" && scope !== "team") {
      return json(res, 400, { error: "scope must be all, conversations, memory, or team" });
    }
    const memoryHits = scope === "conversations" || scope === "team" || !q || from.memoryEnabled === false ? [] : teamHost.memoryIds(from.id, fromThreadId).flatMap((id) => searchMemoryFiles(id, q, limit)).slice(0, limit);
    if (scope === "memory" || scope === "team") return json(res, 200, { hits: [], memoryHits, teamHits: [] });
    const { roomByThread, ownThreads } = recallThreads(from, internalCapability);
    const inRoom = Boolean(store.groupByThread(fromThreadId));
    const found = q ? recallMessages(q, ownThreads, limit, range) : recentMessages(ownThreads, range ?? {}, limit);
    const hits = found.map((hit) => {
      const room = roomByThread.get(hit.threadId);
      return {
        ...hit,
        task: room
          ? (room.tasks ?? []).find((task) => task.threadId === hit.threadId)?.title
          : store.taskByThread(from.id, hit.threadId)?.title,
        ...(room ? { room: room.name } : {}),
        current: hit.threadId === fromThreadId,
        crossed: inRoom && !room && hit.threadId !== fromThreadId,
      };
    });
    if (inRoom) {
      discloseRecall(from, fromThreadId, hits.filter((hit) => hit.crossed).map((hit) => hit.threadId));
    }
    return json(res, 200, { hits, memoryHits, teamHits: [] });
  }
  // Reading one message: an id from another bot's thread reads as missing, not forbidden, so the id space leaks nothing.
  if (method === "GET" && path === "/api/internal/session-read") {
    const fromBotId = String(url.searchParams.get("fromBotId") ?? "");
    const from = store.bot(fromBotId);
    if (!from) return json(res, 403, { error: "unknown sender" });
    const fromThreadId = internalCapability.threadId;
    if (!connectorThread(from.id, fromThreadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const threadId = String(url.searchParams.get("threadId") ?? "").trim();
    const messageId = String(url.searchParams.get("messageId") ?? "").trim();
    if (!threadId || !messageId) return json(res, 400, { error: "threadId and messageId are required" });
    const recall = recallThreads(from, internalCapability);
    const own = recall.ownThreads.includes(threadId);
    const message = own ? readMessageText(threadId, messageId) : null;
    if (!message) return json(res, 404, { error: "no such message in your conversations" });
    const readInRoom = Boolean(store.groupByThread(fromThreadId));
    const readCrossed = readInRoom && threadId !== fromThreadId && !recall.roomByThread.has(threadId);
    if (readCrossed) discloseRecall(from, fromThreadId, [threadId]);
    return json(res, 200, {
      ...message,
      crossed: readCrossed,
      text: message.text.length > SESSION_READ_MAX_CHARS ? `${message.text.slice(0, SESSION_READ_MAX_CHARS)}…` : message.text,
      task: store.taskByThread(from.id, threadId)?.title,
    });
  }
  if (method === "GET" && path === "/api/internal/skills") {
    if (!skillAuthoringEnabled(cfg)) return json(res, 403, { error: "skill authoring is not enabled in Settings" });
    if (!internalCapability.skillAuthoring) return json(res, 403, { error: store.groupByThread(internalCapability.threadId) ? roomSkillsRefusal(Boolean(internalCapability.roomHandoffId)) : "skill authoring is not enabled for this turn" });
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    if (!connectorThread(from.id, fromThreadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    return json(res, 200, {
      skills: skillsHost.harnessListing(from.id, listBotSkills(from, from.threadId, false)),
      staged: listStagedSkillWrites(from.id).map(stagedSkillListing),
    });
  }
  if (method === "POST" && path === "/api/internal/skills/stage") {
    if (!skillAuthoringEnabled(cfg)) return json(res, 403, { error: "skill authoring is not enabled in Settings" });
    if (!internalCapability.skillAuthoring) return json(res, 403, { error: store.groupByThread(internalCapability.threadId) ? roomSkillsRefusal(Boolean(internalCapability.roomHandoffId)) : "skill authoring is not enabled for this turn" });
    const received = skillWriteRequest(await readInternalBody(), (name) => readBotSkillFile(internalSender, name), () => personRuleSkillTexts(internalSender.id)); if ("patchError" in received) return json(res, 422, { error: received.patchError });
    const from = internalSender, fromThreadId = internalCapability.threadId;
    if (!connectorThread(from.id, fromThreadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    if (received.action === "teammates") { const staged = teammateSkills.stage(from, fromThreadId, received, appliesDirectly(from.id, fromThreadId)); return json(res, staged.status, staged.body); } const everywhere = await allBotsSkills.stage(from, fromThreadId, received, () => appliesDirectly(from.id, fromThreadId), (asked) => importedSkillRequest(asked, fetch, callSignal(), () => skillImportToken(gitAudience(fromThreadId))), () => internalCapabilityIsActive(internalCapability) && skillAuthoringEnabled(cfg), () => (CLOUD_TEAM ? actingPeople.requester(fromThreadId, internalCapability.generation) : null)); if (everywhere) return json(res, everywhere.status, everywhere.body); if (isSkillSwitchAction(received.action)) { const staged = skillSwitch.stage(from, fromThreadId, received.action, received, appliesDirectly(from.id, fromThreadId)); return json(res, staged.status, staged.body); }
    if (received.action === "rename") { const renamed = skillsHost.harnessRename(from, fromThreadId, typeof received.skill_name === "string" ? received.skill_name.trim() : "", typeof received.new_name === "string" ? received.new_name.trim() : "", received.base_revision, appliesDirectly(from.id, fromThreadId)); return json(res, renamed[0], renamed[1]); }
    const body = await importedSkillRequest(received, fetch, callSignal(), () => skillImportToken(gitAudience(fromThreadId))); if ("importError" in body) return json(res, 422, { error: body.importError }); if (!internalCapabilityIsActive(internalCapability)) return json(res, 401, { error: TURN_ENDED_REFUSAL }); if (!skillAuthoringEnabled(cfg)) return json(res, 403, { error: "skill authoring is not enabled in Settings" });
    const level = appliesDirectly(from.id, fromThreadId), direct = ownSkillWriteApplies(level, received.action === "import");
    const persistence = skillProposalPersistence(from.id, fromThreadId, !direct);
    if (!persistence.ok) return json(res, persistence.status, { error: persistence.error });
    const action = body.action === "create" || body.action === "update" ? body.action : "";
    if (!action) return json(res, 400, { error: 'action must be "create", "update" or "import"' });
    const skillMd = typeof body.skill_md === "string" ? body.skill_md : "";
    if (!skillMd.trim()) {
      return json(res, 400, { error: 'skill_manage needs skill_md: the full SKILL.md including YAML frontmatter, for example ---\\nname: file-expense\\ndescription: Files an expense in the company portal.\\n---\\n\\n# File expense\\n' });
    }
    const source = typeof body.source === "string" ? body.source.trim() : "";
    if (!source) return json(res, 400, { error: 'source must be a URL, folder, or "conversation"' });
    const targetName = typeof body.skill_name === "string" ? body.skill_name.trim() : "";
    if (action === "update" && !targetName) {
      return json(res, 400, { error: "skill_name is required when action is update" });
    }
    const references = parseSkillManageReferences(body.references);
    if ("error" in references) return json(res, 400, references);
    if (action === "update" && skillsHost.editable(from.id, targetName)) return references.length ? json(res, 400, { error: "A skill shared through the team library cannot keep reference files yet; put that guidance in SKILL.md." }) : json(res, ...skillsHost.harnessUpdate(from, fromThreadId, targetName, skillMd, body.gist, body.base_revision, level));
    const staged = stageSkillWrite(from.id, {
      action,
      targetName: targetName || undefined,
      files: [{ path: "SKILL.md", content: skillMd }, ...references],
      gist: typeof body.gist === "string" ? body.gist : undefined,
      source: learnSource(source),
    });
    if ("error" in staged) return json(res, 422, { error: staged.error });
    if (direct) {
      const applied = applyOwnStagedSkill(from, fromThreadId, staged, direct);
      if ("error" in applied) return json(res, 422, { state: "failed", error: applied.error });
      return json(res, 201, { state: "applied", stagedId: staged.id, name: staged.name, action: staged.action,
        gist: staged.gist, warnings: staged.warnings, ...applied, summary: `Skill ${staged.name} ${staged.action === "create" ? "enabled" : "updated"}.` });
    }
    let card: ReturnType<typeof appendSkillRequestCard>;
    try {
      card = appendSkillRequestCard({ botId: from.id, threadId: fromThreadId, staged });
    } catch (error) {
      rejectStagedSkillWrite(from.id, staged.id);
      throw error;
    }
    appendDecision(DATA_DIR, {
      threadId: fromThreadId,
      requestId: card.requestId,
      botId: from.id,
      botName: from.name,
      tool: "stage_skill",
      summary: card.summary,
      decision: "card-shown",
      source: "skill",
    });
    return json(res, 201, {
      state: "pending",
      stagedId: staged.id,
      name: staged.name,
      action: staged.action,
      gist: staged.gist,
      warnings: staged.warnings,
      summary: card.summary,
    });
  }
};
