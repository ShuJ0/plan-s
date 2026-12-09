import { approvalModeFor, type ApprovalMode } from "../../../shared/approval-mode";
import { api, retryRequest } from "../api";
import { askResetBridge } from "@/lib/desktop";
import { MESSAGE_PAGE_SIZE } from "../message-history";
import { readOneBot } from "../bot-read";
import { duplicateBotProfile, restrictedCopyRequest } from "@/lib/bot-duplicate";
import { showCreatedPaused, stoppedAtBotLimit } from "@/lib/bot-limit";
import { t } from "@/lib/i18n";
import type { BotPatchQueue } from "../bot-patch-queue";
import type { Action, AppState, Bot, BotAnnouncement, TaskUpdatePatch } from "../store";
import type { ActionHandlers } from "./types";

type ApprovalBridge = {
  setMode(
    botId: string,
    mode: ApprovalMode,
    options?: { acknowledgeLocalAuto?: boolean; threadId?: string; threadOnly?: boolean; allThreads?: boolean; refreshPermissions?: boolean },
  ): Promise<BotAnnouncement>;
};

type TaskWrite = { botId: string; updatesDefault: boolean; promise: Promise<BotAnnouncement>; execution: Promise<unknown>; patch: TaskUpdatePatch };

export interface BotHandlerDeps {
  rawDispatch: (action: Action) => void;
  dispatch: (action: Action) => void;
  state: () => AppState;
  showError: (error: unknown) => void;
  showThreads: () => boolean;
  withTaskWrites: (bot: BotAnnouncement) => BotAnnouncement;
  botPatchQueue: BotPatchQueue;
  taskWrites: Map<string, TaskWrite>;
  persistTaskApproval: (
    botId: string,
    threadId: string,
    patch: TaskUpdatePatch,
    bridge: ApprovalBridge | undefined,
    request?: (path: string, init?: RequestInit) => Promise<{ bot: BotAnnouncement }>,
  ) => Promise<BotAnnouncement>;
  desktopApprovalBridge: () => ApprovalBridge | undefined;
  requestConfirmedBotDeletion: <Answer>(
    botId: string,
    requestDelete: (botId: string) => Promise<Answer>,
    onConfirmed: (botId: string, answer: Answer) => void,
  ) => Promise<void>;
  currentTaskBot: (bot: Bot, threadId?: string) => Bot;
}

