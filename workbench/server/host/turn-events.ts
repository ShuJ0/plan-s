// The runtime event fold. server/index.ts builds the deps and is the only composition root;
// this module never imports it.

import { assistantTranscript, errorTranscript } from "../../shared/client-cancel.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { bridgedToolTitle } from "../agents-bridge-switch.ts";
import { deleteAttachment, saveImage } from "../attachments.ts";
import { approvalHeldNote, approvalHeldReason, autoVerdict, deliverFullAccessApproval, undeliveredApprovalTool } from "../auto-approve.ts";
import { routineRunNeedsReview } from "../automation-reports.ts";
import { mcpReconnectLine, retryBrokeredMcp } from "../bot-box/broker-mcp.ts";
import { LINK_ACTION_DENIED } from "../bot-link/far-side.ts";
import { runtimeNoticeTool } from "../chat-notices.ts";
import { commandAllowlistCandidate } from "../command-allowlist.ts";
import { DATA_DIR } from "../config.ts";
import { compactionReading } from "../context-budget.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { appendDecision } from "../decision-log.ts";
import { RETRY_MAX_ATTEMPTS } from "../drivers/retry.ts";
import { runsOnOwnSubscription } from "../engine-homes/own-claude.ts";
import { EngineImageRefused } from "../engine-images.ts";
import { decodeGeneratedImage } from "../generated-image.ts";
import { groupGoalCompletionTurnId, parseGroupGoalDecision, visibleCoordinatorText } from "../group-goal-run.ts";
import { markGroupThreadUnreadAfterTurn } from "../group-task-state.ts";
import { publicReplyEvent } from "../harness/public-reply.ts";
import { settleRequestCard } from "../host/ask-cards.ts";
import { signedOutStop } from "../host/limit-takeover.ts";
import { signInWait } from "../host/sign-in-resume.ts";
import { landTurnFiles, settleParkedFiles, takeParkedFiles } from "../host/turn-attachments.ts";
import { clearInternalTurn, isInternalTurn } from "../internal-turns.ts";
import { mcpToolProblem } from "../mcp-failure.ts";
import { modelContextWindow } from "../model-context-window.ts";
import { buildMentionNotification, buildNotification, unaskedBotThread } from "../notify.ts";
import { readsOwnFiles } from "../own-file-reads.ts";
import { stoppedTurnRow } from "../person-stops.ts";
import { providerRequestTool, providerResolvedToolAllowKey, providerToolConfig, savedToolGrant } from "../provider-tool-allow.ts";
import { ownRequest } from "../quota-switch.ts";
import { redactSecretsInText, scrubHeldSecrets } from "../redact.ts";
import { runtimeRequestCardFields } from "../request-card.ts";
import { recordHeldReason, withHeldReason } from "../routine-held-reasons.ts";
import { isScheduledRun } from "../routine-occurrences.ts";
import { denyAtSafetyFloor, heldAtSafetyFloor } from "../safety-floor-gate.ts";
import { screenSurfaceForTool, screenTouchingTool } from "../screen-frame-gate.ts";
import { serverLine } from "../server-lines.ts";
import type { BotRecord, Message } from "../store.ts";
import { noteToolStep } from "../tool-usage.ts";
import { narrateTool } from "../tts/speech-text.ts";
import { logFailedTurn } from "../turn-outcome.ts";
import { flushUsageLedger } from "../usage-ledger.ts";
import { turnWaitedOnPerson } from "../waiting-on-person.ts";

export interface TurnEvents {
  onEvent(event: RuntimeEvent): void;
}

