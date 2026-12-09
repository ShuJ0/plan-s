// The turn start's orchestration, moved out of server/index.ts. index.ts builds the deps and is the only
// composition root; this module never imports it.

import { approvalModeFor } from "../../shared/approval-mode.ts";
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import { describeConnectorScopes } from "../../shared/connector-scopes.ts";
import { promptWithDataContext } from "../../shared/data-context.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import type { RoutineComputer } from "../../shared/routines.ts";
import type { ServerErrorBody } from "../../shared/server-text.ts";
import type { SkillRequestCardData } from "../../shared/skill-request.ts";
import type { ResolvedSender } from "../../shared/wire.ts";
import { activeRoutinesContext } from "../active-routines-context.ts";
import { roomTurnHolds } from "../admission.ts";
import { applyAgentsBridge, turnEngine } from "../agents-bridge-switch.ts";
import { botDrivenConversation, directTurnKind } from "../agents-turn.ts";
import type { TurnKind } from "../agents-turn.ts";
import { withAttachmentContents } from "../attachment-contents.ts";
import { ATTACHMENTS_DIR } from "../attachments.ts";
import type { memberAudience } from "../audience.ts";
import type { AutoVmClaimTable } from "../auto-vm-claims.ts";
import { recoveryCapabilityError, startupBackups } from "../automatic-recovery.ts";
import { BOT_API_PARTS, BOT_API_TOOLS } from "../bot-api-fence.ts";
import { botBox } from "../bot-box/boot.ts";
import { folderToFollow } from "../bot-cwd.ts";
import { checkSoulDrift } from "../bot-folder.ts";
import { LINK_COMMANDS_OFF, LINK_ENGINE_REFUSAL } from "../bot-link/far-side.ts";
import type { BotLogins } from "../bot-logins.ts";
import { assertBotHere } from "../bot-moves.ts";
import { botThreadLimitText, botThreadsHost } from "../bot-thread-limits.ts";
import { attachmentsForBox } from "../box-attachments.ts";
import { relayFrame } from "../browser-relay.ts";
import { expandBurstTurnText } from "../burst/command.ts";
import * as checkpoints from "../checkpoints.ts";
import { chiefLevel } from "../chief-level.ts";
import { chiefOfStaffPrompt } from "../chief-of-staff.ts";
import * as cloudComputer from "../cloud-computer-provider.ts";
import { canWorkOnCloud } from "../cloud-computer.ts";
import type { CloudEngine } from "../cloud-computer.ts";
import * as composio from "../composio.ts";
import { removedComputerInstanceIds } from "../computer-engine-removal.ts";
import type { ComputerIdleTimer } from "../computer-idle.ts";
import { DATA_DIR, builtInBrowserEnabled, instanceConfigs, localVmMode, skillAuthoringEnabled } from "../config.ts";
import type { AppConfig } from "../config.ts";
import { autoLocalVmAttachable, containerComputerFrame, containerComputerStatus, poolLocalVmTarget } from "../container-computer.ts";
import type { ContainerComputerStatus, LocalVmTarget, Runtime } from "../container-computer.ts";
import { TurnAuthenticationRefusedError, TurnNotStartedError, TurnUsageLimitRefusedError } from "../contracts.ts";
import type { ModelSelection, ProviderInstance, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import type { Coordinator, HandoffOpener, HandoffView, HostTurnResult } from "../coordinator.ts";
import type { DataContext } from "../data-context.ts";
import { effortAsVariant, priorTurnUsedTools, resolveTurnEffort, turnEffortMessage } from "../decider/turn-effort.ts";
import { renderUnseen, sessionStart, withUnseenMessages } from "../delta-context.ts";
import type { ContextMessage, Handoffs } from "../delta-context.ts";
import { desktopComputer } from "../desktop-computer.ts";
import { VPS_OUTDATED_HINT } from "../desktop-updates.ts";
import type { DirectApply } from "../direct-apply.ts";
import { runsOnOwnSubscription } from "../engine-homes/own-claude.ts";
import { sinceFreshStart } from "../fresh-start.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import type { CheckBackWake } from "../host/check-back-wake.ts";
import type { MemberProfile } from "../host/cloud-team-host.ts";
import { SYSTEM_STOP } from "../host/finished-work.ts";
import { HANDOFF_BROWSER_NOTE } from "../host/handoff-browser.ts";
import { idleReclaimNote } from "../host/idle-reclaim.ts";
import { withLimitNote } from "../host/peer-limit-resend.ts";
import type { ComputerSelection } from "../host/place-move.ts";
import type { RoomRoundLine } from "../host/room-jobs.ts";
import { signInWait } from "../host/sign-in-resume.ts";
import { unreadThreadPosts } from "../host/thread-posts.ts";
import type { ThreadTitleGate } from "../host/thread-titles.ts";
import { installedPlaybookInstructions } from "../installed-playbooks.ts";
import type { InternalCapability } from "../internal-capability.ts";
import { clearInternalTurn, markInternalTurn } from "../internal-turns.ts";
import { limitBackupAllowed } from "../limit-failover.ts";
import type { LimitFailovers } from "../limit-failover.ts";
import { nearLimitNote } from "../limit-resets.ts";
import type { LimitResetClock } from "../limit-resets.ts";
import { spokenLineFields } from "../live-call-record.ts";
import type { LiveTurns } from "../live-turns.ts";
import { gatedLocalComputer } from "../local-computer.ts";
import { localComputerAllowed, shouldMountLocalComputer } from "../local-routing.ts";
import { containerComputerMcp } from "../local-vm-box.ts";
import type { LocalVmLease } from "../local-vm-lease.ts";
import type { LocalVmSeatHolder, LocalVmSeatPool } from "../local-vm-seat-pool.ts";
import type { ComputerKind, ManagedDesktopPolicy } from "../managed-policy.ts";
import { attachCustomMcp } from "../mcp-result-budget.ts";
import { meetingsUnavailablePrompt } from "../meetings/prompt.ts";
import { beginMemoryTurn, endMemoryTurn } from "../memory-journal.ts";
import { networkSitesPrompt } from "../network-connectors.ts";
import type { NetworkConnectorStore } from "../network-connectors.ts";
import { buildNotification } from "../notify.ts";
import type { Notification } from "../notify.ts";
import { continuedOrigin, labelledLine, requestWorkOrigin } from "../peer-provenance.ts";
import type { WorkOrigin } from "../peer-provenance.ts";
import { peerName, peerRosterPrompt, withElsewhere } from "../peer-roster.ts";
import { outOfProcesses } from "../process-shortage.ts";
import { PROVENANCE_PROMPT } from "../provenance-label.ts";
import type { QuickModelFallback } from "../quick-model-fallback.ts";
import { ownRequest, quotaSwitchEnabled } from "../quota-switch.ts";
import { withReactionNotes } from "../reactions.ts";
import { READ_AND_DRAFT_PARTS, READ_AND_DRAFT_TOOLS } from "../read-and-draft.ts";
import { withRecalled } from "../recall.ts";
import { recentWork, recentWorkPrompt } from "../recent-work.ts";
import { redactSecretsInText } from "../redact.ts";
import { promptWithReply } from "../replies.ts";
import type { PersonName, ReplyTarget } from "../replies.ts";
import type { RequestAuth } from "../request-auth.ts";
import { resumePlan } from "../resume-plan.ts";
import type { Routine, RoutineManager, RoutineRun, RoutineRunOn, RoutineRunTrigger } from "../routines.ts";
import type { ScreenCapture } from "../screen-frame-source.ts";
import { departmentDirectoryPrompt, sectionContextSystemPrompt } from "../section-context.ts";
import { noteTurnTypingSession, sendingSession } from "../sending-sessions.ts";
import { serverLine } from "../server-lines.ts";
import { expandSetupTurnText, setupModeActive, setupSystemPrompt } from "../setup-mode.ts";
import type { SetupConnectedApps } from "../setup-mode.ts";
import { setupTurnText, takeSetupRequest } from "../setup-request.ts";
import type { SharedComputers } from "../shared-computers.ts";
import { expandLearnTurnText } from "../skill-learn.ts";
import { renderSkillInstructions, selectBundledSkills } from "../skill-library.ts";
import { ensureTaskWorkspaceWithSkills } from "../skill-task-links.ts";
import { assertWithinBudget } from "../spend.ts";
import { startFailureText } from "../start-failure-text.ts";
import { hasQueuedSteeredMessages } from "../steer-queue.ts";
import type { BotRecord, GroupRecord, Message, Store, TaskRecord } from "../store.ts";
import { PlaceUnavailableError, browserIsThePlace, cloudPlaceRefusal, computerSelectionPrompt, computerSkippedNote, computerToolsRefusal, handoffUsesOwnCloud, isHandedWork, openBrowserBeside, ownCloudStateWithin, pinSource, surfaceOfComputerKind, surfacePrompt } from "../surface.ts";
import type { ComputerWant, PlaceSource, Surface } from "../surface.ts";
import { AUTOMATION_REPLY_PROMPT, BOT_API_OWNER_PROMPT, BOT_API_PROMPT, CREDENTIAL_PROMPT, JUST_DO_IT_PROMPT, LEARN_PROMPT, LEARN_RULES_PROMPT, PROFILE_PROMPT, READ_ONLY_ROUTINE_EXECUTION_PROMPT, ROUTINE_EXECUTION_PROMPT, THREADS_PROMPT, TRIGGER_PROMPT, WEBHOOK_PROMPT, WIDGET_PROMPT, botPersona, buildSystemPrompt, cloudComputersNowPart, cloudHomePrompt, composioSystemPrompt, computerPrompt, customMcpPrompt, longCommandsPrompt, resolveComputerPromptKind, syncedFolders, teamAvailabilityPart, teamRosterPart, userProfileSystemPrompt } from "../system-prompt.ts";
import { TAGGED_ANSWER_PROMPT } from "../tagged-answer.ts";
import type { TeamComputerRecord } from "../team-computers.ts";
import { threadNotesPrompt } from "../thread-notes.ts";
import { personAsks as personAskAt } from "../thread-presence.ts";
import { toolsOffPart } from "../tool-groups.ts";
import { approvalSettlingRefusal, capabilityTurnRefusal, cloudComputerChangingOutcome, hostedModelRefusal, managedPolicyTurnRefusal, missingProviderOutcome, pausedTurnRefusal, providerAccountChangingRefusal, providerTransitionOutcome, roomTurnRefusal, threadBusyRefusal, threadLimitRefusal, turnRefusalError } from "../turn-admission.ts";
import { hostTimeZone, takesTurnClock, turnClockLine, withTurnClock } from "../turn-clock.ts";
import { buildRecoveryText, buildTurnContext, replaysNatively } from "../turn-context.ts";
import { guardTurnDispatch } from "../turn-dispatch-guard.ts";
import type { PendingTurnCancellations, ProviderTurnGenerationRegistry } from "../turn-dispatch-guard.ts";
import { extractReplayImages, extractTurnImages, nativeClips, videoFramesWithin } from "../turn-images.ts";
import { spokenTurn, turnStartLogLine } from "../turn-log.ts";
import type { TurnOwner, TurnResources } from "../turn-resources.ts";
import { checkedDirectRoute } from "../turn-route.ts";
import type { TurnWatchdog } from "../turn-watchdog.ts";
import { personWaiting } from "../usage-caps.ts";
import type { ThreadStanding } from "../usage-caps.ts";
import type { UsageTrigger } from "../usage-ledger.ts";
import { userError, userErrorFields } from "../user-errors.ts";
import * as vps from "../vps-computer.ts";
import { waitLineFields, waitTurnRunId } from "../wait-host.ts";
import type { WebhookManager } from "../webhooks.ts";
import type { WorkspaceBackupMaintenance } from "../workspace-backup-maintenance.ts";
import { SESSION_SEARCH_SYSTEM_PROMPT, botSettingsFile, ensureWorkspace, memoryNotesPrompt, memoryRulesPrompt, supportsWorkspaceFiles, workspaceLocationsPrompt } from "../workspace.ts";
import { askToUseYourComputer, claimWithYourComputerConsent } from "../your-computer-consent.ts";
import type { YourComputerBus } from "../your-computer-consent.ts";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";

type DirectTurnDispatchClaim = { id: string; botId: string; threadId: string; phase: "setup" | "dispatching" };
type DirectTurnOutcome = HostTurnResult;
type Frame = { png: string; mime: string };
interface DirectTurnSetupCancelled extends Error {}
interface ComputerWaitParked extends Error { readonly resource: string; readonly generation: string; }

export type TurnRunOptions = {
    commsDepth?: number;
    userMessage?: Message;
    editedMessageId?: string;
    sender?: ResolvedSender;
    trigger?: UsageTrigger;
    excludeMessageIds?: string[];
    threadId?: string;
    runOn?: RoutineRunOn;
    /** Puts externally supplied payloads behind an explicit untrusted-data boundary in the system prompt. */
    automationSource?: RoutineRunTrigger; automationRunId?: string;
    unattended?: boolean;
    peerAsk?: Message["peerAsk"];
    /** The prompt is control-plane context, never a message authored by the user. */
    cardContinuation?: boolean;
    /** Harness-only provenance: never a client option, never inferred from the latest user line. */
    requestMessageId?: string;
    origin?: WorkOrigin; /** A check-back's wake (host/check-backs.ts), null when it has none: harness-only, like requestMessageId. */ checkBack?: CheckBackWake | null;
    computerSelectionContinuation?: boolean;
    replyTo?: ReplyTarget;
    sendId?: string;
    via?: "call"; callId?: string;
    relayed?: boolean;
    dataContext?: DataContext; mentions?: string[];
    app?: { context?: string; fromApp?: Message["fromApp"]; pointed?: Message["pointed"] };
    onDispatchError?: (message: string) => void;
    compactOnly?: boolean;
    automaticRecoveryAttempted?: boolean;
    automaticRecoveryIndex?: number; peerLimitResent?: boolean; // already the one resend of a bot-to-bot turn on the backup AI
    onTurnSettled?: () => void;
    /** The turn's outcome, for a caller that runs it outside any coordinated work. */
    onSettled?: (outcome: HostTurnResult) => void;
    /** A one-on-one goal step (goalRunId) or a bot's own check-back (ownRoot): a card continuation that is still its own turn, as a room goal step is. */
    goalRunId?: string; ownRoot?: boolean;
    coordination?: { id: string; resumed: boolean; settle: (outcome: HostTurnResult) => void };
    /** Carries on a run already started (a hand-off's result, an answered card, a restart): usage caps never refuse it (usage-caps.ts). */ continuesRun?: boolean;
    /** A person's own send: it may run beside a room turn on another thread. */ allowRoomTurnElsewhere?: boolean;
  };

export interface TurnRunnerDeps {
 activeGroupTurnForBot: (botId: string, threadId?: string) => { group: GroupRecord; threadId: string; } | null; activeInternalGenerationByThread: Map<string, string>;
 activeRoutineRunForThread: (threadId: string) => RoutineRun | null;
 agentsIntegration: (botId: string, threadId: string, depth: number, skillAuthoring: boolean, generation: string, roomHandoffId?: string, hostFiles?: boolean, automated?: boolean) => { command: string; args: string[]; env: Record<string, string>; };
 appLanguage: () => string | undefined; approvalBus: YourComputerBus; approvalModeForTurn: (bot: BotRecord, peerInitiated?: boolean, threadId?: string) => ApprovalMode;
 appTriggers: { manager: import("../app-triggers.ts").AppTriggerManager; routes: import("../routes/pass.ts").RouteHandler; internalRoutes: (context: import("../app-trigger-host.ts").InternalTriggerContext) => import("../routes/pass.ts").RouteHandler; submit: (res: ServerResponse, json: import("../routes/pass.ts").RouteContext["json"], input: import("../app-trigger-host.ts").InternalTriggerContext & { operation: { action: string; trigger?: unknown; triggerId?: string; changes?: unknown; }; forBot?: { botId: string; name: string; }; sender?: { botId: string; name: string; color: string; }; }) => Promise<void>; undo: (args: { botId: string; threadId: string; requestId: string; }) => Promise<import("../app-trigger-requests.ts").UndoAppTriggerRequestResult>; isApp: (id: string) => boolean; runRefusal: (run: { webhookId?: string; eventSource?: string; }) => string | null; turnRefusal: (threadId: string, runId: string | undefined) => string | null; start: () => void; stop: () => Promise<void>; wake: () => void; };
 askCards: { park: (node: HandoffView, question: string, restored?: boolean) => void; remind: (node: HandoffView, closesAt: number) => void; decided: (node: HandoffView, answerer: string) => void; closed: (node: HandoffView) => void; askedAgain: (threadId: string, requestId: string, botId: string) => void; answerParked: (threadId: string, requestId: string, text: string) => boolean; answeredInWords: (threadId: string, text: string) => void; typed: (auth: RequestAuth, threadId: string, text: string, target: Message | undefined, line: { sendId?: string; sender?: Message["sender"]; }) => Promise<{ status: number; message?: Message; error?: string; } | null>; ownQuestion: (botId: string, threadId: string, turnId: string) => void; showWaitingOnPersonChip: (threadId: string, requestId: string, asker: BotRecord, kind: "approval" | "answer") => void; settleWaitingOnPersonChips: (threadId: string, resolved?: Extract<RuntimeEvent, { type: "request.resolved"; }>) => void; showWaitingOnCardChip: (threadId: string, wait: Pick<import("../../shared/person-wait.ts").PersonWait, "kind" | "messageId" | "label">, asker: BotRecord) => void; settleWaitingOnCardChip: (threadId: string, cardMessageId: string) => void; reopenWaitingOnCardChip: (threadId: string, cardMessageId: string) => void; };
 asPlaceFailure: (error: unknown, place: Surface, source: PlaceSource, bot: {
    id: string;
    name: string;
}, backend?: "box" | "vps") => Promise<unknown>;
 automaticTitles: { start(threadId: string, attempt: import("../host/thread-titles.ts").AutomaticTitle): void; generating: (threadId: string) => boolean; turnStarted(threadId: string, turnId?: string, room?: boolean): void; assistantReply(threadId: string, turnId: string | undefined, text: string): void; turnEnded: (threadId: string, turnId?: string, successful?: boolean, room?: boolean) => undefined; drop: (threadId: string) => void; };
 automationReports: { flush: () => void; postedElsewhere(run: RoutineRun | null): void; keepReply(run: RoutineRun | null): void; runSettled(run: RoutineRun, turnId?: string): void; runFailed(run: RoutineRun, detail: string): void; speaksFor(run: RoutineRun): boolean; reportsElsewhere(threadId: string): boolean; answeredIn(threadId: string, requestId: string): string; };
 autoRecallPrompt: (bot: BotRecord, threadId: string, message: string, opts: {
    conversations: boolean;
    userName: PersonName;
}) => string; autoVmClaims: AutoVmClaimTable;
 availableSkills: () => import("../skill-library.ts").BundledSkill[]; beginInternalCapabilityGeneration: (threadId: string, generation?: `${string}-${string}-${string}-${string}-${string}`) => string;
 bindInternalCapabilityToProviderTurn: (threadId: string, generation: string, turnId?: string) => void; bindTurnComputer: (owner: TurnOwner, resource: string, exclusive?: boolean) => Promise<void>;
 botApiThread: (id: string) => boolean; botAtThreadCapacity: (botId: string, personThreadId?: string, startedByABot?: boolean) => boolean; botHolds: import("../host/bot-holds.ts").BotHolds;
 botLink: { link: { host: (inner: import("../coordinator.ts").CoordinatorHost) => import("../coordinator.ts").CoordinatorHost; coordinate: (call: import("../coordinator.ts").CoordinateBotsCall, context: import("../bot-link/link.ts").CoordinateContext, local: (call: import("../coordinator.ts").CoordinateBotsCall) => Promise<import("../peer-delivery.ts").CoordinateResult>) => Promise<import("../peer-delivery.ts").CoordinateResult>; resolve: (raw: string) => import("../bot-link/link-peers.ts").Remote | undefined; candidates: (raw: string) => import("../bot-link/link-peers.ts").Remote[]; on: () => boolean; selfName: () => string; placeName: (peer: string) => string; has: (peer: string) => boolean; online: (peer?: string) => boolean; role: () => "acceptor" | "dialer" | null; roleOf: (peer: string) => import("../bot-link/link-state.ts").Role | null; cloudPeer: () => string | null; dial: () => { origin: string; token: string; } | null; targetOf: (peer: string) => { origin: string; token: string; } | null; dials: () => { peer: string; cloud: boolean; }[]; peerOfSession: (sessionId: string) => string | null; status: () => { on: true; role: "acceptor" | "dialer"; online: boolean; self: { id: string; name: string; }; origin?: string | null | undefined; account?: string | null | undefined; peer?: { id: string; name: string; } | undefined; peers: { id: string; name: string; online: boolean; bots: number; }[]; links: { key: string; role: "acceptor" | "dialer"; kind: "cloud" | "computer" | "server"; environmentId: string; name: string; online: boolean; bots: number; seenAt: number; origin?: string | null | undefined; account?: string | undefined; via?: "tunnel" | undefined; }[]; bots: number; waiting: number; } | { on: false; ended?: string[] | undefined; }; linked: () => { id: string; peer: string; place: { id: string; name: string; }; kind: "cloud" | "computer" | "server"; online: boolean; bot: { id: string; name: string; title?: string | undefined; description?: string | undefined; model?: string | undefined; level?: "ask" | "auto" | "custom" | "edits" | "full" | undefined; color?: string | undefined; mascotBody?: string | undefined; mascotFaceColor?: string | undefined; mascotBodyColor?: string | undefined; mascotMaterial?: string | undefined; chief?: boolean | undefined; threadId?: string | undefined; paused?: boolean | undefined; }; }[]; reachableElsewhere: () => string; wakeLater(peer: string, ms: number): void; agents: () => { id: string; name: string; section: string; model: string; busy: boolean; status: string; statusText: string; title: string | undefined; description: string | undefined; }[]; turnOn(input: { self: import("../bot-link/protocol.ts").Place; origin: string; token: string; account?: string; peer: import("../bot-link/protocol.ts").Place; kind?: import("../bot-link/protocol.ts").PlaceKind; via?: "tunnel"; }): string | null; pair(input: { self: import("../bot-link/protocol.ts").Place; sessionId: string; computer: import("../bot-link/protocol.ts").Place; kind?: import("../bot-link/protocol.ts").PlaceKind; }): { peer: string; replaced?: string; } | null; unpair(computerId?: string): void; turnOff(told: boolean, peer?: string): void; ended: () => import("../bot-link/link-state.ts").EndedLink[]; forgetEnded(tokens: readonly string[]): void; sessionStarted(peer: string): void; tidy(): void; botsChanged(): void; setOnline: (peer: string, next: boolean) => void; setLevel(peer: string, level: number): void; setTransfer(next: import("../bot-link/link-files.ts").FileTransfer | null, peer?: string): void; holds(peer: string, id: string, way: import("../bot-link/protocol.ts").FileWay, index: number, name: string, bytes: number): boolean; incoming(peer: string, id: string, way: import("../bot-link/protocol.ts").FileWay, index: number, name: string): string | null; outgoingFile(peer: string, id: string, way: import("../bot-link/protocol.ts").FileWay, index: number): import("../host/handoff-files.ts").PassedFile | undefined; receive(peer: string, frames: readonly unknown[]): void; outgoing: (peer: string, ack: number) => import("../bot-link/protocol.ts").Numbered[]; hasOutgoing: (peer: string, ack?: number) => boolean; personWaiting: (peer: string) => boolean; onOutgoing(listener: (peer: string) => void): () => void; wanted(person?: boolean, peer?: string): void; onWanted(listener: (person: boolean, peer?: string) => void): () => void; setWaking(peer: string, on: boolean): void; sleeps: (peer?: string) => boolean; setSleeps(sleeps: boolean, peer?: string): void; close(): void; }; routes: import("../routes/pass.ts").RouteHandler; rooms: { forwards: (bot: Pick<BotRecord, "id" | "home"> | null | undefined) => boolean; memberTurn(group: GroupRecord, threadId: string, member: BotRecord, hop: number): boolean; brief(node: HandoffView): { from: { botId: string; name: string; }; text: string; person?: string; } | undefined; member: (groupId: string, linked: string) => boolean; problem(node: HandoffView): string | undefined; reply(child: HandoffView, parent: HandoffView | undefined, name: string): boolean; sync: () => void; any: () => boolean; absent(): import("../host/bot-link-rooms.ts").FarRecord[]; far(group: Pick<GroupRecord, "memberIds" | "dm">): Array<{ id: string; name: string; place: string; state: "ok" | import("../host/bot-link-rooms.ts").FarGone; }>; expired(peer: string, placeName: string): void; }; explain(name: string, places: Pick<{ read: () => import("../places-elsewhere.ts").Elsewhere | null; write(input: z.infer<typeof import("../places-elsewhere.ts").elsewhereSchema>): import("../places-elsewhere.ts").Elsewhere; explain(bot: string): import("../places-elsewhere.ts").Explained; alsoNamed(bot: string): string; roster(form: "tool" | "roster", skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string; kindOf: (bot: string) => ("cloud" | "computer" | "server" | "team") | null; mentioned(text: string, bots: ReadonlyArray<{ name: string; }>, skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string; missed(text: string, bots: ReadonlyArray<{ name: string; }>, skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string[]; }, "explain" | "kindOf">): import("../places-elsewhere.ts").Explained; reaches: (kind: string) => boolean; start(): void; accepts: () => boolean; close(): void; };
 botLogins: BotLogins;
 browserIntegration: (botId: string, profile: string | undefined, turn?: { threadId: string; generation: string; }, audience?: import("../audience.ts").Audience, _options?: { opening?: string | null; params?: unknown; }) => Promise<{ profile: string; session: string; spec: { command: string; args: string[]; env: Record<string, string>; }; integration: { command: string; args: string[]; env: Record<string, string>; } | { command: string; args: string[]; env: { ELECTRON_RUN_AS_NODE: string; OMB_HARNESS_URL: string; }; }; } | null>;
 browserPromptFor: (bot: {
    id: string;
    browserProfile?: string;
}, agentsMounted: boolean) => string; browserRuntime: import("../browser/engines.ts").RuntimeRouter; browserSelectable: (bot: BotRecord) => boolean;
 burgerDesk: { enabled: () => boolean; driverPlace: (capability: import("../skill-burger/desk.ts").DeskCapability, asked?: string | null) => import("../../shared/skill-burger/format.ts").ComputerPlace | null; gateChecked(capability: import("../skill-burger/desk.ts").DeskCapability): void; record(capability: import("../skill-burger/desk.ts").DeskCapability, entry: import("../saved-steps/driver-wire.ts").JournalEntry, place: import("../../shared/skill-burger/format.ts").ComputerPlace): void; cloud<T>(capability: import("../skill-burger/desk.ts").DeskCapability, request: unknown, answer: Promise<T>): Promise<T>; taint(scope: Pick<import("../saved-steps/journal.ts").JournalScope, "threadId" | "generation">): void; settled(threadId: string, requestId: string, generations: ReadonlySet<string>): void; ended(threadId: string, generations: ReadonlySet<string>): void; snapshot(threadId: string): import("../skill-burger/desk.ts").DeskSnapshot | null; remember(threadId: string, turn: import("../skill-burger/desk.ts").TurnDesk): void; turn(threadId: string, generation: string): import("../skill-burger/desk.ts").TurnDesk | null; };
 cfg: AppConfig; chatAppsMcp: import("../chat-apps-mcp.ts").ChatAppsMcp;
 checkedTaskModelSwitch: (current: BotRecord, raw: unknown, updateBotDefault: boolean, resetApprovalToAsk: boolean, requireAvailableModel?: boolean, trusted?: boolean) => { ok: true; selection: ModelSelection; } | ({ ok: false; status: number; } & ServerErrorBody);
 checkWork: { holds: (threadId: string) => boolean; threads: () => string[]; turnBegan(threadId: string, turn: { typed: boolean; internal: boolean; }): void; stop(threadId: string): void; botChanged(botId: string): void; answered(botId: string | undefined, threadId: string, turnId: string): boolean; };
 claimTurnResource: (owner: TurnOwner, resource: string) => boolean; clearCancelledProviderHandshake: (threadId: string, ownerId: string) => void; clearDirectTurnDispatch: (threadId: string, claimId: string) => void;
 clearFailedAutoPin: (botId: string, threadId: string, place: Surface) => boolean; clearTurnDigestState: (threadId: string) => void; clearUnattended: (threadId: string) => void; CLOUD_HOME: any;
 CLOUD_HOME_LENDER: string; CLOUD_PERSONAL: boolean; CLOUD_TEAM: any; cloudEngine: (instance: ReturnType<ProviderRegistry["get"]>, model?: string) => CloudEngine & { name: string; };
 cloudGuestDriven: (threadId: string) => boolean; cloudGuestDrivenHandoff: (nodeId: string | undefined) => boolean; cloudGuestOpened: (threadId: string) => boolean; cloudHomeOwnTurnRefusal: (_turn: unknown) => null;
 cloudLendingTurn: (capability: unknown) => Record<string, unknown>; cloudLifecycleBusyBots: Set<string>; cloudNotConfigured: (bot: {
    name: string;
}, source: PlaceSource) => PlaceUnavailableError;
 cloudOwnerOnlyThread: (threadId: string) => boolean; cloudPlanTier: { starter: () => boolean; tier: () => string | undefined; set: (_tier: string) => void; };
 cloudRoutineReadiness: (botId: string, threadId?: string) => Promise<{ ready: boolean; reason?: string; }>;
 compactConversation: (input: import("../host/conversation-compaction.ts").CompactConversationInput) => Promise<void>; companyShutdown: () => boolean;
 computerPlaceRefusal: (kind: ComputerKind) => { message: string; code: "cloud_home" | "managed_policy"; } | undefined;
 computerSelectionTurns: Map<string, ComputerSelection<{ commsDepth?: number; userMessage?: Message; editedMessageId?: string; sender?: ResolvedSender; trigger?: UsageTrigger; excludeMessageIds?: string[]; threadId?: string; runOn?: RoutineRunOn; /** Puts externally supplied payloads behind an explicit untrusted-data boundary in the system prompt. */ automationSource?: RoutineRunTrigger; automationRunId?: string; unattended?: boolean; peerAsk?: Message["peerAsk"]; /** The prompt is control-plane context, never a message authored by the user. */ cardContinuation?: boolean; /** Harness-only provenance: never a client option, never inferred from the latest user line. */ requestMessageId?: string; origin?: WorkOrigin; /** A check-back's wake (host/check-backs.ts), null when it has none: harness-only, like requestMessageId. */ checkBack?: CheckBackWake | null; computerSelectionContinuation?: boolean; replyTo?: ReplyTarget; sendId?: string; via?: "call"; callId?: string; relayed?: boolean; dataContext?: DataContext; mentions?: string[]; app?: { context?: string; fromApp?: Message["fromApp"]; pointed?: Message["pointed"]; }; onDispatchError?: (message: string) => void; compactOnly?: boolean; automaticRecoveryAttempted?: boolean; automaticRecoveryIndex?: number; peerLimitResent?: boolean; onTurnSettled?: () => void; /** The turn's outcome, for a caller that runs it outside any coordinated work. */ onSettled?: (outcome: HostTurnResult) => void; /** A one-on-one goal step (goalRunId) or a bot's own check-back (ownRoot): a card continuation that is still its own turn, as a room goal step is. */ goalRunId?: string; ownRoot?: boolean; coordination?: { id: string; resumed: boolean; settle: (outcome: HostTurnResult) => void; }; /** Carries on a run already started (a hand-off's result, an answered card, a restart): usage caps never refuse it (usage-caps.ts). */ continuesRun?: boolean; /** A person's own send: it may run beside a room turn on another thread. */ allowRoomTurnElsewhere?: boolean; } | undefined, HostTurnResult, Message, DataContext>>;
 ComputerWaitParked: new (message: string, resource: string, generation: string) => ComputerWaitParked; confinedWhy: (threadId: string) => string;
 continueAfterLimit: { turnStopped(botId: string, threadId: string, flags: import("../host/continue-after-limit.ts").LimitFlags | undefined): void; usageLimitStop(threadId: string, flags: import("../host/continue-after-limit.ts").LimitFlags | undefined, refusedOn?: string): { usageLimit?: import("../runtime/types.ts").UsageLimitStop; }; usageLimited(node: HandoffView, child: HandoffView, limit: import("../runtime/types.ts").UsageLimitStop): Promise<boolean>; };
 controlIntegration: (botId: string, threadId: string, generation: string, machine?: "this computer" | {
    localVmTarget?: LocalVmTarget;
    boxId?: string | null;
}) => { url: string; token: string; };
 coordinationSystemInstructions: () => string; coordinator: Coordinator;
 dataIntegration: (botId: string, turn: {
    threadId: string;
    generation: string;
}) => { command: string; args: string[]; env: { ELECTRON_RUN_AS_NODE: string; OMB_HARNESS_URL: string; }; } | null;
 dataPrompt: (botId: string, threadId: string, text: string) => string; decider: import("../decider/index.ts").Decider; DESKTOP_MANAGED: boolean;
 directCoordinationSettlers: Map<string, { nodeId: string; settle: (outcome: DirectTurnOutcome) => void; }>; directFollowupSettlers: Map<string, { threadId: string; settle?: () => void; }>;
 directFollowupTurns: ProviderTurnGenerationRegistry<HostTurnResult>;
 directRequestOwners: Map<string, { generation: string; messageId?: string; generations: Set<string>; turnId: string | null; stopped?: boolean; automation?: RoutineRunTrigger; automationRunId?: string; origin?: WorkOrigin; personLine?: true; kind?: TurnKind; gmailDrafts?: Set<string>; checkBack?: { id: string; ownerLine: string; }; }>;
 directTurnBots: Map<string, BotRecord>; directTurnClaimExists: (botId: string, claimId: string, threadId: string) => boolean; directTurnClaimIsCurrent: (botId: string, claimId: string, threadId: string) => boolean;
 directTurnDispatchClaims: import("../host/dispatch-claims.ts").DispatchClaims<DirectTurnDispatchClaim>; directTurnGenerationByThread: Map<string, string>;
 DirectTurnSetupCancelled: new (message?: string) => DirectTurnSetupCancelled;
 doneNotice: { atTurnEnd(turn: { botId: string; threadId: string; review: boolean; ok: boolean; routine: boolean; }): import("../done-notice.ts").DoneVerdict; personTurnStarted(threadId: string): void; owes: (threadId: string) => boolean; };
 drainQueuedSends: () => void;
 emailHost: { mounts: (bot: import("../email/host.ts").EmailBot) => boolean; available: () => boolean; integration(bot: import("../email/host.ts").EmailBot, mint: () => string, harnessUrl: string): { command: string; args: string[]; env: Record<string, string>; } | null; prompt(bot: import("../email/host.ts").EmailBot): string; toolListing: () => { email: { name: "EMAIL_LIST_MAILBOXES" | "EMAIL_LIST_MESSAGES" | "EMAIL_MOVE_MESSAGES" | "EMAIL_READ_MESSAGE" | "EMAIL_SAVE_DRAFT" | "EMAIL_SEARCH_MESSAGES" | "EMAIL_SEND_MESSAGE"; description: string; }[]; } | null; handle(body: unknown, capability: { botId: string; threadId: string; }, assertActive: () => void, readOnly?: string, openFile?: import("../email/host.ts").EmailFileReader): Promise<{ tools: import("../email/tools.ts").EmailTool[]; instructions: string; } | import("../email/tools.ts").EmailToolResult>; health(base: Promise<Record<string, { connected: boolean; pending?: boolean; }>> | null): Promise<Record<string, { connected: boolean; pending?: boolean; }>> | Promise<{ email: { connected: boolean; }; } | { email: { connected: boolean; }; }> | null; };
 emailIntegration: (bot: BotRecord, turn: { threadId: string; generation: string; }) => { command: string; args: string[]; env: Record<string, string>; } | null;
 engineImages: { part(instance: { instanceId: string; driverKind: string; } | null | undefined, bot: { model?: string | null; toolScope?: import("../../shared/tool-scope.ts").ToolScope; toolsOff?: readonly string[]; }, agentsTools: boolean): { id: string; label: string; text: string; }; turn(threadId: string, personTurn: boolean, toolsOff?: readonly string[]): { noEngineImages?: true; }; land(threadId: string, inReply: number): void; };
 engineName: (engine: string) => string;
 enginePrestart: { note(instanceId: string, input: SendTurnInput, person: boolean): SendTurnInput; threadMade(botId: string, threadId: string): void; threadSeen(threadId: string): void; typedIn(threadId: string): void; drop(threadId: string): void; waiting: () => string[]; };
 foreignTurns: Map<string, { botId: string; threadId: string; noted?: Promise<void>; }>; forgetTurnCheckpoint: (threadId: string) => void;
 gmailDrafts: { forNode: (id: string) => Set<string> | undefined; forTurn(threadId: string, generation: string, handoffId?: string): Set<string>; forRoomTurn(generation: string, handoffId: string): void; endTurn(generation: string): void; };
 guestDrivenTurns: Map<string, string>; guestEngineRefusal: (threadId: string) => string;
 handoffOpener: (capability: Pick<InternalCapability, "botId" | "threadId" | "externalRuntime">, threadId: string) => HandoffOpener | undefined; handoffs: Handoffs;
 healThreadModel: (botId: string, threadId: string) => void; hooksEnabled: () => boolean; hooksIntegration: (botId: string, threadId: string, generation: string) => { url: string; token: string; };
 HOSTED_WORKSPACE: boolean;
 hostedModels: { allows: (selection: ModelSelection) => boolean; select: (previous?: ModelSelection) => ModelSelection; resetTask(previous: ModelSelection, next: ModelSelection): { resumeCursors: {}; lastInstanceId: undefined; rewound: boolean; lastContextModel: undefined; appliedCompactionId: undefined; } | { resumeCursors?: {}; lastInstanceId?: undefined; rewound?: undefined; lastContextModel?: undefined; appliedCompactionId?: undefined; }; error: () => "No company models are assigned to this workspace. Ask your administrator to enable model access in Admin." | "This model is not assigned to this workspace. Choose one of its company models."; configs(): import("../contracts.ts").InstanceConfigMap; decorate(instance: ProviderInstance): ProviderInstance; reconcile(store: Store): void; } | null;
 inheritedTeamComputer: (bot: Pick<BotRecord, "section" | "computer" | "cloudBackend">) => TeamComputerRecord | undefined; interruptDirectThread: (botId: string, threadId: string, cause?: string) => Promise<void>;
 interruptParkedTurn: (botId: string, threadId: string) => Promise<void>; isExternalContextMarker: (value: string | undefined) => boolean; isUnattended: (botId?: string | null, threadId?: string) => boolean;
 lendingEnabled: () => boolean;
 lendingMemory: { noteForeignTurn(botId: string): void; noteForeignTurnLater(botId: string): Promise<void>; reconcile(botId: string, foreignRunning: boolean, opts?: { cached?: boolean; }): { changedBySomeoneElse: boolean; }; reconcileLater(botId: string, foreignRunning: boolean): Promise<{ changedBySomeoneElse: boolean; }>; prime(botId: string): Promise<void>; reviewInfo(botId: string): { needed: boolean; token: string; changed: string[]; }; needsReview(botId: string): boolean; review(botId: string, foreignRunning: boolean, token: string): { ok: boolean; }; reviewLater(botId: string, foreignRunning: boolean, token: string): Promise<{ ok: boolean; }>; trustedWrite<T>(botId: string, write: () => T): T; trustedWriteLater<T>(botId: string, write: () => T): Promise<T>; forget(botId: string): void; readHere: () => number; written: () => Promise<void>; close(): void; } | null;
 lentMcp: { principal: (turn: { botId: string; threadId: string; generation: string; }) => string | null; given: (bot: { id: string; name?: string; color?: string; mcpServers?: string[]; toolScope?: unknown; }) => string[]; elsewhere(bot: { id: string; name?: string; color?: string; mcpServers?: string[]; toolScope?: unknown; }): boolean; mounts(bot: { id: string; name?: string; color?: string; mcpServers?: string[]; toolScope?: unknown; }, turn: { botId: string; threadId: string; generation: string; }): Record<string, import("../contracts.ts").McpServerSpec>; lines(bot: { id: string; name?: string; color?: string; mcpServers?: string[]; toolScope?: unknown; }, turn: { botId: string; threadId: string; generation: string; }): Map<string, string>; route(ctx: { method: string; path: string; req: IncomingMessage; res: ServerResponse; turn: { botId: string; threadId: string; generation: string; }; readBody(): Promise<unknown>; json(res: ServerResponse, status: number, body: unknown): void; }): Promise<typeof import("../routes/pass.ts").PASS | void>; test(name: string, server: import("../mcp-registry.ts").StoredMcpServer & { runsOn: import("../mcp-registry.ts").McpRunsOn; }, principal: string | null, signal: AbortSignal): Promise<{ status: 200; body: import("../mcp-probe.ts").McpProbeResult; } | { status: 409; error: string; }>; place(server: import("../mcp-registry.ts").StoredMcpServer, who: { principal: string | null; session?: string; computer?: string; newest?: boolean; }): Promise<{ ok: true; server: import("../mcp-registry.ts").StoredMcpServer; } | { ok: false; error: string; }>; };
 lentToServer: (agents: unknown, turn: Pick<InternalCapability, "botId" | "threadId" | "generation">) => import("../shared-computers.ts").KnownLentComputer[] | undefined; limitClock: LimitResetClock;
 limitFailovers: LimitFailovers;
 limitTakeover: { backups: (botId: string, from: ModelSelection, scope?: import("../host/limit-takeover.ts").TakeoverScope, approval?: ApprovalMode, chosen?: readonly ModelSelection[]) => ModelSelection[]; weighBackups: (botId: string, from: ModelSelection, scope?: import("../host/limit-takeover.ts").TakeoverScope, approval?: ApprovalMode, chosen?: readonly ModelSelection[]) => { backups: ModelSelection[]; skipped: import("../host/limit-takeover.ts").SkippedBackup[]; }; passedOver: (bot: { id: string; name: string; }, from: ModelSelection, scope: import("../host/limit-takeover.ts").TakeoverScope, left: readonly import("../host/limit-takeover.ts").SkippedBackup[]) => void; modelHeld: (selection: ModelSelection) => import("../host/limit-takeover.ts").ModelHold | null; holdModel: (selection: ModelSelection, scope: "model" | "credits", resetsAt?: number) => void; noteSignedOut: (instanceId: string) => void; signedIn: (instanceId: string) => void; stillSignedOut: (instanceId: string) => boolean; heldAtStart: (bot: { id: string; name: string; } & { approvalMode?: unknown; autoApprove?: unknown; approvalGrant?: unknown; threadId?: string; }, selection: ModelSelection, recovering?: boolean, chosen?: readonly ModelSelection[]) => { scope: import("../host/limit-takeover.ts").TakeoverScope; resetsAt?: number; } | null; noteRuntimeEvent(botId: string, selection: ModelSelection | undefined, event: RuntimeEvent): void; tell: (bot: { id: string; name: string; }, from: ModelSelection, facts: { resetsAt?: number; scope?: import("../host/limit-takeover.ts").TakeoverScope; backup?: ModelSelection; }) => string | null; moved: (botId: string, threadId: string, from: ModelSelection, to: ModelSelection, resetsAt?: number, scope?: import("../host/limit-takeover.ts").TakeoverScope) => void; carriedOn(bot: { id: string; name: string; }, threadId: string, from: ModelSelection, to: ModelSelection, facts: { scope: import("../host/limit-takeover.ts").TakeoverScope; resetsAt?: number; }): import("../host/limit-takeover.ts").CarriedOnRow[]; takeoverAtStart(bot: { id: string; name: string; } & { approvalMode?: unknown; autoApprove?: unknown; approvalGrant?: unknown; threadId?: string; }, selection: ModelSelection, chosen: readonly ModelSelection[]): { to: ModelSelection; scope: import("../host/limit-takeover.ts").TakeoverScope; resetsAt?: number; } | null; carryOnRows: (bot: { id: string; name: string; }, from: ModelSelection, to: ModelSelection, facts: { scope: import("../host/limit-takeover.ts").TakeoverScope; resetsAt?: number; }) => import("../host/limit-takeover.ts").CarriedOnRow[]; firstIncident(botId: string, from: ModelSelection, scope?: import("../host/limit-takeover.ts").TakeoverScope, resetsAt?: number): boolean; worked: (botId: string, selection: ModelSelection) => void; };
 lineLabels: (threadId: string) => import("../provenance-label.ts").LineLabels;
 linkedRoster: { personChief: () => import("../host/linked-roster.ts").LinkedRow | null; forPeer: (bot: { visibility?: unknown; }) => import("../peer-roster.ts").FarRoster | undefined; reaches: (reader: { visibility?: unknown; }, id: string) => boolean; forChief(bot: { id: string; chiefOfStaff?: boolean; visibility?: unknown; }, canDelegate: boolean): import("../host/linked-roster.ts").LinkedChiefView | undefined; liveLines: (reader: { visibility?: unknown; }) => string[]; };
 linkLimits: { limited: (nodeId: string | undefined) => boolean; commandsOff: () => boolean; farSide: (nodeId: string) => boolean; farRoot: () => ReturnType<typeof randomUUID>; acceptRefusal: (bot: { id: string; }) => string | null; input<T extends SendTurnInput>(limited: boolean, instance: { driverKind?: string; }, turn: T): T; begin(threadId: string, limited: boolean, driverKind: string | undefined): void; held(threadId: string): { level(own: ApprovalMode, tool?: string): ApprovalMode; } | null; receive(message: unknown): boolean; commandsLent: () => boolean; };
 liveApprovalMode: (running: BotRecord, threadId: string, peerInitiated: boolean) => ApprovalMode; liveTurns: LiveTurns; localVmActiveThreads: Map<string, string>;
 localVmIdleFor: (target: LocalVmTarget) => ComputerIdleTimer; localVmImageBusy: () => boolean; localVmLeaseFor: (target: LocalVmTarget) => LocalVmLease; localVmLifecycleBusy: Set<string>;
 localVmModeChangeBusy: () => boolean; localVmOwnerBusy: (botId: string) => boolean; localVmPoolSeatHolder: (seat: number) => LocalVmSeatHolder | null; localVmSeatPool: LocalVmSeatPool; localVmSeen: Set<string>;
 localVmTargetForStatus: (botId: string, threadId?: string) => LocalVmTarget; localVmTargetForThread: (botId: string, threadId: string) => LocalVmTarget; localVmThreadTargets: Map<string, LocalVmTarget>;
 localVmUpdates: { observe: (target: LocalVmTarget, status: ContainerComputerStatus | null | undefined) => boolean; pending: (target: LocalVmTarget) => boolean; kick(target: LocalVmTarget): string; describe(target: LocalVmTarget, status: ContainerComputerStatus): ContainerComputerStatus; waitFor(target: LocalVmTarget, hooks: import("../desktop-updates.ts").WaitHooks): Promise<void>; sweep(): Promise<void>; };
 managedPolicy: ManagedDesktopPolicy; markDirectTurnDispatching: (botId: string, claimId: string, threadId: string) => boolean; markUnattended: (botId: string, threadId: string) => void;
 mcpServersHost: { health: { prepare(botId: string, names: readonly string[]): Promise<void>; usable<T extends import("../contracts.ts").McpServerSpec>(botId: string, mounted: Record<string, T>): Record<string, T>; off(botId: string, names: readonly string[]): Array<{ name: string; error: string; }>; offFor(name: string): string[]; checkAll(): void; changed(name: string): void; engineFailed(botId: string, names: readonly string[]): void; settled(): Promise<void>; }; probeAs: (server: { bot?: string; }) => {}; mounted: (bot: { id: string; name: string; mcpServers?: string[]; toolScope?: unknown; alwaysAllow?: string[]; }) => Record<string, import("../contracts.ts").McpServerSpec>; grantSpecs: (servers: Record<string, import("../contracts.ts").McpServerSpec>) => Record<string, import("../contracts.ts").McpServerSpec>; given: (bot: { id: string; name: string; mcpServers?: string[]; toolScope?: unknown; alwaysAllow?: string[]; }) => string[]; prepare: (bot: { id: string; name: string; mcpServers?: string[]; toolScope?: unknown; alwaysAllow?: string[]; }) => Promise<void>; off: (bot: { id: string; name: string; mcpServers?: string[]; toolScope?: unknown; alwaysAllow?: string[]; }) => import("../host/mcp-servers-host.ts").McpServerOff[]; listing: <T extends { name: string; }>(server: T) => T & { offFor?: string[]; keyOff?: true; }; keyChanged(item: string): void; botAdd: (current: Record<string, unknown>, body: unknown, botId: string) => import("../mcp-bot-servers.ts").BotMcpServerAdd; botKeep: (server: import("../mcp-registry.ts").StoredStdioMcpServer, botId: string) => import("../mcp-bot-servers.ts").BotKept; botDeleted(botId: string): void; boot(): void; };
 messageFileRootsForThread: (senderId: string, threadId: string) => string[];
 mountBotCloudComputer: (bot: BotRecord, owner: TurnOwner, opts: {
    source?: PlaceSource;
    onClaimed: (capture: () => Promise<{
        png: string;
        format: string;
    }>) => void;
    onRejected?: (failure: string, error?: unknown) => void;
    /** Wake or attach the bot's own computer, never create one. */ existingOnly?: boolean;
}) => NonNullable<SendTurnInput["integrations"]>["localComputer"];
 mountBotVps: (bot: BotRecord, owner: TurnOwner, opts: {
    start: boolean;
    onClaimed: (capture: () => Promise<{
        png: string;
        format: string;
    }>) => void;
    onRejected?: (failure: string) => void;
}) => Promise<{ problem: string | null; reachable: boolean; outdated: boolean; integration?: undefined; } | { problem?: undefined; reachable?: undefined; outdated?: undefined; integration: { command: string; args: string[]; env: Record<string, string>; platform: "linux"; }; } | { problem?: undefined; reachable?: undefined; outdated?: undefined; integration: { command: string; args: string[]; env: { OMB_CONTROL_URL: string; OMB_CONTROL_TOKEN: string; }; }; }>;
 mountHostComputer: (owner: TurnOwner, botId: string, providerSupportsLocal: boolean, onRejected: (failure: string, error?: unknown) => void, askNow?: () => boolean, journal?: boolean | "desk") => Promise<import("../local-computer.ts").LocalComputerConnection>;
 mountTeamCloudComputer: (computer: TeamComputerRecord, botId: string, owner: TurnOwner, canMount: boolean, opts: {
    onClaimed: (capture: () => Promise<{
        png: string;
        format: string;
    }>) => void;
    onRejected: (failure: string, error?: unknown) => void;
}) => NonNullable<SendTurnInput["integrations"]>["localComputer"];
 moveFreeze: { frozen: () => boolean; cloud: () => string | null; place: () => string | null; refusal: () => string | null; screen(path: string): string | null; hold(start: () => void, stop: () => void): void; assertTurns(): void; refuses(method: string, path: string): string | null; freeze(cloud: string | null, named?: string | null): void; forget(): boolean; lifts: () => boolean; unfreeze(): boolean; };
 networkConnectorStore: NetworkConnectorStore; noteForeignTurn: (botId: string, threadId: string, generation: string, running?: boolean) => void;
 noTerminal: { turn(threadId: string, bot: BotRecord, reach: import("../host/no-terminal.ts").TurnReach, prompt: { model: string; routine: boolean; }, now?: number): string; notes: { has: (_runId: string) => boolean; take(runId: string, language: string | undefined): string | null; }; modelSwitched(botId: string, threadId: string, before: { instanceId: string; model?: string; }, after: { instanceId: string; model?: string; }, routinesFollow: boolean): void; };
 notify: (notification: Notification | null, how?: {
    routine?: boolean;
    summary?: boolean;
}) => void;
 outsideLineage: { mark: (threadId: string) => void; carry: (fromThreadId: string, toThreadId: string) => void; settle: (runs: readonly RoutineRun[], eventChat: (run: RoutineRun) => string | undefined) => void; mayReach: (fromThreadId: string, toThreadId: string) => boolean; handsNoLevel: (threadId: string) => boolean; routineRunsConfined: (routineId: string) => boolean; outsideDrivenThread: (threadId: string) => boolean; cloudGuestDriven: (threadId: string) => boolean; cloudGuestDrivenHandoff: (nodeId: string | undefined) => boolean; outsideWorkStaysHere: (threadId: string) => boolean; confinedWhy: (threadId: string) => string; guestEngineRefusal: (threadId: string) => string; personLineConfined: (threadId: string) => void; };
 peerLimitResend: { track: (turn: Omit<import("../host/peer-limit-resend.ts").PeerTurn<{ commsDepth?: number; userMessage?: Message; editedMessageId?: string; sender?: ResolvedSender; trigger?: UsageTrigger; excludeMessageIds?: string[]; threadId?: string; runOn?: RoutineRunOn; /** Puts externally supplied payloads behind an explicit untrusted-data boundary in the system prompt. */ automationSource?: RoutineRunTrigger; automationRunId?: string; unattended?: boolean; peerAsk?: Message["peerAsk"]; /** The prompt is control-plane context, never a message authored by the user. */ cardContinuation?: boolean; /** Harness-only provenance: never a client option, never inferred from the latest user line. */ requestMessageId?: string; origin?: WorkOrigin; /** A check-back's wake (host/check-backs.ts), null when it has none: harness-only, like requestMessageId. */ checkBack?: CheckBackWake | null; computerSelectionContinuation?: boolean; replyTo?: ReplyTarget; sendId?: string; via?: "call"; callId?: string; relayed?: boolean; dataContext?: DataContext; mentions?: string[]; app?: { context?: string; fromApp?: Message["fromApp"]; pointed?: Message["pointed"]; }; onDispatchError?: (message: string) => void; compactOnly?: boolean; automaticRecoveryAttempted?: boolean; automaticRecoveryIndex?: number; peerLimitResent?: boolean; onTurnSettled?: () => void; /** The turn's outcome, for a caller that runs it outside any coordinated work. */ onSettled?: (outcome: HostTurnResult) => void; /** A one-on-one goal step (goalRunId) or a bot's own check-back (ownRoot): a card continuation that is still its own turn, as a room goal step is. */ goalRunId?: string; ownRoot?: boolean; coordination?: { id: string; resumed: boolean; settle: (outcome: HostTurnResult) => void; }; /** Carries on a run already started (a hand-off's result, an answered card, a restart): usage caps never refuse it (usage-caps.ts). */ continuesRun?: boolean; /** A person's own send: it may run beside a room turn on another thread. */ allowRoomTurnElsewhere?: boolean; }>, "since">) => void; ended: (event: { threadId: string; turnId?: string; ok: boolean; stopReason?: string | null; } & { threadId: string; turnId?: string; ok: boolean; }, generation: string, capped: boolean) => string | undefined; endedUnbound: (event: { threadId: string; turnId?: string; ok: boolean; stopReason?: string | null; } & { threadId: string; turnId?: string; ok: boolean; }, capped: boolean) => void; bound: (threadId: string, turnId: string, generation: string) => string | undefined; hold: (generation: string, outcome: HostTurnResult) => boolean; resend: (threadId: string, generation?: string) => boolean; };
 pendingCancelledProviderHandshakes: PendingTurnCancellations;
 perf: { timings: { noteEvent(event: RuntimeEvent): void; noteMessage(threadId: string, message: Pick<Message, "at" | "role" | "kind" | "steered" | "aside" | "from" | "peerAsk" | "automation" | "tool">, arrivedAt?: number): void; noteNotStarted(threadId: string, turnId: string | null, refusal?: import("../perf/turn-timings.ts").Refusal): void; noteSetup(threadId: string, ms: unknown): void; noteHeld(threadId: string, why: "plan-limit" | "memory"): void; noteFailover(threadId: string, why: import("../perf/turn-record.ts").FailoverWhy): void; recent(filter?: { threadIds?: readonly string[]; botIds?: readonly string[]; limit?: number; }): import("../perf/turn-record.ts").TurnTiming[]; window(windowMs?: number): import("../perf/turn-timings.ts").WindowStats; day: (windowMs?: number) => import("../perf/day-ledger.ts").DayAggregate; running(): boolean; live(): import("../perf/turn-timings.ts").LiveTurnView[]; engineOf(threadId: string): string | null; flush(): void; }; sampler: { start(): void; stop(): void; sampleNow: (driftMs?: number) => Promise<void>; report(): import("../perf/process-sampler.ts").ProcessReport; }; footprints: { sample(rows: readonly import("../perf/process-buckets.ts").ProcessRow[]): import("../perf/bot-footprint.ts").Attribution; latest: () => import("../perf/bot-footprint.ts").Attribution | null; report(limit?: number): import("../perf/bot-footprint.ts").BotFootprintReport; }; bots: () => import("../perf/bot-footprint.ts").BotFootprintReport | null; noteHeld: (threadId: string, why: "plan-limit" | "memory") => void | undefined; noteFailover: (threadId: string, why: import("../perf/turn-record.ts").FailoverWhy) => void | undefined; noteNotStarted: (threadId: string, turnId: string | null, refusal?: import("../perf/turn-timings.ts").Refusal) => void | undefined; setupClock: () => import("../perf/setup-steps.ts").SetupClock; noteSetup: (threadId: string, ms: import("../perf/setup-steps.ts").SetupMs) => void | undefined; noteLaunch: (part: unknown) => { ok: boolean; complete: boolean; } | null; checkHolds: () => void; health: () => import("../perf/perf-report.ts").PerfHealth | null; storage: () => import("../perf/disk-usage.ts").StorageReport | null; storageNow: () => Promise<import("../perf/disk-usage.ts").VolumeBytes | null>; storageMeasureInS: () => number | null; measureStorage: () => import("../perf/storage-measure.ts").MeasureAnswer | null; lines(filter: { threadIds: readonly string[]; botIds: readonly string[]; }): string[]; text(): string; stop(): void; };
 personalReach: { hides: (from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember) => boolean; reaches: (from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, threadId: string) => boolean; crossDepartment: (from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember) => boolean; bridgeOnly: (from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember) => boolean; listed: (from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, threadId: string) => boolean; peers<T extends import("../peer-roster.ts").RosterMember>(bots: readonly T[], from: import("../peer-roster.ts").RosterMember, threadId: string): T[]; handOnProblem(from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, threadId: string, generation: string): string | undefined; carries(from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, fromThreadId: string, node: Pick<HandoffView, "threadId"> & Partial<Pick<HandoffView, "id" | "origin">>): boolean; refusal(from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, threadId: string): string | null; mayAnswerIn: (fromThreadId: string, answerThreadId: string | undefined) => boolean; opener(from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, usual: string | undefined): string | undefined; checkHandOn(from: import("../peer-roster.ts").RosterMember, target: import("../peer-roster.ts").RosterMember, fromThreadId: string, opener: string | undefined, answering?: { threadId?: string; }): void; prompt(from: import("../peer-roster.ts").RosterMember, threadId: string, peers: readonly import("../peer-roster.ts").RosterMember[]): string; };
 placesElsewhere: { read: () => import("../places-elsewhere.ts").Elsewhere | null; write(input: z.infer<typeof import("../places-elsewhere.ts").elsewhereSchema>): import("../places-elsewhere.ts").Elsewhere; explain(bot: string): import("../places-elsewhere.ts").Explained; alsoNamed(bot: string): string; roster(form: "tool" | "roster", skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string; kindOf: (bot: string) => ("cloud" | "computer" | "server" | "team") | null; mentioned(text: string, bots: ReadonlyArray<{ name: string; }>, skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string; missed(text: string, bots: ReadonlyArray<{ name: string; }>, skip?: (kind: "cloud" | "computer" | "server" | "team") => boolean): string[]; };
 policyModelRefusal: (instance: {
    instanceId: string;
    driverKind: string;
}) => string | undefined;
 proactive: { checks: import("../routines.ts").RoutineChecks; fence: { confines: (threadId: string) => boolean; answers: (event: import("../contracts.ts").RuntimeEventBase & { type: "request.opened"; requestType: "permission" | "question"; tool: string; summary: string; summaryCode?: string; summaryParams?: import("../../shared/server-text.ts").ServerTextParams; command?: { command: string; cwd: string; }; commandLine?: string; reads?: string[]; choices?: string[]; questions?: import("../../shared/ask-question.ts").AskQuestion[]; declinable?: boolean; origin?: "tool" | "output"; approvalScope?: "local-computer"; requiresExplicitApproval?: boolean; nativeReview?: "active" | "inactive"; allowSession?: boolean; }, asker: { id: string; name: string; modelSelection: { instanceId: string; }; }, say: (message: { role: "bot"; kind: "activity"; tool: { name: string; ok: boolean; }; }) => unknown) => boolean; refusesRoute: (bot: Pick<{ id: string; name: string; modelSelection: { instanceId: string; }; }, "id" | "name">, threadId: string, method: string, path: string) => boolean; refusesConnectorCall: (bot: Pick<{ id: string; name: string; modelSelection: { instanceId: string; }; }, "id" | "name">, threadId: string, frame: unknown) => boolean; }; brief: { chief: () => BotRecord | null; report: (found: import("../host/routine-checks.ts").CheckReport) => Promise<void>; consume: (run: RoutineRun, turnId: string | undefined) => Promise<void>; active: (source: "desktop" | "phone", zone?: string, language?: string) => Promise<import("../host/brief.ts").PresenceAnswer>; serverPress: (bot: Pick<BotRecord, "id">, threadId: string, messageId: string, action: import("../../shared/widget.ts").WidgetAction, auth: RequestAuth) => "handled" | "refused" | null; pressRecords: (bot: Pick<BotRecord, "id">, action: import("../../shared/widget.ts").WidgetAction) => string | null; timeZone: () => string | undefined; refresh: () => Promise<unknown>; dismissedFrom: () => string[]; tick: () => void; nextWakeAt: () => number | null; language: () => string | undefined; card: () => import("../../shared/widget.ts").WidgetRoot | undefined; latestCard: () => { threadId: string; messageId: string; } | undefined; moveTo: (botId: string) => void; }; briefOn: () => boolean; dreamer: () => string | undefined; suggestionNotNow: (threadId: string, messageId: string, auth: RequestAuth) => "kept" | "refused" | "unknown"; ensureWatch: () => Routine | null; runSettled: (run: RoutineRun, turnId: string | undefined) => void; start(): void; stop(): void; };
 providerConfigs: () => import("../contracts.ts").InstanceConfigMap; providerInstancesChanging: Set<string>;
 providerTransitionForTurn: (bot: NonNullable<ReturnType<Store["bot"]>>, runOn?: RoutineRunOn, threadId?: string) => string | null; quickFallback: QuickModelFallback; quietTurnThreads: Set<string>;
 readyLocalVmForTurn: (botId: string, target: LocalVmTarget, isCurrent: () => boolean, waitForRunning?: boolean) => Promise<ContainerComputerStatus>;
 recentWorkFilter: (threadId: string) => { include?: (threadId: string) => boolean; privateThread?: (threadId: string) => boolean; };
 recentWorkSources: (bot: BotRecord) => { groups: GroupRecord[]; taskByThread: (botId: string, threadId: string) => TaskRecord | undefined; };
 recordTurnPlace: (botId: string, threadId: string, place: Surface | null) => void; registry: ProviderRegistry; releaseLocalVmThread: (threadId: string) => void; releaseTurnComputer: (owner: TurnOwner) => void;
 releaseTurnResources: (owner: TurnOwner | undefined) => void;
 replayInputs: (bot: BotRecord, threadId: string, activeMessages: Message[], skip: ReadonlySet<string>, engine?: { instance: Parameters<typeof import("../context-budget.ts").lastContextReading>[0] & { driverKind: Parameters<typeof replaysNatively>[0]; models?: Parameters<typeof import("../context-budget.ts").contextWindowFor>[1]; }; model: string | undefined; task: Parameters<typeof import("../context-budget.ts").lastContextReading>[2]; }) => { context: ContextMessage[]; replayable: ContextMessage[]; record: (import("../context-rebuild.ts").CompactionRecord & { id: string; }) | undefined; selection: { transcript: import("../context-rebuild.ts").ReplayEntry[]; inline: import("../context-rebuild.ts").ReplayEntry[]; representedIds: string[]; dropped: number; compacted: number; shortened: string[]; }; };
 reportIncident: (input: { kind: import("../incidents.ts").IncidentKind; bot: BotRecord; threadId: string; detail: string; failure?: string; facts?: import("../routine-recovery.ts").RoutineFailureFacts; notified?: boolean; }) => void;
 requestCheckBack: (own: CheckBackWake | null | undefined, kept: CheckBackWake | undefined) => { checkBack?: CheckBackWake; }; retireProviderTurn: (turnId: string) => void; retryComputerEngineMove: () => Promise<void>;
 revokeEarlierTurnCapabilities: (threadId: string) => void; revokeInternalCapabilityGeneration: (threadId: string, generation: string) => void;
 roomHandoffProblem: (node: Pick<HandoffView, "groupId" | "threadId" | "botId"> & Partial<Pick<HandoffView, "kind" | "id" | "origin">>, parent?: Pick<HandoffView, "groupId" | "threadId" | "botId">) => string | undefined;
 roomJobs: { roomLineOf: (record: GroupRecord) => import("../../shared/wire.ts").RoomQueueEntry[]; advanceRound: (operation: { line?: RoomRoundLine; }, current: string | undefined, spoken: ReadonlySet<string>) => boolean; useLanes: (room: GroupRecord, roomThreadId: string, jobs: number, mode: string) => boolean; laneBulletin: (n: Pick<HandoffView, "botId" | "threadId" | "groupId">) => string; openLane: (room: GroupRecord, roomThreadId: string, botId: string, sender: { id: string; name: string; }, brief: string) => { threadId: string; title: string; created: boolean; }; describeRoomJobs: (room: GroupRecord, roomThreadId: string, receipts: import("../peer-delivery.ts").PeerDeliveryReceipt[], options: { senderId: string; returns: string; lanes: boolean; awaited: boolean; }) => string; };
 routineRunNote: (threadId: string, source: RoutineRunTrigger | undefined) => string; routines: () => RoutineManager | null; runningTurnEngines: Map<string, ProviderInstance>;
 savedSteps: import("../saved-steps/saved-steps.ts").SavedSteps;
 screenPollers: Map<string, { botId: string; timer: ReturnType<typeof setInterval> | null; capture: (fresh?: boolean) => Promise<void>; surface: "browser" | "computer"; last: Frame | null; touched: boolean; }>;
 sessionConfigFor: (bot: BotRecord, driverKind: string, model: string | undefined, effort: string | undefined) => (soul: string | undefined) => string;
 settingNudges: { note(threadId: string, turn: import("../host/setting-nudges.ts").NudgeTurn): string; }; settleDirectCoordination: (generation: string | undefined, settled: DirectTurnOutcome) => void;
 settleDirectFollowup: (generation: string | undefined, outcome?: DirectTurnOutcome) => void; settleTrackedRequest: (threadId: string, incoming?: ReadonlySet<string>) => void; settlingResourceOwners: Map<string, string>;
 setupConnectedApps: (bot: Pick<BotRecord, "composio" | "connectorTools">, engine: boolean, mounted: boolean) => SetupConnectedApps; sharedComputers: SharedComputers;
 signInResume: { waiting(wait: import("../host/sign-in-resume.ts").SignInWait): Promise<void> | undefined; noticed(notice: import("../host/sign-in-resume.ts").SignedOutNotice): Promise<void> | undefined; resumeSaved(): Promise<void>; signedIn: (instanceId: string) => void; appSignedIn: (instanceId: string) => void; };
 signInSettle: { settle: (botId: string, threadId: string, messageId: string, outcome: "done" | "cancelled", saved?: { site: string; }, rawNote?: unknown) => import("../host/sign-in-settle.ts").SignInSettled; expire: (botId: string, threadId: string, messageId: string) => boolean; answerInChat: (botId: string, threadId: string, line?: string) => boolean; answeredElsewhere: (node: HandoffView) => void; verified: (botId: string, threadId: string) => void; };
 skillsHost: { listBotSkills: (bot: BotRecord, threadId?: string, includeVm?: boolean) => import("../skills.ts").SkillListing[]; readBotSkillFile: (bot: BotRecord, name: string) => string | null; readBotSkillFiles: (bot: BotRecord, name: string) => import("../skill-side-files.ts").StoredSkillFiles; mode: () => import("../skill-share.ts").ShareLearnedSkillsMode; conversationStartedAt: (threadId: string) => number | undefined; conversationSkills: (bot: BotRecord, threadId: string) => string[] | undefined; vmProjectIndex(bot: BotRecord, threadId: string, instance: { instanceId: string; driverKind: string; }, vmWorkspace?: string, cwd?: string | null): string; skillsIndex(bot: BotRecord, threadId: string | undefined, instance?: { instanceId: string; driverKind: string; }, cwd?: string | null): string; turnImports(bot: BotRecord, threadId: string, instance?: { instanceId: string; driverKind: string; }): import("../imported-skills.ts").ImportedSkillView[]; turnSkillFiles: (bot: BotRecord, threadId: string, instance?: { instanceId: string; driverKind: string; }) => string[]; turnSettings(bot: BotRecord, threadId: string, instance: { instanceId: string; driverKind: string; }, restrictsMcp: boolean, cwd?: string): { mcpFromUserConfig: boolean; userSkillsDir?: string; mcpCallTimeoutMs: number; toolErrorCorrectiveRounds: number; skillFiles?: string[] | undefined; }; expandSkillCommand(bot: BotRecord, threadId: string, text: string, instance?: { instanceId: string; driverKind: string; }, lines?: ReadonlyArray<{ sendId?: string; text?: string; }>, ownStart?: boolean, privateOnly?: boolean): string; shareNote(bot: BotRecord, threadId: string, enabled: boolean): import("../host/skills-library.ts").TurnShareNote; reviewSkills<T extends { name: string; }>(botId: string, own: T[]): Array<T | { name: string; description: string; editable: boolean; enabled: boolean; sha256: string; body?: string | null; }>; sharedSha: (botId: string, name: string) => string | null; editable: (botId: string, name: string) => boolean; applyReviewUpdate(bot: BotRecord, threadId: string, change: { name: string; skillMd: string; gist: string; baseSha256?: string; }, direct: DirectApply): { ok: true; } | { ok: false; error: string; }; harnessUpdate(from: BotRecord, threadId: string, name: string, skillMd: string, gist: unknown, baseRevision: unknown, direct: DirectApply | null): [status: number, body: Record<string, unknown>]; harnessRename(from: BotRecord, threadId: string, name: string, to: string, baseRevision: unknown, direct: DirectApply | null): [status: number, body: Record<string, unknown>]; harnessListing(botId: string, skills: import("../skills.ts").SkillListing[]): Array<import("../skills.ts").SkillListing & { revision?: string; }>; afterOwnApply<T extends { settlementPending?: boolean; }>(botId: string, threadId: string, staged: { id: string; name: string; }, applied: T): T & { shared?: string; shareError?: string; }; shareFromReceipt(threadId: string, requestId: string): { ok: true; shared: import("../../shared/skill-request.ts").SkillShareRecord; } | { ok: false; status: number; error: string; }; shareFromBot: (botId: string, name: string, receipt?: { threadId: string; messageId: string; expectSha256?: string; }) => import("../../shared/skill-request.ts").SkillShareRecord | { error: string; stale?: true; }; undoReceipt(botId: string, threadId: string, message: Message, request: SkillRequestCardData & { action: "create" | "update"; shared: import("../../shared/skill-request.ts").SkillShareRecord; }): { claimed: true; state: "undone"; } | { claimed: true; state: "invalid"; error: string; status: number; stale?: true; }; undoRename(botId: string, threadId: string, message: Message, request: SkillRequestCardData & { action: "rename"; }): { claimed: true; state: "undone"; } | { claimed: true; state: "invalid"; error: string; status: number; stale?: true; }; };
 startedOutside: (threadId: string) => boolean; starterCaps: import("../host/starter-caps.ts").StarterCaps;
 startScreenPoller: (botId: string, threadId: string, captures: {
    computer?: ScreenCapture;
    browser?: ScreenCapture;
}, { screenIsTheWork }?: {
    screenIsTheWork?: boolean | undefined;
}) => void;
 startTurn: (botId: string, text: string, opts?: TurnRunOptions) => Promise<Message | undefined>; stopScreenPoller: (botId: string, threadId?: string) => void; store: Store;
 taggedTeammates: <T extends { id?: string; name: string; hidden?: boolean }>(text: string, peers: T[], picked?: readonly string[]) => T[]; teamComputerPrompt: (computer: TeamComputerRecord | undefined) => string;
 teamConnections: { team: import("../cloud-team.ts").CloudTeam | null; scopes: import("../team-connections.ts").ConnectionScopes; people: import("../team-connections.ts").PeopleConnections; personApps: () => string[]; personMcp: () => string[]; link: () => string | null; turnPerson: (threadId: string, generation?: string) => string | null; nameOf: (person: string) => string; via: (access?: import("../team-connections.ts").PersonAppsAccess | null) => [AppConfig, import("../team-connections.ts").BrokerAccess | undefined]; ownAppsNeedKey: () => boolean; ownAppsPossible: () => boolean; tierRefusal: (person: string | null | undefined, slugs: readonly string[]) => string | null; tierModelRefusal(threadId: string, sender: string | undefined, engine: { driverKind: string; name: string; }, model: string | undefined): string | null; tierAllows: (person: string | null | undefined, slug: string) => boolean; settingsScope(asked: string): Promise<"team" | "person" | null>; actsForAdmin(threadId: string, generation?: string): boolean; handOnFor(threadId: string, generation: string): string | null; primeApps(): void; appsIntegrations(bot: { id: string; name: string; connectorTools?: Parameters<typeof composio.mcpIntegration>[1]["connectorTools"]; connectorScopes?: import("../../shared/connector-scopes.ts").ConnectorScopes; composio?: boolean; toolScope?: import("../../shared/tool-scope.ts").ToolScope; }, threadId: string, generation: string, names?: "dotted" | "plain"): Promise<{ composio?: { command: string; args: string[]; env: Record<string, string>; }; composioOwn?: { command: string; args: string[]; env: Record<string, string>; }; }>; mcpServerApps(bot: { id: string; name: string; connectorTools?: Parameters<typeof composio.mcpIntegration>[1]["connectorTools"]; connectorScopes?: import("../../shared/connector-scopes.ts").ConnectorScopes; composio?: boolean; toolScope?: import("../../shared/tool-scope.ts").ToolScope; }, input: { servers: Readonly<Record<string, unknown>>; bridged: boolean; blocked(slug: string): string | undefined; }): ((name: string, url: string) => import("../mcp-server-app.ts").McpServerApp | null) | undefined; relayActor(capability: { threadId: string; generation: string; connectorsFor?: string; }): { access?: import("../team-connections.ts").PersonAppsAccess; refusal?: string; }; callRefusal(capability: { threadId: string; generation: string; connectorsFor?: string; }, calls: ReadonlyArray<{ slug: string; }>): Promise<string | null>; cardRefusal(capability: { threadId: string; generation: string; connectorsFor?: string; }, slugs: readonly string[]): Promise<string | null>; connectRefusal(capability: { threadId: string; generation: string; connectorsFor?: string; }, slugs: readonly string[]): string | null; turnMcp(bot: { id: string; name: string; mcpServers?: string[]; }, threadId: string, generation: string): Promise<Record<string, import("../contracts.ts").McpServerSpec>>; engineMcp(bot: { id: string; name: string; mcpServers?: string[]; }): Record<string, import("../contracts.ts").McpServerSpec>; prompt(threadId: string, generation: string | undefined, mounted: { composioOwn?: unknown; custom?: Record<string, unknown>; }): string; toolWhose(threadId: string, generation: string | undefined, tool: string, input?: unknown): { whose?: { person: string; app: string; }; }; serverAdded(name: string, server: import("../mcp-registry.ts").StoredMcpServer): void; forgetServer(name: string): void; mcpCallback(host: string | undefined, search: string): Promise<{ status: number; text: string; }>; ownAppsServices: () => Promise<{ person: string; email: string; services: Record<string, composio.ConnectorServiceState> | null; }[]>; forgetPerson: (person: string) => Promise<void>; adminExtras(): Promise<{ scopes: { apps: string[]; mcp: string[]; }; people: { apps: Record<string, string[]>; mcp: Record<string, string[]>; }; appsLeftOnService?: number; } | Record<string, never>>; };
 teamConversationPerson: (threadId: string) => string | undefined;
 teamHost: { team: import("../cloud-team.ts").CloudTeam | null; audienceOf: (threadId: string) => import("../audience.ts").Audience; layer: (botId: string, threadId: string) => string; memoryIds(botId: string, threadId: string): string[]; layerDirs(botId: string, threadId: string): string[]; learnAbout(layerOrBotId: string, plan: (current: string) => { next: string; count: number; } | null): number; readableFrom(threadId: string): (other: string) => boolean; sharedNotesPrompt(botId: string, threadId: string): string; profileFor<T extends { aboutMe?: string; }>(threadId: string, serverProfile: T | undefined): T | { aboutMe: string; person?: string; } | undefined; personName: (person: string | null | undefined) => string | undefined; memberProfile: (session: { id: string; email?: string; }) => MemberProfile; saveMemberProfile(session: { id: string; email?: string; }, patch: import("../host/cloud-team-host.ts").MemberProfilePatch): MemberProfile; seedMemberProfile(session: { id: string; email?: string; }, offer: { name?: string; avatarUrl?: string; }): { profile: MemberProfile; filled: import("../people-about.ts").SeedField[]; }; seededFields(session: { id: string; email?: string; }): import("../people-about.ts").SeedField[]; met: (session: { id: string; email?: string; }) => string | null; adoptServerProfile(knownEmails: readonly string[]): boolean; aboutPerson(layerOrBotId: string): string | null; ownTurn(threadId: string): boolean; people: import("../people-about.ts").PeopleAbout; baseBotId: typeof import("../audience.ts").baseBotId; audiencesFor(viewer: { kind: "all"; email?: string; } | { kind: "member"; email?: string; }): import("../bot-visibility.ts").ThreadAudiences | undefined; browserAudience(threadId: string): import("../audience.ts").Audience; viewerBrowserAudience(input: { threadId: string | null; sees(threadId: string): boolean; person: string | null; }): import("../audience.ts").Audience | null; sessionInfo(session: { teamRole?: import("../cloud-team.ts").TeamRole; }): import("../host/cloud-team-host.ts").TeamSessionInfo | null; ownerOf(threadId: string): string | null; privateTo(threadId: string): string | null; memberAudience: typeof memberAudience; };
 teammatePrompts: { outstanding: (threadId: string) => string; unattendedWork: (botId: string, threadId: string) => boolean; personBehind: (botId: string, threadId: string) => boolean; actsForPerson: (bot: BotRecord, threadId: string) => boolean; questions: (bot: BotRecord, threadId: string) => string; };
 teamMessages: { mentionablePeople: () => import("../../shared/person-mention.ts").MentionablePerson[]; internal(ctx: import("../host/team-messages.ts").MessagePersonContext): Promise<typeof import("../routes/pass.ts").PASS | void>; pass: (botId: string, threadId: string, rawTo: string, message: string) => import("../host/person-inbox.ts").Passed; ask: (botId: string, threadId: string, to: { name?: string; key?: string; }, question: string, title: string) => import("../host/person-inbox.ts").Passed & { person?: string; name?: string; }; inbox: { home: (person: string) => { bot: BotRecord; threadId: string; } | null; personOf: (threadId: string) => string | null; isHomeOf: (threadId: string, person: string | null) => boolean; deliver: (to: string, delivery: import("../host/person-inbox.ts").Delivery) => import("../host/person-inbox.ts").Item | null; route: (notification: Notification, how?: { routine?: boolean; }) => Notification | null; answeredIn: (threadId: string, requestId: string) => string; answer: (item: import("../host/person-inbox.ts").Item, text: string, by: "person" | "assistant", typed?: boolean) => import("../host/person-inbox.ts").Passed; keepOne(to: string, delivery: import("../host/person-inbox.ts").Delivery & { origin: { botId: string; threadId: string; groupId?: string | undefined; messageId?: string | undefined; }; }): { item: import("../host/person-inbox.ts").Item; created: boolean; } | null; replyable(threadId: string, messageId: string): import("../host/person-inbox.ts").Item | undefined; waitingFrom(threadId: string, sender: string): import("../host/person-inbox.ts").Item | undefined; reached(person: string, threadId: string, messageId: string): boolean; waiting(threadId: string): import("../host/person-inbox.ts").Item[]; openAsks: (threadId: string) => number; waitingAsks: (threadId: string) => import("../host/person-inbox.ts").Item[]; wire(threadId: string): import("../../shared/inbox.ts").InboxTask; view(person: string): import("../../shared/inbox.ts").InboxView | null; markDone(person: string, id: string): "done" | "unknown" | "an ask"; markRead(person: string, id: string, read?: boolean): boolean; markAllRead(person: string): number; wrote(person: string, threadId: string): void; unseen(person: string): import("../host/person-inbox.ts").Item[]; seen(person: string, threadId: string): void; forget(person: string): void; stop: () => void; }; noteReach: (threadId: string, messageId: string, bots: readonly { name: string; }[]) => void; ownerChoices: (threadId: string) => Array<{ key: string; email: string; name: string; }>; threadChanged: (actor: ResolvedSender | undefined, threadId: string, before: { owner?: import("../../shared/room-threads.ts").RoomThreadOwner; closedAt?: number; }, after: { owner?: import("../../shared/room-threads.ts").RoomThreadOwner; closedAt?: number; }) => void; personFor(raw: string, roomThreadId: string): { key: string; name: string; } | { error: string; }; people(): Array<{ name: string; tags: readonly string[]; }>; prompt(_botId: string, threadId: string, tools: boolean): string; longWaits(threadId: string): string; replyIn: (auth: RequestAuth, threadId: string, replyToId: string, text: string, line: { sendId?: string; sender?: ResolvedSender; reaction?: string; }) => { status: number; message?: Message; error?: string; } | null; reactedIn(auth: RequestAuth, threadId: string, messageId: string, emoji: string, line: { sendId: string; sender?: ResolvedSender; }): Promise<{ queued: false; repeated?: true; }> | null; view(auth: RequestAuth): import("../../shared/inbox.ts").InboxView | null; count(auth: RequestAuth): number | null; markDone(auth: RequestAuth, id: string): ReturnType<import("../host/person-inbox.ts").PersonInbox["markDone"]>; markRead(auth: RequestAuth, id: string, read?: boolean): boolean; markAllRead(auth: RequestAuth): number | null; needsYou(auth: RequestAuth): import("../../shared/today.ts").NeedsYouItem[]; seen(auth: RequestAuth, threadId: string): void; arrived(auth: RequestAuth): import("../host/brief.ts").PresenceAnswer; route(notification: Notification, how?: { routine?: boolean; summary?: boolean; }): Notification | null; stop(): void; };
 threadBusy: (botId: string, threadId: string) => boolean; threadLanguage: (threadId: string) => string | undefined; threadOwner: (threadId: string) => import("../bot-visibility.ts").ThreadOwner | undefined;
 threadScoped: (botId: string, threadId: string) => boolean; threadStanding: (botId: string, threadId: string) => ThreadStanding; threadTitleGate: (bot: BotRecord, ownOnly?: boolean) => ThreadTitleGate;
 titleRegenerations: Set<string>; toolScopeForTurn: (botId: string) => import("../../shared/tool-scope.ts").ToolScope | undefined;
 turnAnswers: (threadId: string, opts?: {
    cardContinuation?: boolean;
    requestMessageId?: string;
    coordination?: {
        id: string;
    };
    userMessage?: Message;
    excludeMessageIds?: string[];
    peerAsk?: Message["peerAsk"];
}) => { incident: boolean; quiet: boolean; };
 turnCheckpoints: Map<string, { botId: string; cwd: string; hash: string; pin: string; }>; turnComputerResources: Map<string, { owner: TurnOwner; resource: string; }>;
 turnContext: Map<string, { tokens?: number; window?: number; }>; turnOrigin: (capability: Pick<InternalCapability, "threadId" | "generation" | "roomHandoffId" | "externalRuntime">) => WorkOrigin;
 turnPromptBytes: Map<string, { stable: number; volatile: number; }>; turnResourceOwners: Map<string, TurnOwner>; turnResources: TurnResources;
 turnSurfacePlan: (bot: BotRecord, runOn?: RoutineRunOn, threadId?: string, chosen?: boolean, pinned?: RoutineComputer) => import("../surface.ts").SurfacePlan; turnTriggers: Map<string, UsageTrigger>;
 turnUsage: Map<string, { input: number; output: number; cachedInput?: number; }>; usageCapGate: import("../host/usage-cap-gate.ts").UsageCapGate; userNameFor: (threadId: string) => PersonName;
 vaultReaders: { turn(threadId: string): import("../vault-store.ts").VaultReader; viewer(auth: RequestAuth): import("../vault-store.ts").VaultReader; }; vpsThreadEnded: (botId: string, threadId: string) => void;
 vpsThreadStarted: (botId: string, threadId: string) => void; waitForLocalVmUpdate: (target: LocalVmTarget, threadId: string, isCurrent: () => boolean, from?: Message["from"]) => Promise<void>;
 warmSummaries: { turnCompleted(target: import("../warm-summary.ts").WarmSummaryTarget, turn: { ok: boolean; contextTokens?: number; }): void; turnStarted(threadId: string): void; beforeTurn(threadId: string, stillWanted?: () => boolean): Promise<"none" | "abandoned" | "waited" | "gave-up">; seen(threadId: string): void; forget(threadId: string): void; forgetBot(botId: string): void; state(threadId: string): import("../warm-summary.ts").WarmSummaryState | undefined; dispose(): void; compactNow(target: import("../warm-summary.ts").WarmSummaryTarget, signal: AbortSignal, check: import("../host/warm-summary-host.ts").EngineCompactCheck): Promise<import("../host/warm-summary-host.ts").EngineCompactOutcome>; sawThread(threadId: string): void; };
 watchdog: TurnWatchdog; webhooks: WebhookManager; workspaceMaintenance: WorkspaceBackupMaintenance;
}

export function createTurnRunner(deps: TurnRunnerDeps) {
  const { activeGroupTurnForBot, activeInternalGenerationByThread, activeRoutineRunForThread, agentsIntegration, appLanguage, approvalBus, approvalModeForTurn, appTriggers, askCards, asPlaceFailure, automaticTitles, automationReports, autoRecallPrompt, autoVmClaims, availableSkills, beginInternalCapabilityGeneration, bindInternalCapabilityToProviderTurn, bindTurnComputer, botApiThread, botAtThreadCapacity, botHolds, botLink, botLogins, browserIntegration, browserPromptFor, browserRuntime, browserSelectable, burgerDesk, cfg, chatAppsMcp, checkedTaskModelSwitch, checkWork, claimTurnResource, clearCancelledProviderHandshake, clearDirectTurnDispatch, clearFailedAutoPin, clearTurnDigestState, clearUnattended, CLOUD_HOME, CLOUD_HOME_LENDER, CLOUD_PERSONAL, CLOUD_TEAM, cloudEngine, cloudGuestDriven, cloudGuestDrivenHandoff, cloudGuestOpened, cloudHomeOwnTurnRefusal, cloudLendingTurn, cloudLifecycleBusyBots, cloudNotConfigured, cloudOwnerOnlyThread, cloudPlanTier, cloudRoutineReadiness, compactConversation, computerPlaceRefusal, computerSelectionTurns, ComputerWaitParked, confinedWhy, continueAfterLimit, controlIntegration, coordinationSystemInstructions, coordinator, dataIntegration, dataPrompt, decider, DESKTOP_MANAGED, directCoordinationSettlers, directFollowupSettlers, directFollowupTurns, directRequestOwners, directTurnBots, directTurnClaimExists, directTurnClaimIsCurrent, directTurnDispatchClaims, directTurnGenerationByThread, DirectTurnSetupCancelled, doneNotice, drainQueuedSends, emailHost, emailIntegration, engineImages, engineName, enginePrestart, foreignTurns, forgetTurnCheckpoint, gmailDrafts, guestDrivenTurns, guestEngineRefusal, handoffOpener, handoffs, healThreadModel, hooksEnabled, hooksIntegration, HOSTED_WORKSPACE, hostedModels, inheritedTeamComputer, interruptDirectThread, interruptParkedTurn, isExternalContextMarker, isUnattended, lendingEnabled, lendingMemory, lentMcp, lentToServer, limitClock, limitFailovers, limitTakeover, lineLabels, linkedRoster, linkLimits, liveApprovalMode, liveTurns, localVmActiveThreads, localVmIdleFor, localVmLeaseFor, localVmLifecycleBusy, localVmOwnerBusy, localVmPoolSeatHolder, localVmSeatPool, localVmSeen, localVmTargetForStatus, localVmTargetForThread, localVmThreadTargets, localVmUpdates, managedPolicy, markDirectTurnDispatching, markUnattended, mcpServersHost, messageFileRootsForThread, mountBotCloudComputer, mountBotVps, mountHostComputer, mountTeamCloudComputer, moveFreeze, networkConnectorStore, noteForeignTurn, noTerminal, notify, outsideLineage, peerLimitResend, pendingCancelledProviderHandshakes, perf, personalReach, placesElsewhere, policyModelRefusal, proactive, providerConfigs, providerInstancesChanging, providerTransitionForTurn, quickFallback, quietTurnThreads, readyLocalVmForTurn, recentWorkFilter, recentWorkSources, recordTurnPlace, registry, releaseLocalVmThread, releaseTurnComputer, releaseTurnResources, replayInputs, reportIncident, requestCheckBack, retireProviderTurn, retryComputerEngineMove, revokeEarlierTurnCapabilities, revokeInternalCapabilityGeneration, roomHandoffProblem, roomJobs, routineRunNote, runningTurnEngines, savedSteps, screenPollers, sessionConfigFor, settingNudges, settleDirectCoordination, settleDirectFollowup, settleTrackedRequest, settlingResourceOwners, setupConnectedApps, sharedComputers, signInResume, signInSettle, skillsHost, startedOutside, starterCaps, startScreenPoller, startTurn, stopScreenPoller, store, taggedTeammates, teamComputerPrompt, teamConnections, teamConversationPerson, teamHost, teammatePrompts, teamMessages, threadBusy, threadLanguage, threadOwner, threadScoped, threadStanding, threadTitleGate, titleRegenerations, toolScopeForTurn, turnAnswers, turnCheckpoints, turnComputerResources, turnContext, turnOrigin, turnPromptBytes, turnResourceOwners, turnResources, turnSurfacePlan, turnTriggers, turnUsage, usageCapGate, userNameFor, vaultReaders, vpsThreadEnded, vpsThreadStarted, waitForLocalVmUpdate, warmSummaries, watchdog, webhooks, workspaceMaintenance } = deps;
async function beginTurn(
  botId: string,
  text: string,
  opts?: TurnRunOptions,
) {
  workspaceMaintenance.assertAvailable(); moveFreeze.assertTurns();
  const profile = store.bot(botId); assertBotHere(profile);
  if (!profile) throw Object.assign(new Error("no such bot"), { status: 404 });
  const threadId = opts?.threadId ?? profile.threadId;
  const heldWords = botHolds.text(botId, threadLanguage(threadId));
  const paused = pausedTurnRefusal({ held: botHolds.held(botId), heldWords,
    pausedWords: heldWords ? null : starterCaps.pausedText(botId, threadLanguage(threadId), threadId, opts?.automationSource !== undefined || opts?.cardContinuation === true || opts?.continuesRun === true) });
  if (paused) throw turnRefusalError(paused);
  const continuingRoutine = opts?.cardContinuation ? activeRoutineRunForThread(threadId) : null;
  if (continuingRoutine) {
    const onDispatchError = opts?.onDispatchError;
    opts = {
      ...opts,
      runOn: continuingRoutine.runOn, automationRunId: continuingRoutine.id,
      automationSource: continuingRoutine.triggerSource ?? (continuingRoutine.manual ? "manual" : "schedule"),
      onDispatchError: (message) => {
        deps.routines()?.failThread(threadId, message, { cause: "refused" });
        onDispatchError?.(message);
      },
    };
  }
  healThreadModel(botId, threadId);
  limitFailovers.restore(botId, threadId);
  const bot = store.projectBotForTask(botId, threadId);
  if (!bot) throw Object.assign(new Error("no such task"), { status: 404 });
  const approval = approvalSettlingRefusal(Boolean(bot.approvalGrant));
  if (approval) throw turnRefusalError(approval);
  const answer = turnAnswers(threadId, opts);
  let computerSkipped: string | undefined;
  const transition = providerTransitionOutcome(providerTransitionForTurn(bot, opts?.runOn, threadId), answer.incident);
  if (transition.refusal) throw turnRefusalError(transition.refusal);
  if (transition.computerSkipped) computerSkipped = transition.computerSkipped; const linkLimited = linkLimits.limited(opts?.coordination?.id); if (linkLimited) computerSkipped ??= LINK_COMMANDS_OFF;
  const accountChanging = providerAccountChangingRefusal(providerInstancesChanging.has(bot.modelSelection.instanceId));
  if (accountChanging) throw turnRefusalError(accountChanging);
  assertWithinBudget(cfg, DATA_DIR); if (!opts?.continuesRun) usageCapGate.assertTurn(botId, personWaiting({ ...opts, peerAsk: opts?.peerAsk ?? opts?.userMessage?.peerAsk }, threadStanding(botId, threadId)) || activeRoutineRunForThread(threadId)?.byPerson === true, threadLanguage(threadId));
  const cloudChanging = cloudComputerChangingOutcome(cloudLifecycleBusyBots.has(botId), answer.incident);
  if (cloudChanging.refusal) throw turnRefusalError(cloudChanging.refusal);
  if (cloudChanging.computerSkipped) computerSkipped ??= cloudChanging.computerSkipped;
  const busy = threadBusyRefusal(threadBusy(botId, threadId));
  if (busy) throw turnRefusalError(busy);
  const roomBusy = roomTurnRefusal(roomTurnHolds(activeGroupTurnForBot(botId, threadId), threadId, opts?.allowRoomTurnElsewhere === true));
  if (roomBusy) throw turnRefusalError(roomBusy);
  const atCapacity = botAtThreadCapacity(botId, threadId, Boolean(opts?.coordination || opts?.peerAsk || opts?.commsDepth || opts?.cardContinuation || opts?.computerSelectionContinuation));
  const limit = threadLimitRefusal(atCapacity, atCapacity ? botThreadLimitText(cfg, botThreadsHost(cloudPlanTier.starter())) : "");
  if (limit) throw turnRefusalError(limit);
  // Revoke what a previous turn left behind before minting this turn's integrations.
  revokeEarlierTurnCapabilities(threadId);
  if (opts?.automationSource === "webhook" || opts?.unattended) markUnattended(bot.id, threadId);
  else if (opts?.automationSource === undefined && !opts?.commsDepth && !opts?.cardContinuation) clearUnattended(threadId);
  const task = store.taskByThread(bot.id, threadId);
  if (!task) throw Object.assign(new Error("no such task"), { status: 404 });
  const hosted = hostedModelRefusal(hostedModels && !hostedModels.allows(bot.modelSelection) ? hostedModels.error() : null);
  if (hosted) throw turnRefusalError(hosted);
  const plan = turnSurfacePlan(bot, opts?.runOn, threadId);
  const instance = registry.get(bot.modelSelection.instanceId);
  if (!instance) {
    const missing = missingProviderOutcome({ missing: true, instanceId: bot.modelSelection.instanceId, removedComputerInstance: removedComputerInstanceIds(cfg.instances).has(bot.modelSelection.instanceId) });
    if (missing.retryMove) void retryComputerEngineMove();
    throw turnRefusalError(missing.refusal);
  }
  const policy = managedPolicyTurnRefusal(policyModelRefusal(instance) ?? teamConnections.tierModelRefusal(threadId, opts?.sender?.id, { driverKind: instance.driverKind, name: engineName(instance.instanceId) }, bot.modelSelection.model) ?? undefined);
  if (policy) throw turnRefusalError(policy);
  const toolScope = toolScopeForTurn(bot.id);
  guestDrivenTurns.delete(threadId); linkLimits.begin(threadId, linkLimited, instance.driverKind);
  const guestConfined = cloudGuestDriven(threadId) || cloudGuestDrivenHandoff(opts?.coordination?.id) || botApiThread(threadId);
  const capability = capabilityTurnRefusal({ guestConfined, botApi: botApiThread(threadId), guestTurns: instance.adapter.capabilities.guestTurns, linkLimited,
    guestWords: () => guestEngineRefusal(threadId), botApiWords: () => serverLine(threadLanguage(threadId), "server.botApi.engineRefusal"), linkWords: LINK_ENGINE_REFUSAL });
  if (capability) throw turnRefusalError(capability);
  const resolvedImages = extractTurnImages(text);
  const usesNativeImageInput = instance.adapter.capabilities.nativeImageInput === true;
  let providerText = promptWithDataContext(usesNativeImageInput ? resolvedImages.text : text, opts?.dataContext);
  const turnImages = usesNativeImageInput ? resolvedImages.images : [], turnVideos = opts?.compactOnly ? [] : nativeClips(resolvedImages.videos, instance.adapter.capabilities, turnImages);
  const commsDepth = opts?.commsDepth ?? 0;
  if (commsDepth > 0) markInternalTurn(threadId);
  else { clearInternalTurn(threadId); doneNotice.personTurnStarted(threadId); }
  if (answer.quiet) quietTurnThreads.add(threadId);
  else quietTurnThreads.delete(threadId);
  const turnLineIds = new Set(opts?.excludeMessageIds ?? []);
  const spoken = spokenTurn(opts?.via, opts?.userMessage?.via, turnLineIds, store.messagesFor(threadId));
  if (resolvedImages.text.trim() && !opts?.cardContinuation && !opts?.replyTo?.reactedWith) {
    const titled = store.titleTaskFromFirstMessage(bot.id, resolvedImages.text, threadId);
    const task = () => store.taskByThread(bot.id, threadId), current = task();
    if (current && !current.openedBy?.botId && !titleRegenerations.has(threadId) && (titled || (cfg.threadTitles?.followUp && current.titleMode === "automatic"))) {
      const title = current.title;
      automaticTitles.start(threadId, { request: resolvedImages.text, currentTitle: titled ? undefined : title,
        stillCurrent: () => task()?.title === title && task()?.titleMode === "automatic" && !titleRegenerations.has(threadId),
        model: () => threadTitleGate(store.projectBotForTask(bot.id, threadId) ?? bot, spoken || guestConfined || linkLimited),
        apply: (next) => { store.retitleTask(bot.id, threadId, title, next); } });
    }
  }

  console.log(turnStartLogLine({ botId, text: resolvedImages.text, images: turnImages.length, depth: commsDepth, card: Boolean(opts?.cardContinuation), spoken }));
  const instanceId = instance.instanceId;
  const automated = commsDepth > 0 || opts?.automationSource !== undefined
    || Boolean(opts?.unattended || opts?.cardContinuation || opts?.peerAsk || opts?.coordination || opts?.compactOnly || opts?.computerSelectionContinuation);
  let { model, effort, variant, quickModel } = checkedDirectRoute(bot, task, store.activePath(threadId), resolvedImages, instance, automated, quickFallback.refused(instance.instanceId));

  let userMessage = opts?.userMessage;
  if (opts?.editedMessageId) {
    const edited = store.branchMessage(threadId, opts.editedMessageId, text, opts.sendId, opts.sender, opts.dataContext);
    if (!edited) throw Object.assign(new Error("only a user text message can be edited"), { status: 400 });
    store.patchTask(bot.id, threadId, { rewound: true });
    userMessage = edited;
  }
  if (!userMessage) {
    userMessage = opts?.cardContinuation
      ? { id: `card-${randomUUID()}`, at: Date.now(), role: "user", kind: "text", text }
      : store.appendMessage(threadId, {
          role: "user",
          kind: "text",
          text,
          replyToId: opts?.replyTo?.id,
          reaction: opts?.replyTo?.reactedWith,
          sendId: opts?.sendId,
          ...(opts?.dataContext ? { dataContext: opts.dataContext } : {}), ...(opts?.app?.fromApp ? { fromApp: opts.app.fromApp } : {}), ...(opts?.app?.pointed ? { pointed: opts.app.pointed } : {}),
          peerAsk: opts?.peerAsk,
          sender: opts?.sender,
          ...spokenLineFields(opts?.via, opts?.callId),
          ...(opts?.relayed ? { relayed: true } : {}), ...(automated ? { automated: true, ...waitLineFields(deps.routines()?.runForThread(threadId) ?? null, opts?.automationRunId) } : {}),
        });
  }
  const personLine = !opts?.coordination && !opts?.cardContinuation && !opts?.automationSource && !opts?.compactOnly
    && !opts?.computerSelectionContinuation && !opts?.editedMessageId && !commsDepth && !opts?.peerAsk && !userMessage.peerAsk; checkWork.turnBegan(threadId, { typed: personLine && !opts?.automationSource && !userMessage.via, internal: commsDepth > 0 }); const typingSession = (personLine || (opts?.computerSelectionContinuation && opts.userMessage && !opts.coordination)) && !userMessage.relayed ? sendingSession(threadId, userMessage.sendId) : undefined;
  if (personLine && !userMessage.relayed && (coordinator.answer(threadId, text) || signInSettle.answerInChat(bot.id, threadId, text))) {
    askCards.answeredInWords(threadId, text);
    store.appendMessage(threadId, { role: "bot", kind: "activity", tool: { name: serverLine(threadLanguage(threadId), "server.teammates.answerPassed"), ok: true } });
    opts?.onTurnSettled?.();
    queueMicrotask(drainQueuedSends);
    return userMessage;
  }
  const setupLine = takeSetupRequest(store, { botId: bot.id, threadId, line: userMessage, person: personLine, editedFrom: opts?.editedMessageId, mounted: instance.adapter.capabilities.agentsMcp === true }); if (setupLine) { userMessage = setupLine; providerText = setupTurnText(setupLine, usesNativeImageInput); } if (quickModel && !opts?.cardContinuation && userMessage.quickModel !== quickModel) userMessage = store.patchMessage(threadId, userMessage.id, { quickModel }) ?? userMessage;
  const recoveryUserMessageId = opts?.coordination
    ? store.activePath(threadId).findLast(m => m.role === "user" && m.kind === "text")?.id
    : userMessage.id;
  if (opts?.trigger) turnTriggers.set(threadId, opts.trigger);
  if (!opts?.cardContinuation) {
    if (commsDepth === 0 && opts?.automationSource === undefined && !opts?.unattended && !userMessage.peerAsk) {
      personAskAt.set(threadId, userMessage.at);
      if (!userMessage.relayed) store.setTaskAskedAt(bot.id, threadId, userMessage.at);
      if (task.routineRunId) store.patchTask(bot.id, threadId, { routineRunId: undefined });
    } else {
      personAskAt.delete(threadId);
    }
  }

  const agentsMounted = instance.adapter.capabilities.agentsMcp === true;

  const dispatchClaimId = randomUUID();
  if (guestConfined) guestDrivenTurns.set(threadId, dispatchClaimId);
  if (guestConfined && personLine) outsideLineage.personLineConfined(threadId);
  const resourceOwner: TurnOwner = { threadId, generation: dispatchClaimId }; noteTurnTypingSession(threadId, dispatchClaimId, typingSession);
  turnResourceOwners.set(threadId, resourceOwner);
  directTurnGenerationByThread.set(threadId, dispatchClaimId);
  let requestMessageId = opts?.cardContinuation ? opts.requestMessageId : userMessage.id;
  const previousRequest = directRequestOwners.get(threadId);
  // Close the previous request first, or it reads unsettled forever.
  if (previousRequest && previousRequest.messageId !== requestMessageId) {
    settleTrackedRequest(threadId, new Set([userMessage.id, ...(opts?.excludeMessageIds ?? [])])); savedSteps.requestEnded(threadId, previousRequest.generations);
  }
  const requestGenerations = requestMessageId && previousRequest?.messageId === requestMessageId
    ? previousRequest.generations : new Set<string>();
  if (requestGenerations.size >= 500) { requestGenerations.clear(); requestMessageId = undefined; }
  requestGenerations.add(dispatchClaimId);
  // A continuation keeps its request's origin and never re-reads a stored line, which cannot say a routine or webhook wrote it.
  const continuation = Boolean(opts?.cardContinuation || opts?.computerSelectionContinuation);
  const continued = continuedOrigin(previousRequest, requestMessageId, opts?.cardContinuation);
  const requestOrigin = requestWorkOrigin({ trigger: opts?.automationSource, guest: guestConfined, handed: opts?.origin, continued,
    line: !continuation && requestMessageId === userMessage.id ? userMessage : undefined });
  directRequestOwners.set(threadId, { generation: dispatchClaimId, messageId: requestMessageId,
    gmailDrafts: opts?.coordination ? gmailDrafts.forNode(opts.coordination.id) :
      continuation && previousRequest && !previousRequest.stopped && (!requestMessageId || previousRequest.messageId === requestMessageId)
        ? previousRequest.gmailDrafts ?? new Set<string>() : new Set<string>(),
    generations: requestGenerations, turnId: null, ...(opts?.automationSource ? { automation: opts.automationSource } : {}), automationRunId: waitTurnRunId(opts, previousRequest, requestMessageId), origin: requestOrigin, ...(personLine || (continued && previousRequest?.personLine) ? { personLine: true as const } : {}),
    ...requestCheckBack(opts?.checkBack, continued && !requestMessageId ? previousRequest?.checkBack : undefined), kind: directTurnKind({ ...opts, peerAsk: opts?.peerAsk ?? userMessage.peerAsk }) });
  const notesRefused = CLOUD_PERSONAL && cloudHomeOwnTurnRefusal(cloudLendingTurn({ botId, threadId, generation: dispatchClaimId })) !== null;
  if (notesRefused) noteForeignTurn(botId, threadId, dispatchClaimId);
  // An unknown control-plane wake must never acquire authority by guessing the latest user as its origin.
  const pendingSource = requestMessageId ?? store.activePath(threadId).findLast(message => message.role === "user")?.id;
  if (pendingSource) store.patchMessage(threadId, pendingSource, { requestPending: true });
  const settleOutcome = opts?.coordination?.settle ?? opts?.onSettled;
  if (settleOutcome) directCoordinationSettlers.set(dispatchClaimId, { nodeId: opts?.coordination?.id ?? dispatchClaimId, settle: settleOutcome });
  directFollowupSettlers.set(dispatchClaimId, { threadId, settle: opts?.onTurnSettled }); peerLimitResend.track({ generation: dispatchClaimId, botId: bot.id, threadId, text, opts: opts ?? {}, userMessage, latestUser: recoveryUserMessageId });
  directTurnDispatchClaims.set(threadId, { id: dispatchClaimId, botId, threadId, phase: "setup" }); liveTurns.dispatchStarted(threadId);
  directTurnBots.set(threadId, bot);
  beginInternalCapabilityGeneration(threadId, dispatchClaimId);
  if (!opts?.coordination && !opts?.compactOnly && (!opts?.cardContinuation || opts.goalRunId || opts.ownRoot)) {
    const opener = handoffOpener({ botId: bot.id, threadId }, threadId);
    coordinator.beginTurn({ id: dispatchClaimId, address: { botId: bot.id, threadId }, brief: resolvedImages.text,
      level: approvalModeForTurn(bot, commsDepth > 0, threadId), ...(opener ? { opener } : {}), origin: requestOrigin,
      ...(opts?.goalRunId ? { goalRunId: opts.goalRunId } : {}) });
  }
  if (!opts?.computerSelectionContinuation && !opts?.cardContinuation && !opts?.automationSource && !opts?.unattended &&
      !opts?.commsDepth && !opts?.coordination && !inheritedTeamComputer(bot) && bot.computer !== "off" && agentsMounted && !botDrivenConversation(task)) {
    const source = store.activePath(threadId).findLast(message => message.id === userMessage?.id && message.role === "user" && !message.peerAsk);
    if (source) computerSelectionTurns.set(threadId, { generation: dispatchClaimId, botId: bot.id, source, text, dataContext: opts?.dataContext });
  } else if (opts?.coordination && coordinator.node(opts.coordination.id)?.parentId && opts.commsDepth && !opts.computerSelectionContinuation && !opts.goalRunId && !opts.automationSource && !inheritedTeamComputer(bot) && bot.computer !== "off" && agentsMounted && browserSelectable(bot)) computerSelectionTurns.set(threadId, { generation: dispatchClaimId, botId: bot.id, text, handoff: { opts } });
  store.setTaskActivity(bot.id, threadId, "working");
  // Watch from admission, not dispatch: a turn can wedge in setup long before any provider event exists.
  watchdog.watch(threadId, bot.id);
  store.setTaskClosedBy(bot.id, threadId, null);
  // Only a person's turn clears unread: the fold never re-marks an internal turn.
  if (commsDepth === 0) store.patchTask(bot.id, threadId, { unread: false });
  turnUsage.delete(threadId);
  turnContext.delete(threadId);

  void (async () => {
    try { const setup = perf.setupClock(); await foreignTurns.get(dispatchClaimId)?.noted;
      const engineRead = registry.engineRead(instance.instanceId);
      if (engineRead) {
        await engineRead; setup.lap("engineRead");
        if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) throw new DirectTurnSetupCancelled("turn stopped while the engine was read");
      }
      if (opts?.runOn === "cloud") {
        const readiness = await cloudRoutineReadiness(botId, threadId); setup.lap("cloudReady");
        if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) {
          throw new DirectTurnSetupCancelled("turn stopped during cloud readiness");
        }
        if (!readiness.ready) throw new Error(readiness.reason ?? "The cloud computer is not ready");
      }
      await warmSummaries.beforeTurn(threadId, () => directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)); setup.lap("summaries");
      if (usesNativeImageInput && !opts?.compactOnly) turnImages.push(...await videoFramesWithin(turnImages.length, resolvedImages.videos, turnVideos, turnImages)); setup.lap("videoFrames");
      await compactConversation({ bot, threadId, generation: dispatchClaimId, instance, model,
        excludedIds: new Set([userMessage.id, ...(opts?.excludeMessageIds ?? [])]), manual: opts?.compactOnly === true }); setup.lap("compact");
      if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) throw new DirectTurnSetupCancelled("turn stopped during context setup");
      if (opts?.compactOnly) {
        clearDirectTurnDispatch(threadId, dispatchClaimId);
        revokeInternalCapabilityGeneration(threadId, dispatchClaimId);
        settleDirectFollowup(dispatchClaimId);
        releaseTurnResources(resourceOwner);
        store.setTaskActivity(bot.id, threadId, "idle");
        watchdog.settle(threadId);
        directTurnBots.delete(threadId);
        drainQueuedSends();
        return;
      }
      if (!automated && !opts?.userMessage?.peerAsk && !quickModel && !effort) { effort = await resolveTurnEffort(cfg, decider, { model, effort, variant }, instance, { ...turnEffortMessage(resolvedImages.text), priorTurnUsedTools: priorTurnUsedTools(store.activePath(threadId), userMessage.id) }) ?? effort; if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) throw new DirectTurnSetupCancelled("turn stopped during effort selection"); }
      if (variant === undefined) variant = effortAsVariant(model, effort, instance);
      const skipTranscript = new Set<string>([userMessage.id, ...(opts?.excludeMessageIds ?? [])]);
      const activeMessages = sinceFreshStart(store.activePath(threadId));
      const coordinationChildren = opts?.coordination?.resumed
        ? new Set(coordinator.children(opts.coordination.id).map((child) => child.id)) : undefined;
      for (const m of activeMessages) {
        if (!opts?.coordination || !m.roomRequest) continue;
        if ((m.roomRequest.phase === "request" && m.roomRequest.id === opts.coordination.id) ||
          (m.roomRequest.phase === "result" && coordinationChildren?.has(m.roomRequest.id))) skipTranscript.add(m.id);
      }
      const { context, replayable, record, selection } = replayInputs(bot, threadId, activeMessages, skipTranscript, { instance, model, task });
      const contextOrder = context.map(m => m.id);
      const transcript = selection.transcript.map(({ role, text }) => ({ role, text }));
      // Engines keep a session in the folder it started in, so a thread that follows its bot to the bot's working folder starts a new one there.
      const followed = folderToFollow(bot, threadId, task.cwd, { worksInFolders: supportsWorkspaceFiles(instance.driverKind), keepsPrivateFolder: guestConfined || linkLimited || cloudGuestOpened(threadId) });
      const strictResume = instance.adapter.capabilities.strictResume === true;
      const externalContextMarker = isExternalContextMarker(task.lastInstanceId) ? task.lastInstanceId : undefined;
      const resuming = resumePlan({ task, instanceId, strictResume, compacted: selection.compacted, recordId: record?.id, folderChanged: followed !== undefined,
        contextOrder, replayable, externalMarker: externalContextMarker, coordinationResumed: Boolean(opts?.coordination?.resumed), effort });
      // After a rewind the native session still holds the abandoned branch; the flag clears only once dispatched, or a failed dispatch loses the next attempt's history.
      const { contextReset, rewound, fresh, unseen, externalUpdate } = resuming;
      if (contextReset) store.patchTask(bot.id, threadId, { resumeCursors: {} });
      if (followed) store.patchTask(bot.id, threadId, { cwd: followed, resumeCursors: {} });
      const sessionConfig = sessionConfigFor(bot, instance.driverKind, model, effort);
      const plannedConfig = sessionConfig(bot.soul);
      const skillAuthoring = skillAuthoringEnabled(cfg) && agentsMounted;
      const skillCommandText = supportsWorkspaceFiles(instance.driverKind)
        ? skillsHost.expandSkillCommand(bot, threadId, providerText, instance, personLine ? activeMessages.filter((line) => skipTranscript.has(line.id)) : [], (personLine && !userMessage.relayed && !startedOutside(threadId)) || ["schedule", "manual", "startup"].includes(opts?.automationSource ?? ""), cloudGuestOpened(threadId) || botApiThread(threadId))
        : providerText;
      const setupText = agentsMounted ? expandBurstTurnText(expandSetupTurnText(skillCommandText)) : skillCommandText;
      const userTurnText = (opts?.app?.context ?? "") + (opts?.cardContinuation ? "" : routineRunNote(threadId, opts?.automationSource)) + labelledLine(personLine && !opts?.excludeMessageIds ? userMessage : {}, withReactionNotes(promptWithReply(
        skillAuthoring ? expandLearnTurnText(setupText) : setupText,
        opts?.replyTo,
        userNameFor(threadId),
      ), personLine ? activeMessages : [], skipTranscript, userNameFor(threadId)), lineLabels(threadId));
      const replay = usesNativeImageInput
        ? extractReplayImages(selection.inline, turnImages, {}, turnVideos)
        : { transcript: selection.inline, images: [] };
      const decideContext = (config: string) => {
        const handedStale = resuming.stale(config);
        const { block: unseenBlock, placed } = unseen && !handedStale ? renderUnseen(unseen) : { block: "", placed: [] };
        const { turnText: contextTurnText, resume, replayed } = buildTurnContext({
          text: userTurnText,
          transcript: replay.transcript,
          rewound, fresh: fresh || contextReset, continuation: opts?.coordination?.resumed,
          continuingAfterFold: contextReset && (opts?.cardContinuation === true || !text.trim()),
          externallyUpdated: Boolean(externalContextMarker) || handedStale,
          replaysNatively: replaysNatively(instance.driverKind),
        });
        // Snapshot the cursor now: an external result can clear it during async setup.
        const resumeCursor = resume ? task.resumeCursors[instanceId] : undefined;
        // The driver may fall back to one fresh session when the provider no longer honours the cursor; this is what it sends there.
        const recoveryIsReplay = resumeCursor !== undefined && externalUpdate && transcript.length > 0;
        const recoveryText = resumeCursor === undefined ? undefined : recoveryIsReplay
          ? buildTurnContext({ text: userTurnText, transcript: selection.inline, rewound: false, fresh: false, externallyUpdated: true, replaysNatively: false, continuation: opts?.coordination?.resumed }).turnText
          : buildRecoveryText({ text: userTurnText, transcript: selection.inline, continuation: opts?.coordination?.resumed });
        const carried = [...skipTranscript];
        const windowIds = selection.representedIds;
        return {
          turnText: withUnseenMessages(unseenBlock, contextTurnText, opts?.coordination?.resumed),
          images: replayed ? [...replay.images, ...turnImages] : turnImages, videos: turnVideos,
          resumeCursor, sessionReset: !resume, recoveryText,
          handoff: strictResume ? {
            botId: bot.id, instanceId, config, resumeCursor: typeof resumeCursor === "string" ? resumeCursor : undefined,
            ...(instance.driverKind === "codex" ? { effort: effort ?? null } : {}),
            started: sessionStart(contextOrder, replayed ? windowIds : [], carried),
            recovery: sessionStart(contextOrder, recoveryText !== undefined ? windowIds : [], carried),
            resumed: sessionStart(contextOrder, [], [...placed, ...carried]),
            placed, carried, own: [userMessage.id, ...(opts?.excludeMessageIds ?? [])],
          } : undefined,
        };
      };
      let dispatchContext = decideContext(plannedConfig);

      const persona = botPersona(bot);

      {
        const drift = checkSoulDrift(bot.id, bot.soul ?? "", bot.soulHash ?? "");
        if (drift.drift !== Boolean(bot.soulDrift)) store.patchBot(bot.id, { soulDrift: drift.drift });
      }
      if (dispatchContext.handoff) handoffs.begin(threadId, dispatchClaimId, dispatchContext.handoff);

      const integrations: NonNullable<Parameters<typeof instance.adapter.sendTurn>[0]["integrations"]> = {};
      let browser: Awaited<ReturnType<typeof browserIntegration>> = null;
      const skills = availableSkills();
      const selectedSkills = selectBundledSkills(
        providerText,
        skillAuthoring ? ["skillAuthoring"] : [],
        skills,
      );
      setup.lap("context");
      if (bot.composio !== false && composio.configured(cfg) && instance.adapter.capabilities.composioMcp === true) {
        Object.assign(integrations, await teamConnections.appsIntegrations(bot, threadId, dispatchClaimId, instance.adapter.capabilities.mcpToolsFoundByName ? "dotted" : "plain")); setup.lap("apps");
      }
      // User MCP servers' tools are never pre-allowed: every call rides the normal permission flow.
      if (instance.adapter.capabilities.customMcp === true && !proactive.fence.confines(threadId) && !botApiThread(threadId)) {
        const custom = await mcpServersHost.prepare(bot).then(() => teamConnections.turnMcp(bot, threadId, dispatchClaimId)); setup.lap("mcp"); if (lentMcp.elsewhere(bot)) await lendingMemory?.prime(bot.id);
        attachCustomMcp(integrations, { ...custom, ...lentMcp.mounts(bot, { botId: bot.id, threadId, generation: dispatchClaimId }) }, cfg, { botId: bot.id, threadId }, teamConnections.mcpServerApps(bot, { servers: custom, bridged: Boolean(integrations.composio), blocked: (slug) => managedPolicy.appsConnectRefusal([slug]) }));
        if (Object.keys(custom).length) Object.assign(integrations, chatAppsMcp.turnMounts(custom, bot.toolScope));
      }
      if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) throw new DirectTurnSetupCancelled("turn stopped while its tools were prepared"); const worksInWorkspace = supportsWorkspaceFiles(instance.driverKind);
      if (worksInWorkspace) {
        ensureWorkspace(bot.id, appLanguage());
        if (bot.memoryEnabled !== false) beginMemoryTurn(teamHost.layer(bot.id, threadId), threadId); botBox.lend(bot.id, threadId, teamHost.layerDirs(bot.id, threadId));
      }
      const privateWorkspace = worksInWorkspace ? ensureTaskWorkspaceWithSkills(bot.id, threadId, skillsHost.turnImports(bot, threadId, instance)) : undefined;
      const skillInstructions = renderSkillInstructions(selectedSkills, {
        includeRoot: worksInWorkspace,
      });
      const packagePlaybooks = installedPlaybookInstructions(providerText, bot.playbooks);
      // A legacy task with a live provider session pins to null, since moving it breaks resume; a Cloud guest's conversation pins its own private folder.
      const pinnedCwd =
        privateWorkspace
          ? store.pinTaskCwd(bot.id, threadId, privateWorkspace, { privateOnly: cloudGuestOpened(threadId) || botApiThread(threadId) })
          : null;
      const cwd = (linkLimited ? privateWorkspace : pinnedCwd) ?? undefined; // work from the far side: the thread's own scratch folder, never the person's
      const checkpointCwd = cwd && cwd !== privateWorkspace ? cwd : undefined;
      const dwebUrl = process.env.DWEB_URL?.trim();
      if (dwebUrl) integrations.dweb = { url: dwebUrl };
      let teamComputer = computerSkipped || proactive.fence.confines(threadId) || botApiThread(threadId) ? undefined : inheritedTeamComputer(bot);
      const cloudBackend = teamComputer || opts?.runOn === "cloud" || bot.cloudBackend !== "vps" ? "box" : "vps";
      const mountsComputerMcp = instance.adapter.capabilities.computerMcp === true;
      const mountsLocalComputer = localComputerAllowed(instance.adapter.capabilities.localComputerMcp, approvalModeForTurn(bot, commsDepth > 0, threadId));
      const dispatchTask = store.taskByThread(bot.id, threadId);
      const handoffMayUseCloud = !computerSkipped && plan.computer === undefined && isHandedWork(opts?.coordination ? coordinator.node(opts.coordination.id) : undefined) && !teamComputer && cloudBackend === "box" && cloudComputer.configured(cfg)
        && canWorkOnCloud(cloudEngine(instance)) && !computerPlaceRefusal("box") && !cloudPlaceRefusal(cloudEngine(instance, bot.modelSelection.model), "works-on", bot.name) && !computerToolsRefusal(toolScope, "works-on", bot.name); setup.lap("workspace");
      const ownCloud = handoffMayUseCloud ? await ownCloudStateWithin(cloudComputer.status(cfg, bot.id)) : undefined, handoffOwnCloud = handoffUsesOwnCloud({ plan, handoffWork: Boolean(ownCloud), ownCloudState: ownCloud?.state }); if (handoffMayUseCloud) setup.lap("ownCloud");
      let wants: ComputerWant = computerSkipped ? "off" : handoffOwnCloud ? "cloud" : plan.computer;
      const skipComputer = (error: unknown) => {
        if (!answer.incident || error instanceof DirectTurnSetupCancelled || error instanceof ComputerWaitParked) throw error;
        computerSkipped ??= error instanceof Error ? error.message : String(error);
        wants = "off";
        teamComputer = undefined;
        delete integrations.localComputer;
        releaseTurnComputer(resourceOwner);
      };
      const wantedKind = teamComputer ? "box" : wants === "local" ? "thisComputer" : wants === "vm" ? "localVm"
        : wants === "cloud" ? (cloudBackend === "vps" ? "vps" : "box") : undefined;
      const placeRefusal = wantedKind && computerPlaceRefusal(wantedKind);
      if (placeRefusal) skipComputer(Object.assign(new Error(placeRefusal.message), { status: 409, code: placeRefusal.code }));
      const namedPlace = teamComputer || wants === undefined || wants === "off" ? undefined : wants;
      const placeSource: PlaceSource | undefined = !namedPlace ? undefined
        : opts?.runOn === "cloud" ? "routine"
        : plan.pinned ? pinSource(plan.pinned, dispatchTask, bot.computer)
        : "works-on";
      if (wants === "cloud" && placeSource) {
        const unsupported = cloudPlaceRefusal(cloudEngine(instance, bot.modelSelection.model), placeSource, bot.name)
          ?? computerToolsRefusal(toolScope, placeSource, bot.name);
        if (unsupported) skipComputer(unsupported);
      }
      let previewCapture: (() => Promise<{ png: string; format: string }>) | null = null;
      let browserCapture: (() => Promise<{ png: string; format: string }>) | null = null;
      let computerKind: "box" | "vps" | "vm" | "local" | null = null;
      let autoVpsProblem: string | null = null;
      let autoVpsReachable: boolean | undefined, autoVpsOutdated = false, vmUpdateNote = "";
      /** A capture in flight after another thread owns the shared desktop would picture its work under this bot's name. */
      const localVmPreviewFor = (localVmTarget: LocalVmTarget, claimThreadId: string) => () => {
        const owner = localVmLeaseFor(localVmTarget).current(localVmOwnerBusy);
        if (owner && owner.threadId !== claimThreadId) {
          throw new Error("the Local VM moved on to another turn");
        }
        return containerComputerFrame(undefined, undefined, localVmTarget);
      };
      const autoPinAllowed = () => {
        const liveBot = store.bot(bot.id);
        const liveTask = store.taskByThread(bot.id, threadId);
        return liveBot?.computer === undefined && !teamComputer && opts?.runOn !== "cloud" && !plan.pinned && !computerSkipped && !ownCloud?.unavailable &&
          Boolean(liveTask && liveTask.surfaceSource !== "user");
      };
      const pinAutoSurface = (surface: Surface) => {
        if (autoPinAllowed()) {
          store.patchTask(bot.id, threadId, { surface, surfaceSource: "auto" });
        }
      };
      /** Idempotent per turn; a lazy attach leases the target it mounted against, not whatever resolves when the first screen call arrives. */
      const claimAutoLocalVm = async (claimThreadId: string, pinnedTarget?: LocalVmTarget): Promise<{ target: LocalVmTarget; runtime: Runtime }> => {
        const localVmTarget = pinnedTarget ?? localVmThreadTargets.get(claimThreadId) ?? { ...localVmTargetForThread(bot.id, claimThreadId) };
        await waitForLocalVmUpdate(localVmTarget, claimThreadId, () => directTurnClaimIsCurrent(bot.id, dispatchClaimId, claimThreadId));
        await bindTurnComputer(resourceOwner, `computer:vm:${localVmTarget.key}`, true);
        if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || localVmLifecycleBusy.has(localVmTarget.key)) {
          throw new Error("this Local VM is being started, stopped, or replaced — wait for setup to finish");
        }
        // Claim before the first await; the lifecycle route checks synchronously too.
        if (!localVmLeaseFor(localVmTarget).claim(claimThreadId, bot.id, localVmOwnerBusy)) {
          throw new Error("this Local VM is already being used by another turn — wait for that turn to finish");
        }
        if (localVmMode(cfg) === "pool") localVmSeatPool.touch(claimThreadId);
        localVmThreadTargets.set(claimThreadId, localVmTarget);
        localVmActiveThreads.set(localVmTarget.key, claimThreadId);
        localVmIdleFor(localVmTarget).touch();
        const dropLease = () => {
          if (localVmThreadTargets.get(claimThreadId) !== localVmTarget) return;
          localVmLeaseFor(localVmTarget).release(claimThreadId);
          if (localVmActiveThreads.get(localVmTarget.key) === claimThreadId) localVmActiveThreads.delete(localVmTarget.key);
          localVmThreadTargets.delete(claimThreadId);
          const resource = `computer:vm:${localVmTarget.key}`;
          turnResources.releaseOne(resource, resourceOwner);
          if (turnComputerResources.get(resourceOwner.threadId)?.resource === resource) turnComputerResources.delete(resourceOwner.threadId);
        };
        let localVm: Awaited<ReturnType<typeof readyLocalVmForTurn>>;
        try {
          const isCurrent = () => activeInternalGenerationByThread.get(claimThreadId) === resourceOwner.generation && !deps.companyShutdown();
          localVm = await readyLocalVmForTurn(bot.id, localVmTarget, isCurrent, opts?.automationSource === "schedule");
          if (!isCurrent()) throw new DirectTurnSetupCancelled("turn stopped while its Local VM was being prepared");
        } catch (error) {
          dropLease();
          throw error;
        }
        if (!localVm.ready || !localVm.runtime) {
          dropLease();
          throw new Error(`${localVm.problem ?? "the Local VM is not ready"} (Settings → Desktops & browser)`);
        }
        // Re-validate after the readiness walk, so a turn never attaches MCP to a desktop another turn now owns.
        const owner = localVmLeaseFor(localVmTarget).current(localVmOwnerBusy);
        if (owner?.threadId !== claimThreadId || owner.botId !== bot.id) {
          dropLease();
          throw new Error("the Local VM lease expired while preparing the turn");
        }
        previewCapture = localVmPreviewFor(localVmTarget, claimThreadId);
        pinAutoSurface("vm");
        return { target: localVmTarget, runtime: localVm.runtime };
      };

      // Fenced to this dispatch generation, so a rejection landing after settle never touches a newer turn.
      const surfaceLazyClaimRejection = (label: string) => (failure: string, error?: unknown) => {
        if (activeInternalGenerationByThread.get(threadId) !== resourceOwner.generation || !threadBusy(bot.id, threadId)) return;
        if (resourceOwner.computerParkedOn) {
          void interruptParkedTurn(bot.id, threadId).catch(() => {});
          return;
        }
        const placeFailure = error instanceof PlaceUnavailableError ? error : undefined;
        const slot = autoVmClaims.get(threadId);
        if (placeFailure && clearFailedAutoPin(bot.id, threadId, placeFailure.place) && slot?.owner.generation === resourceOwner.generation) slot.backOnAuto = true;
        const message = placeFailure?.message ?? `computer unavailable — ${label} could not be claimed for this turn (${failure})`;
        store.appendMessage(threadId, {
          role: "bot",
          kind: "activity",
          tool: failedTurnTool(message, placeFailure ? { place: placeFailure.row } : {}),
        });
        if (opts?.automationSource === undefined && !opts?.commsDepth && !opts?.cardContinuation) {
          notify(buildNotification("turn-failed", bot, threadId, redactSecretsInText(message), { avatarUrl: bot.avatarUrl }));
          reportIncident({ kind: "could-not-start", bot, threadId, detail: message });
          // Claude settles the interrupt below as exit_before_result; the completion fold must not report it a second time.
          resourceOwner.lazyClaimFailureReported = true;
        }
        opts?.onDispatchError?.(message);
        void interruptDirectThread(bot.id, threadId, SYSTEM_STOP.dispatch).catch(() => {});
      };

      /** A poller started after its own turn.completed would never stop: same still-running guard as dispatch. */
      const adoptClaimedCapture = (capture: () => Promise<{ png: string; format: string }>) => {
        previewCapture = capture;
        if (!threadBusy(bot.id, threadId)) return;
        const touched = screenPollers.get(threadId)?.touched ?? false;
        stopScreenPoller(bot.id, threadId);
        startScreenPoller(
          bot.id,
          threadId,
          { computer: capture, ...(browserCapture ? { browser: browserCapture } : {}) },
          { screenIsTheWork: touched },
        );
      };

      // Local VM must never fall through to host CUA and click on the user's Mac.
      const attachLocalVm = async (strict: boolean): Promise<boolean> => {
        if (!mountsComputerMcp) {
          if (!strict) return false;
          throw new Error("this model can't use the private desktop — choose a model that can, such as Claude, or pick another place for it to work");
        }
        if (!strict && localVmMode(cfg) === "pool") {
          const poolCandidate = poolLocalVmTarget(localVmSeatPool.candidate(threadId, localVmPoolSeatHolder));
          if (!localVmSeen.has(poolCandidate.key) && !opts?.automationSource) return false;
        }
        const localVmTarget = { ...localVmTargetForThread(bot.id, threadId) };
        let lazyReadyVm: { runtime: Runtime } | null = null;
        if (strict) {
          const seen = opts?.automationSource === "schedule" ? null : await containerComputerStatus(undefined, undefined, localVmTarget).catch(() => null);
          if (seen?.ready && seen.runtime && !localVmUpdates.observe(localVmTarget, seen) && !deps.localVmImageBusy() && !deps.localVmModeChangeBusy() && !localVmLifecycleBusy.has(localVmTarget.key)) lazyReadyVm = { runtime: seen.runtime };
        } else {
          if (!localVmSeen.has(localVmTarget.key) && !opts?.automationSource) return false;
          let seen = await containerComputerStatus(undefined, undefined, localVmTarget).catch(() => null);
          // An old desktop is updated, never swapped for this computer: an unattended run waits for it, a chat is told.
          if (localVmUpdates.observe(localVmTarget, seen)) {
            if (!opts?.automationSource) { vmUpdateNote = localVmUpdates.kick(localVmTarget); return false; }
            try { await waitForLocalVmUpdate(localVmTarget, threadId, () => directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)); }
            catch (error) { if (error instanceof DirectTurnSetupCancelled) throw error; skipComputer(error); return false; }
            seen = await containerComputerStatus(undefined, undefined, localVmTarget).catch(() => null);
          }
          if (!seen || !autoLocalVmAttachable(seen)) return false;
          if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || localVmLifecycleBusy.has(localVmTarget.key)) return false;
          if (seen.ready && seen.runtime) lazyReadyVm = { runtime: seen.runtime };
        }
        try {
          if (lazyReadyVm) {
            integrations.localComputer = containerComputerMcp(
              lazyReadyVm.runtime,
              controlIntegration(bot.id, threadId, dispatchClaimId),
              localVmTarget, burgerDesk.enabled(),
            );
            autoVmClaims.set(threadId, {
              owner: resourceOwner,
              lazy: true,
              label: "the Local VM",
              localVm: true,
              onRejected: surfaceLazyClaimRejection("the Local VM"),
              claim: async () => {
                await claimAutoLocalVm(threadId, localVmTarget);
                // A poller started after its own turn.completed would never be torn down: restart it only while the turn runs.
                if (previewCapture && threadBusy(bot.id, threadId)) {
                  const touched = screenPollers.get(threadId)?.touched ?? false;
                  stopScreenPoller(bot.id, threadId);
                  startScreenPoller(
                    bot.id,
                    threadId,
                    { computer: previewCapture, ...(browserCapture ? { browser: browserCapture } : {}) },
                    { screenIsTheWork: touched },
                  );
                }
              },
            });
            return true;
          }
          const claimed = await claimAutoLocalVm(threadId);
          integrations.localComputer = containerComputerMcp(
            claimed.runtime,
            controlIntegration(bot.id, threadId, dispatchClaimId),
            claimed.target, burgerDesk.enabled(),
          );
          autoVmClaims.set(threadId, {
            owner: resourceOwner,
            label: "the Local VM",
            claim: async () => { await claimAutoLocalVm(threadId); },
          });
          return true;
        } catch (error) {
          if (strict || error instanceof ComputerWaitParked) throw error;
          if (directTurnGenerationByThread.get(threadId) === dispatchClaimId) releaseLocalVmThread(threadId);
          return false;
        }
      };
      // An explicit place that cannot be attached fails the turn; it never quietly moves the work elsewhere.
      try {
        if (wants === "vm") {
          if (await attachLocalVm(true)) computerKind = "vm";
        } else if (wants === "local") {
          integrations.localComputer = await mountHostComputer(resourceOwner, bot.id, mountsLocalComputer, surfaceLazyClaimRejection("this computer"), () => placeSource === "auto-pin" && liveApprovalMode(bot, threadId, commsDepth > 0) !== "full", savedSteps.journalMode(directRequestOwners.get(threadId)));
          computerKind = "local";
        }

          // Auto stays read-only on the VPS unless the person opted this bot into remote lifecycle actions.
        if ((wants === "cloud" || (wants === undefined && managedPolicy.computerAllowed("vps"))) && cloudBackend === "vps" &&
            canWorkOnCloud(cloudEngine(instance))) {
          vpsThreadStarted(bot.id, threadId);
          const mounted = await mountBotVps(bot, resourceOwner, {
            start: vps.vpsStartsForTurn({ wants, autoStartVps: bot.autoStartVps, automationSource: opts?.automationSource }),
            onClaimed: (vpsCapture) => {
              pinAutoSurface("cloud");
              adoptClaimedCapture(vpsCapture);
            },
            onRejected: surfaceLazyClaimRejection("the VPS computer"),
          }).catch((error: unknown) => {
            if (wants === "cloud") throw error;
            return { problem: error instanceof Error ? error.message : String(error), reachable: undefined };
          });
          if ("integration" in mounted) {
            integrations.localComputer = mounted.integration;
            computerKind = "vps";
          } else {
            vpsThreadEnded(bot.id, threadId);
            if (wants === "cloud") {
              throw new Error(mounted.problem ?? "the VPS computer could not be created or reached");
            }
            autoVpsProblem = mounted.problem ?? "the VPS computer could not be reached";
            autoVpsReachable = mounted.reachable; autoVpsOutdated = "outdated" in mounted && mounted.outdated === true;
          }
        }

        if (teamComputer) {
          integrations.localComputer = mountTeamCloudComputer(teamComputer, bot.id, resourceOwner, canWorkOnCloud(cloudEngine(instance)), { onClaimed: adoptClaimedCapture, onRejected: surfaceLazyClaimRejection("the team's cloud computer") });
          computerKind = "box";
        }
        if (!teamComputer && cloudBackend === "box" && cloudComputer.configured(cfg) && wants === "cloud") {
          integrations.localComputer = mountBotCloudComputer(bot, resourceOwner, {
            source: placeSource,
            onClaimed: adoptClaimedCapture,
            onRejected: surfaceLazyClaimRejection("the cloud computer"),
            existingOnly: handoffOwnCloud,
          });
          computerKind = "box";
        }
        if (wants === "cloud" && cloudBackend === "box" && !cloudComputer.configured(cfg)) {
          throw cloudNotConfigured(bot, placeSource ?? "works-on");
        }
        if (wants === "cloud" && cloudBackend === "box" && computerKind !== "box") {
          throw new Error("the cloud computer could not be created or reached");
        }
      } catch (error) {
        skipComputer(!namedPlace || !placeSource ? error : await asPlaceFailure(error, namedPlace, placeSource, bot, cloudBackend));
      } setup.lap("computer");

      // Electron owns cua-driver and its TCC attribution; the harness only reads its running connection descriptor.
      if (wants === undefined && !integrations.localComputer && !computerPlaceRefusal("localVm") && await attachLocalVm(false)) computerKind = "vm"; setup.lap("localVm");
      // An unattended run with a VPS configured never lands on the host's own desktop, nor does a bot whose own desktop awaits an update.
      const hostBarred = (cloudBackend === "vps" && Boolean(opts?.automationSource)) || autoVpsOutdated || Boolean(vmUpdateNote);
      if (
        !integrations.localComputer &&
        wants === undefined &&
        !hostBarred &&
        !computerPlaceRefusal("thisComputer") &&
        shouldMountLocalComputer({
          requested: undefined,
          hostPlatform: process.platform,
          providerSupportsLocal: mountsLocalComputer,
        })
      ) {
        const cua = desktopComputer.connection();
        if (cua) {
          autoVmClaims.set(threadId, {
            owner: resourceOwner,
            lazy: true,
            label: "this computer",
            onRejected: surfaceLazyClaimRejection("this computer"),
            claim: async (call) => {
              await claimWithYourComputerConsent(() => liveApprovalMode(bot, threadId, commsDepth > 0) !== "full", () => askToUseYourComputer(approvalBus, bot, resourceOwner, call), () => bindTurnComputer(resourceOwner, "computer:host", true));
              pinAutoSurface("local"); recordTurnPlace(bot.id, threadId, "local");
            },
          });
          integrations.localComputer = gatedLocalComputer(cua, controlIntegration(bot.id, threadId, dispatchClaimId, "this computer"), savedSteps.journalMode(directRequestOwners.get(threadId)));
          computerKind = "local";
        }
      }
      let vpsUnavailableNote = "";
      if (
        wants === undefined &&
        cloudBackend === "vps" &&
        !integrations.localComputer &&
        autoVpsProblem &&
        !computerSelectionTurns.has(threadId)
      ) {
        const hint = autoVpsOutdated ? VPS_OUTDATED_HINT : vps.vpsUnavailableHint({ automationSource: opts?.automationSource, autoStartVps: bot.autoStartVps, reachable: autoVpsReachable });
        if (opts?.automationSource) skipComputer(new Error(`${autoVpsProblem}. ${hint}`));
        else vpsUnavailableNote = ` This bot's VPS computer is unavailable this turn (${autoVpsProblem}), so no computer is mounted. Work that needs no screen can go ahead. If the request needs the VPS desktop, do not claim to have used it: say it is unavailable${hint ? ` and what the person can do: ${hint}` : "."}`;
      }
      // One reachability rule: a bot is never told about a peer that coordinate_bots would refuse.
      const sectionPeers = personalReach.peers(store.bots, bot, threadId);
      if (agentsMounted) {
        integrations.agents = agentsIntegration(bot.id, threadId, commsDepth, skillAuthoring, dispatchClaimId, opts?.coordination?.id, worksInWorkspace, opts?.automationSource !== undefined);
      }
      if (instance.adapter.capabilities.hooks === true && hooksEnabled()) {
        integrations.hooks = hooksIntegration(bot.id, threadId, dispatchClaimId);
      }
      const tagged = integrations.agents ? taggedTeammates(providerText, sectionPeers, opts?.mentions) : [];
      const teamPrompt = withElsewhere(chiefLevel(bot)
        ? chiefOfStaffPrompt(bot.id, store.bots, Boolean(integrations.agents), (peer) => personalReach.listed(bot, peer, threadId), store.sections, linkedRoster.forChief(bot, Boolean(integrations.agents)))
        : integrations.agents && (sectionPeers.length > 0 || linkedRoster.forPeer(bot))
          ? peerRosterPrompt(sectionPeers, bot, linkedRoster.forPeer(bot))
          : { rules: "", roster: "" }, integrations.agents ? placesElsewhere.roster("roster", botLink.reaches) : ""); const coordinationPrompt = teamPrompt.rules + (integrations.agents ? personalReach.prompt(bot, threadId, sectionPeers) : "") + departmentDirectoryPrompt(bot, sectionPeers, store.sections, "") + networkSitesPrompt(CLOUD_TEAM ? networkConnectorStore.list() : []);
      const credentialPrompt = integrations.agents ? CREDENTIAL_PROMPT + botLogins.secretsPrompt(bot.id, vaultReaders.turn(threadId)) + THREADS_PROMPT + WIDGET_PROMPT : "";
      const routinePrompt = integrations.agents ? TRIGGER_PROMPT : "";
      const profilePrompt = integrations.agents ? PROFILE_PROMPT : "";
      const recallPrompt = integrations.agents && bot.memoryEnabled !== false ? SESSION_SEARCH_SYSTEM_PROMPT : "";
      const learnPrompt = skillAuthoring ? profilePrompt ? LEARN_RULES_PROMPT : LEARN_PROMPT : "";
      // Wait for the snapshot right before dispatch: the engine must not edit the project until it settles.
      if (checkpointCwd) { setup.lap("sync");
        const before = await checkpoints.snapshot(bot.id, checkpointCwd, `turn ${threadId.slice(0, 8)}`, undefined, { pin: dispatchClaimId }); setup.lap("checkpoint");
        if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) {
          if (before) void checkpoints.release(bot.id, checkpointCwd, dispatchClaimId);
          throw new DirectTurnSetupCancelled("turn stopped during checkpoint");
        }
        forgetTurnCheckpoint(threadId);
        if (before) turnCheckpoints.set(threadId, { botId: bot.id, cwd: checkpointCwd, hash: before, pin: dispatchClaimId });
      }
      // One bot snapshot for the browser bearer, setupModeActive and the prompt's soul, so a soul saved mid-dispatch cannot split them.
      const liveBot = store.bot(bot.id);
      const setupMode =
        agentsMounted &&
        setupModeActive({
          soul: liveBot?.soul ?? bot.soul,
          description: liveBot?.description ?? bot.description,
          text: providerText,
        });
      if (liveBot && instance.adapter.capabilities.dataMcp === true) {
        const data = dataIntegration(bot.id, { threadId, generation: dispatchClaimId });
        if (data) integrations.data = data;
      }
      if (liveBot && instance.adapter.capabilities.emailMcp === true) { const mail = emailIntegration(liveBot, { threadId, generation: dispatchClaimId }); if (mail) integrations.email = mail; }
      const mountedComputer = surfaceOfComputerKind(computerKind);
      if (
        liveBot && !linkLimited &&
        plan.browser &&
        builtInBrowserEnabled(cfg) &&
        liveBot.browser !== false &&
        instance.adapter.capabilities.browserMcp === true
      ) {
        const selectedProfile = liveBot.browserProfile;
        setup.lap("sync"); browser = await openBrowserBeside(() => browserIntegration(bot.id, selectedProfile, { threadId, generation: dispatchClaimId }),
          mountedComputer, (error) => console.warn(`[browser] thread ${threadId}: left out beside ${mountedComputer} (${redactSecretsInText(String(error))})`)); setup.lap("browser");
        if (browser) integrations.browser = browser.integration;
        if (browser) {
          const spec = browser.spec;
          const session = browser.session;
          // The preview shares the profile with tool calls: claim the same browser:<session> resource, and skip the frame while another thread holds it.
          browserCapture = async () => {
            const owner = turnResourceOwners.get(threadId);
            if (!owner || !claimTurnResource(owner, `browser:${session}`)) throw new Error("another thread is using this browser");
            return browserRuntime.previewFrame(session, () => relayFrame(spec, session), spec);
          };
        }
      }
      if (autoPinAllowed()) {
        const claimSlot = autoVmClaims.get(threadId);
        const pinsAtClaim = claimSlot?.owner.generation === resourceOwner.generation;
        const used = pinsAtClaim ? null : mountedComputer ?? (integrations.browser ? "browser" : null);
        if (used) store.patchTask(bot.id, threadId, { surface: used, surfaceSource: "auto" });
      }
      const computerSelection = computerSelectionTurns.get(threadId);
      if (computerSelection) computerSelection.mounted = mountedComputer ?? (integrations.browser ? "browser" : undefined);
      recordTurnPlace(bot.id, threadId, plan.computer === undefined && mountedComputer === "local" && integrations.browser ? "browser" : mountedComputer ?? (integrations.browser ? "browser" : null));
      // Never overlap a replacement with a cancelled adapter's pre-id window: wait for it, then revalidate this exact claim.
      setup.lap("sync"); await pendingCancelledProviderHandshakes.waitForClear(threadId); setup.lap("handshakeClear"); await lendingMemory?.prime(bot.id);
      if (!markDirectTurnDispatching(bot.id, dispatchClaimId, threadId)) {
        throw new DirectTurnSetupCancelled("turn stopped before dispatch");
      }
      const computerPromptKind = resolveComputerPromptKind({
        kind: computerKind,
        vmPrivate: localVmMode(cfg) === "per-bot",
      });
      const coordinationNode = opts?.coordination ? coordinator.node(opts.coordination.id) : undefined, accountRefusal = appTriggers.turnRefusal(threadId, opts?.automationRunId);
      if (opts?.coordination && (!coordinationNode || coordinationNode.status !== "running" || roomHandoffProblem(coordinationNode,
        coordinationNode.parentId ? coordinator.node(coordinationNode.parentId) : undefined))) {
        throw new DirectTurnSetupCancelled("Coordination access changed before dispatch");
      } else if (accountRefusal) throw new DirectTurnSetupCancelled(accountRefusal);
      // The tool bridge is decided here: the folder the turn is launched in is known, and the prompt is not built yet.
      applyAgentsBridge(threadId, integrations, cfg, bot, turnEngine(instance, providerConfigs(), registry.lastSnapshot(instance.instanceId), cwd));
      const confined = proactive.fence.confines(threadId), apiFenced = botApiThread(threadId); if (confined || apiFenced) for (const key of Object.keys(integrations) as Array<keyof typeof integrations>) if (!(apiFenced ? BOT_API_TOOLS : READ_AND_DRAFT_TOOLS).has(key)) delete integrations[key];
      const selectionRulesStable = Boolean(integrations.agents) && bot.computer !== "off" && !inheritedTeamComputer(bot), memoryOpts = { managedWrites: Boolean(integrations.agents), fileTools: worksInWorkspace && !apiFenced, enabled: bot.memoryEnabled !== false, writesRefused: notesRefused };
      setup.lap("sync"); const prompt = buildSystemPrompt(persona, liveBot?.soul ?? bot.soul ?? "", [
        { id: "user-profile", label: "About the user", text: userProfileSystemPrompt(teamHost.profileFor(threadId, cfg.profile)) }, { id: "people", label: "People", text: teamMessages.prompt(bot.id, threadId, Boolean(integrations.agents)) }, { id: "long-waits", label: "Waiting on the person", text: teammatePrompts.personBehind(bot.id, threadId) ? teamMessages.longWaits(threadId) : "" },
        { id: "setup", label: "Setup", text: setupSystemPrompt(setupMode, {
          skills: skillAuthoring, chief: Boolean((liveBot ?? bot).chiefOfStaff),
          cwd: liveBot?.cwd ?? bot.cwd,
          connectedApps: setupConnectedApps(bot, instance.adapter.capabilities.composioMcp === true, Boolean(integrations.composio)),
        }) },
        { id: "files", label: "File locations", text: worksInWorkspace ? workspaceLocationsPrompt(bot.id, cwd, liveBot?.cwd ?? bot.cwd, { attachFile: Boolean(integrations.agents) && !CLOUD_HOME && !HOSTED_WORKSPACE }) : "" },
        { id: "shell", label: "Long-running commands", text: worksInWorkspace ? longCommandsPrompt(computerPromptKind) : "" },
        { id: "computer", label: "Computer", text: computerPrompt(computerPromptKind) + noTerminal.turn(threadId, bot, { ownShell: worksInWorkspace, computerMounted: computerKind !== null, sharedTools: Boolean(integrations.agents && lendingEnabled()), canSelect: Boolean(computerSelectionTurns.get(threadId) && !computerSelectionTurns.get(threadId)?.handoff) }, { model: cloudEngine(instance, bot.modelSelection.model).name, routine: opts?.automationSource !== undefined }) },
        { id: "team-computer", label: "Team computer", text: teamComputerPrompt(teamComputer) },
        { id: "plan", label: "Surface", text: surfacePrompt({ computer: mountedComputer, browser: Boolean(integrations.browser) }, { pinned: plan.pinned, note: plan.note + vpsUnavailableNote + vmUpdateNote + (computerSkipped && plan.computer !== "off" ? computerSkippedNote(redactSecretsInText(computerSkipped)) : "") + (computerSelectionTurns.get(threadId)?.handoff && !integrations.browser ? HANDOFF_BROWSER_NOTE : ""), canSelect: computerSelectionTurns.has(threadId) && !computerSelectionTurns.get(threadId)?.handoff, selectionRules: !selectionRulesStable, cloudHome: Boolean(CLOUD_HOME), botOpened: plan.botOpened, ownComputer: CLOUD_HOME && integrations.agents && lendingEnabled() ? sharedComputers.known(CLOUD_HOME_LENDER, typingSession) : undefined, lentToServer: lentToServer(integrations.agents, { botId: bot.id, threadId, generation: dispatchClaimId }), worksOnAuto: bot.computer === undefined, thisComputer: !CLOUD_HOME && bot.computer !== "off" && !inheritedTeamComputer(bot) && shouldMountLocalComputer({ requested: "local", providerSupportsLocal: mountsLocalComputer }) ? { bot: bot.name, botId: bot.id, platform: process.platform, desktopApp: DESKTOP_MANAGED || desktopComputer.granted() } : undefined }) }, { id: "computer-selection", label: "Choosing a computer", text: selectionRulesStable ? computerSelectionPrompt({ cloudHome: Boolean(CLOUD_HOME) }) : "" },
        { id: "cloud-home", label: "My Cloud", text: CLOUD_HOME ? cloudHomePrompt(Boolean(integrations.agents) && lendingEnabled(), syncedFolders(DATA_DIR), sharedComputers.known(CLOUD_HOME_LENDER, typingSession), CLOUD_PERSONAL) : "" }, cloudComputersNowPart(Boolean(integrations.agents) && lendingEnabled(), CLOUD_HOME ? sharedComputers.known(CLOUD_HOME_LENDER, typingSession) : []),
        { id: "composio", label: "Connected apps", text: integrations.composio ? composioSystemPrompt(liveBot?.connectorTools ?? bot.connectorTools) + describeConnectorScopes((liveBot ?? bot).connectorScopes) : "" },
        { id: "mcp", label: "MCP servers", text: customMcpPrompt(Object.keys(integrations.custom ?? {}), mcpServersHost.off(bot)) }, { id: "to-connect", label: "Connections to make", text: teamConnections.prompt(threadId, dispatchClaimId, integrations) },
        { id: "browser", label: "Browser", text: integrations.browser ? browserPromptFor(bot, Boolean(integrations.agents)) : "" },
        { id: "data", label: "Data", text: integrations.data ? dataPrompt(bot.id, threadId, providerText) : "" },
        { id: "email", label: "Email", text: instance.adapter.capabilities.emailMcp === true ? emailHost.prompt(liveBot ?? bot) : "" }, { id: "meetings", label: "Meetings", text: meetingsUnavailablePrompt({ agentsTools: Boolean(integrations.agents), cloudComputer: cloudComputer.configured(cfg) }) }, toolsOffPart(liveBot ?? bot), engineImages.part(instance, { model, toolScope, toolsOff: (liveBot ?? bot).toolsOff }, Boolean(integrations.agents)),
        { id: "coordination", label: "Team and who is speaking", text: PROVENANCE_PROMPT + (coordinationPrompt && !apiFenced ? ` ${coordinationPrompt}` : "") }, teamRosterPart(coordinationPrompt && !apiFenced ? teamPrompt.roster : ""),
        { id: "assignment", label: "Teammate task", text: coordinationNode?.parentId ? `\n${[coordinationSystemInstructions(), roomJobs.laneBulletin(coordinationNode)].filter(Boolean).join("\n")}` : "" },
        { id: "outstanding", label: "Outstanding teammate work", text: teammatePrompts.outstanding(threadId) },
        { id: "teammate-questions", label: "Teammates' questions to the person", text: teammatePrompts.questions(liveBot ?? bot, threadId) },
        { id: "credential", label: "Credentials", text: credentialPrompt }, { id: "just-do-it", label: "Full access", text: approvalModeForTurn(bot, commsDepth > 0, threadId) === "full" && !isUnattended(bot.id, threadId) && coordinationNode?.origin?.kind !== "outside" ? JUST_DO_IT_PROMPT : "" },
        { id: "recall", label: "Recall", text: recallPrompt },
        { id: "routine", label: "Routines", text: routinePrompt },
        { id: "active-routines", label: "Active automations", text: integrations.agents && !confined && (!CLOUD_HOME || cloudOwnerOnlyThread(threadId)) ? activeRoutinesContext({
          botId: bot.id, routines: deps.routines()?.listRoutines() ?? [], appTriggers: appTriggers.manager.list(), webhooks: webhooks.list(),
          include: (CLOUD_TEAM || CLOUD_HOME) ? (id) => Boolean(threadOwner(id)) && (recentWorkFilter(threadId).include?.(id) ?? false) : undefined,
          title: (id) => store.taskByThread(bot.id, id)?.title ?? store.groupByThread(id)?.name,
        }) : "" },
        { id: "routine-execution", label: "Routine execution", text: opts?.automationSource === "schedule" || opts?.automationSource === "manual" || opts?.automationSource === "startup" ? (confined ? READ_ONLY_ROUTINE_EXECUTION_PROMPT : ROUTINE_EXECUTION_PROMPT) : "" },
        { id: "profile", label: "Profile changes", text: profilePrompt },
        { id: "learn", label: "Skill authoring", text: learnPrompt },
        { id: "section-context", label: "Section context", text: sectionContextSystemPrompt(bot.section) },
        { id: "team-memory", label: "Team memory", text: "" },
        // Volatile, so a teammate starting or finishing never changes the stable half.
        teamAvailabilityPart(coordinationPrompt ? sectionPeers : []),
        { id: "recent", label: "Recent work", text: recentWorkPrompt(recentWork(recentWorkSources(bot), bot, { userName: CLOUD_TEAM ? teamHost.personName(teamConversationPerson(threadId)) ?? "the team" : cfg.profile?.name?.trim() || "User", currentThreadId: threadId, ...recentWorkFilter(threadId) })) },
        { id: "memory-rules", label: "How memory works", text: memoryRulesPrompt(teamHost.layer(bot.id, threadId), memoryOpts) }, { id: "memory", label: "Memory", text: memoryNotesPrompt(teamHost.layer(bot.id, threadId), memoryOpts) + threadNotesPrompt(bot.id, threadId, { ...memoryOpts, scoped: threadScoped(bot.id, threadId) }) + teamHost.sharedNotesPrompt(bot.id, threadId) },
        // liveBot predates awaited setup work; an assignment PUT in that window must still reach this prompt.
        { id: "skills", label: "Skills index", text: privateWorkspace ? skillsHost.skillsIndex(store.bot(bot.id) ?? bot, threadId, instance, cwd ?? null)
          : skillsHost.vmProjectIndex(store.bot(bot.id) ?? bot, threadId, instance, !CLOUD_HOME && !guestConfined && !linkLimited && !confined && computerKind === "vm" && integrations.agents?.env?.OMB_LOCAL_VM === "1" ? localVmTargetForStatus(bot.id, threadId).workspaceDir : undefined) },
        { id: "skill-instructions", label: "Skill instructions", text: skillInstructions },
        { id: "playbooks", label: "Playbooks", text: packagePlaybooks },
        { id: "webhook", label: "Webhook provenance", text: opts?.automationSource === "webhook" ? WEBHOOK_PROMPT : opts?.automationSource === "api" ? (botApiThread(threadId) ? BOT_API_PROMPT : BOT_API_OWNER_PROMPT) : "" },
        { id: "automation-reply", label: "Automation reply", text: opts?.automationSource && automationReports.reportsElsewhere(threadId) ? AUTOMATION_REPLY_PROMPT : "" },
        { id: "mentions", label: "Mentions", text: (tagged.length ? `The user named these existing teammates: ${tagged.map(b => `${peerName(b.name)} (${b.id})`).join(", ")}. Use coordinate_bots when their contribution is needed; do not substitute native helper agents for these bots.${commsDepth === 0 && !store.groupByThread(threadId) ? TAGGED_ANSWER_PROMPT : ""}` : "") + placesElsewhere.mentioned(providerText, store.bots, botLink.reaches) },
      ].filter((part) => (apiFenced ? BOT_API_PARTS.has(part.id) : !confined || READ_AND_DRAFT_PARTS.has(part.id))), integrations.agents, { replyStyle: liveBot?.replyStyle ?? bot.replyStyle, rules: cfg.everyBotRules, pagesOff: (liveBot ?? bot).toolsOff?.includes("pages") }); setup.lap("prompt");
      turnPromptBytes.set(threadId, { stable: Buffer.byteLength(prompt.stable), volatile: Buffer.byteLength(prompt.volatile) });
      // Recall rides in front of this turn's message, never the system prompt, whose volatile half is re-sent whole on any change.
      const recalled = autoRecallPrompt(bot, threadId, resolvedImages.text, {
        // A routine run starts fresh, and a webhook is untrusted: neither pulls earlier conversations in.
        conversations: commsDepth === 0 && !coordinationNode && !opts?.automationSource && !opts?.unattended && !apiFenced,
        userName: userNameFor(threadId),
      });
      if (!directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId)) {
        throw new DirectTurnSetupCancelled("turn stopped before dispatch");
      }
      runningTurnEngines.set(threadId, instance);
      // Re-decide from the soul actually sent, except on an unattended continuation wake, so a session started under an old soul never survives a soul change by laundering its record.
      const dispatchedConfig = sessionConfig(liveBot?.soul ?? bot.soul);
      if (strictResume && !(opts?.cardContinuation && continuingRoutine) && dispatchedConfig !== plannedConfig) dispatchContext = decideContext(dispatchedConfig);
      // Before sendTurn: an adapter may emit the whole turn before it resolves.
      handoffs.dispatching(threadId, dispatchClaimId, dispatchContext.handoff);
      const clock = takesTurnClock(userTurnText) ? turnClockLine(Date.now(), hostTimeZone()) + nearLimitNote(runsOnOwnSubscription(instanceId) ? undefined : limitClock.limit(instanceId), engineName(instanceId), hostTimeZone()) : "";
      const shareNote = skillsHost.shareNote(bot, threadId, Boolean(privateWorkspace)), opensNoFiles = !worksInWorkspace || guestConfined || linkLimited;
      const startupRecovery = (opts?.automaticRecoveryIndex ?? 0) < startupBackups(liveBot ?? bot, cfg.automaticRecovery).length; const posted = unreadThreadPosts(store.activePath(threadId)); // post_to_thread messages left here since its last run
      const held = runsOnOwnSubscription(instanceId) ? null : limitTakeover.heldAtStart(bot, { instanceId, model }, startupRecovery); // a limit or a sign-out already known: straight to an AI that can carry on, with the reset only when one was named
      if (held) throw held.scope === "signed-out" ? Object.assign(new TurnAuthenticationRefusedError(`signed-out-${randomUUID()}`, `${engineName(instanceId)} is signed out.`, true), userErrorFields(userError("serverError.engine.signedOut", { name: engineName(instanceId) }))) : new TurnUsageLimitRefusedError(`limit-${randomUUID()}`, `${engineName(instanceId)} is at its usage limit.`, held.resetsAt, held.scope, true); perf.noteSetup(threadId, setup.done());
      burgerDesk.remember(threadId, { generation: dispatchClaimId, ...(integrations.localComputer && !autoVmClaims.get(threadId)?.vps ? { computer: integrations.localComputer } : {}), toolScope, approvalFull: () => liveApprovalMode(bot, threadId, commsDepth > 0) === "full" }); const dispatch = await guardTurnDispatch(shareNote.after(savedSteps.dispatch.sendTurn(instance, personLine && !opts?.unattended && !opts?.app?.context && !guestConfined ? { botId: bot.id, message: userMessage, turnText: text, placePicked: wants === "local" && placeSource !== "auto-pin" } : null, linkLimits.input(linkLimited, instance, {
        threadId,
        botId: bot.id,
        startupRecovery,
        text: withTurnClock(clock, withRecalled(recalled, (posted?.text ?? "") + attachmentsForBox(withAttachmentContents(dispatchContext.turnText, opensNoFiles), cwd, { botId: bot.id, threadId }) + shareNote.text + (CLOUD_HOME ? idleReclaimNote(DATA_DIR, threadId) : "") + settingNudges.note(threadId, { tools: Boolean(integrations.agents) && personLine && !opts?.unattended, owner: !cloudGuestDriven(threadId), model: `${instanceId}/${model}` }))),
        ...(recalled ? { recalled } : {}),
        images: dispatchContext.images, videos: dispatchContext.videos,
        approvalMode: approvalModeForTurn(bot, commsDepth > 0, threadId),
        approvalModeNow: () => liveApprovalMode(bot, threadId, commsDepth > 0),
        toolScope, ...engineImages.turn(threadId, turnOrigin({ threadId, generation: dispatchClaimId }).kind === "user", bot.toolsOff),
        ...(guestConfined ? { guestConfined: true, confinedWhy: botApiThread(threadId) ? serverLine(threadLanguage(threadId), "server.botApi.confinedWhy") : confinedWhy(threadId) } : {}),
        model,
        effort,
        variant,
        resumeCursor: dispatchContext.resumeCursor,
        sessionReset: dispatchContext.sessionReset,
        ...(dispatchContext.recoveryText !== undefined ? { recoveryText: withTurnClock(clock, (posted?.text ?? "") + attachmentsForBox(withAttachmentContents(dispatchContext.recoveryText, opensNoFiles), cwd, { botId: bot.id, threadId }) + shareNote.text) } : {}),
        transcript,
        system: prompt.text,
        systemStable: prompt.stable,
        systemVolatile: prompt.volatile, systemRoster: prompt.roster,
        mentionTurn: tagged.length > 0,
        integrations,
        ...(integrations.browser && browserIsThePlace(turnSurfacePlan(bot, undefined, threadId, true)) ? { preloadBrowserTools: true } : {}),
        ...skillsHost.turnSettings(bot, threadId, instance, managedPolicy.restrictsMcp(), cwd),
        cwd, ...(worksInWorkspace || guestConfined || cloudGuestOpened(threadId) ? {} : { toolResultFolder: messageFileRootsForThread(bot.id, threadId).find((root) => root !== ATTACHMENTS_DIR) }),
        botSettingsFile: botSettingsFile(bot),
      }), (input) => quickFallback.sendTurn(instance, enginePrestart.note(instance.instanceId, input, personLine && !automated), quickModel ? { model, own: bot.modelSelection, onFallback: () => store.patchMessage(threadId, userMessage.id, { quickModel: undefined }) } : undefined))), () => deps.companyShutdown() || !directTurnClaimExists(bot.id, dispatchClaimId, threadId), async () => {
        await (runningTurnEngines.get(threadId) ?? instance).adapter.interruptTurn(threadId).catch(() => {});
      });
      if (dispatch.cancelled) {
        retireProviderTurn(dispatch.value.turnId);
        throw new DirectTurnSetupCancelled("turn stopped during provider setup");
      }
      const requestOwner = directRequestOwners.get(threadId); for (const row of posted?.rows ?? []) store.patchMessage(threadId, row.id, { threadPost: { ...row.threadPost, seen: true } }); // read now
      if (requestOwner?.generation === dispatchClaimId && dispatch.value.turnId) {
        if (requestOwner.turnId && requestOwner.turnId !== dispatch.value.turnId) {
          requestOwner.messageId = undefined;
          requestOwner.origin = undefined;
        }
        requestOwner.turnId = dispatch.value.turnId;
      }
      bindInternalCapabilityToProviderTurn(threadId, dispatchClaimId, dispatch.value.turnId);
      handoffs.bindTurn(threadId, dispatchClaimId, dispatch.value.turnId);
      if (directFollowupSettlers.has(dispatchClaimId) && dispatch.value.turnId &&
        !directFollowupTurns.bind(threadId, dispatchClaimId, dispatch.value.turnId)) {
        const outcome = directFollowupTurns.takeEarlyCompletion(threadId, dispatch.value.turnId);
        if (outcome) settleDirectCoordination(dispatchClaimId, withLimitNote(outcome, peerLimitResend.bound(threadId, dispatch.value.turnId, dispatchClaimId)));
        settleDirectFollowup(dispatchClaimId);
      }
      clearDirectTurnDispatch(threadId, dispatchClaimId);
      if (rewound) store.patchTask(bot.id, threadId, { rewound: false, resumeCursors: {} });
      if (contextReset && record) store.patchTask(bot.id, threadId, { appliedCompactionId: record.id, contextFloor: undefined });
      // Consume only the marker this turn replayed; a newer one that landed during setup must survive.
      if (!isExternalContextMarker(task.lastInstanceId) || task.lastInstanceId === externalContextMarker) {
        store.markTaskDispatched(bot.id, threadId, instanceId);
      }
      // A turn can settle before dispatch returns; a poller started after its turn.completed would never stop.
      if ((previewCapture || browserCapture) && threadBusy(bot.id, threadId)) {
        startScreenPoller(
          bot.id,
          threadId,
          { ...(previewCapture ? { computer: previewCapture } : {}), ...(browserCapture ? { browser: browserCapture } : {}) },
        );
      }
      // An adapter may complete synchronously before dispatch resolves: close this exact generation from busy state.
      if (!threadBusy(bot.id, threadId) && directTurnGenerationByThread.get(threadId) === dispatchClaimId) {
        revokeInternalCapabilityGeneration(threadId, dispatchClaimId);
        if (settlingResourceOwners.get(threadId) !== dispatchClaimId) releaseTurnResources(resourceOwner);
        drainQueuedSends();
      }
    } catch (cause) {
      let e = cause; perf.noteNotStarted(threadId, cause instanceof TurnNotStartedError ? cause.turnId : null, cause instanceof TurnUsageLimitRefusedError ? { limit: cause.scope, engine: registry.get(instanceId)?.driverKind ?? null, resetsAt: cause.resetsAt } : cause instanceof TurnAuthenticationRefusedError ? { signedOut: true } : {});
      // Only the driver can prove a task was never submitted; an error string is not that proof.
      const claimed = e instanceof TurnNotStartedError && directTurnClaimIsCurrent(bot.id, dispatchClaimId, threadId);
      const mayRecover = claimed && !outOfProcesses((e as Error).message); // the server had no room: no backup AI is tried
      if (e instanceof TurnNotStartedError) {
        retireProviderTurn(e.turnId);
        if (runsOnOwnSubscription(instanceId)) { /* one person's own subscription: never a hold for everyone */ } else if (e instanceof TurnUsageLimitRefusedError && !e.known) { if (e.scope === "engine") limitClock.noteLimit(instanceId, e.resetsAt); else limitTakeover.holdModel({ instanceId, model }, e.scope, e.resetsAt); } else if (e instanceof TurnAuthenticationRefusedError && !e.known) limitTakeover.noteSignedOut(instanceId);
        if (!claimed) e = new DirectTurnSetupCancelled("turn stopped during provider setup");
      }
      handoffs.abandon(threadId, dispatchClaimId);
      if (computerSelectionTurns.get(threadId)?.generation === dispatchClaimId) computerSelectionTurns.delete(threadId);
      clearCancelledProviderHandshake(threadId, `direct:${dispatchClaimId}`);
      clearDirectTurnDispatch(threadId, dispatchClaimId);
      revokeInternalCapabilityGeneration(threadId, dispatchClaimId);
      const ownsLatestGeneration = directTurnGenerationByThread.get(threadId) === dispatchClaimId;
      releaseTurnResources(resourceOwner);
      if (ownsLatestGeneration) {
        runningTurnEngines.delete(threadId);
        endMemoryTurn(threadId);
        clearTurnDigestState(threadId);
        releaseLocalVmThread(threadId);
        vpsThreadEnded(bot.id, threadId);
        watchdog.settle(threadId);
        turnUsage.delete(threadId);
        turnContext.delete(threadId);
      }
      if (e instanceof DirectTurnSetupCancelled) {
        if (ownsLatestGeneration) automaticTitles.turnEnded(threadId);
        settleDirectFollowup(dispatchClaimId, { ok: false, text: e.message });
        opts?.onDispatchError?.(e.message);
        if (ownsLatestGeneration && threadBusy(bot.id, threadId)) {
          store.setTaskActivity(bot.id, threadId, "idle");
          directTurnBots.delete(threadId);
        }
        if (ownsLatestGeneration) {
          drainQueuedSends();
        }
        return;
      }
      if (!ownsLatestGeneration) {
        settleDirectFollowup(dispatchClaimId, { ok: false, text: e instanceof Error ? e.message : String(e) });
        return;
      }
      if (e instanceof ComputerWaitParked) {
        settleDirectFollowup(dispatchClaimId, { ok: false, text: e.message });
        if (store.taskByThread(bot.id, threadId)?.activity !== "dead") {
          store.setTaskActivity(bot.id, threadId, "parked.computer");
        }
        directTurnBots.delete(threadId);
        drainQueuedSends();
        return;
      }
      if (e instanceof PlaceUnavailableError) clearFailedAutoPin(bot.id, threadId, e.place);
      let message = e instanceof Error ? e.message : String(e);
      const current = store.projectBotForTask(bot.id, threadId), takeoverScope = e instanceof TurnUsageLimitRefusedError ? e.scope : e instanceof TurnAuthenticationRefusedError ? "signed-out" as const : undefined;
      const weighed = takeoverScope && current && quotaSwitchEnabled() ? limitTakeover.weighBackups(bot.id, current.modelSelection, takeoverScope, approvalModeFor(current)) : null; if (weighed && takeoverScope && current) limitTakeover.passedOver(current, current.modelSelection, takeoverScope, weighed.skipped);
      const backups = weighed ? weighed.backups : current ? startupBackups(current, cfg.automaticRecovery) : [];
      const candidates = Array.from(backups.entries()).filter(([index, candidate]) => index >= (opts?.automaticRecoveryIndex ?? 0) &&
        registry.get(candidate.instanceId)?.enabled && (e instanceof TurnUsageLimitRefusedError ? (candidate.instanceId === instanceId ? e.scope !== "engine" : limitBackupAllowed(instance, registry.get(candidate.instanceId)!, instanceConfigs(cfg)[candidate.instanceId], instanceConfigs(cfg)[instanceId]))
          : !(e instanceof TurnAuthenticationRefusedError) || candidate.instanceId !== instanceId) &&
        (candidate.instanceId !== instanceId || candidate.model !== model));
      if (mayRecover && candidates.length && current && (!opts?.cardContinuation || opts.coordination) &&
          !directRequestOwners.get(threadId)?.stopped && !hasQueuedSteeredMessages(bot.id, threadId) &&
          JSON.stringify(current.modelSelection) === JSON.stringify(bot.modelSelection) &&
          store.activePath(threadId).findLast(m => m.role === "user" && m.kind === "text")?.id === recoveryUserMessageId) {
        // No await between releasing the failed attempt and admitting its replacement: a newer send or Stop must never lose to a stale retry.
        store.setTaskActivity(bot.id, threadId, "idle");
        directTurnBots.delete(threadId); let firstRefusal: string | undefined;
        for (const [nextIndex, backup] of candidates) {
          const checked = checkedTaskModelSwitch(current, backup, false, false, true);
          const target = checked.ok ? registry.get(checked.selection.instanceId) : null;
          const refusal = !checked.ok ? checked.error : !target || !target.enabled ? "The backup AI is unavailable."
            : !store.taskByThread(bot.id, threadId)?.cwd ? "This older thread has no pinned working folder. Choose its backup manually."
            : policyModelRefusal(target) ?? recoveryCapabilityError(
              { driverKind: instance.driverKind, capabilities: instance.adapter.capabilities },
              { driverKind: target.driverKind, capabilities: target.adapter.capabilities });
          if (refusal || !checked.ok || !target) { firstRefusal ??= refusal; continue; }
          try {
            assertWithinBudget(cfg, DATA_DIR);
            store.switchTaskModel(bot.id, threadId, checked.selection, false, false, {
              ...hostedModels?.resetTask(current.modelSelection, checked.selection), rewound: true,
            });
            const rows = takeoverScope ? limitTakeover.carriedOn(current, threadId, current.modelSelection, checked.selection, { scope: takeoverScope, ...(e instanceof TurnUsageLimitRefusedError && e.resetsAt ? { resetsAt: e.resetsAt } : {}) })
              : [{ name: `recovery: Automatic recovery: ${instance.displayName || instance.driverKind} could not start. Trying ${target.displayName || target.driverKind} · ${checked.selection.model} once in this thread.`, ok: true }]; for (const tool of rows) { const row = store.appendMessage(threadId, { role: "bot", kind: "activity", tool }); if (takeoverScope === "signed-out" && "setup" in tool && tool.setup) void signInResume.noticed({ instanceId: current.modelSelection.instanceId, threadId, messageId: row.id, at: row.at }); }
            if (opts?.coordination || opts?.onSettled) {
              directCoordinationSettlers.delete(dispatchClaimId);
              // The backup begins a new root for a goal step; this attempt's root ends here.
              if (opts.goalRunId) coordinator.endTurn(dispatchClaimId, { ok: false, text: message });
            } else settleDirectCoordination(dispatchClaimId, { ok: false, text: message });
            await startTurn(bot.id, text, { ...opts, threadId, userMessage, editedMessageId: undefined,
              automaticRecoveryAttempted: true, automaticRecoveryIndex: nextIndex + 1 });
            // The backup now owns these callbacks: publish no failed result and release no queued receipt in between.
            directFollowupSettlers.delete(dispatchClaimId);
            return;
          } catch (failure) {
            message += ` Backup could not start: ${failure instanceof Error ? failure.message : String(failure)}`; firstRefusal = undefined; break;
          }
        }
        if (firstRefusal) message = `Automatic recovery unavailable: ${firstRefusal} Original error: ${message}`;
      }
      automaticTitles.turnEnded(threadId);
      const refusedFlags = e instanceof TurnUsageLimitRefusedError ? { limit: e.scope, limitResetsAt: e.resetsAt } : undefined; settleDirectFollowup(dispatchClaimId, { ok: false, text: message, ...(refusedFlags ? { failure: { text: message, ...continueAfterLimit.usageLimitStop(threadId, refusedFlags, instanceId) } } : {}) });
      store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        turnSucceeded: false,
        tool: failedTurnTool(message, { ...(e instanceof PlaceUnavailableError ? { place: e.row } : e instanceof TurnUsageLimitRefusedError ? { limitResetsAt: e.resetsAt } : e instanceof TurnAuthenticationRefusedError ? { setup: true } : {}), text: startFailureText(e) }),
      });
      const personTurn = opts?.automationSource === undefined && !opts?.commsDepth && !opts?.cardContinuation; if (personTurn && refusedFlags && !opts?.coordination && !directRequestOwners.get(threadId)?.stopped) continueAfterLimit.turnStopped(bot.id, threadId, refusedFlags); const told = personTurn && takeoverScope === "signed-out" ? limitTakeover.tell(bot, bot.modelSelection, { scope: "signed-out" }) : null; // a limit or a sign-out is heard once a stretch, not once a turn
      if (told) { const row = store.appendMessage(threadId, { role: "bot", kind: "activity", tool: { name: `notice: ${told}`, ok: true, setup: true } }); void signInResume.noticed({ instanceId: bot.modelSelection.instanceId, threadId, messageId: row.id, at: row.at }); }
      if (personTurn && (!takeoverScope || limitTakeover.firstIncident(bot.id, bot.modelSelection, takeoverScope, e instanceof TurnUsageLimitRefusedError ? e.resetsAt : undefined))) {
        if (!told) notify(
          buildNotification("turn-failed", bot, threadId, redactSecretsInText(message), { avatarUrl: bot.avatarUrl }),
        );
        reportIncident({ kind: "could-not-start", bot, threadId, detail: message });
      }
      store.setTaskActivity(bot.id, threadId, "idle");
      directTurnBots.delete(threadId);
      opts?.onDispatchError?.(message);
      // A dispatch failure emits no turn.completed, so drain here or the queue behind this turn strands.
      drainQueuedSends(); const waits = e instanceof TurnAuthenticationRefusedError && personTurn && ownRequest(directRequestOwners.get(threadId), undefined, false) ? signInWait(store, bot.id, threadId, userMessage.id, opts?.trigger, Date.now()) : null; if (waits) void signInResume.waiting(waits);
    }
  })();
  return userMessage;
}
  return { beginTurn };
}
