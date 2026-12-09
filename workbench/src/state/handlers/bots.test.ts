// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppState, Bot, BotAnnouncement, TaskUpdatePatch } from "../store";
import type { HandlerContext } from "./types";
import { createBotHandlers } from "./bots";

const context: HandlerContext = { leafBeforeEdit: null, executionBotsBeforeAction: [] };
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const bot = (patch: Partial<Bot> = {}): Bot => ({ id: "b", threadId: "t", messages: [], tasks: [], ...patch }) as Bot;

function deps(state: Partial<AppState> = {}) {
  const taskWrites = new Map<string, { botId: string; updatesDefault: boolean; promise: Promise<BotAnnouncement>; execution: Promise<unknown>; patch: TaskUpdatePatch }>();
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
    state: () => ({ bots: [], groups: [], botCreationPending: false, computerStarts: {}, ...state }) as unknown as AppState,
    showError: vi.fn(),
    showThreads: () => true,
    withTaskWrites: (next: BotAnnouncement) => next,
    botPatchQueue,
    taskWrites,
    persistTaskApproval: vi.fn().mockResolvedValue(bot({ messages: [] }) as BotAnnouncement),
    desktopApprovalBridge: () => undefined,
    currentTaskBot: (candidate: Bot) => candidate,
    requestConfirmedBotDeletion: async <Answer>(
      botId: string,
      requestDelete: (botId: string) => Promise<Answer>,
      onConfirmed: (botId: string, answer: Answer) => void,
    ) => { onConfirmed(botId, await requestDelete(botId)); },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("bot action handlers", () => {
  it("registers exactly the bot actions that talk to the server", () => {
    expect(Object.keys(createBotHandlers(deps())).sort()).toEqual([
      "createProject",
      "deleteBot",
      "deleteProject",
      "duplicateBot",
      "followBotModel",
      "newBot",
      "refreshTaskPermissions",
      "reorderProjects",
      "setModel",
      "updateBot",
      "updateProject",
      "updateTask",
    ]);
  });

  it("batches a bot update against the bot as the action saw it", () => {
    const dispatch = deps();
    const before = bot({ switchingTo: "switching" });
    createBotHandlers(dispatch).updateBot!({ type: "updateBot", botId: "b", patch: { name: "New" } }, { ...context, botBeforeUpdate: before });

    expect(dispatch.botPatchQueue.enqueue).toHaveBeenCalledWith("b", { name: "New" }, before);
  });

  it("persists a conversation model choice through the task approval path and patches the saved bot", async () => {
    const dispatch = deps();
    const saved = bot({ messages: [] });
    dispatch.persistTaskApproval.mockResolvedValue(saved as BotAnnouncement);
    createBotHandlers(dispatch).setModel!(
      { type: "setModel", botId: "b", threadId: "t", selection: { instanceId: "ai", model: "m", effort: "high" }, updateBotDefault: true },
      context,
    );

    await vi.waitFor(() => expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "botPatched", bot: saved }));
    expect(dispatch.persistTaskApproval).toHaveBeenCalledWith(
      "b",
      "t",
      expect.objectContaining({ modelSelection: { instanceId: "ai", model: "m", effort: "high" }, updateBotDefault: true }),
      undefined,
    );
  });

  it("flushes queued edits before deleting a bot, then cancels them", async () => {
    const dispatch = deps();
    dispatch.botPatchQueue.flush.mockResolvedValue(null);
    const fetchMock = vi.fn().mockResolvedValue(answer({ notice: "Gone" }));
    vi.stubGlobal("fetch", fetchMock);
    createBotHandlers(dispatch).deleteBot!({ type: "deleteBot", botId: "b" }, context);

    await vi.waitFor(() => expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "deleteBot", botId: "b" }));
    expect(dispatch.botPatchQueue.flush.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]!);
    expect(dispatch.botPatchQueue.cancel).toHaveBeenCalledWith("b");
    expect(dispatch.dispatch).toHaveBeenCalledWith({ type: "notice", notice: { kind: "note", botName: null, text: "Gone" } });
  });

  it("patches a followed model answer in with the pending task writes", async () => {
    const dispatch = deps();
    const served = bot({ messages: [] });
    const writes = vi.fn((next: BotAnnouncement) => ({ ...next, title: "written" }));
    dispatch.withTaskWrites = writes as typeof dispatch.withTaskWrites;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer({ bot: served, busy: 2 })));
    const onSettled = vi.fn();
    createBotHandlers(dispatch).followBotModel!({ type: "followBotModel", botId: "b", onSettled }, context);

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledWith({ busy: 2 }));
    expect(writes).toHaveBeenCalledWith(served);
    expect(dispatch.rawDispatch).toHaveBeenCalledWith({ type: "botPatched", bot: { ...served, title: "written" } });
  });
});
