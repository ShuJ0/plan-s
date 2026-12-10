import type { InternalStage } from "./request.ts";
import type { ModelSelection } from "../../contracts.ts";
import { BOT_PROFILE_LIMITS } from "../../../shared/bot-profile.ts";
import { validateBotCwd } from "../../bot-cwd.ts";
import { botLimitRefusal } from "../../bot-limit.ts";
import { fitsOnOneLine } from "../../bot-profile.ts";
import { chiefLevel } from "../../chief-level.ts";
import { DATA_DIR } from "../../config.ts";
import { createBotFields } from "../../create-bot-fields.ts";
import { appendDecision } from "../../decision-log.ts";
import { sectionKey } from "../../store.ts";
import { refusalBody } from "../../user-errors.ts";

export const roomsStage: InternalStage = async (request) => {
  const { res, path, method, json, internalCapability, internalSender, readInternalBody } = request;
  const { MAX_CREATED_BOTS_PER_TURN, MAX_CREATED_BOT_INSTRUCTIONS, MAX_WORKSPACE_BOTS, botNameClash, checkedModelSelection, connectorThread, defaultSelection, hostedModels, internalCapabilityIsActive, lacksCloudComputer, starterCaps, store, teamSetupRequests, validateModelProposal } = request.deps;

  if (method === "POST" && path === "/api/internal/create-bot") {
    const body = await readInternalBody();
    const chief = internalSender;
    const fromThreadId = internalCapability.threadId;
    const owner = connectorThread(chief.id, fromThreadId);
    if (!owner) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    if (!chiefLevel(chief)) {
      return json(res, 403, { error: "only a section's Chief of Staff can create operator bots" });
    }
    if (internalCapability.createdBots >= MAX_CREATED_BOTS_PER_TURN) {
      return json(res, 429, { error: `You can create at most ${MAX_CREATED_BOTS_PER_TURN} bots in one turn. Use the team you have before adding more.` });
    }
    if (store.bots.length >= MAX_WORKSPACE_BOTS) {
      return json(res, 409, { error: botLimitRefusal(MAX_WORKSPACE_BOTS) });
    }
    const fields = createBotFields(body, chief, store.bots);
    if ("error" in fields) return json(res, fields.status, { error: fields.error });
    const { name, role, instructions, soul } = fields;
    if (!name || !role || !soul) {
      return json(res, 400, { error: "name, role, and instructions are required" });
    }
    if (name.length > 80) return json(res, 400, { error: "name must be at most 80 characters" });
    if (role.length > 120) return json(res, 400, { error: "role must be at most 120 characters" });
    // Both fields are quoted into every other room member's system prompt, one line each.
    if (!fitsOnOneLine(name)) return json(res, 400, { error: "name must fit on one line" });
    if (!fitsOnOneLine(role)) return json(res, 400, { error: "role must fit on one line" });
    if (instructions.length > MAX_CREATED_BOT_INSTRUCTIONS) {
      return json(res, 400, { error: `instructions must be at most ${MAX_CREATED_BOT_INSTRUCTIONS} characters; these are ${instructions.length}. Shorten them to what this bot does and how it works, or create it with propose_team_setup, where soul takes up to ${BOT_PROFILE_LIMITS.soul} bytes.` });
    }
    let selection: ModelSelection;
    if (body.modelSelection === undefined) {
      const copied = fields.modelSelection && checkedModelSelection(fields.modelSelection, undefined, true); selection = copied && copied.ok && !validateModelProposal(copied.selection) ? copied.selection : await defaultSelection();
    } else {
      const checked = checkedModelSelection(body.modelSelection, undefined, true, true);
      if (!checked.ok) return json(res, checked.status, refusalBody(checked));
      selection = checked.selection;
    }
    if (hostedModels && !hostedModels.allows(selection)) return json(res, 400, { error: hostedModels.error() });
    let cwd: string | undefined;
    if (body.cwd !== undefined) {
      const checkedCwd = validateBotCwd(body.cwd);
      if (!checkedCwd.ok) return json(res, 400, { error: checkedCwd.error });
      cwd = checkedCwd.cwd ?? undefined;
    }
    // Discovery can yield; check current authority and capacity again before writing.
    if (store.bot(chief.id) !== chief || chief.hidden || !chiefLevel(chief) || !connectorThread(chief.id, fromThreadId)) {
      return json(res, 403, { error: "only an active Chief of Staff can create operator bots" });
    }
    if (internalCapability.createdBots >= MAX_CREATED_BOTS_PER_TURN) {
      return json(res, 429, { error: `You can create at most ${MAX_CREATED_BOTS_PER_TURN} bots in one turn. Use the team you have before adding more.` });
    }
    if (store.bots.length >= MAX_WORKSPACE_BOTS) return json(res, 409, { error: botLimitRefusal(MAX_WORKSPACE_BOTS) });
    const recheck = body.copyFromBotId === undefined ? fields : createBotFields(body, chief, store.bots); if ("error" in recheck) return json(res, recheck.status, { error: recheck.error }); const duplicate = store.bots.find(
      (candidate) =>
        !candidate.hidden &&
        sectionKey(candidate.section) === sectionKey(chief.section) &&
        candidate.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      return json(res, 409, { error: `@${duplicate.name} already exists in this section; use list_bots` });
    }
    const summary = soul.split("\n").find((line) => line.trim())?.trim() ?? "";
    const setup = {
      botId: chief.id,
      threadId: fromThreadId,
      canCommit: () => internalCapabilityIsActive(internalCapability),
      ...(owner.group ? { from: { botId: chief.id, name: chief.name, color: chief.color } } : {}),
      plan: {
        reason: `Add @${name} (${role}) to the team.`,
        operations: [{
          action: "create",
          key: "create_bot",
          fields: {
            name,
            title: role,
            description: summary.length > 200 ? `${summary.slice(0, 199).trimEnd()}…` : summary,
            soul,
            modelSelection: selection,
            ...(cwd !== undefined ? { cwd } : {}),
          },
        }],
      },
    };
    const proposed = await teamSetupRequests.submit(setup);
    if (proposed.state === "applied" || proposed.state === "pending") {
      internalCapability.createdBots += 1;
      appendDecision(DATA_DIR, { threadId: fromThreadId, requestId: proposed.requestId, botId: chief.id,
        tool: "create_bot", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
        source: "appliedBy" in proposed ? proposed.appliedBy : "profile" });
    }
    if (proposed.state === "pending") return json(res, 201, proposed);
    const createdId = "result" in proposed ? proposed.result.bots.find((bot: { action?: string; id?: string }) => bot.action === "created")?.id : undefined;
    const created = createdId ? store.bot(createdId) : undefined;
    if (!created) return json(res, 201, proposed);
    const paused = starterCaps.createdPaused(created.id);
    return json(res, 201, {
      ...proposed,
      id: created.id,
      name: created.name,
      title: created.title,
      section: created.section || "General",
      model: created.modelSelection.model,
      modelSelection: created.modelSelection, ...(botNameClash.warning(created.name) ? { warning: botNameClash.warning(created.name) } : {}),
      ...(paused ? { paused } : {}), ...(lacksCloudComputer(created) ? { noCloudComputerYet: true } : {}),
    });
  }
};
