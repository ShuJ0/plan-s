import { describe, expect, it, vi } from "vitest";

import { PERSON_STOPPED_TURN_NAME } from "../../shared/client-cancel.ts";
import { runtimeNoticeTool } from "../chat-notices.ts";
import type { RuntimeEvent } from "../contracts.ts";
import type { BotRecord, Message, TaskRecord } from "../store.ts";
import { createTurnEvents, type TurnEventsDeps } from "./turn-events.ts";

const THREAD = "th";
const TURN = "turn-1";
const BOT = {
  id: "bot",
  name: "Scout",
  color: "#abc",
  alwaysAllow: [],
  modelSelection: { instanceId: "engine", model: "model" },
} as unknown as BotRecord;

let eventSeq = 0;
function event(rest: Record<string, unknown> & { type: RuntimeEvent["type"] }): RuntimeEvent {
  return { eventId: `e${++eventSeq}`, provider: "fake", threadId: THREAD, createdAt: "2026-01-01T00:00:00.000Z", ...rest } as unknown as RuntimeEvent;
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function world() {
  const rows = new Map<string, Message[]>();
  let ids = 0;
  let hideBot = false;
  const task = { threadId: THREAD, title: "Task", activity: "working", modelSelection: BOT.modelSelection } as unknown as TaskRecord;
  const store = {
    botByThread: (threadId: string) => (threadId === THREAD && !hideBot ? BOT : null),
    bot: (id: string) => (id === BOT.id ? BOT : undefined),
    groupByThread: () => undefined,
    group: () => undefined,
    taskByThread: () => task,
    patchTask: vi.fn(() => task),
    switchTaskModel: vi.fn(() => task),
    setTaskActivity: vi.fn(),
    addTaskUsage: vi.fn(),
    appendMessage: vi.fn((threadId: string, message: Omit<Message, "id" | "at">) => {
      const full = { id: `m${++ids}`, at: ids, ...message } as Message;
      rows.set(threadId, [...(rows.get(threadId) ?? []), full]);
      return full;
    }),
    patchMessage: vi.fn((threadId: string, id: string, patch: Partial<Message>) => {
      const list = rows.get(threadId) ?? [];
      const at = list.findIndex((row) => row.id === id);
      if (at < 0) return undefined;
      list[at] = { ...list[at]!, ...patch };
      return list[at];
    }),
    markTerminalAssistantMessage: vi.fn((threadId: string, turnId: string) =>
      (rows.get(threadId) ?? []).findLast((row) => row.turnId === turnId && row.role === "bot") ?? null),
    messagesFor: (threadId: string) => rows.get(threadId) ?? [],
    activePath: (threadId: string) => rows.get(threadId) ?? [],
    setResumeCursor: vi.fn(),
    suggestTaskLink: vi.fn(),
    insertMessageAfter: vi.fn(),
    setActivity: vi.fn(),
    roomActivities: { of: () => ({ busy: false }) },
  };
  const state = {
    ignore: false,
    stopped: false,
    goalTurns: [] as Array<{ token: symbol; turnId?: string; assistantItems: string[]; discard: boolean }>,
  };
  const turnAttachmentsByTurn = new Map<string, Array<{ kind: "image" | "file" | "audio"; path: string; mime: string; name?: string; text?: string; fromTool?: true }>>();
  const turnResourceOwners = new Map<string, { threadId: string; generation: string }>();
  const directTurnGenerationByThread = new Map<string, string>();
  const settlingTurns = new Set<string>();
  const turnAttachmentsKey = (threadId: string, turnId?: string) => `${threadId}:${turnId ?? "active"}`;
  const broadcast = vi.fn();
  const notify = vi.fn();
  const reportIncident = vi.fn();
  const releaseTurnResources = vi.fn();
  const releaseLocalVmThread = vi.fn();
  const vpsThreadEnded = vi.fn();
  const settleTrackedRequest = vi.fn();
  const drainQueuedSends = vi.fn();
  const bookTurnUsage = vi.fn();
  const scheduleTurnDigest = vi.fn(() => Promise.resolve());
  const finalScreenFrame = vi.fn(async () => null);
  const askCards = {
    settleWaitingOnPersonChips: vi.fn(),
    showWaitingOnPersonChip: vi.fn(),
    askedAgain: vi.fn(),
    ownQuestion: vi.fn(),
  };
  const goalTurns = {
    count: () => state.goalTurns.length,
    forEvent: () => state.goalTurns[0],
    remove: vi.fn((_threadId: string, turn: unknown) => { state.goalTurns = state.goalTurns.filter((one) => one !== turn); }),
    hasUnboundDiscarded: () => false,
    begin: vi.fn(),
    end: vi.fn(),
  };
  const peerLimitResend = { resend: vi.fn(() => false) };
  const limitTakeover = vi.fn(() => ({ noteRuntimeEvent: vi.fn(), firstIncident: vi.fn(() => false) }));
  const routinesHandle = vi.fn(() => null);
  const limitClockNote = vi.fn();
  const handoffEvents = { onEvent: vi.fn() };
  const roomSessionEvents = { onEvent: vi.fn() };
  const quotaSwitch = vi.fn(() => ({ turnFailed: vi.fn(async () => null), turnSucceeded: vi.fn() }));
  const signInResume = vi.fn(() => ({ waiting: vi.fn() }));
  const overrides: Record<string, unknown> = {
    store: store as unknown as TurnEventsDeps["store"],
    botForThread: () => BOT,
    shouldIgnoreProviderEvent: () => state.ignore,
    broadcast,
    notify,
    reportIncident,
    releaseTurnResources,
    releaseLocalVmThread,
    vpsThreadEnded,
    settleTrackedRequest,
    drainQueuedSends,
    bookTurnUsage,
    scheduleTurnDigest,
    finalScreenFrame,
    askCards,
    goalTurns,
    peerLimitResend,
    limitTakeover,
    quotaSwitch,
    signInResume,
    routines: () => ({ handleRuntimeEvent: routinesHandle }),
    handoffs: () => handoffEvents,
    roomSessions: () => roomSessionEvents,
    limitClock: () => ({ noteRuntimeEvent: limitClockNote }),
    runningTurnEngines: new Map(),
    savedSteps: { dispatch: { answering: () => false } },
    turnAttachmentsByTurn,
    turnResourceOwners,
    directTurnGenerationByThread,
    settlingTurns,
    turnAttachmentKey: turnAttachmentsKey,
    turnUsage: new Map(),
    turnContext: new Map(),
    turnPromptBytes: new Map(),
    turnTriggers: new Map(),
    liveTurnByThread: new Map(),
    lastReply: new Map(),
    stoppedTurns: new Map(),
    directRequestOwners: new Map(),
    directTurnBots: new Map(),
    settlingResourceOwners: new Map(),
    askMessageByRequest: new Map(),
    pendingCommandRules: new Map(),
    routedRoomReplies: new Map(),
    sessionModelByThread: new Map(),
    groupSpeakers: new Map(),
    nativeReviewNoticed: new Set(),
    reviewAnswerThreads: new Set(),
    turnStartedAt: new Map(),
    computerSelectionTurns: new Map(),
    localVmThreadTargets: new Map(),
    activeInternalGenerationByThread: new Map(),
    directTurnDispatchClaims: { get: () => undefined, released: () => Promise.resolve() },
    continueComputerSelection: vi.fn(() => false),
    coordinator: { assignerOf: () => undefined },
    activeRoutineRunForThread: () => null,
    routineSourceOwner: () => null,
    routineSourceThread: () => null,
    personStops: {
      stopped: () => state.stopped,
      stopper: () => undefined,
      turnStarted: vi.fn(),
      turnEnded: vi.fn(),
    },
    personWaits: { open: () => undefined, atTurnEnd: () => false },
    checkWork: { holds: () => false },
    doneNotice: { atTurnEnd: () => "quiet" },
    replyVoiceNotes: { turnSettled: vi.fn(async () => {}) },
    setupRecovery: { succeeded: vi.fn(), failed: vi.fn() },
    continueAfterLimit: { turnStopped: vi.fn() },
    automationReports: { runSettled: vi.fn() },
    watchdog: { setWaitingOnHuman: vi.fn() },
    mediaCards: { shownImages: () => 0 },
    engineImages: { land: vi.fn() },
    proactive: { fence: { answers: () => false } },
    questionRouting: { notAsked: () => undefined },
    liveApprovalMode: () => "ask",
    isUnattended: () => false,
    cloudGuestDriven: () => false,
    botApiThread: () => false,
    linkLimits: { held: () => null },
    engineMcpServers: () => ({}),
    teamConnections: { toolWhose: () => ({}) },
    mcpServersHost: { health: { engineFailed: vi.fn() } },
    connectionHealth: { toolStep: vi.fn(async () => {}) },
    commandAllowlist: { matches: () => false },
    cfg: { mcpServers: {}, profile: { name: "Person" } },
    CLOUD_TEAM: null,
    threadLanguage: () => "en",
    providerLabel: (provider: string) => provider,
    registry: { get: () => undefined },
    quickFallback: { routedModel: () => undefined },
    activeGroupSpeaker: () => undefined,
    groupUsageReader: { refresh: vi.fn() },
    roomMemberContexts: { record: vi.fn() },
    roomLimits: { selectionOf: () => undefined, noteEvent: vi.fn() },
    roomTurnLevels: { forRequest: (_threadId: string, _botId: string, own: () => unknown) => own() },
    publicGroupState: () => ({}),
    answerRequest: vi.fn(async () => ({})),
    confinedWhy: () => "confined",
    retiredProviderTurns: { has: () => false },
    unansweredApprovals: { record: vi.fn(), answered: vi.fn() },
    toolTurnMessages: { start: vi.fn(), take: vi.fn(() => undefined), end: vi.fn(), retire: vi.fn(), detach: vi.fn() },
    turnStops: { read: () => undefined, failureCause: () => undefined },
    screenPollers: { has: () => false },
  };
  const inert: unknown = new Proxy(function () {}, {
    get: () => inert,
    apply: () => inert,
  });
  const deps = new Proxy({}, {
    get: (_target, key) => (typeof key === "string" && key in overrides ? overrides[key] : inert),
  }) as TurnEventsDeps;
  return {
    deps,
    rows: (threadId = THREAD) => rows.get(threadId) ?? [],
    store,
    broadcast,
    notify,
    reportIncident,
    releaseTurnResources,
    releaseLocalVmThread,
    vpsThreadEnded,
    settleTrackedRequest,
    drainQueuedSends,
    bookTurnUsage,
    scheduleTurnDigest,
    finalScreenFrame,
    askCards,
    goalTurns,
    peerLimitResend,
    limitTakeover,
    quotaSwitch,
    signInResume,
    turnAttachmentsByTurn,
    turnResourceOwners,
    directTurnGenerationByThread,
    settlingTurns,
    turnAttachmentsKey,
    routinesHandle,
    limitClockNote,
    handoffEvents,
    roomSessionEvents,
    hideBot: (value: boolean) => { hideBot = value; },
    state,
    /** Lets the turns a bus listener starts (a digest, a screen frame) run their continuations. */
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

describe("the runtime event fold", () => {
  it("writes a fallback's confirmed model back to the selection the next turn reads", () => {
    const w = world();
    const fold = createTurnEvents(w.deps);
    fold.onEvent(event({ type: "session.started", sessionId: "s", model: "wire",
      modelFallback: { from: "model", to: "fallback", instanceId: "engine" }, turnId: TURN }));
    expect(w.store.switchTaskModel).toHaveBeenCalledWith(BOT.id, THREAD, { instanceId: "engine", model: "fallback" }, false, false);
  });

  it("writes a tool row, a reply row, and the turn's terminal state", async () => {
    const w = world();
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "turn.started", turnId: TURN }));
    expect(w.store.appendMessage).not.toHaveBeenCalled();

    fold.onEvent(event({ type: "item.started", itemType: "tool", itemId: "item-1", title: "Read", turnId: TURN }));
    expect(w.rows()[0]).toMatchObject({ role: "bot", kind: "activity", tool: { name: "Read" } });

    fold.onEvent(event({ type: "item.completed", itemType: "assistant_text", text: "Done.", turnId: TURN }));
    expect(w.rows().at(-1)).toMatchObject({ role: "bot", kind: "text", text: "Done.", turnId: TURN });

    fold.onEvent(event({ type: "turn.completed", ok: true, turnId: TURN }));
    expect(w.store.markTerminalAssistantMessage).toHaveBeenCalledWith(THREAD, TURN);
    expect(w.rows().some((row) => row.turnSucceeded === true)).toBe(true);
    await w.settle();
    expect(w.store.setTaskActivity).toHaveBeenCalledWith(BOT.id, THREAD, "idle");
    expect(w.releaseTurnResources).toHaveBeenCalledWith(undefined);
    expect(w.settleTrackedRequest).toHaveBeenCalledWith(THREAD);
    expect(w.settlingTurns.size).toBe(0);
  });

  it("shows one ask card for a repeated ask and settles that card once its request resolves", async () => {
    const w = world();
    const fold = createTurnEvents(w.deps);
    const asked = event({ type: "request.opened", requestType: "question", requestId: "req-1", tool: "ask", summary: "Which wording?", turnId: TURN });

    fold.onEvent(asked);
    expect(w.rows().filter((row) => row.kind === "options")).toHaveLength(1);
    expect(w.askCards.showWaitingOnPersonChip).toHaveBeenCalledTimes(1);
    expect(w.notify).toHaveBeenCalledTimes(1);

    fold.onEvent({ ...asked, eventId: "repeat" });
    expect(w.rows().filter((row) => row.kind === "options")).toHaveLength(1);
    expect(w.notify).toHaveBeenCalledTimes(1);

    fold.onEvent(event({ type: "request.resolved", requestId: "req-1", behavior: "answer", source: "user", turnId: TURN }));
    expect(w.rows().find((row) => row.kind === "options")?.card?.answered).toBe("answer");
    expect(w.askCards.settleWaitingOnPersonChips).toHaveBeenCalled();
    await w.settle();
  });

  it("holds a goal coordinator's text and image back, then releases only the visible text", () => {
    const w = world();
    const goalTurn = { token: Symbol("goal"), turnId: TURN, assistantItems: [] as string[], discard: false };
    w.state.goalTurns.push(goalTurn);
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "item.completed", itemType: "assistant_text", text: "Visible answer", turnId: TURN }));
    expect(w.rows()).toHaveLength(0);
    fold.onEvent(event({ type: "item.completed", itemType: "assistant_image", data: "bytes", turnId: TURN }));
    expect(w.rows()).toHaveLength(0);
    expect(w.broadcast).not.toHaveBeenCalled();

    goalTurn.assistantItems.push('<openmaus-goal>{"status":"completed","detail":"done"}</openmaus-goal>');
    goalTurn.assistantItems[0] = "Visible answer with sk-live-abcdefghijklmnop inside";
    fold.onEvent(event({ type: "turn.completed", ok: true, turnId: TURN }));

    const projected = w.broadcast.mock.calls.map(([payload]) => payload as { kind: string; event?: RuntimeEvent });
    const released = projected.find((payload) => payload.event?.eventId.endsWith("-goal-text"))?.event;
    expect(released).toMatchObject({ type: "item.completed", itemType: "assistant_text" });
    const releasedText = released && "text" in released ? released.text : "";
    expect(releasedText).not.toContain("sk-live-abcdefghijklmnop");
    expect(releasedText).toContain("Visible answer");
    expect(w.rows().at(-1)).toMatchObject({ role: "bot", kind: "text" });
    expect(w.rows().at(-1)?.text).toContain("Visible answer");
    expect(w.goalTurns.remove).toHaveBeenCalled();
  });

  it("runs its ordered sinks for a thread with neither bot nor room, and writes no row", () => {
    const w = world();
    w.hideBot(true);
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "turn.started", turnId: TURN }));
    expect(w.routinesHandle).toHaveBeenCalledTimes(1);
    expect(w.limitClockNote).toHaveBeenCalledTimes(1);
    expect(w.routinesHandle.mock.invocationCallOrder[0]!).toBeLessThan(w.limitClockNote.mock.invocationCallOrder[0]!);
    expect(w.handoffEvents.onEvent).not.toHaveBeenCalled();
    expect(w.roomSessionEvents.onEvent).not.toHaveBeenCalled();
    expect(w.store.appendMessage).not.toHaveBeenCalled();
  });

  it("keeps a generated image away from the routines and the bus while still handling the reply beside it", () => {
    const w = world();
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "item.completed", itemType: "assistant_image", data: "not-an-image", turnId: TURN }));
    expect(w.routinesHandle).not.toHaveBeenCalled();
    expect(w.broadcast).not.toHaveBeenCalled();

    fold.onEvent(event({ type: "item.completed", itemType: "assistant_text", text: "Done.", turnId: TURN }));
    expect(w.routinesHandle).toHaveBeenCalledTimes(1);
    expect(w.broadcast).toHaveBeenCalledTimes(1);
    expect(w.broadcast.mock.calls[0]![0]).toMatchObject({ kind: "runtime", event: { type: "item.completed", itemType: "assistant_text" } });
  });

  it("writes a runtime notice as the status row the person always sees", () => {
    const w = world();
    const fold = createTurnEvents(w.deps);
    const message = "Retired model ".repeat(30);

    fold.onEvent(event({ type: "runtime.notice", message, turnId: TURN }));

    expect(w.rows().at(-1)).toMatchObject({
      role: "bot", kind: "activity",
      tool: { ...runtimeNoticeTool({ message }), name: `notice: ${message.slice(0, 400)}` },
    });
    expect(runtimeNoticeTool({ message }).name).toBe(`notice: ${message.slice(0, 240)}`);
  });

  it("writes nothing for an ignored provider event and one stopped row for a person's stop", () => {
    const w = world();
    const fold = createTurnEvents(w.deps);

    w.state.ignore = true;
    fold.onEvent(event({ type: "turn.started", turnId: TURN }));
    expect(w.broadcast).not.toHaveBeenCalled();
    expect(w.store.appendMessage).not.toHaveBeenCalled();

    w.state.ignore = false;
    w.state.stopped = true;
    fold.onEvent(event({ type: "runtime.error", message: "The turn was interrupted", turnId: TURN }));
    expect(w.rows()).toHaveLength(1);
    expect(w.rows()[0]).toMatchObject({ role: "bot", kind: "activity", tool: { name: PERSON_STOPPED_TURN_NAME } });
  });

  it("lands a failed turn's parked files and releases the generation that owned its resources", async () => {
    const w = world();
    const audio = { kind: "audio" as const, path: "/tmp/note.mp3", mime: "audio/mpeg", text: "Half done." };
    w.turnAttachmentsByTurn.set(w.turnAttachmentsKey(THREAD, TURN), [audio]);
    const owner = { threadId: THREAD, generation: "gen-1" };
    w.turnResourceOwners.set(THREAD, owner);
    w.directTurnGenerationByThread.set(THREAD, "gen-1");
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "item.completed", itemType: "assistant_text", text: "Half done.", turnId: TURN }));
    fold.onEvent(event({ type: "turn.completed", ok: false, turnId: TURN, stopReason: "error" }));
    await w.settle();

    expect(w.turnAttachmentsByTurn.size).toBe(0);
    expect(w.rows().find((row) => row.kind === "text")?.attachments).toEqual([audio]);
    expect(w.releaseTurnResources).toHaveBeenCalledWith(owner);
    expect(w.releaseLocalVmThread).toHaveBeenCalledWith(THREAD);
    expect(w.vpsThreadEnded).toHaveBeenCalledWith(BOT.id, THREAD);
    expect(w.reportIncident).toHaveBeenCalledTimes(1);
    expect(w.settlingTurns.size).toBe(0);
  });

  it("settles a repeated turn end once while the first one's work is still settling", async () => {
    const w = world();
    const gate = deferred();
    w.scheduleTurnDigest.mockReturnValueOnce(gate.promise);
    const owner = { threadId: THREAD, generation: "gen-1" };
    w.turnResourceOwners.set(THREAD, owner);
    w.directTurnGenerationByThread.set(THREAD, "gen-1");
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "turn.completed", ok: true, turnId: TURN }));
    expect(w.settlingTurns.has(THREAD)).toBe(true);
    fold.onEvent(event({ type: "turn.completed", ok: true, turnId: TURN }));
    expect(w.releaseTurnResources).not.toHaveBeenCalled();

    gate.resolve();
    await w.settle();
    expect(w.releaseTurnResources).toHaveBeenCalledTimes(1);
    expect(w.settlingTurns.has(THREAD)).toBe(false);
  });

  it("never releases a replacement generation's computer, and does not settle its task", async () => {
    const w = world();
    const gate = deferred();
    w.scheduleTurnDigest.mockReturnValueOnce(gate.promise);
    const owner = { threadId: THREAD, generation: "gen-1" };
    w.turnResourceOwners.set(THREAD, owner);
    w.directTurnGenerationByThread.set(THREAD, "gen-1");
    const fold = createTurnEvents(w.deps);

    fold.onEvent(event({ type: "turn.completed", ok: true, turnId: TURN }));
    w.turnResourceOwners.set(THREAD, { threadId: THREAD, generation: "gen-2" });
    w.directTurnGenerationByThread.set(THREAD, "gen-2");
    gate.resolve();
    await w.settle();

    expect(w.releaseTurnResources).toHaveBeenCalledWith(owner);
    expect(w.releaseLocalVmThread).not.toHaveBeenCalled();
    expect(w.vpsThreadEnded).not.toHaveBeenCalled();
    expect(w.peerLimitResend.resend).toHaveBeenCalledWith(THREAD, "gen-1");
    expect(w.settlingTurns.size).toBe(0);
  });
});