export interface TurnEventsDeps {
  activeGroupSpeaker: (groupId: string) => import("../host/room-speaker.ts").RoomSpeaker | undefined;
  activeInternalGenerationByThread: Map<string, string>;
  activeRoutineRunForThread: (threadId: string) => import("../routines.ts").RoutineRun | null;
  answerRequest: (threadId: string, instanceId: string, requestId: string, behavior: "allow" | "deny" | "answer", message?: string, decidedFor?: { id: string; name: string; }, always?: boolean, rememberCommand?: boolean) => Promise<import("../contracts.ts").RequestOutcome>;
  askCards: ReturnType<typeof import("./ask-cards.ts").createAskCards>;
  askMessageByRequest: Map<string, string>;
  automaticTitles: { start(threadId: string, attempt: import("../host/thread-titles.ts").AutomaticTitle): void; generating: (threadId: string) => boolean; turnStarted(threadId: string, turnId?: string, room?: boolean): void; assistantReply(threadId: string, turnId: string | undefined, text: string): void; turnEnded: (threadId: string, turnId?: string, successful?: boolean, room?: boolean) => undefined; drop: (threadId: string) => void; };
  automationReports: { flush: () => void; postedElsewhere(run: import("../routines.ts").RoutineRun | null): void; keepReply(run: import("../routines.ts").RoutineRun | null): void; runSettled(run: import("../routines.ts").RoutineRun, turnId?: string): void; runFailed(run: import("../routines.ts").RoutineRun, detail: string): void; speaksFor(run: import("../routines.ts").RoutineRun): boolean; reportsElsewhere(threadId: string): boolean; answeredIn(threadId: string, requestId: string): string; };
  bookTurnUsage: (row: Omit<import("../usage-ledger.ts").UsageRow, "at" | "costSource">, tokensReported?: boolean, notificationThreadId?: string, trace?: import("../usage-trace/recorder.ts").TurnTraceFields | Record<string, never>) => void;
  botApiThread: (id: string) => boolean;
  botForThread: (botId: string, threadId: string) => import("../store.ts").BotRecord | null;
  broadcast: (payload: Record<string, unknown>, options?: { adminOnly?: boolean; person?: string; frames?: import("../host/bot-frames.ts").BotFrameForm; }) => void;
  cfg: import("../config.ts").AppConfig;
  checkWork: { holds: (threadId: string) => boolean; threads: () => string[]; turnBegan(threadId: string, turn: { typed: boolean; internal: boolean; }): void; stop(threadId: string): void; botChanged(botId: string): void; answered(botId: string | undefined, threadId: string, turnId: string): boolean; };
  CLOUD_TEAM: any;
  cloudGuestDriven: (threadId: string) => boolean;
  commandAllowlist: import("../command-allowlist.ts").CommandAllowlistStore;
  computerSelectionTurns: Map<string, import("../host/place-move.ts").ComputerSelection<import("../host/turn-runner.ts").TurnRunOptions | undefined, import("../coordinator.ts").HostTurnResult, import("../store.ts").Message, import("../data-context.ts").DataContext>>;
  confinedWhy: (threadId: string) => string;
  connectionHealth: { toolStep(step: { threadId: string; generation?: string; tool: string; ok?: boolean; output?: string; }): Promise<void>; appCall(call: { person?: string; slugs: readonly string[]; status: number; bytes: Uint8Array; contentType: string; }): void; refreshed(person: string | null, name: string, outcome: import("../mcp-oauth.ts").McpRefreshOutcome): void; tested(name: string, result: import("../mcp-probe.ts").McpProbeResult): Promise<void>; added(kind: "app" | "mcp", id: string, email: string | null): void; removed(kind: "app" | "mcp", id: string): void; connectedAgain(ref: import("../connection-health.ts").ConnectionRef): void; forgetPerson(person: string): void; adminRead(summary: import("../cloud-team-admin.ts").TeamAdminSummary): Promise<import("../cloud-team-admin.ts").TeamAdminSummary>; start(): void; stop(): void; checkNow: () => Promise<string | null>; };
  continueAfterLimit: { turnStopped(botId: string, threadId: string, flags: import("../host/continue-after-limit.ts").LimitFlags | undefined): void; usageLimitStop(threadId: string, flags: import("../host/continue-after-limit.ts").LimitFlags | undefined, refusedOn?: string): { usageLimit?: import("../runtime/types.ts").UsageLimitStop; }; usageLimited(node: import("../coordinator.ts").HandoffView, child: import("../coordinator.ts").HandoffView, limit: import("../runtime/types.ts").UsageLimitStop): Promise<boolean>; };
  continueComputerSelection: (threadId: string, generation: string | undefined, succeeded: boolean) => boolean;
  coordinator: import("../coordinator.ts").Coordinator;
  directRequestOwners: Map<string, { generation: string; messageId?: string; generations: Set<string>; turnId: string | null; stopped?: boolean; automation?: import("../routines.ts").RoutineRunTrigger; automationRunId?: string; origin?: import("../peer-provenance.ts").WorkOrigin; personLine?: true; kind?: import("../agents-turn.ts").TurnKind; gmailDrafts?: Set<string>; checkBack?: { id: string; ownerLine: string; }; }>;
  directTurnBots: Map<string, import("../store.ts").BotRecord>;
  directTurnDispatchClaims: import("../host/dispatch-claims.ts").DispatchClaims<{ id: string; botId: string; threadId: string; phase: "setup" | "dispatching" }>;
  directTurnGenerationByThread: Map<string, string>;
  doneNotice: { atTurnEnd(turn: { botId: string; threadId: string; review: boolean; ok: boolean; routine: boolean; }): import("../done-notice.ts").DoneVerdict; personTurnStarted(threadId: string): void; owes: (threadId: string) => boolean; };
  drainQueuedSends: () => void;
  engineImages: { part(instance: { instanceId: string; driverKind: string; } | null | undefined, bot: { model?: string | null; toolScope?: import("../../shared/tool-scope.ts").ToolScope; toolsOff?: readonly string[]; }, agentsTools: boolean): { id: string; label: string; text: string; }; turn(threadId: string, personTurn: boolean, toolsOff?: readonly string[]): { noEngineImages?: true; }; land(threadId: string, inReply: number): void; };
  engineMcpServers: (bot: import("../store.ts").BotRecord) => Record<string, import("../contracts.ts").McpServerSpec>;
  finalScreenFrame: (_botId: string, threadId: string) => Promise<{ png: string; mime: string } | null>;
  goalTurns: { begin: (threadId: string) => import("../host/goal-turns.ts").GoalLeadTurn; end: (threadId: string, turn: import("../host/goal-turns.ts").GoalLeadTurn, outcome: string | undefined) => void; remove: (threadId: string, turn: import("../host/goal-turns.ts").GoalLeadTurn) => void; forEvent: (event: import("../contracts.ts").RuntimeEvent) => import("../host/goal-turns.ts").GoalLeadTurn | undefined; hasUnboundDiscarded: (threadId: string) => boolean; count: (threadId: string) => number; };
  groupSpeakers: Map<string, import("../host/room-speaker.ts").RoomSpeaker>;
  groupUsageReader: import("../group-thread-usage.ts").GroupUsageReader;
  handoffs: () => import("../delta-context.ts").Handoffs;
  isUnattended: (botId?: string | null, threadId?: string) => boolean;
  lastReply: Map<string, string>;
  limitClock: () => import("../limit-resets.ts").LimitResetClock;
  limitTakeover: () => ReturnType<typeof import("./limit-takeover.ts").createLimitTakeover>;
  linkLimits: { limited: (nodeId: string | undefined) => boolean; commandsOff: () => boolean; farSide: (nodeId: string) => boolean; farRoot: () => ReturnType<typeof import("node:crypto").randomUUID>; acceptRefusal: (bot: { id: string; }) => string | null; input<T extends import("../contracts.ts").SendTurnInput>(limited: boolean, instance: { driverKind?: string; }, turn: T): T; begin(threadId: string, limited: boolean, driverKind: string | undefined): void; held(threadId: string): { level(own: import("../../shared/approval-mode.ts").ApprovalMode, tool?: string): import("../../shared/approval-mode.ts").ApprovalMode; } | null; receive(message: unknown): boolean; commandsLent: () => boolean; };
  liveApprovalMode: (running: import("../store.ts").BotRecord, threadId: string, peerInitiated: boolean) => import("../../shared/approval-mode.ts").ApprovalMode;
  liveTurnByThread: Map<string, string>;
  localVmIdleFor: (target: import("../container-computer.ts").LocalVmTarget) => import("../computer-idle.ts").ComputerIdleTimer;
  localVmLeaseFor: (target: import("../container-computer.ts").LocalVmTarget) => import("../local-vm-lease.ts").LocalVmLease;
  localVmThreadTargets: Map<string, import("../container-computer.ts").LocalVmTarget>;
  mcpServersHost: ReturnType<typeof import("./mcp-servers-host.ts").createMcpServersHost>;
  mediaCards: import("../host/media-cards.ts").MediaCards;
  nativeReviewNoticed: Set<string>;
  notify: (notification: import("../notify.ts").Notification | null, how?: { routine?: boolean; summary?: boolean; }) => void;
  peerLimitResend: { track: (turn: Omit<import("../host/peer-limit-resend.ts").PeerTurn<import("../host/turn-runner.ts").TurnRunOptions>, "since">) => void; ended: (event: { threadId: string; turnId?: string; ok: boolean; stopReason?: string | null; } & { threadId: string; turnId?: string; ok: boolean; }, generation: string, capped: boolean) => string | undefined; endedUnbound: (event: { threadId: string; turnId?: string; ok: boolean; stopReason?: string | null; } & { threadId: string; turnId?: string; ok: boolean; }, capped: boolean) => void; bound: (threadId: string, turnId: string, generation: string) => string | undefined; hold: (generation: string, outcome: import("../coordinator.ts").HostTurnResult) => boolean; resend: (threadId: string, generation?: string) => boolean; };
  pendingCommandRules: Map<string, { botId: string; candidate: import("../../shared/command-allowlist.ts").CommandAllowlistCandidate; }>;
  personStops: import("../person-stops.ts").PersonStops;
  personWaits: { boot(): void; waiting(): Array<import("../../shared/person-wait.ts").PersonWait & { threadId: string; botId: string; }>; open: (threadId: string) => import("../../shared/person-wait.ts").PersonWait | undefined; atTurnEnd(threadId: string, reply: string): boolean; };
  pokeScreenPoller: (threadId: string, touches: boolean, surface?: "browser" | "computer") => void;
  proactive: ReturnType<typeof import("../host/proactive.ts").createProactive>;
  providerLabel: (provider: string) => string;
  publicGroupState: (record: import("../store.ts").GroupRecord) => import("../../shared/wire.ts").WireGroup;
  questionRouting: ReturnType<typeof import("./question-routing.ts").createQuestionRouting>;
  quickFallback: import("../quick-model-fallback.ts").QuickModelFallback;
  quotaSwitch: () => import("../quota-switch.ts").QuotaSwitch;
  registry: import("../harness/registry.ts").ProviderRegistry;
  releaseLocalVmThread: (threadId: string) => void;
  releaseTurnResources: (owner: import("../turn-resources.ts").TurnOwner | undefined) => void;
  replyVoiceNotes: { turnSettled: (turn: import("../host/reply-voice-notes.ts").SettledTurn) => Promise<void>; };
  reportIncident: (input: { kind: import("../incidents.ts").IncidentKind; bot: import("../store.ts").BotRecord; threadId: string; detail: string; failure?: string; facts?: import("../routine-recovery.ts").RoutineFailureFacts; notified?: boolean; }) => void;
  retiredProviderTurns: import("../turn-dispatch-guard.ts").RetiredTurnRegistry;
  reviewAnswerThreads: Set<string>;
  roomLimits: ReturnType<typeof import("./room-limit-takeover.ts").createRoomLimitTakeover>;
  roomMemberContexts: import("../room-context.ts").RoomContextTracker;
  roomSessions: () => import("./room-sessions.ts").RoomSessions;
  roomTurnLevels: { dispatched(threadId: string, botId: string, level: import("../../shared/approval-mode.ts").ApprovalMode): () => void; forRequest(threadId: string, botId: string, own: () => import("../../shared/approval-mode.ts").ApprovalMode): import("../../shared/approval-mode.ts").ApprovalMode; };
  routedRoomReplies: Map<string, { botId: string; routedBy: NonNullable<import("../store.ts").Message["routedBy"]>; }>;
  routines: () => import("../routines.ts").RoutineManager | null;
  routineSourceOwner: (run: Pick<import("../routines.ts").RoutineRun, "botId" | "sourceThreadId" | "resultsThreadId">) => { bot: import("../store.ts").BotRecord; group: undefined; threadId: string; } | { bot: import("../store.ts").BotRecord; group: import("../store.ts").GroupRecord; threadId: string; } | null;
  routineSourceThread: (run: import("../routines.ts").RoutineRun) => string | null;
  runningTurnEngines: Map<string, import("../contracts.ts").ProviderInstance>;
  savedSteps: import("../saved-steps/saved-steps.ts").SavedSteps;
  scheduleTurnDigest: (input: { botId: string; botName: string; threadId: string; turnId: string; driverKind: string | undefined; instanceId?: string; reply: string; error?: string; from?: import("../store.ts").Message["from"]; isCurrent: () => boolean; usage?: { input: number; output: number; cachedInput?: number; costUsd?: number | null; }; succeeded?: boolean; }) => Promise<void>;
  screenPollers: { has(threadId: string): boolean };
  sessionModelByThread: Map<string, string>;
  settleTrackedRequest: (threadId: string, incoming?: ReadonlySet<string>) => void;
  settlingResourceOwners: Map<string, string>;
  settlingTurns: Set<string>;
  setupRecovery: { failed(botId: string, threadId: string): void; succeeded(botId: string, threadId: string, turn: { replayed: boolean; stopped: boolean; }): void; };
  shouldIgnoreProviderEvent: (event: import("../contracts.ts").RuntimeEvent) => boolean;
  signInResume: () => { signedIn: (instanceId: string) => void; appSignedIn: (instanceId: string) => void; waiting(wait: import("../host/sign-in-resume.ts").SignInWait): Promise<void> | undefined; noticed(notice: import("../host/sign-in-resume.ts").SignedOutNotice): Promise<void> | undefined; resumeSaved(): Promise<void>; };
  stoppedTurns: Map<string, string | undefined>;
  store: import("../store.ts").Store;
  teamConnections: ReturnType<typeof import("../host/team-connections-host.ts").createTeamConnectionsHost>;
  threadLanguage: (threadId: string) => string | undefined;
  toolTurnMessages: { start: (threadId: string, turnId: string | undefined, itemId: string, messageId: string, instanceId?: string) => void; take: (threadId: string, turnId: string | undefined, itemId: string) => string | undefined; end: (threadId: string, turnId: string | undefined) => void; retire: (turnId: string) => void; detach: (instanceId: string) => void; };
  turnAttachmentKey: (threadId: string, turnId?: string) => string;
  turnAttachmentsByTurn: Map<string, ({ kind: "image"; path: string; mime: string; name?: string; source?: string; fromTool?: true; } | { kind: "file"; path: string; mime: string; name: string; source?: string; } | { kind: "audio"; path: string; mime: string; durationMs?: number; text?: string; })[]>;
  turnContext: Map<string, { tokens?: number; window?: number; }>;
  turnPromptBytes: Map<string, { stable: number; volatile: number; }>;
  turnResourceOwners: Map<string, import("../turn-resources.ts").TurnOwner>;
  turnStartedAt: Map<string, number>;
  turnStops: import("../turn-outcome.ts").TurnStops;
  turnTriggers: Map<string, import("../usage-ledger.ts").UsageTrigger>;
  turnUsage: Map<string, { input: number; output: number; cachedInput?: number; }>;
  unansweredApprovals: import("../waiting-on-person.ts").UnansweredApprovals;
  vpsThreadEnded: (botId: string, threadId: string) => void;
  watchdog: import("../turn-watchdog.ts").TurnWatchdog;
}