/** Bot creation, edits, projects, deletions and per-conversation task settings. */
export function createBotHandlers(deps: BotHandlerDeps): ActionHandlers {
  const { rawDispatch, dispatch, state, showError, showThreads, withTaskWrites, botPatchQueue, taskWrites, persistTaskApproval, desktopApprovalBridge, requestConfirmedBotDeletion, currentTaskBot } = deps;
  let creatingBot = false;

  const persistTaskPatch = (botId: string, threadId: string, patch: TaskUpdatePatch) => {
    const previous = taskWrites.get(threadId);
    const defaults = patch.updateBotDefault || patch.approvalMode !== undefined
      ? [...taskWrites.values()].filter((write) => write.botId === botId) : [];
    const promise = Promise.all([previous?.promise, ...defaults.map((write) => write.promise)].map((save) => save?.catch(() => {})))
      .then(async () => {
        const askBridge = patch.resetApprovalToAsk ? askResetBridge() : undefined;
        if (askBridge) return askBridge.setMode(botId, "ask", {
          threadId, modelSelection: patch.modelSelection, updateBotDefault: Boolean(patch.updateBotDefault),
        });
        return persistTaskApproval(botId, threadId, patch, desktopApprovalBridge());
      });
    const execution = Promise.all([previous?.execution, promise]);
    void execution.catch(() => {});
    const pending = { botId, updatesDefault: Boolean(patch.updateBotDefault || previous?.updatesDefault), patch: { ...previous?.patch, ...patch }, promise, execution };
    taskWrites.set(threadId, pending);
    void pending.promise.then((bot) => {
      if (taskWrites.get(threadId) !== pending) return;
      taskWrites.delete(threadId);
      if (bot) rawDispatch({ type: "botPatched", bot: withTaskWrites(bot) });
    }).catch((error) => {
      showError(error);
      // Keep blocking sends while reconciliation fails (it is asked again) or a newer write owns this lane.
      if (taskWrites.get(threadId) === pending) {
        pending.patch = {};
        retryRequest(() => taskWrites.get(threadId) === pending, () => readOneBot(botId, MESSAGE_PAGE_SIZE).then((read) => {
          const bot = taskWrites.get(threadId) === pending ? read : null;
          if (bot) {
            rawDispatch({ type: "botPatched", bot: withTaskWrites(bot) });
            taskWrites.delete(threadId);
          }
        }));
      }
    });
  };

  return {
    newBot: (action) => {
      if (stoppedAtBotLimit(state())) return;
      // A double click lands before React paints the pending state.
      if (creatingBot || state().botCreationPending) return;
      creatingBot = true;
      rawDispatch({ type: "botCreationPending", on: true });
      void import("@/lib/new-bot")
        .then(({ makeNewBot }) => makeNewBot(action, state().bots, dispatch, showThreads()))
        .catch(showError)
        .finally(() => {
          creatingBot = false;
          rawDispatch({ type: "botCreationPending", on: false });
        });
    },
    duplicateBot: (action) => {
      if (stoppedAtBotLimit(state())) return;
      const source = state().bots.find((b) => b.id === action.botId);
      if (!source) return;
      const duplicateProfile = duplicateBotProfile(source);
      // A copy of a restricted bot is restricted from its first moment.
      api("/api/bots", {
        method: "POST",
        body: JSON.stringify(restrictedCopyRequest(source)),
      })
        .then(({ bot, paused }) =>
          api(`/api/bots/${bot.id}`, {
            method: "PATCH",
            body: JSON.stringify(duplicateProfile),
          }).then(({ bot: patched }) => {
            rawDispatch({ type: "botAdded", bot: { ...bot, ...patched, messages: bot.messages } });
            if (paused) showCreatedPaused(bot.id);
          }),
        )
        .catch(showError);
    },
    deleteBot: (action) => {
      rawDispatch({ type: "botDeletionPending", botId: action.botId, on: true });
      void requestConfirmedBotDeletion(
        action.botId,
        async (botId) => {
          // Flush first so an older debounced PATCH cannot land after a successful DELETE.
          await botPatchQueue.flush(botId);
          return api<{ notice?: string } | undefined>(`/api/bots/${botId}`, { method: "DELETE" });
        },
        (botId, answer) => {
          botPatchQueue.cancel(botId);
          rawDispatch({ type: "deleteBot", botId });
          if (answer?.notice) dispatch({ type: "notice", notice: { kind: "note", botName: null, text: answer.notice } });
        },
      )
        .catch(showError)
        .finally(() => rawDispatch({ type: "botDeletionPending", botId: action.botId, on: false }));
    },
    setModel: (action, context) => {
      const { botBeforeUpdate } = context;
      if (action.threadId) {
        persistTaskPatch(action.botId, action.threadId, {
          modelSelection: action.selection,
          ...(action.updateBotDefault ? { updateBotDefault: true } : {}),
          ...(action.resetApprovalToAsk ? { resetApprovalToAsk: true } : {}),
        });
        return;
      }
      if (botBeforeUpdate) {
        botPatchQueue.enqueue(
          action.botId,
          { modelSelection: action.selection, threadId: botBeforeUpdate.switchingTo ?? botBeforeUpdate.threadId },
          botBeforeUpdate,
        );
      }
    },
    updateTask: (action) => {
      persistTaskPatch(action.botId, action.threadId, action.patch);
    },
    refreshTaskPermissions: (action) => {
      const bot = state().bots.find((candidate) => candidate.id === action.botId);
      const task = bot?.tasks?.find((candidate) => candidate.threadId === action.threadId);
      if (!bot || !task) {
        showError(new Error(t("task.threadGone")));
        return;
      }
      const mode = approvalModeFor(bot);
      const current = approvalModeFor(currentTaskBot(bot, action.threadId));
      const acknowledgeLocalAuto = action.acknowledgeLocalAuto === true;
      const bridge = desktopApprovalBridge();
      const viaBridge = mode === "custom" || current === "custom" || (mode === "full" && bridge !== undefined);
      const refreshed = viaBridge
        ? bridge
          ? bridge.setMode(action.botId, mode, {
            threadId: action.threadId, threadOnly: true, refreshPermissions: true, acknowledgeLocalAuto,
          })
          : Promise.reject(new Error(t("approvalMode.needsDesktopApp")))
        : api<{ bot: BotAnnouncement }>(`/api/bots/${action.botId}/tasks/${action.threadId}`, {
          method: "PATCH",
          body: JSON.stringify({ refreshPermissions: true, ...(acknowledgeLocalAuto ? { acknowledgeLocalAuto: true } : {}) }),
        }).then((result) => result.bot);
      void refreshed.then((updated) => {
        if (updated) rawDispatch({ type: "botPatched", bot: withTaskWrites(updated) });
      }).catch(showError);
    },
    followBotModel: (action) => {
      void api<{ bot: BotAnnouncement; busy?: number }>(`/api/bots/${action.botId}/threads/follow-model`, { method: "POST", body: "{}" })
        .then(({ bot, busy }) => { rawDispatch({ type: "botPatched", bot: withTaskWrites(bot) }); action.onSettled?.({ busy: busy ?? 0 }); })
        .catch(showError);
    },
    createProject: (action) => {
      api(`/api/bots/${action.botId}/projects`, { method: "POST", body: JSON.stringify({ name: action.name, emoji: action.emoji }) })
        .then(({ bot, project }) => {
          dispatch({ type: "botPatched", bot });
          action.onCreated?.(project);
        }).catch((error) => { showError(error); action.onError?.(error instanceof Error ? error.message : String(error)); });
    },
    updateProject: (action) => {
      api(`/api/bots/${action.botId}/projects/${action.projectId}`, { method: "PATCH", body: JSON.stringify(action.patch) })
        .then(({ bot }) => { dispatch({ type: "botPatched", bot }); action.onSaved?.(); })
        .catch((error) => { showError(error); action.onError?.(error instanceof Error ? error.message : String(error)); });
    },
    deleteProject: (action) => {
      api(`/api/bots/${action.botId}/projects/${action.projectId}`, { method: "DELETE" })
        .then(({ bot }) => { dispatch({ type: "botPatched", bot }); action.onDeleted?.(); })
        .catch((error) => { showError(error); action.onError?.(error instanceof Error ? error.message : String(error)); });
    },
    reorderProjects: (action) => {
      api(`/api/bots/${action.botId}/projects/order`, { method: "PATCH", body: JSON.stringify({ projectIds: action.projectIds }) })
        .then(({ bot }) => { dispatch({ type: "botPatched", bot }); action.onSaved?.(); })
        .catch((error) => { showError(error); action.onError?.(error instanceof Error ? error.message : String(error)); });
    },
    updateBot: (action, context) => {
      const { botBeforeUpdate } = context;
      if (botBeforeUpdate) {
        botPatchQueue.enqueue(action.botId, action.patch, botBeforeUpdate);
      }
    },
  };
}
