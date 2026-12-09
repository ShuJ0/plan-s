// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DataSheet } from "../../../shared/data-surface";
import type { AppState, Bot, Message } from "../store";
import type { HandlerContext } from "./types";
import { createChatHandlers } from "./chat";

const context: HandlerContext = { leafBeforeEdit: null, executionBotsBeforeAction: [] };
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const serverBot = (): Bot => ({ id: "b", threadId: "t", messages: [], tasks: [] }) as unknown as Bot;
const baseState = (patch: Partial<AppState> = {}) => ({
  bots: [], groups: [], forkPanel: null, pendingQueued: {}, config: null, transcripts: {}, ...patch,
}) as unknown as AppState;

function deps(patch: Partial<AppState> = {}) {
  const state = baseState(patch);
  const botPatchQueue = {
    enqueue: vi.fn(),
    flush: vi.fn().mockResolvedValue(null),
    flushAll: vi.fn(),
    overlayFor: vi.fn(() => ({})),
    cancel: vi.fn(),
    revive: vi.fn(),
    dispose: vi.fn(),
  };
  return {
    rawDispatch: vi.fn(),
    dispatch: vi.fn(),
    state: () => state,
    getState: () => state,
    showError: vi.fn(),
    waitForExecutionSettings: vi.fn().mockResolvedValue(undefined),
    withTaskWrites: (bot: import("../store").BotAnnouncement) => bot,
    botPatchQueue,
    selectionRevision: { current: 0 },
    cardMessages: vi.fn(),
    dataSheetFromResponse: vi.fn(() => ({}) as DataSheet),
    dataTablesFromResponse: vi.fn(() => []),
    currentTaskBot: (bot: Bot) => bot,
    switchMessageCount: 80,
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("chat action handlers", () => {
  it("registers exactly the chat and room actions that talk to the server", () => {
    expect(Object.keys(createChatHandlers(deps()).handlers).sort()).toEqual([
      "answerCard",
      "archiveGroupTask",
      "cancelGroupQueued",
      "cancelQueued",
      "createGroup",
      "decideRequest",
      "deleteGroup",
      "deleteGroupTask",
      "deleteTask",
      "dismissCard",
      "editMessage",
      "forkMessage",
      "interrupt",
      "interruptGroup",
      "loadDataSheet",
      "loadOlderMessages",
      "markUnread",
      "newGroupTask",
      "newTask",
      "notice",
      "openDataResult",
      "openForkPanel",
      "patchGroup",
      "pinGroupTask",
      "regenerateTaskTitle",
      "renameGroupTask",
      "renameTask",
      "select",
      "send",
      "sendGroup",
      "setConversationTurnLimit",
      "setGroupHold",
      "steerGroupQueued",
      "steerQueued",
      "switchBranch",
      "switchGroupTask",
      "switchTask",
    ]);
  });

  it("posts a send with its pinned conversation and records the served copy", async () => {
    const dispatch = deps({ bots: [serverBot()] });
    const served: Message = { id: "m1", role: "user", text: "hi", sendId: "s1" } as Message;
    const fetchMock = vi.fn().mockResolvedValue(answer({ message: served, threadId: "t" }));
    vi.stubGlobal("fetch", fetchMock);
    createChatHandlers(dispatch).handlers.send!(
      { type: "send", botId: "b", text: "hi", threadId: "t", sendId: "s1" },
      { ...context, botBeforeSend: serverBot() },
    );

    await vi.waitFor(() => expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "messageAdded", threadId: "t", message: served }));
    expect(dispatch.waitForExecutionSettings).toHaveBeenCalledWith([serverBot()], "t");
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toMatchObject({ text: "hi", threadId: "t", sendId: "s1" });
    expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "forkPanelMessage", threadId: "t", message: served });
  });

  it("removes a queued message only after the server confirms the cancellation", async () => {
    let confirm!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => { confirm = done; })));
    const dispatch = deps();
    const onCancelled = vi.fn();
    createChatHandlers(dispatch).handlers.cancelQueued!(
      { type: "cancelQueued", botId: "b", queueId: "q1", threadId: "t", onCancelled },
      context,
    );

    expect(dispatch.rawDispatch).not.toHaveBeenCalled();
    confirm(answer({}));
    await vi.waitFor(() => expect(onCancelled).toHaveBeenCalledTimes(1));
    expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "cancelQueued", botId: "b", queueId: "q1", threadId: "t", onCancelled });
  });

  it("opens a blank chat by handing the action to the reducer with a new session", () => {
    const dispatch = deps();
    const chat = createChatHandlers(dispatch);

    expect(chat.runNewChat({ type: "newTask", botId: "b" })).toBe(true);
    expect(dispatch.rawDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "newTask", botId: "b", blankChat: 1 }));
  });

  it("keeps an unread marker going to the server without touching state", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer({}));
    vi.stubGlobal("fetch", fetchMock);
    const dispatch = deps();
    createChatHandlers(dispatch).handlers.markUnread!({ type: "markUnread", botId: "b" }, context);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ unread: true });
    expect(dispatch.rawDispatch).not.toHaveBeenCalled();
  });
});