const SCREEN_SETTLE_TIMEOUT_MS = 10_000;

export function createTurnEvents(deps: TurnEventsDeps): TurnEvents {
  const onEvent = (event: RuntimeEvent) => {
    const {
      activeGroupSpeaker, activeInternalGenerationByThread, activeRoutineRunForThread, answerRequest, askCards, askMessageByRequest,
      automaticTitles, automationReports, bookTurnUsage, botApiThread, botForThread, broadcast,
      cfg, checkWork, CLOUD_TEAM, cloudGuestDriven, commandAllowlist, computerSelectionTurns,
      confinedWhy, connectionHealth, continueAfterLimit, continueComputerSelection, coordinator, directRequestOwners,
      directTurnBots, directTurnDispatchClaims, directTurnGenerationByThread, doneNotice, drainQueuedSends, engineImages,
      engineMcpServers, finalScreenFrame, goalTurns, groupSpeakers, groupUsageReader, isUnattended,
      lastReply, linkLimits, liveApprovalMode, liveTurnByThread, localVmIdleFor, localVmLeaseFor,
      localVmThreadTargets, mcpServersHost, mediaCards, nativeReviewNoticed, notify, peerLimitResend,
      pendingCommandRules, personStops, personWaits, pokeScreenPoller, proactive, providerLabel,
      publicGroupState, questionRouting, quickFallback, registry, releaseLocalVmThread, releaseTurnResources,
      replyVoiceNotes, reportIncident, retiredProviderTurns, reviewAnswerThreads, roomLimits, roomMemberContexts,
      roomTurnLevels, routedRoomReplies, routineSourceOwner, routineSourceThread, runningTurnEngines, savedSteps,
      scheduleTurnDigest, screenPollers, sessionModelByThread, settleTrackedRequest, settlingResourceOwners, settlingTurns,
      setupRecovery, shouldIgnoreProviderEvent, stoppedTurns, store, teamConnections, threadLanguage,
      toolTurnMessages, turnAttachmentKey, turnAttachmentsByTurn, turnContext, turnPromptBytes, turnResourceOwners,
      turnStartedAt, turnStops, turnTriggers, turnUsage, unansweredApprovals, vpsThreadEnded,
      watchdog,
    } = deps;
    const routines = deps.routines();
    const handoffs = deps.handoffs();
    const roomSessions = deps.roomSessions();
    const limitClock = deps.limitClock();
    const limitTakeover = deps.limitTakeover();
    const signInResume = deps.signInResume();
    const quotaSwitch = deps.quotaSwitch();
    if (shouldIgnoreProviderEvent(event)) return;
    const localVmTarget = localVmThreadTargets.get(event.threadId);
    if (localVmTarget) {
      localVmLeaseFor(localVmTarget).touch(event.threadId);
      localVmIdleFor(localVmTarget).touch();
    }
    if (event.type === "turn.completed" && !store.botByThread(event.threadId)) {
      releaseLocalVmThread(event.threadId);
    }
    const ambiguousCoordinatorText = !event.turnId && goalTurns.count(event.threadId) > 1;
    const goalCoordinatorTurn = goalTurns.forEvent(event);
    const completedTurnId = event.type === "turn.completed"
      ? groupGoalCompletionTurnId(event.turnId, goalCoordinatorTurn?.turnId)
      : event.turnId;
    if (event.type === "turn.completed" || event.type === "session.exited") toolTurnMessages.end(event.threadId, completedTurnId ?? liveTurnByThread.get(event.threadId));
    if (goalCoordinatorTurn?.discard && retiredProviderTurns.has(event.turnId)) {
      goalTurns.remove(event.threadId, goalCoordinatorTurn);
      return;
    }
    // Buffer the whole provider turn: a model can split the private envelope across items, so item-by-item sanitizing would leak it.
    if (
      event.type === "item.completed" &&
      event.itemType === "assistant_text" &&
      (goalCoordinatorTurn || ambiguousCoordinatorText)
    ) {
      if (goalCoordinatorTurn && !goalCoordinatorTurn.discard) goalCoordinatorTurn.assistantItems.push(event.text);
      return;
    }
    // A goal coordinator's artifacts are private too; never leak one into the public room.
    if (
      event.type === "item.completed" &&
      event.itemType === "assistant_image" &&
      (goalCoordinatorTurn || ambiguousCoordinatorText)
    ) return;
    if (
      event.type === "content.delta" &&
      event.streamKind === "assistant_text" &&
      (goalCoordinatorTurn || ambiguousCoordinatorText)
    ) return;
    const coordinatorVisibleText = goalCoordinatorTurn && !goalCoordinatorTurn.discard && event.type === "turn.completed"
      ? parseGroupGoalDecision(goalCoordinatorTurn.assistantItems.join("\n")).visibleText
      : "";
    if (goalCoordinatorTurn && event.type === "turn.completed") {
      goalTurns.remove(event.threadId, goalCoordinatorTurn);
    }
    if (coordinatorVisibleText) {
      const publicAssistantEvent: RuntimeEvent = {
        ...event,
        eventId: `${event.eventId}-goal-text`,
        type: "item.completed",
        itemType: "assistant_text",
        text: redactSecretsInText(coordinatorVisibleText),
      };
      broadcast({ kind: "runtime", event: publicAssistantEvent });
    }
    const privateImageEvent = event.type === "item.completed" && event.itemType === "assistant_image";
    if (!privateImageEvent) {
      // Exact executable input is internal; the bus's persistence redactor does not scrub the live event.
      const publicEvent = event.type === "request.opened" ? { ...event, command: undefined, commandLine: undefined, reads: undefined } : publicReplyEvent(event, groupSpeakers.get(event.threadId)?.botId);
      broadcast({ kind: "runtime", event: publicEvent });
    }
   const routineRun = privateImageEvent ? null : (routines?.handleRuntimeEvent(withHeldReason(event)) ?? null);
    const replayed = savedSteps.dispatch.answering(event); const turnEngine = runningTurnEngines.get(event.threadId)?.instanceId; limitClock.noteRuntimeEvent(replayed || runsOnOwnSubscription(turnEngine) ? undefined : turnEngine, event);
    const ownerBot = store.botByThread(event.threadId); // A quick route's model is the one this turn ran on, so its holds and its working turns are that model's.
    const bot = ownerBot ? botForThread(ownerBot.id, event.threadId) ?? undefined : undefined; if (bot && !replayed) limitTakeover.noteRuntimeEvent(bot.id, runsOnOwnSubscription(turnEngine ?? bot.modelSelection.instanceId) ? undefined : { ...bot.modelSelection, model: quickFallback.routedModel(event.threadId) ?? bot.modelSelection.model }, event);
    const group = bot ? undefined : store.groupByThread(event.threadId);
    if (!bot && !group) return;
    const speaker = group ? groupSpeakers.get(event.threadId) : undefined;
    if (speaker && !replayed) roomLimits.noteEvent(speaker.botId, event);

    const pushMessage = (m: Omit<Message, "id" | "at">) => {
      const owner = bot ? directRequestOwners.get(event.threadId) : undefined;
      const proven = owner?.messageId && !owner.stopped && owner.generation === directTurnGenerationByThread.get(event.threadId) &&
        owner.turnId && (!event.turnId || event.turnId === owner.turnId);
      const routed = group && m.role === "bot" && m.kind === "text" ? routedRoomReplies.get(event.threadId) : undefined;
      const routedBy = routed && speaker && routed.botId === speaker.botId ? routed.routedBy : undefined;
      if (routedBy) routedRoomReplies.delete(event.threadId);
      const message = store.appendMessage(event.threadId, group && m.role === "bot" ? { ...m, from: speaker, ...(routedBy ? { routedBy } : {}) }
        : proven ? { ...m, requestMessageId: owner.messageId } : m);
      return message;
    };
    // A client abort sometimes arrives as assistant text or runtime.error: one stopped row, no half reply (a person's Stop keeps what was said). One turn can emit both.
    const pushStoppedTurn = (turnId: string | undefined) => {
      const byPerson = personStops.stopped(event.threadId, turnId);
      if (!byPerson) lastReply.delete(event.threadId);
      stoppedTurns.set(event.threadId, turnId ?? liveTurnByThread.get(event.threadId));
      const row = stoppedTurnRow(store.messagesFor(event.threadId), turnId, byPerson, personStops.stopper(event.threadId));
      if (row) pushMessage(row);
    };
    const pushAssistantText = (text: string, turnId: string | undefined) => {
      const spoken = assistantTranscript(text);
      if (spoken.kind === "stopped") {
        pushStoppedTurn(turnId);
        return;
      }
      const message = pushMessage({ role: "bot", kind: "text", text: spoken.text, turnId, ...(event.type === "item.completed" && event.itemId ? { itemId: event.itemId } : {}) });
      if (!replayed && message.text) automaticTitles.assistantReply(event.threadId, turnId, message.text);
      lastReply.set(event.threadId, spoken.text);
    };
    const landParkedFiles = () => {
      const { files, strays } = takeParkedFiles(turnAttachmentsByTurn, event.threadId, event.turnId);
      if (strays.length) console.warn(`[turn-files] thread=${event.threadId} turn=${event.turnId ?? "none"} took files parked under ${strays.join(", ")}`);
      const { land, discard } = settleParkedFiles(files, redactSecretsInText, Boolean(goalCoordinatorTurn || ambiguousCoordinatorText));
      for (const file of discard) deleteAttachment(file.path);
      landTurnFiles(store, { threadId: event.threadId, turnId: completedTurnId, ...(speaker ? { from: speaker } : {}) }, land, pushMessage);
    };

    if (coordinatorVisibleText) pushAssistantText(coordinatorVisibleText, completedTurnId);
    if (bot) handoffs.onEvent(event); else roomSessions.onEvent(event);

    if (event.turnId) liveTurnByThread.set(event.threadId, event.turnId);
    const requestOwner = bot ? directRequestOwners.get(event.threadId) : undefined;
    if (requestOwner && event.turnId && !requestOwner.turnId && event.type === "turn.started" &&
        directTurnDispatchClaims.get(event.threadId)?.id === requestOwner.generation) requestOwner.turnId = event.turnId;
    const liveTurnId = event.turnId ?? liveTurnByThread.get(event.threadId);
    switch (event.type) {
      case "turn.started":
        turnStartedAt.set(event.threadId, Date.now()); if (!replayed) automaticTitles.turnStarted(event.threadId, event.turnId, Boolean(group));
        // A stop that never saw its turn.completed must not pass for this turn.
        stoppedTurns.delete(event.threadId); personStops.turnStarted(event.threadId, event.turnId);
        break;
      case "session.started":
        if (bot && event.sessionId && event.providerInstanceId) {
          store.setResumeCursor(bot.id, event.providerInstanceId, event.sessionId, event.threadId);
        }
        if (typeof event.model === "string" && event.model) sessionModelByThread.set(event.threadId, event.model); if (bot && event.mcpFailed?.length) mcpServersHost.health.engineFailed(bot.id, event.mcpFailed); const reconnecting = event.mcpFailed?.length && (bot ?? speaker) ? retryBrokeredMcp({ botId: bot?.id ?? speaker!.botId, threadId: event.threadId }, event.mcpFailed) : []; if (reconnecting.length) pushMessage({ role: "bot", kind: "activity", tool: { name: mcpReconnectLine(reconnecting, threadLanguage(event.threadId)), ok: false } });
        break;
      case "item.completed":
        if (event.itemType === "assistant_text") {
          const shown = event.text.includes("openmaus-goal>") ? visibleCoordinatorText(event.text) : event.text; if (shown) pushAssistantText(shown, event.turnId);
        } else if (event.itemType === "assistant_image") {
          try {
            const decoded = decodeGeneratedImage(event.data);
            const key = turnAttachmentKey(event.threadId, event.turnId), current = turnAttachmentsByTurn.get(key) ?? []; if (!event.fromTool) engineImages.land(event.threadId, (event.turnId ? mediaCards.shownImages(event.threadId, event.turnId) : 0) + current.filter((item) => item.kind === "image" && !item.fromTool).length);
            const saved = saveImage(decoded.bytes, decoded.mime);
            current.push({ kind: "image", path: saved.path, mime: saved.mime, ...(event.fromTool ? { fromTool: true as const } : {}) });
            turnAttachmentsByTurn.set(key, current);
          } catch (error) {
            pushMessage({
              role: "bot",
              kind: "activity",
              tool: {
                name: (error instanceof EngineImageRefused ? error.message : `generated image could not be attached — ${error instanceof Error ? error.message : "invalid image"}`).slice(0, 160),
                ok: false,
              },
            });
          }
        } else if (event.itemType === "tool" && event.itemId) {
          const messageId = toolTurnMessages.take(event.threadId, liveTurnId, event.itemId);
          let toolName = "tool";
          if (messageId) {
            // The whole tool object is replaced, so carry `spoken` across.
            const existing = store.messagesFor(event.threadId).find((m) => m.id === messageId)?.tool;
            toolName = existing?.name ?? "tool";
            store.patchMessage(event.threadId, messageId, {
              tool: { ...existing, name: toolName, ok: event.ok, output: event.output === undefined ? undefined : scrubHeldSecrets(event.output), ...mcpToolProblem(toolName, event.ok, event.output, Object.keys(cfg.mcpServers ?? {}), threadLanguage(event.threadId)) },
            }); void connectionHealth.toolStep({ threadId: event.threadId, generation: activeInternalGenerationByThread.get(event.threadId), tool: toolName, ok: event.ok, output: event.output }).catch(() => {}); noteToolStep(bot?.id ?? speaker?.botId, toolName, Object.keys(cfg.mcpServers ?? {}));
          }
          if (bot) { // Only computer tools change the screen, and each capture competes with the agent for the cloud computer's command endpoint.
            const touches = screenTouchingTool(toolName);
            if (touches || /computer|screenshot|click|type_text|press_key|scroll|open_url|wait_for|browser_/i.test(toolName)) {
              pokeScreenPoller(event.threadId, touches, screenSurfaceForTool(toolName));
            }
          }
        }
        break;
      case "item.started":
        if (event.itemType === "tool") {
          const name = bridgedToolTitle(event.threadId, event.title ?? "tool", event.input);
          const message = pushMessage({
            role: "bot",
            kind: "activity",
            tool: { name, spoken: narrateTool(name) ?? undefined, ...(event.step ? { step: event.step } : {}), summary: event.summary, input: event.input === undefined ? undefined : scrubHeldSecrets(event.input), itemId: event.itemId ?? event.eventId, ...teamConnections.toolWhose(event.threadId, activeInternalGenerationByThread.get(event.threadId), name, event.input) },
            turnId: liveTurnId,
          });
          if (event.itemId) toolTurnMessages.start(event.threadId, liveTurnId, event.itemId, message.id, event.providerInstanceId);
        }
        break;
      case "request.opened": {
        if (event.requestId && askMessageByRequest.has(`${event.threadId}:${event.requestId}`)) break; // an ask the provider repeats (a reconnect, a re-delivered event) keeps its live card: no second card or notification
        // A structured ask is a question whatever channel carried it, and no approval mode answers a question for the person (at Full access one nobody is there for is not asked).
        const permission = event.requestType === "permission" && !event.questions?.length;
        // The provider's own mode already ran; only Full access, an exact saved command or an exact remembered MCP tool that sends nothing answers here.
        const asker = bot ?? (speaker ? store.bot(speaker.botId) : undefined); if (asker && proactive.fence.answers(event, asker, pushMessage)) break;
        const unattended = permission && asker && event.requestId ? isUnattended(asker.id, event.threadId) : false;
        // No command the owner saved answers for a guest-driven turn.
        const guestDriven = cloudGuestDriven(event.threadId) || botApiThread(event.threadId), linkHeld = linkLimits.held(event.threadId); // work from the far side: its own capped level, no saved grant, never a card
        const ownApprovalMode = (who: BotRecord) => liveApprovalMode(who, event.threadId, isInternalTurn(event.threadId));
        const effectiveApprovalMode = !asker || guestDriven ? "ask" : linkHeld ? linkHeld.level(ownApprovalMode(asker), event.tool)
          : group && speaker?.botId === asker.id ? roomTurnLevels.forRequest(event.threadId, asker.id, () => ownApprovalMode(asker))
            : ownApprovalMode(asker);
        const notAsked = !permission && asker && event.requestId ? questionRouting.notAsked({ botId: asker.id, threadId: event.threadId, level: effectiveApprovalMode, question: event.summary }) : undefined;
        if (notAsked !== undefined && asker && event.requestId) { void answerRequest(event.threadId, event.providerInstanceId ?? asker.modelSelection.instanceId, event.requestId, "answer", notAsked); pushMessage({ role: "bot", kind: "activity", tool: { name: serverLine(threadLanguage(event.threadId), "server.questions.notAsked", { question: event.summary.slice(0, 160) }), ok: true } }); break; }
        // Shell descriptors are distinct from computer/MCP permissions: a local desktop must not disable an exact shell grant.
        const command = permission && asker && event.requestId && !event.requiresExplicitApproval && event.command && !guestDriven && !linkHeld
          ? commandAllowlistCandidate({ ...event.command, providerInstanceId: event.providerInstanceId ?? asker.modelSelection.instanceId })
          : null;
        // Bound to provider and server config, so a switch or edit invalidates the grant; a built-in bridge is named, never its turn token, and a local-computer ask is never remembered.
        const providerInstanceId = asker ? event.providerInstanceId ?? asker.modelSelection.instanceId : "";
        const engineMcp = permission && asker ? engineMcpServers(asker) : {};
        const providerTool = permission && asker && event.requestId && !event.requiresExplicitApproval && !guestDriven && !linkHeld && event.approvalScope !== "local-computer"
          ? providerRequestTool(event.tool, event.summary, engineMcp)
          : null;
        const configuredMcp = providerTool && asker ? providerToolConfig(providerTool.server, engineMcp, event.provider) : undefined;
        const toolAllowKey = configuredMcp === undefined ? null : providerResolvedToolAllowKey(providerInstanceId, providerTool, event.tool, configuredMcp, event.summary);
        const verdict = permission && asker && event.requestId
          ? heldAtSafetyFloor(event, autoVerdict(effectiveApprovalMode, event.tool, {
            requiresExplicitApproval: event.requiresExplicitApproval,
            commandAllowed: Boolean(command && commandAllowlist.matches(asker.id, command)),
            summary: event.summary, toolAllowed: savedToolGrant(toolAllowKey, asker.alwaysAllow, store.bot(asker.id)?.alwaysAllow), ownFilesRead: !guestDriven && !linkHeld && readsOwnFiles(DATA_DIR, asker.id, event), // never in a guest's turn: the folder holds its owner's memory
          }))
          : null;
        // Claude accepts --permission-mode auto for any model but silently starts in Manual where auto is unavailable (Haiku 4.5, Sonnet 4.5, an org that disabled it).
        if (
          permission &&
          asker &&
          event.nativeReview === "inactive" &&
          effectiveApprovalMode === "auto" &&
          !nativeReviewNoticed.has(event.threadId)
        ) {
          nativeReviewNoticed.add(event.threadId);
          const model = sessionModelByThread.get(event.threadId);
          pushMessage({
            role: "bot",
            kind: "activity",
            tool: {
              name: `Approve for me: ${providerLabel(event.provider)}'s automatic reviewer is not available${model ? ` for ${model}` : ""}, so this bot asks before each action. Choose a model it supports, or Full access, to stop the prompts.`,
              ok: true,
            },
          });
        }
        if (verdict?.approve && asker && event.requestId) {
          const settled = verdict.approve;
          const instanceId = event.providerInstanceId ?? asker.modelSelection.instanceId; const running = runningTurnEngines.get(event.threadId);
          const instance = running?.instanceId === instanceId ? running : registry.get(instanceId);
          const requestId = event.requestId;
          const { tool, summary } = event;
          const sourceGeneration = directTurnGenerationByThread.get(event.threadId);
          const sourceSpeaker = groupSpeakers.get(event.threadId);
          const isCurrent = () => !shouldIgnoreProviderEvent(event) && (
            (sourceGeneration !== undefined && directTurnGenerationByThread.get(event.threadId) === sourceGeneration) ||
            (sourceSpeaker !== undefined && groupSpeakers.get(event.threadId) === sourceSpeaker)
          );
          // Security: a never-list command is denied in place of any automatic allow.
          if (denyAtSafetyFloor({ event, requestId, bot: asker, adapter: instance?.adapter, isCurrent, say: pushMessage,
            release: () => watchdog.setWaitingOnHuman(event.threadId, false) })) break;
          // The chip is written only AFTER the provider takes the answer.
          void (async () => {
            const outcome = await deliverFullAccessApproval(instance?.adapter, event.threadId, requestId, event.turnId, isCurrent);
            if (!isCurrent()) return;
            if (outcome !== "allowed-once") {
              watchdog.setWaitingOnHuman(event.threadId, false);
              if (outcome !== "unavailable") pushMessage({ role: "bot", kind: "activity", tool: undeliveredApprovalTool(outcome, verdict.source) });
              return;
            }
            pushMessage({
              role: "bot",
              kind: "activity",
              tool: { name: `${settled}: ${summary.slice(0, 120)}`, ok: true },
            });
            // Log only once the provider has actually taken the answer.
            appendDecision(DATA_DIR, {
              threadId: event.threadId,
              requestId,
              botId: asker.id,
              botName: asker.name,
              tool,
              summary,
              decision: "auto-approved",
              source: verdict.source,
              rule: verdict.source === "tool-allowlist" ? toolAllowKey ?? undefined : undefined,
            });
          })().catch(() => {
            // Never crash or manufacture a new permission request after the provider took our answer.
            console.error("[approval] Could not record the provider approval result.");
          });
          break;
        }
        if (linkHeld && permission && asker && event.requestId) { void (runningTurnEngines.get(event.threadId) ?? registry.get(event.providerInstanceId ?? asker.modelSelection.instanceId))?.adapter.respondToRequest(event.threadId, event.requestId, { behavior: "deny", message: LINK_ACTION_DENIED }).catch(() => {}); break; } const heldContext = { source: verdict?.source, permission };
        const message = pushMessage({
          role: "bot",
          kind: "options",
          card: {
            title:
              permission && event.approvalScope === "local-computer"
                ? "Local computer approval"
                : permission
                  ? "Approval needed"
                  : "Your bot has a question",
            ...runtimeRequestCardFields(event, {
              permission, guestDriven, commandAllowlist: command ?? undefined, allowKey: toolAllowKey ?? undefined,
              held: recordHeldReason(event.threadId, event.requestId, approvalHeldReason(heldContext) ?? (permission && guestDriven && routineRun ? confinedWhy(event.threadId) : undefined)),
              heldCode: approvalHeldNote(heldContext),
            }),
          },
        });
        if (event.requestId) { askMessageByRequest.set(`${event.threadId}:${event.requestId}`, message.id); if (!permission && asker) askCards.askedAgain(event.threadId, event.requestId, asker.id); }
        if (command && asker && event.requestId) pendingCommandRules.set(`${event.threadId}:${event.requestId}`, { botId: asker.id, candidate: command });
        appendDecision(DATA_DIR, {
          threadId: event.threadId,
          requestId: event.requestId,
          botId: asker?.id,
          botName: asker?.name,
          tool: event.tool,
          summary: event.summary,
          decision: "card-shown",
          source: !permission ? "question" : verdict ? verdict.source : "no-grant",
          origin: !permission && event.origin === "output" ? "output" : undefined,
          unattended: unattended || undefined,
        });
        if (asker) {
          const card = store.messagesFor(event.threadId).find((candidate) => candidate.id === message.id)?.card;
          if (card && !card.answered) {
            if (bot) store.setTaskActivity(bot.id, event.threadId, "waiting-on-you");
            else if (store.roomActivities.of(asker.id, event.threadId).busy) store.setActivity(asker.id, "waiting-on-you", event.threadId);
            if (event.requestId) askCards.showWaitingOnPersonChip(event.threadId, event.requestId, asker, permission ? "approval" : "answer");
            const notificationBot = (routineRun && routineSourceOwner(routineRun)?.bot) || asker;
            notify(buildNotification(
              permission ? "approval" : "question",
              notificationBot,
              (routineRun && routineSourceThread(routineRun)) || event.threadId,
              routineRun?.attention ? `${routineRun.routineName}: ${routineRun.attention}` : event.summary,
            ), routineRun ? { routine: true } : undefined);
          }
        }
        break;
      }
      case "request.resolved": {
        if (event.requestId) pendingCommandRules.delete(`${event.threadId}:${event.requestId}`);
        if (event.requestId) askCards.settleWaitingOnPersonChips(event.threadId, event);
        const waiting = bot ?? (speaker ? store.bot(speaker.botId) : undefined);
        if (bot && turnWaitedOnPerson(store.taskByThread(bot.id, event.threadId))) {
          store.setTaskActivity(bot.id, event.threadId, "working");
        } else if (!bot && waiting && turnWaitedOnPerson(store.roomActivities.of(waiting.id, event.threadId))) store.setActivity(waiting.id, "working", event.threadId);
        const messageId = event.requestId ? askMessageByRequest.get(`${event.threadId}:${event.requestId}`) : null;
        if (messageId) {
          const existing = store.messagesFor(event.threadId).find((m) => m.id === messageId);
          if (existing?.card && !existing.card.answered && existing.card.requestType === "permission") {
            if (event.source === "timeout") unansweredApprovals.record(event.threadId, event.turnId, existing.card.tool, existing.card.subtitle);
            else if (event.source !== "system" && event.source !== "unavailable") unansweredApprovals.answered(event.threadId, event.turnId, existing.card.tool, existing.card.subtitle);
          }
          settleRequestCard(store, event, messageId);
          if (event.requestId) askMessageByRequest.delete(`${event.threadId}:${event.requestId}`);
        }
        break;
      }
      case "turn.retrying":
        pushMessage({
          role: "bot",
          kind: "activity",
          tool: { name: `retrying — attempt ${event.attempt + 1}/${RETRY_MAX_ATTEMPTS} in ${Math.round(event.delayMs / 1000)}s — ${event.reason}`, ok: true },
        });
        break;
      case "context.compacted": pushMessage({ role: "bot", kind: "compaction", engineCompaction: true }); break;
      case "runtime.notice": pushMessage({ role: "bot", kind: "activity", tool: { ...runtimeNoticeTool(event), name: `notice: ${event.message.slice(0, 400)}` } }); break;
      case "runtime.error":
        // A turn the person stopped ends quietly, whatever error the stop cut it short with.
        if (errorTranscript(event.message).kind === "stopped" || personStops.stopped(event.threadId, event.turnId)) {
          pushStoppedTurn(event.turnId);
          break;
        }
        logFailedTurn(event); landParkedFiles(); // above the failure row, which stays the last, retryable line
        pushMessage({ role: "bot", kind: "activity", tool: failedTurnTool(event.message, event) });
        if (event.setup && bot) { store.setTaskActivity(bot.id, event.threadId, "dead"); setupRecovery.failed(bot.id, event.threadId); }
        break;
      case "thread.token-usage.updated":
        turnUsage.set(event.threadId, { input: event.input, output: event.output, cachedInput: event.cachedInput });
        if (event.contextTokens !== undefined || event.contextWindow !== undefined) {
          turnContext.set(event.threadId, { tokens: event.contextTokens, window: event.contextWindow });
        }
        break;
      case "turn.completed": {
        askCards.settleWaitingOnPersonChips(event.threadId);
        const internal = isInternalTurn(event.threadId);
        clearInternalTurn(event.threadId);
        const reviewAnswer = reviewAnswerThreads.delete(event.threadId);
        const stoppedTurnId = stoppedTurns.get(event.threadId);
        const clientStopped = personStops.stopped(event.threadId, completedTurnId) || (stoppedTurns.has(event.threadId)
          && (stoppedTurnId === undefined || completedTurnId === undefined || stoppedTurnId === completedTurnId));
        const stopped = event.stopReason === "interrupted" || clientStopped;
        landParkedFiles();
        if (completedTurnId) {
          const terminal = store.markTerminalAssistantMessage(event.threadId, completedTurnId);
          if (terminal) store.patchMessage(event.threadId, terminal.id, { turnSucceeded: event.ok });
          if (bot && event.ok) store.suggestTaskLink(bot.id, event.threadId, store.activePath(event.threadId)
            .filter((message) => message.role === "bot" && message.kind === "text" && message.turnId === completedTurnId)
            .map((message) => message.text ?? "").join("\n"));
        }
        if (bot) void replyVoiceNotes.turnSettled({ bot, threadId: event.threadId, turnId: completedTurnId, stoppedByPerson: personStops.stopped(event.threadId, completedTurnId), internal, ...(event.ok ? {} : { ending: { stop: turnStops.read(event.threadId, completedTurnId), cause: turnStops.failureCause(event), interrupted: event.stopReason === "interrupted" } }) });
        const reply = lastReply.get(event.threadId) ?? "";
        if (!replayed) automaticTitles.turnEnded(event.threadId, completedTurnId, event.ok && !stopped, Boolean(group));
        if (personStops.stopped(event.threadId, completedTurnId)) pushStoppedTurn(completedTurnId);
        personStops.turnEnded(event.threadId, completedTurnId);
        lastReply.delete(event.threadId);
        stoppedTurns.delete(event.threadId);
        // Claude settles a lazy-claim interrupt as exit_before_result, not "interrupted": this generation's marker keeps it from reporting a second incident.
        const lazyClaimAlreadyReported = event.stopReason === "exit_before_result" &&
          turnResourceOwners.get(event.threadId)?.lazyClaimFailureReported === true;
        const computerParked = event.stopReason === "exit_before_result" &&
          turnResourceOwners.get(event.threadId)?.computerParkedOn !== undefined;
        const capContinues = !event.ok && turnStops.read(event.threadId, completedTurnId)?.handoffPath !== undefined;
        // Judged now: an assignment reports its own failure, and has ended by the time the thread settles.
        const failed = !event.ok && !stopped && !lazyClaimAlreadyReported && !computerParked && !capContinues && !routineRun && !activeRoutineRunForThread(event.threadId);
        const broken = failed && !coordinator.assignerOf(event.threadId) ? bot ?? (speaker ? store.bot(speaker.botId) : undefined) : undefined;
        const failureDetail = turnStops.failureCause(event) ?? "the run ended without a result";
        // Filed once the thread has settled, so the Chief's retry finds it free. A turn the person stopped is cancelled, whatever its engine said.
        const facts = { ...turnStops.read(event.threadId, event.turnId)?.flags, stopReason: directRequestOwners.get(event.threadId)?.stopped ? "cancelled" : event.stopReason };
        const held = facts.limit ?? (signedOutStop(facts.stopReason, failureDetail) ? "signed-out" as const : undefined); // a limit or a sign-out: one incident a stretch, the person told by its own notice
        const fileIncident = () => { if (broken && (!held || limitTakeover.firstIncident(broken.id, broken.modelSelection, held, facts.limitResetsAt))) reportIncident({ kind: "failed", bot: broken, threadId: event.threadId, detail: failureDetail, facts, notified: Boolean(held) }); }; if (failed && bot && !coordinator.assignerOf(event.threadId)) continueAfterLimit.turnStopped(bot.id, event.threadId, facts);
        let directSettled = () => {}; const settledDirect = new Promise<void>((resolve) => { directSettled = resolve; }); const resumeWait = failed && bot && held === "signed-out" && event.unsent && ownRequest(directRequestOwners.get(event.threadId), event.turnId, internal) ? signInWait(store, bot.id, event.threadId, directRequestOwners.get(event.threadId)?.messageId, turnTriggers.get(event.threadId), Date.now()) : null; if (failed && bot) { const settledAll = Promise.all([settledDirect, directTurnDispatchClaims.released(event.threadId)]); const switched = quotaSwitch.turnFailed(bot, event, internal, settledAll); if (resumeWait) void Promise.all([settledAll, switched]).then(() => signInResume.waiting(resumeWait)); }
        else if (bot && event.ok) { quotaSwitch.turnSucceeded(bot, event.threadId); setupRecovery.succeeded(bot.id, event.threadId, { replayed, stopped }); }
        if (bot && event.ok && !stopped && completedTurnId && !routineRun && !coordinator.assignerOf(event.threadId)) askCards.ownQuestion(bot.id, event.threadId, completedTurnId);
        const lastReported = turnUsage.get(event.threadId);
        turnUsage.delete(event.threadId);
        const lastContext = turnContext.get(event.threadId);
        turnContext.delete(event.threadId);
        if (bot) {
          const resourceOwner = turnResourceOwners.get(event.threadId);
          const generation = directTurnGenerationByThread.get(event.threadId);
          const isCurrent = () => directTurnGenerationByThread.get(event.threadId) === generation &&
            Boolean(store.taskByThread(bot.id, event.threadId));
          const settleDirectTurn = (resumeQueued = false) => {
            settlingTurns.delete(event.threadId);
            // A stale capture must never release a replacement generation's VM or busy state.
            const ownsResources = resourceOwner &&
              turnResourceOwners.get(event.threadId)?.generation === resourceOwner.generation;
            if (ownsResources) {
              vpsThreadEnded(bot.id, event.threadId);
              releaseLocalVmThread(event.threadId);
            }
            releaseTurnResources(resourceOwner);
            if (!isCurrent()) return void peerLimitResend.resend(event.threadId, generation);
            if (store.taskByThread(bot.id, event.threadId)?.activity !== "dead") {
              store.setTaskActivity(bot.id, event.threadId, resourceOwner?.computerParkedOn !== undefined ? "parked.computer" : "idle");
            }
            directTurnBots.delete(event.threadId);
            if (continueComputerSelection(event.threadId, generation, event.ok) || peerLimitResend.resend(event.threadId, generation)) return;
            // An asynchronous screenshot finishes after the bus subscribers that normally drain have run.
            if (resumeQueued) {
              drainQueuedSends();
            }
            settleTrackedRequest(event.threadId);
          };
          const tokens = event.usage ?? lastReported;
          const routedModel = quickFallback.routedModel(event.threadId);
          const contextModel = routedModel ?? store.taskByThread(bot.id, event.threadId)?.modelSelection?.model ?? bot.modelSelection.model;
          store.addTaskUsage(bot.id, event.threadId, {
            input: tokens?.input,
            output: tokens?.output,
            cachedInput: tokens?.cachedInput,
            costUsd: event.cost ?? null,
            context: { tokens: lastContext?.tokens, window: lastContext?.window ?? modelContextWindow(contextModel) },
          });
          const settledTask = store.taskByThread(bot.id, event.threadId);
          const selection = settledTask?.modelSelection ?? bot.modelSelection;
          // A provider that omitted a context measurement must not reuse a stale reading from another model or a pre-compaction session.
          const measuredSelection = directTurnBots.get(event.threadId)?.modelSelection ?? selection;
          store.patchTask(bot.id, event.threadId, { lastContextModel: Number.isFinite(lastContext?.tokens) && (lastContext?.tokens ?? 0) > 0
            ? `${measuredSelection.instanceId}:${routedModel ?? measuredSelection.model}` : undefined });
          const promptBytes = turnPromptBytes.get(event.threadId);
          turnPromptBytes.delete(event.threadId);
          bookTurnUsage({
            botId: bot.id,
            botName: bot.name,
            threadId: event.threadId,
            instanceId: selection.instanceId,
            driverKind: registry.get(selection.instanceId)?.driverKind ?? "unknown",
            model: routedModel ?? selection.model,
            input: tokens?.input ?? 0,
            output: tokens?.output ?? 0,
            ...(typeof tokens?.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}),
            ...(promptBytes ? { promptBytes } : {}),
            costUsd: event.cost ?? null,
            trigger: routineRun
              ? { kind: "routine", routineId: routineRun.routineId, label: routineRun.routineName, runId: routineRun.id }
              : internal
                ? { kind: "bot", ...(settledTask?.openedBy?.botId ? { botId: settledTask.openedBy.botId } : {}) }
                : turnTriggers.get(event.threadId) ?? { kind: "owner" },
          }, Boolean(tokens));
          const digestSettled = completedTurnId ? scheduleTurnDigest({
              botId: bot.id,
              botName: bot.name,
              threadId: event.threadId,
              turnId: completedTurnId,
              succeeded: event.ok, ...(failed ? { error: failureDetail } : {}),
              driverKind: registry.get(selection.instanceId)?.driverKind,
              instanceId: selection.instanceId,
              reply,
              isCurrent,
              ...(tokens ? { usage: { input: tokens.input ?? 0, output: tokens.output ?? 0, ...(typeof tokens.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}), costUsd: event.cost ?? null } } : {}),
            }) : Promise.resolve();
          if (resourceOwner) settlingResourceOwners.set(resourceOwner.threadId, resourceOwner.generation);
          settlingTurns.add(event.threadId);
          liveTurnByThread.delete(event.threadId);
          const routineReportThread = routineRun ? routineSourceThread(routineRun) : null;
          if (!routineReportThread && (!internal || reviewAnswer) && !checkWork.holds(event.threadId) && (!routineRun || routineRunNeedsReview(routineRun, reply) || personWaits.open(event.threadId))) store.patchTask(bot.id, event.threadId, { unread: true }, { turnEnd: true });
          if (routineRun && routineReportThread !== event.threadId) automationReports.runSettled(routineRun, completedTurnId);
          else if ((!routineRun || routineRun.status === "completed") && (!internal || reviewAnswer) && !computerSelectionTurns.get(event.threadId)?.selected && doneNotice.atTurnEnd({ botId: bot.id, threadId: event.threadId, review: reviewAnswer, ok: event.ok, routine: Boolean(routineRun) }) === "notify" && !personWaits.atTurnEnd(event.threadId, reply) && !unaskedBotThread(settledTask, store.activePath(event.threadId))) {
            notify(buildNotification("done", bot, event.threadId, routineRun ? reply || routineRun.output || routineRun.routineName : reply, { avatarUrl: bot.avatarUrl, routine: Boolean(routineRun && isScheduledRun(routineRun)) }), routineRun ? { routine: true } : reviewAnswer ? { summary: true } : undefined);
          }
          if (screenPollers.has(event.threadId)) {
            // Keep the thread busy until the final END-state capture: an accepted follow-up must not take the desktop first.
            const settleLeafId = store.activePath(event.threadId).at(-1)?.id;
            let timeout: ReturnType<typeof setTimeout>;
            const screenSettled = Promise.race([
              finalScreenFrame(bot.id, event.threadId),
              new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), SCREEN_SETTLE_TIMEOUT_MS); }),
            ]).then((frame) => {
              if (frame && isCurrent()) {
                store.insertMessageAfter(event.threadId, settleLeafId, { role: "bot", kind: "screen", png: frame.png, mime: frame.mime });
              }
            }).catch(() => {}).finally(() => {
              clearTimeout(timeout);
            });
            void Promise.all([screenSettled, digestSettled]).finally(() => settleDirectTurn(true)).finally(directSettled).finally(fileIncident);
          } else {
            void digestSettled.finally(() => settleDirectTurn(true)).finally(directSettled).finally(fileIncident);
          }
        } else if (group && speaker) {
          const tokens = event.usage ?? lastReported;
          const speakingBot = store.bot(speaker.botId);
          const selection = roomLimits.selectionOf(event.threadId) ?? speakingBot?.modelSelection;
          roomMemberContexts.record(event.threadId, speaker.botId, compactionReading(registry.get(event.providerInstanceId ?? selection?.instanceId ?? "")?.adapter.capabilities, lastContext), selection?.model, selection && registry.get(selection.instanceId)?.models);
          const promptBytes = turnPromptBytes.get(event.threadId);
          turnPromptBytes.delete(event.threadId);
          bookTurnUsage({
            botId: speaker.botId, botName: speaker.name,
            threadId: event.threadId,
            instanceId: selection?.instanceId ?? "unknown",
            driverKind: (selection && registry.get(selection.instanceId)?.driverKind) ?? "unknown",
            model: selection?.model ?? "unknown",
            input: tokens?.input ?? 0,
            output: tokens?.output ?? 0,
            ...(typeof tokens?.cachedInput === "number" ? { cachedInput: tokens.cachedInput } : {}),
            ...(promptBytes ? { promptBytes } : {}),
            costUsd: event.cost ?? null,
            trigger: routineRun
              ? { kind: "routine", routineId: routineRun.routineId, label: routineRun.routineName, runId: routineRun.id }
              : turnTriggers.get(event.threadId) ?? { kind: "owner" },
          }, Boolean(tokens));
          void flushUsageLedger(DATA_DIR).then(() => {
            groupUsageReader.refresh();
            const current = store.group(group.id);
            if (current) broadcast({ kind: "group", group: publicGroupState(current) });
          }).catch(() => {});
          if (completedTurnId) {
            void scheduleTurnDigest({
              botId: speaker.botId, botName: speaker.name,
              threadId: event.threadId, turnId: completedTurnId,
              driverKind: selection && registry.get(selection.instanceId)?.driverKind,
              reply, from: speaker,
              isCurrent: () => store.groupByThread(event.threadId)?.id === group.id,
              usage: { input: tokens?.input ?? 0, output: tokens?.output ?? 0, costUsd: event.cost ?? null },
            });
          }
          liveTurnByThread.delete(event.threadId);
          if (event.ok && !stopped && speakingBot) notify(buildMentionNotification(store, speakingBot, group, { threadId: event.threadId, turnId: completedTurnId, reply, profileName: CLOUD_TEAM ? undefined : cfg.profile?.name }));
        }
        if (speaker) {
          releaseTurnResources(turnResourceOwners.get(event.threadId));
          groupSpeakers.delete(event.threadId);
          const remaining = group ? activeGroupSpeaker(group.id) : undefined;
          if (group) markGroupThreadUnreadAfterTurn(store, group.id, event.threadId, remaining?.botId ?? null);
          const speakingBot = store.bot(speaker.botId);
          if (speakingBot?.busy) store.setActivity(speakingBot.id, "idle", event.threadId);
        }
        if (!bot) fileIncident();
        break;
      }
    }
  };
  return { onEvent };
}
