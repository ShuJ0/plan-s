import { api, ApiError } from "../api";
import { answerResponse, dismissResponse } from "@/lib/card-answer";
import { DATA_ROUTES, type DataSheet, type DataTable } from "../../../shared/data-surface";
import { reviewedSkillSha256, skillRequestBehavior } from "../../../shared/skill-request";
import { randomUuid } from "@/lib/random-uuid";
import { serverFetch } from "@/lib/relay-server";
import { roomFeedShows } from "@/lib/room-feed";
import { sendStop } from "@/lib/stop-turn";
import { cancelGroupQueued, steerGroupQueued } from "../group-queue-actions";
import { loadOlderPage } from "../message-history";
import { createNewChat } from "../new-chat";
import { createNewTaskOnce } from "../new-task-once";
import { sendArrived, sendReconciled } from "../optimistic-send";
import { roomAnswers } from "../room-frames";
import { savedStateAction, type SavedOwner, type SavedSnapshot } from "../saved-state";
import { runForkEffect } from "../fork-panel";
import { noUsableEngine } from "@/lib/engine-availability";
import { t } from "@/lib/i18n";
import type { BotPatchQueue } from "../bot-patch-queue";
import type { Action, AppState, Bot, BotAnnouncement, Group, Message, OptionCardData } from "../store";
import type { ActionHandlers } from "./types";

type SelectAction = Extract<Action, { type: "select" | "openDataResult" }>;
type TaskAction = Extract<Action, { type: "newTask" | "switchTask" }>;
type ForkAction = Extract<Action, { type: "forkMessage" | "openForkPanel" }>;
type GroupTaskEdit = Extract<Action, { type: "renameGroupTask" | "pinGroupTask" | "archiveGroupTask" | "setConversationTurnLimit" }>;

export interface ChatHandlerDeps {
  rawDispatch: (action: Action) => void;
  dispatch: (action: Action) => void;
  state: () => AppState;
  getState: () => AppState;
  showError: (error: unknown) => void;
  waitForExecutionSettings: (expectedBots: Bot[], threadId?: string) => Promise<void>;
  withTaskWrites: (bot: BotAnnouncement) => BotAnnouncement;
  botPatchQueue: BotPatchQueue;
  selectionRevision: { current: number };
  cardMessages: (state: AppState, botId: string, groupId?: string, threadId?: string) => Message[] | undefined;
  dataSheetFromResponse: (body: unknown, botId: string) => DataSheet;
  dataTablesFromResponse: (body: unknown) => DataTable[];
  currentTaskBot: (bot: Bot, threadId?: string) => Bot;
  switchMessageCount: number;
}

export interface ChatHandlers {
  handlers: ActionHandlers;
  /** The blank-chat effects, answering true for an action they took; the provider calls this before its own reducer. */
  runNewChat: (action: Action) => boolean;
}

