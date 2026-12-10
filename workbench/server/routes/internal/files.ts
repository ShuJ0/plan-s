import type { InternalStage } from "./request.ts";
import { attachNotFound } from "../../attach-file-hint.ts";
import { ATTACHMENTS_DIR, deleteAttachment } from "../../attachments.ts";
import { attachForTurn, attachedFileLine } from "../../bot-attachment.ts";
import { VM_WORKSPACE_GUEST, containerRuntimeStatus, containerExec } from "../../container-computer.ts";
import { controlRefusal } from "../../control-client.ts";
import { failedOnHostPath } from "../../surface.ts";
import { vpsContainerExec } from "../../vps-exec.ts";
import type { BotRecord } from "../../store.ts";

export const filesStage: InternalStage = async (request) => {
  const { res, method, path, json, internalCapability, internalSender, readInternalBody, requireActiveInternalCapability } = request;
  const { store, connectorThread, messageFileRootsForThread, attachmentVmForTurn, saveTurnFile, internalCapabilityIsActive, liveTurnByThread, MAX_ATTACHED_FILES_PER_TURN, mediaCards, handoffFiles, localVmThreadTargets, computerCallGate, sharedVm, localVmIdleFor, CLOUD_HOME, thisComputerSwitchFor, autoVmClaims, roomPostEligibility } = request.deps;
  if (method === "POST" && path === "/api/internal/attach-file") {
    const from = internalSender;
    const threadId = internalCapability.threadId;
    const source = connectorThread(from.id, threadId);
    if (!source) return json(res, 403, { error: "source conversation does not belong to sender" });
    const body = await readInternalBody();
    const requestedPath = typeof body.path === "string" ? body.path : "";
    const requestedName = typeof body.name === "string" ? body.name : undefined;
    try {
      const vm = await attachmentVmForTurn(internalCapability);
      const outcome = await attachForTurn(internalCapability, MAX_ATTACHED_FILES_PER_TURN, {
        save: () => saveTurnFile(internalCapability, from.id, vm, requestedPath, requestedName, Boolean(internalCapability.roomHandoffId)),
        stillLive: () => internalCapabilityIsActive({ ...internalCapability, ...(vm ? { localVmTarget: vm } : {}) }) &&
          connectorThread(from.id, threadId) !== null,
        publish: (saved) => { if (saved.fresh === undefined && mediaCards.shows(threadId, liveTurnByThread.get(threadId), saved.attachment.kind === "audio" ? undefined : saved.attachment.source)) return deleteAttachment(saved.attachment.path); store.appendMessage(threadId, attachedFileLine(saved.attachment, liveTurnByThread.get(threadId),
          source.group ? { botId: from.id, name: from.name, color: from.color } : undefined)); handoffFiles.attached(internalCapability.roomHandoffId, saved.attachment, saved.bytes); },
        discard: (saved) => saved.fresh === undefined ? deleteAttachment(saved.attachment.path) : handoffFiles.drop(saved.fresh ? [saved.attachment.path] : []),
      });
      if (outcome.status === "limit") {
        return json(res, 429, { error: `You already attached ${MAX_ATTACHED_FILES_PER_TURN} files this turn. Put the rest in one document or archive summary instead.` });
      }
      if (outcome.status === "ended") {
        return json(res, 409, { error: "This turn ended before the file could be attached, so nothing was posted." });
      }
      const { saved } = outcome;
      const label = saved.attachment.kind === "file"
        ? saved.attachment.name
        : (requestedName?.trim() || requestedPath.split(/[\\/]/).at(-1) || "image");
      return json(res, 200, { ok: true, name: label, bytes: saved.bytes });
    } catch (error) {
      const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 500;
      const message = status === 404
        ? attachNotFound(requestedPath, localVmThreadTargets.has(threadId) ? VM_WORKSPACE_GUEST : messageFileRootsForThread(from.id, threadId).find((root) => root !== ATTACHMENTS_DIR))
        : error instanceof Error ? error.message : "could not attach that file";
      return json(res, status, { error: message });
    }
  }
  if (method === "POST" && path === "/api/internal/vm-exec") {
    const threadId = internalCapability.threadId;
    if (!connectorThread(internalSender.id, threadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const body = await readInternalBody();
    try {
      const vm = await attachmentVmForTurn(internalCapability); const vpsSlot = vm ? undefined : autoVmClaims.get(threadId);
      if (vpsSlot?.vps && vpsSlot.owner.generation === internalCapability.generation) { const gate = await computerCallGate(internalCapability); if (gate.held) return json(res, 409, { error: controlRefusal(gate) }); requireActiveInternalCapability(); const target = autoVmClaims.get(threadId)?.vps; if (target) return json(res, 200, await vpsContainerExec(target, typeof body.command === "string" ? body.command : "", { timeoutSeconds: typeof body.timeout_seconds === "number" ? body.timeout_seconds : undefined })); } if (!vm) return json(res, 409, { code: "no_vm_for_turn", error: "You have no Local VM or Self-hosted VPS desktop in this turn, so there is nowhere to run a command." });
      const runtime = (await containerRuntimeStatus()).runtime;
      requireActiveInternalCapability();
      if (!runtime || !internalCapabilityIsActive({ ...internalCapability, localVmTarget: vm }) ||
          sharedVm.snapshot(internalSender.id, threadId).held) {
        return json(res, 409, { error: "The Local VM is no longer available to this turn." });
      }
      const result = await containerExec(vm, typeof body.command === "string" ? body.command : "", {
        runtime,
        timeoutSeconds: typeof body.timeout_seconds === "number" ? body.timeout_seconds : undefined,
      });
      localVmIdleFor(vm).touch();
      return json(res, 200, !CLOUD_HOME && failedOnHostPath(body.command, result) ? { ...result, note: `That path is on this computer, and vm_exec runs only inside this bot's Private desktop. ${thisComputerSwitchFor(internalCapability, internalSender, "vm")}` } : result);
    } catch (error) {
      const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 500;
      return json(res, status, { error: error instanceof Error ? error.message : "could not run the command" });
    }
  }
  if (method === "GET" && path === "/api/internal/rooms") {
    const from = internalSender;
    const fromThreadId = internalCapability.threadId;
    if (!connectorThread(from.id, fromThreadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const rooms: Array<{ id: string; name: string; members: string[] }> = [];
    const unpostable: Array<{ name: string; reason: string }> = [];
    for (const group of store.groups) {
      if (group.dm || !group.memberIds.includes(from.id)) continue;
      const eligibility = roomPostEligibility(from, group, fromThreadId);
      if (!eligibility.ok) {
        unpostable.push({ name: group.name, reason: eligibility.error });
        continue;
      }
      rooms.push({
        id: group.id,
        name: group.name,
        members: group.memberIds
          .map((id) => store.bot(id))
          .filter((member): member is BotRecord => Boolean(member))
          .map((member) => member.name),
      });
    }
    return json(res, 200, { rooms: rooms.slice(0, 50), unpostable: unpostable.slice(0, 50) });
  }
};