/** Messages, cards, requests, conversations and rooms: everything the open chat writes through the server. */
export function createChatHandlers(deps: ChatHandlerDeps): ChatHandlers {
  const { rawDispatch, dispatch, state, getState, showError, waitForExecutionSettings, withTaskWrites, botPatchQueue, selectionRevision, cardMessages, dataSheetFromResponse, dataTablesFromResponse, currentTaskBot, switchMessageCount } = deps;
  const navigation = new Map<string, number>();
  const olderPagesInFlight = new Set<string>();
  const newTaskOnce = createNewTaskOnce();
  const roomAnswer = roomAnswers(state, rawDispatch);
  const runNewChat = createNewChat({
    state: getState, rawDispatch, dispatch, showError,
    settled: (botId, threadId) => waitForExecutionSettings(state().bots.filter((bot) => bot.id === botId), threadId),
    navigated: (botId) => navigation.set(botId, (navigation.get(botId) ?? 0) + 1),
    create: (botId, projectId) => botPatchQueue.flush(botId).then(() => api<{ bot: Bot }>(`/api/bots/${botId}/tasks`, { method: "POST", body: JSON.stringify({ projectId }) })),
  });
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  const showSavedState = (owner: SavedOwner) => (error: unknown) => {
    showError(error);
    void api<SavedSnapshot>("/api/bots?messages=0").then((snapshot) => {
      const saved = savedStateAction(owner, snapshot);
      if (saved?.type === "botPatched") rawDispatch({ ...saved, bot: withTaskWrites({ ...saved.bot, ...botPatchQueue.overlayFor(saved.bot.id) }) });
      else if (saved) rawDispatch(saved);
    }).catch(() => {});
  };
  const cardTarget = (action: { botId: string; messageId: string; threadId?: string; groupId?: string }) => {
    const host = action.groupId
      ? state().groups.find((g) => g.id === action.groupId)
      : state().bots.find((b) => b.id === action.botId);
    return { host, card: cardMessages(state(), action.botId, action.groupId, action.threadId)?.find((m) => m.id === action.messageId)?.card, inRoom: !!action.groupId };
  };
  const persistCard = (botId: string, messageId: string, patch: Partial<OptionCardData>, threadId?: string) => {
    serverFetch(`/api/bots/${botId}/cards/${messageId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...patch, threadId }),
    }).catch(() => {});
  };

  const selectThread = (action: SelectAction) => {
    const id = action.type === "select" ? action.id : action.botId;
    const bot = state().bots.find((b) => b.id === id);
    const group = state().groups.find((g) => g.id === id);
    if (bot?.unread) {
      api(`/api/bots/${id}/read`, { method: "POST", body: JSON.stringify({ threadId: bot.threadId }) }).catch(() => {});
    } else if (!roomFeedShows(state().config, group) && (group?.tasks?.find((task) => task.threadId === group.threadId)?.unread ?? group?.unread)) {
      api(`/api/groups/${id}/read`, { method: "POST" }).catch(() => {});
    }
  };

  const switchTask = (action: TaskAction) => {
    const settle: ((failure: string | null) => void) | null = action.type === "newTask" ? newTaskOnce(action, () => dispatch(action)) : () => {};
    if (!settle) return;
    const revision = (navigation.get(action.botId) ?? 0) + 1;
    navigation.set(action.botId, revision);
    const selectedAtStart = selectionRevision.current;
    const ready = action.type === "newTask"
      ? botPatchQueue.flush(action.botId)
      : Promise.resolve();
    void ready.then(() => api<{ bot: Bot }>(action.type === "newTask"
      ? `/api/bots/${action.botId}/tasks`
      : `/api/bots/${action.botId}/tasks/${action.threadId}${action.whole ? (action.auto ? "?seen=0" : "") : `?messages=${switchMessageCount}${action.auto ? "&seen=0" : ""}`}`, { method: "POST", body: JSON.stringify(action.type === "newTask" ? { projectId: action.projectId, cwd: action.cwd } : {}) }))
      .then((r) => {
        if (action.type === "newTask") { settle(null); action.onCreated?.(); }
        if (navigation.get(action.botId) !== revision) return;
        if (!r?.bot) { if (action.type === "switchTask") rawDispatch({ type: "switchTaskFailed", botId: action.botId, threadId: action.threadId }); return; }
        const selectsAfterCreation = action.type === "newTask" && action.cwd !== undefined;
        if (selectsAfterCreation && selectionRevision.current !== selectedAtStart) return;
        dispatch({ type: "taskSwitched", bot: r.bot });
        if (selectsAfterCreation) rawDispatch({ type: "select", id: action.botId });
      })
      .catch((error) => {
        if (action.type === "switchTask" && navigation.get(action.botId) === revision) {
          rawDispatch({ type: "switchTaskFailed", botId: action.botId, threadId: action.threadId });
        }
        const message = error instanceof Error ? error.message : String(error);
        settle(message);
        if (action.type === "newTask" && action.onError) action.onError(message);
        else if (action.type === "switchTask" && error instanceof ApiError && error.status === 404) rawDispatch({ type: "notice", notice: { kind: "thread-gone", botName: null } }); else showError(error);
      });
  };

  const fork = (action: ForkAction) => {
    runForkEffect(action, dispatch, rawDispatch, showError);
  };

  const patchGroupTask = (action: GroupTaskEdit) => {
    const body = action.type === "renameGroupTask" ? { title: action.title }
      : action.type === "pinGroupTask" ? { pinned: action.pinned }
      : action.type === "archiveGroupTask" ? { archivedAt: action.archivedAt } : { turnTimeoutMinutes: action.minutes };
    const path = action.type === "setConversationTurnLimit" && action.dm ? `/api/groups/${action.groupId}` : `/api/groups/${action.groupId}/tasks/${action.threadId}`;
    api(path, { method: "PATCH", body: JSON.stringify(body) }).catch(showSavedState({ groupId: action.groupId }));
  };

  const handlers: ActionHandlers = {
    loadOlderMessages: (action) => {
      loadOlderPage(action, getState(), olderPagesInFlight, rawDispatch, showError);
    },
    notice: (action) => {
      if (noticeTimer !== undefined) clearTimeout(noticeTimer);
      noticeTimer = action.notice ? setTimeout((shown) => { if (getState().notice === shown) rawDispatch({ type: "notice", notice: null }); }, action.notice.kind === "note" ? 20_000 : 6000, action.notice) : undefined;
    },
    loadDataSheet: (action) => {
      api(DATA_ROUTES.sheet(action.botId))
        .then((body) => rawDispatch({ type: "dataSheet", sheet: dataSheetFromResponse(body, action.botId), tables: dataTablesFromResponse(body) }))
        .catch((error) => (action.onError ?? showError)(error instanceof Error ? error.message : String(error)));
    },
    cancelQueued: (action) => {
      void api(`/api/bots/${action.botId}/queue/${action.queueId}`, { method: "DELETE", body: JSON.stringify({ threadId: action.threadId }) })
        .then(() => {
          rawDispatch(action);
          action.onCancelled?.();
        })
        .catch(showError);
    },
    steerQueued: (action) => {
      void api(`/api/bots/${action.botId}/queue/${action.queueId}/steer`, { method: "POST", body: JSON.stringify({ threadId: action.threadId }) })
        .then((body) => {
          if (body?.steered === true && Array.isArray(body.messages) && typeof body.threadId === "string") {
            for (const message of body.messages) {
              rawDispatch({ type: "messageAdded", threadId: body.threadId, message });
            }
            for (const queueId of body.queueIds ?? []) {
              rawDispatch({ type: "consumePendingQueued", threadId: body.threadId, queueId });
            }
          } else if (body?.queued === true && body.blockedBy === "images") {
            dispatch({ type: "notice", notice: { kind: "steer-images", botName: null, threadId: body.threadId } });
          }
          action.onSettled?.();
        })
        .catch((error) => {
          showError(error);
          action.onError?.();
        });
    },
    cancelGroupQueued: (action) => {
      cancelGroupQueued(action, { dispatch: rawDispatch, notice: dispatch, showError });
    },
    steerGroupQueued: (action) => {
      steerGroupQueued(action, { dispatch: rawDispatch, notice: dispatch, showError });
    },
    send: (action, context) => {
      const { botBeforeSend, quizBeforeSend } = context;
      const threadId =
        action.threadId ?? state().bots.find((bot) => bot.id === action.botId)?.threadId;
      const sendId = action.sendId ?? randomUuid();
      if (noUsableEngine(state())) {
        if (threadId) rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
        rawDispatch({ type: "notice", notice: { kind: "note", botName: null, text: t("configureAi.sendBlocked"), threadId } });
        action.onError?.();
        return;
      }
      if (quizBeforeSend) persistCard(action.botId, quizBeforeSend.id, { dismissed: true });
      const arrived = () => {
        const panel = state().forkPanel;
        return sendArrived(panel?.kind === "bot" && panel.ownerId === action.botId && panel.threadId === threadId
          ? panel.messages : state().bots.find((bot) => bot.id === action.botId && bot.threadId === threadId)?.messages, sendId);
      };
      void waitForExecutionSettings(botBeforeSend ? [botBeforeSend] : [], threadId)
        .then(() => sendReconciled(() => api(`/api/bots/${action.botId}/messages`, {
            method: "POST",
            body: JSON.stringify({ text: action.text, replyToId: action.replyToId, threadId, sendId, ...(action.dataContext ? { dataContext: action.dataContext } : {}), ...(action.pointed?.length ? { pointed: action.pointed } : {}), ...(action.openPage ? { openPage: action.openPage } : {}), ...(action.mode === "goal" ? { mode: "goal" } : {}), ...(action.followUp ? { followUp: action.followUp } : {}), ...(action.mentions?.length ? { mentions: action.mentions } : {}) }),
          }), arrived))
        .then((sent) => {
          if (!("body" in sent)) return;
          const body = sent.body;
          if (body?.message && typeof body.threadId === "string") {
            rawDispatch({ type: "messageAdded", threadId: body.threadId, message: body.message });
            rawDispatch({ type: "forkPanelMessage", threadId: body.threadId, message: body.message });
          }
          if (body?.queued && typeof body.threadId === "string" && typeof body.queueId === "string") {
            rawDispatch({ type: "optimisticMessageRemoved", threadId: body.threadId, sendId });
            rawDispatch({
              type: "pendingQueued",
              threadId: body.threadId,
              queueId: body.queueId,
              text: action.text,
              reason: body.reason === "capacity" || body.reason === "group-turn" ? body.reason : undefined,
            });
            if (body.blockedBy === "images") dispatch({ type: "notice", notice: { kind: "steer-images", botName: null, threadId: body.threadId } });
          }
        })
        .catch((error) => {
          if (threadId) {
            rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
          }
          showError(error);
          action.onError?.();
        });
    },
    editMessage: (action, context) => {
      const { executionBotsBeforeAction, leafBeforeEdit } = context;
      const threadId =
        action.threadId ?? state().bots.find((bot) => bot.id === action.botId)?.threadId;
      const sendId = action.sendId ?? randomUuid();
      void waitForExecutionSettings(executionBotsBeforeAction, threadId)
        .then(() => api(`/api/bots/${action.botId}/messages/${action.messageId}/edit`, {
          method: "POST",
          body: JSON.stringify({ text: action.text.trim(), threadId, sendId }),
        }))
        .then((body) => {
          if (body?.message && threadId) {
            rawDispatch({ type: "messageAdded", threadId, message: body.message });
          }
        })
        .catch((error) => {
          if (threadId) {
            rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId, restoreLeafId: leafBeforeEdit });
          }
          showError(error);
        });
    },
    switchBranch: (action) => {
      api(`/api/bots/${action.botId}/active-branch`, {
        method: "POST",
        body: JSON.stringify({ messageId: action.messageId, threadId: action.threadId }),
      }).catch(showError);
    },
    decideRequest: (action, context) => {
      const { executionBotsBeforeAction } = context;
      const respond = () =>
        api(`/api/threads/${action.threadId}/respond`, {
          method: "POST",
          body: JSON.stringify({
            requestId: action.requestId,
            behavior: action.behavior,
            message: action.message,
            reviewedSha256: action.reviewedSha256,
            always: action.always,
            rememberCommand: action.rememberCommand,
          }),
        });
      void waitForExecutionSettings(executionBotsBeforeAction, action.threadId)
        .then(async () => {
          if (action.alwaysAllow) {
            const bot = state().bots.find((candidate) => candidate.id === action.alwaysAllow?.botId);
            const owner = bot?.tasks?.some((task) => task.threadId === action.threadId);
            const next = [...new Set([...(bot ? currentTaskBot(bot, action.threadId).alwaysAllow ?? [] : []), action.alwaysAllow.key])];
            // Save the grant BEFORE releasing the bot: it may ask again within milliseconds. A grant that was not
            // saved leaves the request waiting (the catch below), never allowed as if it had been remembered.
            await api(owner ? `/api/bots/${action.alwaysAllow.botId}/always-allow` : `/api/bots/${action.alwaysAllow.botId}`, {
              method: owner ? "POST" : "PATCH",
              body: JSON.stringify(owner ? { threadId: action.threadId, allowKey: action.alwaysAllow.key } : { alwaysAllow: next }),
            });
          }
          const response = await respond();
          if (response?.settlementPending && typeof response.message === "string") {
            showError(new Error(response.message));
          }
        })
        .catch((error) => {
          // A failed settings flush or grant save stops the response so work never resumes under a stale approval level.
          showError(error);
          action.onError?.(error instanceof Error ? error.message : String(error));
        });
    },
    answerCard: (action, context) => {
      const { executionBotsBeforeAction } = context;
      const { host, card, inRoom } = cardTarget(action);
      void waitForExecutionSettings(executionBotsBeforeAction, action.threadId)
        .then(() => {
          if (card?.requestId && host) {
            const response = card.skillRequest
              ? { behavior: skillRequestBehavior(action.answer) }
              : answerResponse(card, action.answer);
            return api(`/api/threads/${action.threadId ?? host.threadId}/respond`, {
              method: "POST",
              body: JSON.stringify({
                requestId: card.requestId,
                ...response,
                reviewedSha256: response.behavior === "allow" && card.skillRequest
                  ? reviewedSkillSha256(card.skillRequest)
                  : undefined,
              }),
            });
          }
          if (inRoom) return;
          persistCard(action.botId, action.messageId, { answered: action.answer, dismissed: true }, action.threadId);
          return api(`/api/bots/${action.botId}/messages`, {
            method: "POST",
            body: JSON.stringify({ text: action.answer, threadId: action.threadId }),
          });
        })
        .catch((error) => {
          if (card?.requestId && host) {
            rawDispatch({ type: "answerCardFailed", botId: action.botId, messageId: action.messageId, answer: action.answer, threadId: action.threadId, groupId: action.groupId });
          }
          showError(error);
        });
    },
    dismissCard: (action) => {
      const { host, card, inRoom } = cardTarget(action);
      if (card?.requestId && host) {
        api(`/api/threads/${action.threadId ?? host.threadId}/respond`, {
          method: "POST",
          body: JSON.stringify({ requestId: card.requestId, ...dismissResponse(card) }),
        }).catch(() => {});
      } else if (!inRoom) {
        persistCard(action.botId, action.messageId, { dismissed: true }, action.threadId);
      }
    },
    markUnread: (action) => {
      api(`/api/bots/${action.botId}`, { method: "PATCH", body: JSON.stringify({ unread: true }) }).catch(() => {});
    },
    openDataResult: selectThread,
    select: selectThread,
    createGroup: (action) => {
      api(`/api/groups`, {
        method: "POST",
        body: JSON.stringify({
          memberIds: action.memberIds,
          name: action.name,
          section: action.section,
          setup: action.setup,
        }),
      })
        .then(({ group }) => {
          rawDispatch({ type: "groupPatched", group });
          rawDispatch({ type: "select", id: group.id });
        })
        .catch(showError);
    },
    sendGroup: (action, context) => {
      const { executionBotsBeforeAction } = context;
      const threadId =
        action.threadId ?? state().groups.find((group) => group.id === action.groupId)?.threadId;
      const sendId = action.sendId ?? randomUuid();
      if (noUsableEngine(state())) {
        if (threadId) rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
        rawDispatch({ type: "notice", notice: { kind: "note", botName: null, text: t("configureAi.sendBlocked"), threadId } });
        action.onError?.();
        return;
      }
      const arrived = () => {
        const panel = state().forkPanel;
        return sendArrived(panel?.kind === "group" && panel.ownerId === action.groupId && panel.threadId === threadId
          ? panel.messages : state().groups.find((group) => group.id === action.groupId && group.threadId === threadId)?.messages, sendId);
      };
      void waitForExecutionSettings(executionBotsBeforeAction)
        .then(() => sendReconciled(() => api(`/api/groups/${action.groupId}/messages`, {
          method: "POST",
          body: JSON.stringify({
            text: action.text,
            replyToId: action.replyToId,
            threadId,
            sendId,
            mode: action.mode ?? "chat", ...(action.mentions?.length ? { mentions: action.mentions } : {}), ...(action.pointed?.length ? { pointed: action.pointed } : {}),
          }),
        }), arrived))
        .then((sent) => {
          if (!("body" in sent)) return;
          const body = sent.body;
          if (body?.message && typeof body.threadId === "string") {
            rawDispatch({ type: "messageAdded", threadId: body.threadId, message: body.message });
            rawDispatch({ type: "forkPanelMessage", threadId: body.threadId, message: body.message });
          }
          if (
            body?.queued &&
            typeof body.threadId === "string" &&
            typeof body.queueId === "string"
          ) {
            rawDispatch({
              type: "optimisticMessageRemoved",
              threadId: body.threadId,
              sendId,
            });
            rawDispatch({
              type: "pendingQueued",
              threadId: body.threadId,
              queueId: body.queueId,
              text: action.text,
            });
            // "Sending while a bot works" applies in rooms too: a fresh queue head is handed to the running
            // turn, quietly. One that cannot steer (a message ahead of it, the turn just ended) stays queued.
            const ahead = (state().pendingQueued[body.threadId] ?? []).some((entry) => entry.queueId !== body.queueId);
            if (action.followUp === "steer" && !ahead) {
              dispatch({ type: "steerGroupQueued", groupId: action.groupId, threadId: body.threadId, queueId: body.queueId, quiet: true });
            }
          }
        })
        .catch((error) => {
          if (threadId) {
            rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
          }
          showError(error);
          action.onError?.();
        });
    },
    patchGroup: (action) => {
      api(`/api/groups/${action.groupId}`, {
        method: "PATCH",
        body: JSON.stringify(action.patch),
      }).catch(showSavedState({ groupId: action.groupId }));
    },
    deleteGroup: (action) => {
      api(`/api/groups/${action.groupId}`, { method: "DELETE" }).catch(showError);
    },
    interrupt: (action) => {
      sendStop(api, action, showError);
    },
    newTask: switchTask,
    switchTask,
    forkMessage: fork,
    openForkPanel: fork,
    renameTask: (action) => {
      api(`/api/bots/${action.botId}/tasks/${action.threadId}`, {
        method: "PATCH",
        body: JSON.stringify({ title: action.title }),
      }).catch(showSavedState({ botId: action.botId }));
    },
    regenerateTaskTitle: (action) => {
      api(`/api/bots/${action.botId}/tasks/${action.threadId}/title`, { method: "POST" })
        .then(() => action.onSettled?.(true))
        .catch((error) => { showError(error); action.onSettled?.(false); });
    },
    deleteTask: (action) => {
      api<{ bot?: BotAnnouncement }>(`/api/bots/${action.botId}/tasks/${action.threadId}`, { method: "DELETE" })
        .then((r) => r?.bot && dispatch({ type: "botPatched", bot: r.bot }))
        .catch(showError);
    },
    newGroupTask: (action) => {
      api<{ group?: Partial<Group> & { id: string } }>(`/api/groups/${action.groupId}/tasks`, { method: "POST", body: "{}" })
        .then(roomAnswer(action.groupId, true))
        .catch(showError);
    },
    switchGroupTask: (action) => {
      api<{ group?: Partial<Group> & { id: string } }>(`/api/groups/${action.groupId}/tasks/${action.threadId}?messages=${switchMessageCount}`, { method: "POST" })
        .then(roomAnswer(action.groupId, true))
        .catch((error) => (error instanceof ApiError && error.status === 404 ? rawDispatch({ type: "notice", notice: { kind: "thread-gone", botName: null } }) : showError(error)));
    },
    renameGroupTask: patchGroupTask,
    pinGroupTask: patchGroupTask,
    archiveGroupTask: patchGroupTask,
    setConversationTurnLimit: patchGroupTask,
    deleteGroupTask: (action) => {
      api<{ group?: Partial<Group> & { id: string } }>(`/api/groups/${action.groupId}/tasks/${action.threadId}`, { method: "DELETE" })
        .then(roomAnswer(action.groupId, false))
        .catch(showError);
    },
    setGroupHold: (action) => {
      api<{ group?: Partial<Group> & { id: string } }>(`/api/groups/${action.groupId}/holds`, {
        method: "POST",
        body: JSON.stringify({ botId: action.botId, held: action.held }),
      })
        .then(roomAnswer(action.groupId, false))
        .catch(showError);
    },
    interruptGroup: (action) => {
      api(`/api/groups/${action.groupId}/interrupt`, {
        method: "POST",
        body: action.threadId ? JSON.stringify({ threadId: action.threadId }) : undefined,
      }).catch((error) => {
        showError(error);
        action.onError?.();
      });
    },
  };

  return { handlers, runNewChat };
}
