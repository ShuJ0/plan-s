// The /api/internal/* routes: they answer only inside the capability gate below, and the caller's opaque bearer is the authority.
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import type { ServerErrorBody } from "../../shared/server-text.ts";
import type { SkillRequestCardData } from "../../shared/skill-request.ts";
import type { ResolvedSender } from "../../shared/wire.ts";
import type { TurnKind } from "../agents-turn.ts";
import type { AutoVmClaimTable } from "../auto-vm-claims.ts";
import type { AppConfig } from "../config.ts";
import type { LocalVmTarget } from "../container-computer.ts";
import type { ModelSelection, RuntimeEvent } from "../contracts.ts";
import type { ControlState } from "../control-client.ts";
import type { CoordinateBotsCall, HandoffOptions, HandoffView, Coordinator } from "../coordinator.ts";
import type { SelectableInstance } from "../default-model-selection.ts";
import type { DirectApply } from "../direct-apply.ts";
import type { HandedRun } from "../host/acting-person.ts";
import type { HandedLineDeps } from "../host/handed-line.ts";
import type { RoomRoundLine } from "../host/room-jobs.ts";
import type { Notification } from "../notify.ts";
import type { OutboundHoldAnswer } from "../outbound-hold.ts";
import type { PeerDeliveryReceipt } from "../peer-delivery.ts";
import type { WorkOrigin } from "../peer-provenance.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RoomPostAttempt, RoomPostBudget } from "../room-post-budget.ts";
import type { WaitRouteContext } from "../routes/waits.ts";
import type { RoutineAuthors } from "../routine-authors.ts";
import type { RoutineRun } from "../routines.ts";
import type { BotRecord, TaskRecord, GroupRecord, Message } from "../store.ts";
import type { Surface } from "../surface.ts";
import type { TurnOwner } from "../turn-resources.ts";
import { levelWithin } from "../../shared/approval-mode.ts";
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile.ts";
import { managedConnectorUnavailableReason } from "../../shared/connector-availability.ts";
import { connectorAccessDecision } from "../../shared/connector-scopes.ts";
import { outboundCallsIn, connectorCallsIn } from "../../shared/outbound.ts";
import { isSkillSwitchAction } from "../../shared/skill-request.ts";
import { describeTool } from "../activity.ts";
import { COMPUTER_OFF_REFUSAL, computerPickRefusal, roomSkillsRefusal } from "../agents-turn.ts";
import { assignmentReadRefusal } from "../assignment-read.ts";
import { attachNotFound } from "../attach-file-hint.ts";
import { ATTACHMENTS_DIR, deleteAttachment, saveAudio } from "../attachments.ts";
import { botApiRouteRefused, BOT_API_REFUSAL } from "../bot-api-fence.ts";
import { readBotFile, attachForTurn, attachedFileLine } from "../bot-attachment.ts";
import { browserProfileLabel } from "../bot-browser-profile.ts";
import { inMyFolderCwd, validateBotCwd } from "../bot-cwd.ts";
import { botLimitRefusal } from "../bot-limit.ts";
import { linkRouteRefused, LINK_ROUTE_REFUSAL, LINK_APP_WRITE_REFUSAL, linkHandOnRefusal, linkAppWriteRefused, createLinkLimits } from "../bot-link/far-side.ts";
import { fitsOnOneLine } from "../bot-profile.ts";
import { maxConcurrentBotThreads, botThreadsHost } from "../bot-thread-limits.ts";
import { BROWSER_UPLOAD_TOOL } from "../browser-runtime.ts";
import { stepContext } from "../browser-steps.ts";
import { uploadableFiles, BrowserUploadRefusal } from "../browser-upload.ts";
import { createAgentCard } from "../chat-widgets.ts";
import { chiefLevel } from "../chief-level.ts";
import * as composio from "../composio.ts";
import { ComputerIdleTimer } from "../computer-idle.ts";
import { chosenPlace, pickComputer } from "../computer-selection.ts";
import { builtInBrowserEnabled, DATA_DIR, skillAuthoringEnabled } from "../config.ts";
import { withAccountHint, accountsByApp } from "../connector-account-hint.ts";
import { prepareConnectorFiles, connectorFileDeps, connectorFileScope, withMissingFileHint } from "../connector-files.ts";
import { withScopeHint } from "../connector-scope-hint.ts";
import { connectorCallFromFrame, connectorUnrecognizedText, evaluateConnectorTools, connectorRefusalText, appSandboxRule, connectorScopeRefusalText } from "../connector-verdict.ts";
import { VM_WORKSPACE_GUEST, containerRuntimeStatus, containerExec } from "../container-computer.ts";
import { controlRefusal } from "../control-client.ts";
import { sameTurnReturns } from "../coordinator.ts";
import { createBotFields } from "../create-bot-fields.ts";
import { dataEngine, compileChart, validateVegaLite, chartRenderer } from "../data/deps.ts";
import { DATA_INTERNAL_MCP_PATH, dataRpc } from "../data/rpc.ts";
import { DataSheetRegistry } from "../data/sheet.ts";
import { DataFailure } from "../data/types.ts";
import { deciderReady } from "../decider/index.ts";
import { appendDecision } from "../decision-log.ts";
import { Handoffs } from "../delta-context.ts";
import { ownSkillWriteApplies } from "../direct-apply.ts";
import { draftIdsIn, showDraftAnswer } from "../email-draft-card.ts";
import { EMAIL_INTERNAL_MCP_PATH } from "../email/host.ts";
import { gitAudience } from "../github/git-access.ts";
import { reserveGmailDrafts } from "../gmail-draft-policy.ts";
import { json, readBody } from "../harness/http.ts";
import { withPerson } from "../host/acting-person.ts";
import { createBotLinkHost } from "../host/bot-link-host.ts";
import { createBrowserSeats } from "../host/browser-seats.ts";
import { createBrowserHost } from "../host/browser.ts";
import { burstProposalRefusal } from "../host/burst-host.ts";
import { retriedMessage } from "../host/chief-notices.ts";
import { createCloudTeamHost } from "../host/cloud-team-host.ts";
import { reopenHandedThread, keepHandedThread } from "../host/finished-work.ts";
import { writeHandedLine, postHandedLine } from "../host/handed-line.ts";
import { handoffSurface, HANDOFF_BROWSER_ONLY } from "../host/handoff-browser.ts";
import { handoffFilesSchema, createHandoffFiles } from "../host/handoff-files.ts";
import { outsideRoomNote, sentRow } from "../host/handoff-sent.ts";
import { internalBodyRefusal } from "../host/internal-body-ids.ts";
import { createLateToolResults } from "../host/late-tool-results.ts";
import { lookedAfterBy } from "../host/looked-after.ts";
import { outsideRouteRefused, OUTSIDE_REFUSAL } from "../host/outside-fence.ts";
import { OUTSIDE_STAYS_HERE } from "../host/outside-lineage.ts";
import { createPersonalReach } from "../host/personal-reach.ts";
import { openRoomThread } from "../host/room-new-thread.ts";
import { createSecretCards } from "../host/secret-cards.ts";
import { selfThreadRefusal } from "../host/self-threads.ts";
import { createShareWiring } from "../host/share.ts";
import { createSharedVmControl } from "../host/shared-vm-control.ts";
import { createSkillsLibraryHost } from "../host/skills-library.ts";
import { createTeamConnectionsHost } from "../host/team-connections-host.ts";
import { TeamSetupRequestService } from "../host/team-setup-requests.ts";
import { coordinateResultMessage } from "../host/teammate-prompts.ts";
import { leaveThreadPost, postToThread, threadWaitsOn } from "../host/thread-posts.ts";
import { createTurnCallSignals } from "../host/turn-call-signals.ts";
import { personDriven } from "../host/unattended-turns.ts";
import { workThreadFor, besideBusy } from "../host/work-thread.ts";
import { hostedModelPolicy } from "../hosted-models.ts";
import { isLentMcpPath, createLentMcp } from "../lent-mcp.ts";
import { lentScreenResult } from "../lent-screen-guidance.ts";
import { ManagedDesktopPolicy } from "../managed-policy.ts";
import { ownersOwnAsk } from "../memory-forget.ts";
import { recallMessages, recentMessages, readMessageText } from "../message-db.ts";
import { ModelRequestService } from "../model-requests.ts";
import { ownServerLendingRefusal } from "../own-server-lending-refusal.ts";
import { peerDeliveryReceipt, refusalsOnlyInstructions } from "../peer-delivery.ts";
import { peerStatus, peerStatusWords, resolveTeammate, canManage, canReach, reachablePeers } from "../peer-roster.ts";
import { OWN_SERVER_LENDER } from "../person-key.ts";
import { createPlacesElsewhere } from "../places-elsewhere.ts";
import { ProfileRequestService } from "../profile-requests.ts";
import { READ_AND_DRAFT_REFUSAL, recordsAnswer } from "../read-and-draft.ts";
import { claimRecallCrossings, recallCrossingLabel } from "../recall-disclosure.ts";
import { parseSince, parseUntil } from "../recent-work.ts";
import { redactSecretsInText } from "../redact.ts";
import { decideRoomPost, emptyRoomPostBudget } from "../room-post-budget.ts";
import { createInternalAppSettingsRoutes } from "../routes/app-settings.ts";
import { createAppFindRoute } from "../routes/app-suggestions.ts";
import { createBurstProposalRoutes } from "../routes/burst.ts";
import { createCheckBackToolRoutes, checkBackRefusal } from "../routes/check-backs.ts";
import { createInternalMcpRoutes, createInternalMcpService } from "../routes/internal-mcp.ts";
import { createInternalModelRoutes } from "../routes/internal-models.ts";
import { createInternalThreadRoutes } from "../routes/internal-threads.ts";
import { createInternalCredentialRequestRoutes } from "../routes/secret-cards.ts";
import { createInternalSignInRoutes } from "../routes/sign-in.ts";
import { createToolTimingRoute } from "../routes/usage.ts";
import { RoutineRequestService } from "../routine-requests.ts";
import { RoutineManager } from "../routines.ts";
import { roomPostRefusal } from "../same-name-mentions.ts";
import { COMPUTER_JOURNAL_PATH } from "../saved-steps/saved-steps.ts";
import { PhoneSecretSubmissionRegistry } from "../secret-submissions.ts";
import { serverLine, conversationLanguage } from "../server-lines.ts";
import { sharedComputerOperation, SharedComputers } from "../shared-computers.ts";
import { skillImportToken } from "../skill-fetch.ts";
import { learnSource } from "../skill-learn.ts";
import { skillWriteRequest } from "../skill-patch.ts";
import { importedSkillRequest, parseSkillManageReferences } from "../skill-request-card.ts";
import { personRuleSkillTexts } from "../skills-index.ts";
import { listStagedSkillWrites, stageSkillWrite, rejectStagedSkillWrite } from "../skills.ts";
import { queuedThreadPosition } from "../steer-queue.ts";
import { sectionKey, Store } from "../store.ts";
import { parseSurface, surfaceLabel, failedOnHostPath } from "../surface.ts";
import { scopedMemoryUpdate, reachThreads } from "../thread-notes.ts";
import { personAsks as personAskAt } from "../thread-presence.ts";
import { ThreadStarters } from "../thread-starters.ts";
import { coordinateMessageMax, coordinateTooLong, reportBackTooLong } from "../too-long.ts";
import { TOOL_RESULT_MAX_CHARS, ToolResults } from "../tool-results.ts";
import { parseTriggerRequest, triggerTarget } from "../trigger-tools.ts";
import { voiceNoteFailure } from "../tts/errors.ts";
import * as tts from "../tts/index.ts";
import { TURN_ENDED_REFUSAL } from "../turn-dispatch-guard.ts";
import { refusalBody } from "../user-errors.ts";
import { vpsContainerExec } from "../vps-exec.ts";
import { addressFor } from "../webhook-address.ts";
import { WebhookRequestService, WebhookRequestError } from "../webhook-requests.ts";
import { WebhookManager } from "../webhooks.ts";
import { memorySourceLabel, appendMemoryLog, searchMemoryFiles } from "../workspace.ts";
import { yourComputerCallFrom } from "../your-computer-consent.ts";
import { dispatchRoutes } from "./table.ts";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { IncomingMessage } from "node:http";
import { basename } from "node:path";
import { z } from "zod";
import type { ServerResponse } from "node:http";
import type { Routine, RoutineRunOn, RoutineRunTrigger } from "../routines.ts";
import type { ComputerSelection } from "../host/place-move.ts";
import type { UsageTrigger } from "../usage-ledger.ts";
import type { ReplyTarget } from "../replies.ts";
import type { DataContext } from "../data-context.ts";
import type { HostTurnResult, HandoffOpener } from "../coordinator.ts";
import { applySkillWriteWithReceipt } from "../skills.ts";
import { createCheckBacks } from "../host/check-backs.ts";
import { PASS, type RouteHandler } from "./table.ts";
import type { InternalCapability } from "../internal-capability.ts";
import type { CheckBackWake } from "../host/check-back-wake.ts";

export interface InternalRouteDeps {
  authorizedInternalCapability: (header: string | string[] | undefined) => InternalCapability | null;
  lateToolResults: ReturnType<typeof createLateToolResults>;
  store: Store;
  EXTERNAL_RUNTIME_GENERATION: "external-runtime";
  externalRuntimeMayCall: (method: string, path: string) => boolean;
  proactive: { checks: import("../routines.ts").RoutineChecks; fence: { confines: (threadId: string) => boolean; answers: (event: import("../contracts.ts").RuntimeEventBase & { type: "request.opened"; requestType: "permission" | "question"; tool: string; summary: string; summaryCode?: string; summaryParams?: import("../../shared/server-text.ts").ServerTextParams; command?: { command: string; cwd: string; }; commandLine?: string; reads?: string[]; choices?: string[]; questions?: import("../../shared/ask-question.ts").AskQuestion[]; declinable?: boolean; origin?: "tool" | "output"; approvalScope?: "local-computer"; requiresExplicitApproval?: boolean; nativeReview?: "active" | "inactive"; allowSession?: boolean; }, asker: { id: string; name: string; modelSelection: { instanceId: string; }; }, say: (message: { role: "bot"; kind: "activity"; tool: { name: string; ok: boolean; }; }) => unknown) => boolean; refusesRoute: (bot: Pick<{ id: string; name: string; modelSelection: { instanceId: string; }; }, "id" | "name">, threadId: string, method: string, path: string) => boolean; refusesConnectorCall: (bot: Pick<{ id: string; name: string; modelSelection: { instanceId: string; }; }, "id" | "name">, threadId: string, frame: unknown) => boolean; }; brief: { chief: () => BotRecord | null; report: (found: import("../host/routine-checks.ts").CheckReport) => Promise<void>; consume: (run: RoutineRun, turnId: string | undefined) => Promise<void>; active: (source: "desktop" | "phone", zone?: string, language?: string) => Promise<import("../host/brief.ts").PresenceAnswer>; serverPress: (bot: Pick<BotRecord, "id">, threadId: string, messageId: string, action: import("../../shared/widget.ts").WidgetAction, auth: RequestAuth) => "handled" | "refused" | null; pressRecords: (bot: Pick<BotRecord, "id">, action: import("../../shared/widget.ts").WidgetAction) => string | null; timeZone: () => string | undefined; refresh: () => Promise<unknown>; dismissedFrom: () => string[]; tick: () => void; nextWakeAt: () => number | null; language: () => string | undefined; card: () => import("../../shared/widget.ts").WidgetRoot | undefined; latestCard: () => { threadId: string; messageId: string; } | undefined; moveTo: (botId: string) => void; }; briefOn: () => boolean; dreamer: () => string | undefined; suggestionNotNow: (threadId: string, messageId: string, auth: RequestAuth) => "unknown" | "refused" | "kept"; ensureWatch: () => Routine | null; runSettled: (run: RoutineRun, turnId: string | undefined) => void; start(): void; stop(): void; };
  botApiThread: (id: string) => boolean;
  cloudGuestDriven: (threadId: string) => boolean;
  linkLimits: ReturnType<typeof createLinkLimits>;
  usageTrace: { observe: (event: RuntimeEvent) => void; receipt: (threadId: string, served: import("../usage-trace/recorder.ts").ToolReceipt) => void; timeServed: (req: IncomingMessage, res: ServerResponse, threadId: string) => void; settle: (threadId: string) => import("../usage-trace/recorder.ts").TurnTraceFields | Record<string, never>; liveTurns: () => import("../usage-trace/recorder.ts").LiveTurnView[]; expect(threadId: string, expectation: { node: string; resumed?: boolean; } | { parent: import("../../shared/usage-trace.ts").TraceParent; }): void; link(node: string, parentNode: string | undefined, parent: import("../../shared/usage-trace.ts").TraceParent): void; liveTurnOf(threadId: string): string | undefined; };
  internalCapabilityIsActive: (capability: InternalCapability) => boolean;
  messageFileRootsForThread: (senderId: string, threadId: string) => string[];
  attachmentVmForTurn: (capability: InternalCapability) => Promise<LocalVmTarget | undefined>;
  saveTurnFile: (capability: InternalCapability, botId: string, vm: LocalVmTarget | undefined, path: string, name: string | undefined, byContent: boolean) => Promise<import("../bot-attachment.ts").SavedBotAttachment>;
  turnOrigin: (capability: Pick<InternalCapability, "threadId" | "generation" | "roomHandoffId" | "externalRuntime">) => WorkOrigin;
  roomRun: (generation: string) => { requestMessageId?: string; cancelled: boolean; } | undefined;
  guestDrivenTurns: Map<string, string>;
  lentMcp: ReturnType<typeof createLentMcp>;
  internalToolRoutes: (ctx: import("../routes/helper-tools.ts").HelperToolContext & { threadId: string; url: URL; requireActive(): void; }) => Promise<typeof PASS | void>;
  waitRoutes: (ctx: WaitRouteContext) => Promise<typeof PASS | void>;
  waitTurnChecks: (capability: InternalCapability, sender: BotRecord) => Pick<WaitRouteContext, "sourceRefusal" | "assignmentId" | "continuationAllowed" | "hostRefusal" | "guest" | "setBy" | "peer" | "elsewhere">;
  teamMessages: { mentionablePeople: () => import("../../shared/person-mention.ts").MentionablePerson[]; internal(ctx: import("../host/team-messages.ts").MessagePersonContext): Promise<typeof PASS | void>; pass: (botId: string, threadId: string, rawTo: string, message: string) => import("../host/person-inbox.ts").Passed; ask: (botId: string, threadId: string, to: { name?: string; key?: string; }, question: string, title: string) => import("../host/person-inbox.ts").Passed & { person?: string; name?: string; }; inbox: { home: (person: string) => { bot: BotRecord; threadId: string; } | null; personOf: (threadId: string) => string | null; isHomeOf: (threadId: string, person: string | null) => boolean; deliver: (to: string, delivery: import("../host/person-inbox.ts").Delivery) => import("../host/person-inbox.ts").Item | null; route: (notification: Notification, how?: { routine?: boolean; }) => Notification | null; answeredIn: (threadId: string, requestId: string) => string; answer: (item: import("../host/person-inbox.ts").Item, text: string, by: "person" | "assistant", typed?: boolean) => import("../host/person-inbox.ts").Passed; keepOne(to: string, delivery: import("../host/person-inbox.ts").Delivery & { origin: { botId: string; threadId: string; groupId?: string | undefined; messageId?: string | undefined; }; }): { item: import("../host/person-inbox.ts").Item; created: boolean; } | null; replyable(threadId: string, messageId: string): import("../host/person-inbox.ts").Item | undefined; waitingFrom(threadId: string, sender: string): import("../host/person-inbox.ts").Item | undefined; reached(person: string, threadId: string, messageId: string): boolean; waiting(threadId: string): import("../host/person-inbox.ts").Item[]; openAsks: (threadId: string) => number; waitingAsks: (threadId: string) => import("../host/person-inbox.ts").Item[]; wire(threadId: string): import("../../shared/inbox.ts").InboxTask; view(person: string): import("../../shared/inbox.ts").InboxView | null; markDone(person: string, id: string): "done" | "unknown" | "an ask"; markRead(person: string, id: string, read?: boolean): boolean; markAllRead(person: string): number; wrote(person: string, threadId: string): void; unseen(person: string): import("../host/person-inbox.ts").Item[]; seen(person: string, threadId: string): void; forget(person: string): void; stop: () => void; }; noteReach: (threadId: string, messageId: string, bots: readonly { name: string; }[]) => void; ownerChoices: (threadId: string) => Array<{ key: string; email: string; name: string; }>; threadChanged: (actor: ResolvedSender | undefined, threadId: string, before: { owner?: import("../../shared/room-threads.ts").RoomThreadOwner; closedAt?: number; }, after: { owner?: import("../../shared/room-threads.ts").RoomThreadOwner; closedAt?: number; }) => void; personFor(raw: string, roomThreadId: string): { key: string; name: string; } | { error: string; }; people(): Array<{ name: string; tags: readonly string[]; }>; prompt(_botId: string, threadId: string, tools: boolean): string; longWaits(threadId: string): string; replyIn: (auth: RequestAuth, threadId: string, replyToId: string, text: string, line: { sendId?: string; sender?: ResolvedSender; reaction?: string; }) => { status: number; message?: Message; error?: string; } | null; reactedIn(auth: RequestAuth, threadId: string, messageId: string, emoji: string, line: { sendId: string; sender?: ResolvedSender; }): Promise<{ queued: false; repeated?: true; }> | null; view(auth: RequestAuth): import("../../shared/inbox.ts").InboxView | null; count(auth: RequestAuth): number | null; markDone(auth: RequestAuth, id: string): ReturnType<import("../host/person-inbox.ts").PersonInbox["markDone"]>; markRead(auth: RequestAuth, id: string, read?: boolean): boolean; markAllRead(auth: RequestAuth): number | null; needsYou(auth: RequestAuth): import("../../shared/today.ts").NeedsYouItem[]; seen(auth: RequestAuth, threadId: string): void; arrived(auth: RequestAuth): import("../host/brief.ts").PresenceAnswer; route(notification: Notification, how?: { routine?: boolean; summary?: boolean; }): Notification | null; stop(): void; };
  computerAsks: { asks: import("../computer-asks.ts").ComputerAsks; call: (turn: { botId: string; threadId: string; generation: string; }, body: unknown) => Promise<{ status: number; body: Record<string, unknown>; }>; internal: (ctx: { method: string; path: string; res: ServerResponse; json: typeof json; turn: { botId: string; threadId: string; generation: string; }; readBody: () => Promise<unknown>; }) => Promise<typeof PASS | void>; } | null;
  meetingsHost: { internal: (ctx: import("../meetings/routes.ts").MeetingRouteContext) => Promise<void | typeof PASS>; keepsAwake: (owner: string) => boolean; serverPress(bot: Pick<BotRecord, "id">, threadId: string, messageId: string, action: import("../../shared/widget.ts").WidgetAction, _auth: RequestAuth): "handled" | null; close: () => void; };
  imageTools: { daily: import("../image-daily-cap.ts").ImageDailyCap; internal(ctx: import("../routes/image-tools.ts").ImageRouteContext): Promise<typeof PASS | void>; };
  videoTools: { internal(ctx: import("../routes/video-tools.ts").VideoRouteContext): Promise<typeof PASS | void>; };
  speechTools: { internal(ctx: import("../routes/speech-tools.ts").SpeechRouteContext): Promise<typeof PASS | void>; };
  botForThread: (botId: string, threadId: string) => BotRecord | null;
  share: ReturnType<typeof createShareWiring>;
  teamConnections: ReturnType<typeof createTeamConnectionsHost>;
  CLOUD_TEAM: any;
  teamHost: ReturnType<typeof createCloudTeamHost>;
  actingPeople: { requester: (threadId: string, generation?: string) => string | null; handOn(turn: { threadId: string; generation: string; }, work: { id: string; rootId: string; }, lends?: boolean, lender?: string, forNobody?: boolean): void; handedOrigin(origin: WorkOrigin, workId: string): WorkOrigin; handedRun(workId: string): HandedRun | undefined; };
  directRequestOwners: Map<string, { generation: string; messageId?: string; generations: Set<string>; turnId: string | null; stopped?: boolean; automation?: RoutineRunTrigger; automationRunId?: string; origin?: WorkOrigin; personLine?: true; kind?: TurnKind; gmailDrafts?: Set<string>; checkBack?: { id: string; ownerLine: string; }; }>;
  connectorThread: (botId: string, threadId: string) => { bot: BotRecord; group: undefined; } | { bot: BotRecord; group: GroupRecord; } | null;
  turnCallSignals: ReturnType<typeof createTurnCallSignals>;
  publishedPages: { store: import("../pages/store.ts").PagesStore; files: import("../pages/owner-files.ts").PublishedPageFiles; publisher: { refreshLive(now?: number): Promise<number>; unpublish(input: { pageId?: string; path?: string; botId?: string; roots?: readonly string[]; call?: import("../pages/client.ts").PagesCall; }): Promise<import("../pages/publisher.ts").PageOutcome>; publish(input: import("../pages/publisher.ts").PublishInput): Promise<import("../pages/publisher.ts").PageOutcome>; publishFiles(input: Pick<import("../pages/publisher.ts").PublishInput, "botId" | "threadId" | "title" | "pageId" | "post" | "visibility"> & { source: string; files: import("../pages/bundle.ts").PageBundle["files"]; }): Promise<import("../pages/publisher.ts").PageOutcome>; }; internal: (ctx: import("../routes/published-pages.ts").PagesInternalContext) => Promise<typeof PASS | void>; routes: import("./pass.ts").RouteHandler; serveFile: (req: IncomingMessage, res: ServerResponse, path: string, method: string) => boolean; receive: (message: unknown) => boolean; show: (args: Parameters<import("../chat-apps.ts").ChatApps["showPublishedPage"]>[0]) => string | null; };
  computerSelectionTurns: Map<string, ComputerSelection<{ commsDepth?: number; userMessage?: Message; editedMessageId?: string; sender?: ResolvedSender; trigger?: UsageTrigger; excludeMessageIds?: string[]; threadId?: string; runOn?: RoutineRunOn; automationSource?: RoutineRunTrigger; automationRunId?: string; unattended?: boolean; peerAsk?: Message["peerAsk"]; cardContinuation?: boolean; requestMessageId?: string; origin?: WorkOrigin; checkBack?: CheckBackWake | null; computerSelectionContinuation?: boolean; replyTo?: ReplyTarget; sendId?: string; via?: "call"; callId?: string; relayed?: boolean; dataContext?: DataContext; mentions?: string[]; app?: { context?: string; fromApp?: Message["fromApp"]; pointed?: Message["pointed"]; }; onDispatchError?: (message: string) => void; compactOnly?: boolean; automaticRecoveryAttempted?: boolean; automaticRecoveryIndex?: number; peerLimitResent?: boolean; onTurnSettled?: () => void; onSettled?: (outcome: HostTurnResult) => void; goalRunId?: string; ownRoot?: boolean; coordination?: { id: string; resumed: boolean; settle: (outcome: HostTurnResult) => void; }; continuesRun?: boolean; allowRoomTurnElsewhere?: boolean; } | undefined, HostTurnResult, Message, DataContext>>;
  CLOUD_HOME: any;
  cloudHomePlaceRefusal: (_surface: string) => string | undefined;
  selectableComputers: (bot: BotRecord) => Promise<{ reason?: string | undefined; surface: "cloud" | "vm" | "local" | "browser"; label: string; available: boolean; ready: boolean; canStart: boolean; canCreate: boolean; }[]>;
  computerPreviewSurface: (bot: BotRecord, threadId?: string) => Promise<"cloud" | "vm" | "local" | "browser" | "off">;
  cfg: AppConfig;
  autoVmClaims: AutoVmClaimTable;
  selectTurnPlace: (turn: { botId: string; threadId: string; generation: string; }, surface: Surface, fresh?: boolean) => boolean;
  ingestEngineHook: (capability: Pick<InternalCapability, "botId" | "threadId">, body: unknown, bearer: string | string[] | undefined, turnEnded?: boolean) => { ok: boolean; ignored?: string; context?: string; hookSpecificOutput?: unknown; };
  toolResults: ToolResults;
  chatApps: import("../chat-apps.ts").ChatApps;
  handoffs: Handoffs;
  CLOUD_PERSONAL: boolean;
  cloudHomeOwnTurnRefusal: (_turn: unknown) => null;
  cloudLendingTurn: (capability: unknown) => Record<string, unknown>;
  outsideWrites: { submitBulletin(from: Pick<BotRecord, "id" | "name" | "color">, threadId: string, room: Pick<GroupRecord, "id" | "name">, bulletin: string): { status: number; body: { error: string; status?: undefined; state?: undefined; requestId?: undefined; messageId?: undefined; message?: undefined; }; } | { status: number; body: { status: string; state: string; requestId: string; messageId: string; message: string; error?: undefined; }; }; submitMemory(from: Pick<BotRecord, "id" | "name" | "color">, threadId: string, body: { action?: unknown; text?: unknown; oldText?: unknown; until?: unknown; }): { status: number; body: { error: string; status?: undefined; state?: undefined; requestId?: undefined; messageId?: undefined; message?: undefined; }; } | { status: number; body: { status: string; state: string; requestId: string; messageId: string; message: string; error?: undefined; }; }; resolve(threadId: string, requestId: string, behavior: string): { ok: true; outcome: string; alreadySettled?: true; } | null; };
  roomFeedsBot: (group: GroupRecord, bot: Pick<BotRecord, "visibility" | "section" | "hidden" | "defaultBot">) => boolean;
  lendingMemory: { noteForeignTurn(botId: string): void; noteForeignTurnLater(botId: string): Promise<void>; reconcile(botId: string, foreignRunning: boolean, opts?: { cached?: boolean; }): { changedBySomeoneElse: boolean; }; reconcileLater(botId: string, foreignRunning: boolean): Promise<{ changedBySomeoneElse: boolean; }>; prime(botId: string): Promise<void>; reviewInfo(botId: string): { needed: boolean; token: string; changed: string[]; }; needsReview(botId: string): boolean; review(botId: string, foreignRunning: boolean, token: string): { ok: boolean; }; reviewLater(botId: string, foreignRunning: boolean, token: string): Promise<{ ok: boolean; }>; trustedWrite<T>(botId: string, write: () => T): T; trustedWriteLater<T>(botId: string, write: () => T): Promise<T>; forget(botId: string): void; readHere: () => number; written: () => Promise<void>; close(): void; } | null;
  aboutMeFacts: { learn(from: { botId: string; botName: string; }, texts: readonly string[]): number; forget(layer: string, mentions: (text: string) => boolean): string[]; };
  personPreference: { target(turn: InternalCapability, bot: { id: string; name: string; }): import("../memory-forget.ts").PreferenceTarget | null; };
  threadScoped: (botId: string, threadId: string) => boolean;
  threadSaveLines: { saved(threadId: string): void; };
  browserIntegration: ReturnType<typeof createBrowserHost>["browserIntegration"];
  browserSeats: ReturnType<typeof createBrowserSeats>;
  claimTurnResource: (owner: TurnOwner, resource: string) => boolean;
  uploadPaths: ReturnType<typeof createBrowserHost>["uploadPaths"];
  attachmentNameInThread: (threadId: string, path: string) => string | null;
  browserRuntime: import("../browser/engines.ts").RuntimeRouter;
  currentBrowserSession: (botId: string, profile: string | undefined, audience?: import("../audience.ts").Audience) => string;
  liveTurnByThread: Map<string, string>;
  savedSteps: import("../saved-steps/saved-steps.ts").SavedSteps;
  appSuggestions: { suggest: (input: { botId?: string; about?: string; limit: number; }) => Promise<import("../host/app-suggestions.ts").Suggestions>; pick(limit: number): Promise<import("../host/app-suggestions.ts").Suggestions>; find(input: { query: string; bot: BotRecord; refusal(app: string): string | null | undefined; }): Promise<string>; };
  managedPolicy: ManagedDesktopPolicy;
  dataSheets: DataSheetRegistry;
  dataExportRoots: (bot: { id: string; cwd?: string; }) => string[];
  emailHost: { mounts: (bot: import("../email/host.ts").EmailBot) => boolean; available: () => boolean; integration(bot: import("../email/host.ts").EmailBot, mint: () => string, harnessUrl: string): { command: string; args: string[]; env: Record<string, string>; } | null; prompt(bot: import("../email/host.ts").EmailBot): string; toolListing: () => { email: { name: "EMAIL_LIST_MAILBOXES" | "EMAIL_LIST_MESSAGES" | "EMAIL_SEARCH_MESSAGES" | "EMAIL_READ_MESSAGE" | "EMAIL_SEND_MESSAGE" | "EMAIL_SAVE_DRAFT" | "EMAIL_MOVE_MESSAGES"; description: string; }[]; } | null; handle(body: unknown, capability: { botId: string; threadId: string; }, assertActive: () => void, readOnly?: string, openFile?: import("../email/host.ts").EmailFileReader): Promise<{ tools: import("../email/tools.ts").EmailTool[]; instructions: string; } | import("../email/tools.ts").EmailToolResult>; health(base: Promise<Record<string, { connected: boolean; pending?: boolean; }>> | null): Promise<Record<string, { connected: boolean; pending?: boolean; }>> | Promise<{ email: { connected: boolean; }; } | { email: { connected: boolean; }; }> | null; };
  turnFile: (capability: InternalCapability, botId: string, vm: LocalVmTarget | undefined, path: string) => { savedThisTurn?: { since: number; refuse: string[]; } | undefined; guest?: { root: string; host: string; } | undefined; path: string; roots: string[]; inbox: import("../host/handoff-inbox.ts").InboxRead; attached: () => import("../conversation-attachments.ts").ConversationAttachment[]; };
  botLending: () => boolean;
  sharedComputerPrincipal: (capability: Pick<InternalCapability, "botId" | "threadId" | "generation">) => string | null;
  sharedComputers: SharedComputers;
  CLOUD_HOME_LENDER: "cloud-home";
  cloudLendingRefusalNotice: (capability: unknown) => string | null;
  ownHome: { owner: (auth: RequestAuth) => auth is Extract<RequestAuth, { kind: "session"; }>; ownServer: () => import("../person-key.ts").OwnServer; takesMove: () => boolean; here: () => boolean; };
  cloudLendingRefusalForBot: (capability: unknown, used?: boolean) => string | null;
  turnPlaces: Map<string, { botId: string; place: Surface; }>;
  thisComputerSwitchFor: (capability: InternalCapability, bot: BotRecord, place?: Surface) => string;
  personalReach: ReturnType<typeof createPersonalReach>;
  botLink: ReturnType<typeof createBotLinkHost>;
  linkedRoster: { personChief: () => import("../host/linked-roster.ts").LinkedRow | null; forPeer: (bot: { visibility?: unknown; }) => import("../peer-roster.ts").FarRoster | undefined; reaches: (reader: { visibility?: unknown; }, id: string) => boolean; forChief(bot: { id: string; chiefOfStaff?: boolean; visibility?: unknown; }, canDelegate: boolean): import("../host/linked-roster.ts").LinkedChiefView | undefined; liveLines: (reader: { visibility?: unknown; }) => string[]; };
  remoteHandoff: { coordinate: (call: CoordinateBotsCall, context: import("../host/remote-teammate-handoff.ts").RemoteHandoffContext, local: (call: CoordinateBotsCall) => Promise<import("../peer-delivery.ts").CoordinateResult>) => Promise<import("../peer-delivery.ts").CoordinateResult>; host: (inner: import("../coordinator.ts").CoordinatorHost) => import("../coordinator.ts").CoordinatorHost; agents: () => { id: string; name: string; section: string; model: string; busy: boolean; status: string; statusText: string; }[]; resolve: (raw: string) => import("../remote-teammates.ts").RemoteTeammate | undefined; reportName: (node: Pick<HandoffView, "botId">, parent: Pick<HandoffView, "botId"> | undefined, readerBotId?: string) => string | undefined; };
  placesElsewhere: ReturnType<typeof createPlacesElsewhere>;
  cloudLendingView: (capability: { threadId: string; }) => boolean;
  cloudOwnerOnlyThread: (threadId: string) => boolean;
  queuedStatus: (node: HandoffView, showTitle?: (threadId: string) => boolean) => string;
  MAX_ATTACHED_FILES_PER_TURN: 10;
  mediaCards: import("../host/media-cards.ts").MediaCards;
  handoffFiles: ReturnType<typeof createHandoffFiles>;
  localVmThreadTargets: Map<string, LocalVmTarget>;
  computerCallGate: (internalCapability: InternalCapability, signal?: AbortSignal, call?: ReturnType<typeof yourComputerCallFrom>, since?: number) => Promise<ControlState>;
  sharedVm: ReturnType<typeof createSharedVmControl>;
  localVmIdleFor: (target: LocalVmTarget) => ComputerIdleTimer;
  roomPostEligibility: (bot: BotRecord, group: GroupRecord, fromThreadId: string) => { ok: true; } | { ok: false; status: number; error: string; };
  outsideDrivenThread: (threadId: string) => boolean;
  appTriggers: { manager: import("../app-triggers.ts").AppTriggerManager; routes: import("./pass.ts").RouteHandler; internalRoutes: (context: import("../app-trigger-host.ts").InternalTriggerContext) => import("./pass.ts").RouteHandler; submit: (res: ServerResponse, json: import("./pass.ts").RouteContext["json"], input: import("../app-trigger-host.ts").InternalTriggerContext & { operation: { action: string; trigger?: unknown; triggerId?: string; changes?: unknown; }; forBot?: { botId: string; name: string; }; sender?: { botId: string; name: string; color: string; }; }) => Promise<void>; undo: (args: { botId: string; threadId: string; requestId: string; }) => Promise<import("../app-trigger-requests.ts").UndoAppTriggerRequestResult>; isApp: (id: string) => boolean; runRefusal: (run: { webhookId?: string; eventSource?: string; }) => string | null; turnRefusal: (threadId: string, runId: string | undefined) => string | null; start: () => void; stop: () => Promise<void>; wake: () => void; };
  skillBurgerRuns: { internalRoutes: (turn: import("../skill-burger/runs.ts").BurgerTurn) => import("./pass.ts").RouteHandler; routesFor: (calling: import("../skill-burger/turn-host.ts").CallingTurn, authorization: string | undefined) => import("./pass.ts").RouteHandler; history: { record(context: { name: string; botId: string; threadId: string; }, envelope: import("../skill-burger/runner.ts").RunEnvelope): void; list(name: string, botIds?: ReadonlySet<string>): import("../skill-burger/history.ts").RunRecord[]; }; waitingNote: (threadId: string, handoffs: readonly string[]) => string | null; };
  proposalPersistence: (botId: string, threadId: string, opensCard?: boolean) => { ok: false; status: number; error: string; } | { ok: true; status?: undefined; error?: undefined; };
  webhookRequests: WebhookRequestService;
  webhooks: WebhookManager;
  webhookIngressStatus: () => { error?: string | undefined; available: boolean; baseUrl: string; };
  outsideWorkStaysHere: (threadId: string) => boolean;
  outsideLineage: { mark: (threadId: string) => void; carry: (fromThreadId: string, toThreadId: string) => void; settle: (runs: readonly RoutineRun[], eventChat: (run: RoutineRun) => string | undefined) => void; mayReach: (fromThreadId: string, toThreadId: string) => boolean; handsNoLevel: (threadId: string) => boolean; routineRunsConfined: (routineId: string) => boolean; outsideDrivenThread: (threadId: string) => boolean; cloudGuestDriven: (threadId: string) => boolean; cloudGuestDrivenHandoff: (nodeId: string | undefined) => boolean; outsideWorkStaysHere: (threadId: string) => boolean; confinedWhy: (threadId: string) => string; guestEngineRefusal: (threadId: string) => string; personLineConfined: (threadId: string) => void; };
  cloudRoutineIsOwners: (routineId: string | undefined) => boolean;
  activeRoutineRunForThread: (threadId: string) => RoutineRun | null;
  cloudRoutineRunIsOwners: (run: RoutineRun | null | undefined, botId: string, threadId: string) => boolean;
  cloudRoutineAuthors: RoutineAuthors | null;
  CLOUD_OWNER_KEY: string | null;
  routineRequests: RoutineRequestService;
  cloudOwnerApplied: (action: string, routineId: string | undefined, wasOwners: boolean) => void;
  CLOUD_OUTSIDE_KEY: "cloud:outside";
  CLOUD_NOBODY_KEY: "cloud:nobody";
  profileRequests: ProfileRequestService;
  modelRequests: ModelRequestService;
  routineTimeZone: () => string;
  threadPersonKey: (threadId: string) => string | undefined;
  checkBackOwnerLine: (capability: unknown) => string | undefined;
  teamBoard: { board: { list(filter?: import("../board/host.ts").BoardFilter): import("../../shared/board.ts").BoardItem[]; get(threadId: string): import("../../shared/board.ts").BoardItem | null; create(input: import("../board/host.ts").NewBoardItem, openThread?: (title: string) => string): import("../../shared/board.ts").BoardItem; patch: (threadId: string, change: import("../board/host.ts").BoardPatch, actor: import("../board/state.ts").BoardActor) => import("../../shared/board.ts").BoardItem; move(threadId: string, move: import("../board/state.ts").BoardMove, actor: import("../board/state.ts").BoardActor): import("../../shared/board.ts").BoardItem; remove(threadId: string): import("../../shared/board.ts").BoardItem | null; onChange(listener: (change: import("../board/host.ts").BoardChange) => void): () => void; }; routes: import("./pass.ts").RouteHandler; dispatcher: { start(): void; stop(): void; poke(): void; tick: () => Promise<void>; readonly isTicking: boolean; nextDueAt(): number | null; personReplied(threadId: string): import("../../shared/board.ts").BoardItem | null; answered(threadId: string, note: string): import("../../shared/board.ts").BoardItem | null; }; toolRoutes: (turn: { requireActive(): void; botId(): string; threadId(): string; readBody(): Promise<unknown>; }) => import("./pass.ts").RouteHandler; reply(groupId: string, threadId: string, text: string): { text: string; botId: string; resume(): void; } | null; addressed(groupId: string, threadId: string, text: string): string | null; closed(threadId: string, person: string): void; start(): void; stop(): void; readonly isTicking: boolean; nextDueAt: () => number | null; poke: () => void; };
  burst: { propose(input: import("../burst/manager.ts").BurstProposal): import("../../shared/burst.ts").BurstCardData | import("../burst/manager.ts").BurstRefusal; edit(id: string, plan: { instructions?: string; items?: readonly string[]; }): import("../../shared/burst.ts").BurstCardData | import("../burst/manager.ts").BurstRefusal; run(id: string): import("../../shared/burst.ts").BurstCardData | import("../burst/manager.ts").BurstRefusal; cancel(id: string): import("../../shared/burst.ts").BurstCardData | import("../burst/manager.ts").BurstRefusal; retryFailed(id: string): import("../../shared/burst.ts").BurstCardData | import("../burst/manager.ts").BurstRefusal; view(id: string): import("../../shared/burst.ts").BurstView | null; owner(id: string): Pick<import("../burst/store.ts").BurstRecord, "botId" | "threadId"> | null; laneOwned(threadId: string): boolean; recover(): void; pump(): void; runningCount(): number; prune(before: number): number; close(): void; } & { model(bot: BotRecord, threadId: string): { selection: ModelSelection; name: string; }; };
  ownThreads: { own: (requester: Omit<{ botId: string; threadId: string; groupId?: string; }, "threadId">, child: Omit<{ botId: string; threadId: string; groupId?: string; }, "threadId">) => boolean; refusal: (selection: ModelSelection, bot: BotRecord) => string | null; swapRefusal(bot: BotRecord, threadId: string): string | null; steersOwn(thread: string, botId: string, fromThreadId: string): boolean; answersOwn(answers: string | undefined, botId: string): boolean; levelFor: (target: BotRecord, selection?: ModelSelection, from?: import("../host/spawn-level.ts").Opener) => import("../task-record.ts").NewThreadLevel | undefined; approvalFor(bot: BotRecord, selection: ModelSelection, fromThreadId?: string): import("../task-record.ts").NewThreadLevel | undefined; inherited(botId: string, parentThreadId: string, picked?: ModelSelection): { modelSelection?: ModelSelection; approvalMode?: import("../task-record.ts").NewThreadLevel; }; startsOn(bot: BotRecord): { modelSelection?: ModelSelection; approvalMode?: import("../task-record.ts").NewThreadLevel; }; name(requester: Omit<{ botId: string; threadId: string; groupId?: string; }, "threadId">, child: { botId: string; threadId: string; groupId?: string; }): string | undefined; label(child: { botId: string; threadId: string; groupId?: string; }): string; menu(botId: string, threadId: string, search: string | undefined): import("../routes/internal-models.ts").ModelMenu | null; };
  teamSetupRequests: TeamSetupRequestService;
  threadLanguage: (threadId: string) => string | undefined;
  recallThreads: (from: BotRecord, capability: Parameters<InternalRouteDeps["cloudLendingView"]>[0]) => { roomByThread: Map<string, GroupRecord>; ownThreads: string[]; };
  SESSION_READ_MAX_CHARS: 8000;
  skillsHost: ReturnType<typeof createSkillsLibraryHost>;
  listBotSkills: (bot: BotRecord, threadId?: string, includeVm?: boolean) => import("../skills.ts").SkillListing[];
  stagedSkillListing: (staged: ReturnType<typeof listStagedSkillWrites>[number]) => { id: string; action: import("../skills.ts").StagedSkillAction; name: string; gist: string; source: string; sha256: string; referencesSha256?: string; warnings: string[]; skippedFiles: string[]; createdAt: string; };
  readBotSkillFile: (bot: BotRecord, name: string) => string | null;
  teammateSkills: { stage: (from: BotRecord, threadId: string, body: Record<string, unknown>, direct: DirectApply | null) => { status: number; body: Record<string, unknown>; }; resolve: (args: { botId: string; botName?: string; threadId: string; requestId: string; behavior: "allow" | "deny" | "answer"; reviewedSha256?: string; }, messageId: string, card: import("../store.ts").OptionCardData, request: SkillRequestCardData) => { claimed: true; status: number; error: string; } | { claimed: true; outcome: "allowed-once" | "rejected"; alreadySettled?: true; }; undo: (botId: string, threadId: string, message: Message, request: SkillRequestCardData) => { claimed: true; state: "undone"; } | { claimed: true; state: "invalid"; error: string; status: number; stale?: true; }; };
  appliesDirectly: (botId: string, threadId: string) => DirectApply | null;
  allBotsSkills: { stage: (from: BotRecord, threadId: string, received: Record<string, unknown>, direct: () => DirectApply | null, withImport: (body: Record<string, unknown>) => Promise<Record<string, unknown> | { importError: string; }>, active: () => boolean, actsFor?: () => string | null) => Promise<{ status: number; body: Record<string, unknown>; } | null>; fromSkillsPage: (bot: BotRecord, name: string, scope: string) => { status: number; body: Record<string, unknown>; }; resolve: (args: { botId: string; botName?: string; threadId: string; requestId: string; behavior: "allow" | "deny" | "answer"; reviewedSha256?: string; }, messageId: string, card: import("../store.ts").OptionCardData, request: SkillRequestCardData) => { claimed: true; status: number; error: string; } | { claimed: true; outcome: "allowed-once" | "rejected"; alreadySettled?: true; }; undo: (botId: string, threadId: string, message: Message, request: SkillRequestCardData) => { claimed: true; state: "undone"; } | { claimed: true; state: "invalid"; error: string; status: number; stale?: true; }; };
  skillSwitch: { stage: (from: BotRecord, threadId: string, action: import("../../shared/skill-request.ts").SkillSwitchAction, body: Record<string, unknown>, direct: DirectApply | null) => { status: number; body: Record<string, unknown>; }; resolve: (args: import("../host/skill-switch-host.ts").SkillSwitchResolveArgs, messageId: string, card: import("../store.ts").OptionCardData, request: SkillRequestCardData & { action: import("../../shared/skill-request.ts").SkillSwitchAction; }) => import("../host/skill-switch-host.ts").SkillSwitchResolution; undo: (botId: string, threadId: string, message: Message, request: SkillRequestCardData & { action: import("../../shared/skill-request.ts").SkillSwitchAction; }) => import("../host/skill-switch-host.ts").SkillSwitchUndo; switchableSkill: (bot: BotRecord, name: string) => import("../skill-switch.ts").SwitchableSkill | undefined; turn: (botId: string, name: string, on: boolean, kind: import("../skill-switch.ts").SwitchableSkill["kind"] | undefined) => import("../skills.ts").SkillListing | { removed: true; } | { error: string; }; };
  skillProposalPersistence: (botId: string, threadId: string, opensCard?: boolean) => { ok: false; status: number; error: string; } | { ok: true; status?: undefined; error?: undefined; };
  applyOwnStagedSkill: (from: BotRecord, threadId: string, staged: Exclude<ReturnType<typeof stageSkillWrite>, { error: string; }>, direct: DirectApply) => ReturnType<typeof applySkillWriteWithReceipt> & { shared?: string; shareError?: string; };
  appendSkillRequestCard: (args: { botId: string; threadId: string; applied?: boolean; previous?: SkillRequestCardData["previous"]; staged: { id: string; action: "create" | "update" | "rename"; name: string; from?: string; gist: string; source: string; files: Array<{ path: string; content: string; }>; sha256: string; referencesSha256?: string; warnings: string[]; }; } & Pick<SkillRequestCardData, "shared">) => { requestId: string; summary: string; };
  roomHandoffProblem: (node: Pick<HandoffView, "groupId" | "threadId" | "botId"> & Partial<Pick<HandoffView, "kind" | "id" | "origin">>, parent?: Pick<HandoffView, "groupId" | "threadId" | "botId">) => string | undefined;
  roomHandoffTarget: (node: import("../coordinator.ts").RoomAddress, parent?: Pick<HandoffView, "threadId">) => import("../coordinator.ts").RoomAddress;
  MAX_THREADS_OPENED_PER_TURN: 5;
  handoffOpener: (capability: Pick<InternalCapability, "botId" | "threadId" | "externalRuntime">, threadId: string) => HandoffOpener | undefined;
  coordinator: Coordinator;
  approvalModeForTurn: (bot: BotRecord, peerInitiated?: boolean, threadId?: string) => ApprovalMode;
  roomJobs: { roomLineOf: (record: GroupRecord) => import("../../shared/wire.ts").RoomQueueEntry[]; advanceRound: (operation: { line?: RoomRoundLine; }, current: string | undefined, spoken: ReadonlySet<string>) => boolean; useLanes: (room: GroupRecord, roomThreadId: string, jobs: number, mode: string) => boolean; laneBulletin: (n: Pick<HandoffView, "botId" | "threadId" | "groupId">) => string; openLane: (room: GroupRecord, roomThreadId: string, botId: string, sender: { id: string; name: string; }, brief: string) => { threadId: string; title: string; created: boolean; }; describeRoomJobs: (room: GroupRecord, roomThreadId: string, receipts: PeerDeliveryReceipt[], options: { senderId: string; returns: string; lanes: boolean; awaited: boolean; }) => string; };
  openerFrom: (fromThreadId: string) => string | undefined;
  handsOnLending: (capability: unknown) => boolean;
  teammatePrompts: { outstanding: (threadId: string) => string; unattendedWork: (botId: string, threadId: string) => boolean; personBehind: (botId: string, threadId: string) => boolean; actsForPerson: (bot: BotRecord, threadId: string) => boolean; questions: (bot: BotRecord, threadId: string) => string; };
  threadReadableFrom: (threadId: string) => (other: string) => boolean;
  asksActingPerson: (chiefThreadId: string, generation?: string) => ((threadId: string, botId: string) => boolean);
  questionRouting: { notAsked: (input: { botId: string; threadId: string; level: ApprovalMode; question: string; }) => string | undefined; relay: (input: { sender: BotRecord; senderThreadId: string; senderNode?: HandoffView; target: BotRecord; message: string; answers?: string; threadId?: string; selected?: boolean; sentThisTurn?: ReadonlySet<string>; lends?: boolean; }) => Promise<PeerDeliveryReceipt | undefined>; answerForPerson: (input: { sender: BotRecord; senderThreadId: string; target: BotRecord; threadId: string; message: string; lends?: boolean; }) => Promise<PeerDeliveryReceipt | undefined>; waitingForPerson: (chief: BotRecord, teammates: readonly BotRecord[], readable?: (threadId: string, botId: string) => boolean) => Array<{ bot: string; threadId: string; thread: string; question: string; since: number; }>; };
  threadStarters: ThreadStarters;
  threadBusy: (botId: string, threadId: string) => boolean;
  botAtThreadCapacity: (botId: string, personThreadId?: string, startedByABot?: boolean) => boolean;
  activeGroupTurnForBot: (botId: string, threadId?: string) => { group: GroupRecord; threadId: string; } | null;
  delegatedLevel: { apply: (from: BotRecord, fromThreadId: string, fromNodeId: string | undefined, target: BotRecord, threadId: string, opened?: boolean) => void; roomTurn: (bot: BotRecord, threadId: string, source: import("../host/delegated-level.ts").Hop | undefined) => ApprovalMode; levelOf: (target: import("../coordinator.ts").RoomAddress, source: import("../host/delegated-level.ts").Hop | undefined) => { level: ApprovalMode; chief?: ApprovalMode; driverKind?: string; }; };
  handedInUnproven: (threadId: string) => void;
  titleHandedThread: (botId: string, threadId: string, brief: string, prefix: string) => void;
  handedLines: HandedLineDeps | undefined;
  handoffStatus: { track(assignmentId: string, threadId: string, messageId: string): void; changed(): void; refresh: () => void; forWork(threadId: string): { handoff: import("../../shared/handoff-status.ts").HandoffStatusLine; } | Record<string, never>; tracking(): string[]; };
  directChatOf: (botId: string, threadId: string) => boolean;
  refusedHandoffs: { settled(threadId: string, from: import("../peer-roster.ts").RosterMember, named: readonly string[], status: number, run: { id: string; routineId: string; botId: string; } | undefined): void; take(threadId: string): string | null; };
  automationReports: { flush: () => void; postedElsewhere(run: RoutineRun | null): void; keepReply(run: RoutineRun | null): void; runSettled(run: RoutineRun, turnId?: string): void; runFailed(run: RoutineRun, detail: string): void; speaksFor(run: RoutineRun): boolean; reportsElsewhere(threadId: string): boolean; answeredIn(threadId: string, requestId: string): string; };
  retryThread: (input: { chief: BotRecord; bot: BotRecord; threadId: string; unattended: boolean; note?: string; automatic?: true; coordinateBots?: (call: CoordinateBotsCall) => Promise<{ status: number; body: Record<string, unknown>; }>; }) => Promise<"request" | "turn" | "queued">;
  isUnattended: (botId?: string | null, threadId?: string) => boolean;
  MAX_ROOM_POSTS_PER_TURN: 3;
  ROOM_POST_MAX_CHARS: 4000;
  lastHumanRoomMessageAt: (group: GroupRecord) => number | undefined;
  roomPostBudgets: Map<string, RoomPostBudget>;
  turnAttachmentKey: (threadId: string, turnId?: string) => string;
  turnAttachmentsByTurn: Map<string, ({ kind: "image"; path: string; mime: string; name?: string; source?: string; fromTool?: true; } | { kind: "file"; path: string; mime: string; name: string; source?: string; } | { kind: "audio"; path: string; mime: string; durationMs?: number; text?: string; })[]>;
  checkedModelSelection: (raw: unknown, current?: { selection: ModelSelection; busy: boolean; }, requireAvailableModel?: boolean, namedByBot?: boolean) => { ok: true; selection: ModelSelection; } | ({ ok: false; status: number; } & ServerErrorBody);
  startOrQueueOpenedThread: (botId: string, threadId: string, text: string, unattended: boolean, origin: WorkOrigin) => Promise<{ state: "running"; } | { state: "queued"; position: number; } | { state: "failed"; error: string; }>;
  cloudPlanTier: { starter: () => boolean; tier: () => string | undefined; set: (_tier: string) => void; };
  MAX_CREATED_BOTS_PER_TURN: 4;
  MAX_WORKSPACE_BOTS: 100;
  MAX_CREATED_BOT_INSTRUCTIONS: 4000;
  validateModelProposal: (selection: ModelSelection, current?: BotRecord) => string | null;
  defaultSelection: (saved?: ModelSelection | null, instances?: readonly SelectableInstance[]) => Promise<ModelSelection>;
  hostedModels: ReturnType<typeof hostedModelPolicy>;
  starterCaps: import("../host/starter-caps.ts").StarterCaps;
  botNameClash: { warning: (name: string) => string | null; stop: () => void; };
  lacksCloudComputer: (bot: BotRecord | null | undefined) => boolean;
  createChannel: (value: unknown) => GroupRecord;
  phoneSecretSubmissions: PhoneSecretSubmissionRegistry;
  updateChannel: (groupId: string, value: unknown) => GroupRecord;
  mcpServerDeps: (sender: BotRecord, threadId: string, generation?: string) => import("../routes/internal-mcp-service.ts").InternalMcpServiceDeps;
  appSettings: { handle(body: Record<string, unknown>, turn: import("../app-settings/host.ts").Turn): Promise<{ status: number; body: Record<string, unknown>; }>; undo(args: { threadId: string; requestId: string; }): Promise<import("../app-settings/host.ts").UndoResult>; };
  secretCards: ReturnType<typeof createSecretCards>;
  handoffRequests: { request: (from: BotRecord, threadId: string, ask: import("../host/handoff-requests.ts").SignInAsk) => Promise<import("../host/handoff-requests.ts").SignInAsked>; boot: () => void; settled(messageId: string): void; pending: () => number; };
  fillLoginForTurn: (bot: BotRecord, capability: { botId: string; threadId: string; generation: string; }, rawUsername: unknown, rawSubmit: unknown, rawEmail?: unknown) => Promise<{ ok: boolean; text: string; }>;
  roomTurnLevels: { dispatched(threadId: string, botId: string, level: ApprovalMode): () => void; forRequest(threadId: string, botId: string, own: () => ApprovalMode): ApprovalMode; };
  sourceApprovalMode: (botId: string, threadId: string) => ApprovalMode;
  outboundHold: import("../outbound-hold.ts").OutboundHold;
  draftGuard: import("../email-draft-card.ts").DraftGuard;
  connectionHealth: { toolStep(step: { threadId: string; generation?: string; tool: string; ok?: boolean; output?: string; }): Promise<void>; appCall(call: { person?: string; slugs: readonly string[]; status: number; bytes: Uint8Array; contentType: string; }): void; refreshed(person: string | null, name: string, outcome: import("../mcp-oauth.ts").McpRefreshOutcome): void; tested(name: string, result: import("../mcp-probe.ts").McpProbeResult): Promise<void>; added(kind: "app" | "mcp", id: string, email: string | null): void; removed(kind: "app" | "mcp", id: string): void; connectedAgain(ref: import("../connection-health.ts").ConnectionRef): void; forgetPerson(person: string): void; adminRead(summary: import("../cloud-team-admin.ts").TeamAdminSummary): Promise<import("../cloud-team-admin.ts").TeamAdminSummary>; start(): void; stop(): void; checkNow: () => Promise<string | null>; };
  connectorCardRequests: { request: (capability: { threadId: string; generation: string; connectorsFor?: string; }, input: { botId?: unknown; threadId?: unknown; resumeKey?: unknown; items?: unknown; slugs?: unknown; }, requireActive: () => void) => Promise<import("../host/connector-cards.ts").ConnectorCardAnswer>; };
  mainThreadTasks: (botId: string) => import("../store.ts").TaskRecord[];
  checkBacks: ReturnType<typeof createCheckBacks>;
  routines: () => RoutineManager | null;
}

export function createInternalRoutes(deps: InternalRouteDeps): RouteHandler {
  const { mainThreadTasks, checkBacks, authorizedInternalCapability, lateToolResults, store, EXTERNAL_RUNTIME_GENERATION, externalRuntimeMayCall, proactive } = deps;
  const { botApiThread, cloudGuestDriven, linkLimits, usageTrace, internalCapabilityIsActive, messageFileRootsForThread } = deps;
  const { attachmentVmForTurn, saveTurnFile, turnOrigin, roomRun, guestDrivenTurns, lentMcp } = deps;
  const { internalToolRoutes, waitRoutes, waitTurnChecks, teamMessages, computerAsks, meetingsHost } = deps;
  const { imageTools, videoTools, speechTools, botForThread, share, teamConnections } = deps;
  const { CLOUD_TEAM, teamHost, actingPeople, directRequestOwners, connectorThread, turnCallSignals } = deps;
  const { publishedPages, computerSelectionTurns, CLOUD_HOME, cloudHomePlaceRefusal, selectableComputers, computerPreviewSurface } = deps;
  const { cfg, autoVmClaims, selectTurnPlace, ingestEngineHook, toolResults, chatApps } = deps;
  const { handoffs, CLOUD_PERSONAL, cloudHomeOwnTurnRefusal, cloudLendingTurn, outsideWrites, roomFeedsBot } = deps;
  const { lendingMemory, aboutMeFacts, personPreference, threadScoped, threadSaveLines, browserIntegration } = deps;
  const { browserSeats, claimTurnResource, uploadPaths, attachmentNameInThread, browserRuntime, currentBrowserSession } = deps;
  const { liveTurnByThread, savedSteps, appSuggestions, managedPolicy, dataSheets, dataExportRoots } = deps;
  const { emailHost, turnFile, botLending, sharedComputerPrincipal, sharedComputers, CLOUD_HOME_LENDER } = deps;
  const { cloudLendingRefusalNotice, ownHome, cloudLendingRefusalForBot, turnPlaces, thisComputerSwitchFor, personalReach } = deps;
  const { botLink, linkedRoster, remoteHandoff, placesElsewhere, cloudLendingView, cloudOwnerOnlyThread } = deps;
  const { queuedStatus, MAX_ATTACHED_FILES_PER_TURN, mediaCards, handoffFiles, localVmThreadTargets, computerCallGate } = deps;
  const { sharedVm, localVmIdleFor, roomPostEligibility, outsideDrivenThread, appTriggers, skillBurgerRuns } = deps;
  const { proposalPersistence, webhookRequests, webhooks, webhookIngressStatus, outsideWorkStaysHere, outsideLineage } = deps;
  const { cloudRoutineIsOwners, activeRoutineRunForThread, cloudRoutineRunIsOwners, cloudRoutineAuthors, CLOUD_OWNER_KEY, routineRequests } = deps;
  const { cloudOwnerApplied, CLOUD_OUTSIDE_KEY, CLOUD_NOBODY_KEY, profileRequests, modelRequests, routineTimeZone } = deps;
  const { threadPersonKey, checkBackOwnerLine, teamBoard, burst, ownThreads, teamSetupRequests } = deps;
  const { threadLanguage, recallThreads, SESSION_READ_MAX_CHARS, skillsHost, listBotSkills, stagedSkillListing } = deps;
  const { readBotSkillFile, teammateSkills, appliesDirectly, allBotsSkills, skillSwitch, skillProposalPersistence } = deps;
  const { applyOwnStagedSkill, appendSkillRequestCard, roomHandoffProblem, roomHandoffTarget, MAX_THREADS_OPENED_PER_TURN, handoffOpener } = deps;
  const { coordinator, approvalModeForTurn, roomJobs, openerFrom, handsOnLending, teammatePrompts } = deps;
  const { threadReadableFrom, asksActingPerson, questionRouting, threadStarters, threadBusy, botAtThreadCapacity } = deps;
  const { activeGroupTurnForBot, delegatedLevel, handedInUnproven, titleHandedThread, handedLines, handoffStatus } = deps;
  const { directChatOf, refusedHandoffs, automationReports, retryThread, isUnattended, MAX_ROOM_POSTS_PER_TURN } = deps;
  const { ROOM_POST_MAX_CHARS, lastHumanRoomMessageAt, roomPostBudgets, turnAttachmentKey, turnAttachmentsByTurn, checkedModelSelection } = deps;
  const { startOrQueueOpenedThread, cloudPlanTier, MAX_CREATED_BOTS_PER_TURN, MAX_WORKSPACE_BOTS, MAX_CREATED_BOT_INSTRUCTIONS, validateModelProposal } = deps;
  const { defaultSelection, hostedModels, starterCaps, botNameClash, lacksCloudComputer, createChannel } = deps;
  const { phoneSecretSubmissions, updateChannel, mcpServerDeps, appSettings, secretCards, handoffRequests } = deps;
  const { fillLoginForTurn, roomTurnLevels, sourceApprovalMode, outboundHold, draftGuard, connectionHealth } = deps;
  const { connectorCardRequests } = deps;
  return async ({ req, res, url, path, method, auth }) => {
    if (!path.startsWith("/api/internal/")) return PASS;
    const routines = deps.routines();
      const internalCapability: InternalCapability | null = authorizedInternalCapability(req.headers.authorization) ?? lateToolResults.endedTurnCapability(req.headers.authorization);
      if (!internalCapability) {
        return json(res, 401, { error: "unauthorized" });
      }
      const internalSender = store.bot(internalCapability.botId);
      if (!internalSender) {
        return json(res, 401, { error: "unauthorized" });
      }
      if (internalCapability.generation === EXTERNAL_RUNTIME_GENERATION && !externalRuntimeMayCall(method, path)) {
        return json(res, 403, { error: "an external runtime can only list its peers, hand them work with coordinate_bots and read assignment_status" });
      }
      if (proactive.fence.refusesRoute(internalSender, internalCapability.threadId, method, path)) return json(res, 403, { error: READ_AND_DRAFT_REFUSAL }); if (botApiThread(internalCapability.threadId) && botApiRouteRefused(method, path)) return json(res, 403, { error: BOT_API_REFUSAL });
      if (cloudGuestDriven(internalCapability.threadId) && outsideRouteRefused(method, path)) return json(res, 403, { error: OUTSIDE_REFUSAL }); if (linkLimits.held(internalCapability.threadId) && linkRouteRefused(method, path)) return json(res, 403, { error: LINK_ROUTE_REFUSAL });
      const requiredCapabilityKind = path === "/api/internal/hook"
        ? "hooks"
        : path === "/api/internal/browser/mcp"
        ? "browser"
        : path === DATA_INTERNAL_MCP_PATH
        ? "data"
        : path === EMAIL_INTERNAL_MCP_PATH ? "email"
        : isLentMcpPath(path) ? "lent"
        : path.startsWith("/api/internal/connectors/")
        ? "connectors"
        : path === "/api/internal/computer-control" || path === "/api/internal/computer/mcp" || path === COMPUTER_JOURNAL_PATH
          ? "computer"
          : "agents";
      if (internalCapability.kind !== requiredCapabilityKind) {
        return json(res, 403, { error: "this internal capability cannot access that service" });
      }
      if (requiredCapabilityKind !== "agents" && requiredCapabilityKind !== "hooks") usageTrace.timeServed(req, res, internalCapability.threadId);
      // The opaque bearer is the authority: refuse disagreeing sender ids, so a Full bot cannot reuse its token to impersonate a peer.
      for (const key of ["self", "fromBotId", "botId"] as const) {
        const claimed = url.searchParams.get(key);
        if (claimed !== null && claimed !== internalSender.id) {
          return json(res, 403, { error: "the internal capability belongs to a different bot" });
        }
      }
      const claimedThread = url.searchParams.get("fromThreadId");
      if (claimedThread !== null && claimedThread !== internalCapability.threadId) {
        return json(res, 403, { error: "the internal capability belongs to a different conversation" });
      }
      const readInternalBody = async () => {
        const body = await readBody(req);
        // Authorization at header time is not a lease: if the owning turn settled meanwhile, die before any side effect.
        if (!internalCapabilityIsActive(internalCapability)) {
          throw Object.assign(new Error(TURN_ENDED_REFUSAL), { status: 401 });
        }
        const refused = internalBodyRefusal(body, internalSender.id, internalCapability.threadId);
        if (refused) throw Object.assign(new Error(refused.error), { status: refused.status });
        return body;
      };
      const requireActiveInternalCapability = () => {
        if (!internalCapabilityIsActive(internalCapability)) {
          throw Object.assign(new Error(TURN_ENDED_REFUSAL), { status: 401 });
        }
      };
      const botFolders = async () => ({ roots: messageFileRootsForThread(internalSender.id, internalCapability.threadId).filter((root) => root !== ATTACHMENTS_DIR), vmWorkspace: (await attachmentVmForTurn(internalCapability))?.workspaceDir ?? null }); const mediaToolTurn = { method, path, res, json, readBody: readInternalBody, folders: botFolders, threadId: internalCapability.threadId, requireActive: requireActiveInternalCapability, speaker: store.groupByThread(internalCapability.threadId) ? { botId: internalSender.id, name: internalSender.name, color: internalSender.color } : undefined, show: async (saved: string) => { const { attachment } = await saveTurnFile(internalCapability, internalSender.id, await attachmentVmForTurn(internalCapability), saved, undefined, false); return attachment.kind === "file" ? attachment : null; }, personTurn: turnOrigin(internalCapability).kind === "user" || (Boolean(roomRun(internalCapability.generation)?.requestMessageId) && guestDrivenTurns.get(internalCapability.threadId) !== internalCapability.generation) };
      if (await lentMcp.route({ method, path, req, res, json, turn: internalCapability, readBody: readInternalBody }) !== PASS || await internalToolRoutes({ method, path, url, res, json, botId: internalSender.id, threadId: internalCapability.threadId, readBody: readInternalBody, folders: botFolders, requireActive: requireActiveInternalCapability }) !== PASS || await waitRoutes({ method, path, res, json, botId: internalSender.id, threadId: internalCapability.threadId, readBody: readInternalBody, ...waitTurnChecks(internalCapability, internalSender) }) !== PASS || await teamMessages.internal({ method, path, res, json, botId: internalSender.id, threadId: internalCapability.threadId, readBody: readInternalBody }) !== PASS || (computerAsks && await computerAsks.internal({ method, path, res, json, turn: internalCapability, readBody: readInternalBody }) !== PASS)  || await meetingsHost.internal({ method, path, res, json, readBody: readInternalBody, bot: internalSender, threadId: internalCapability.threadId, active: () => internalCapabilityIsActive(internalCapability) }) !== PASS || await imageTools.internal(mediaToolTurn) !== PASS || await videoTools.internal(mediaToolTurn) !== PASS || await speechTools.internal({ ...mediaToolTurn, bot: () => botForThread(internalSender.id, internalCapability.threadId) ?? internalSender }) !== PASS || await share.tool({ method, path, res, json, readBody: readInternalBody, bot: internalSender, threadId: internalCapability.threadId, roots: messageFileRootsForThread(internalSender.id, internalCapability.threadId).filter((root) => root !== ATTACHMENTS_DIR), actsForAdmin: teamConnections.actsForAdmin(internalCapability.threadId, internalCapability.generation), githubPerson: teamConnections.turnPerson(internalCapability.threadId, internalCapability.generation), actingName: CLOUD_TEAM ? teamHost.personName(actingPeople.requester(internalCapability.threadId, internalCapability.generation)) : undefined, personMessage: turnOrigin(internalCapability).kind === "user" ? store.messagesFor(internalCapability.threadId).find((line) => line.role === "user" && line.id === (directRequestOwners.get(internalCapability.threadId)?.messageId ?? roomRun(internalCapability.generation)?.requestMessageId))?.text ?? null : null, post: (text, template) => { const source = connectorThread(internalSender.id, internalCapability.threadId); return source ? store.appendMessage(internalCapability.threadId, { role: "bot", kind: "text", text, template, ...(source.group ? { from: { botId: internalSender.id, name: internalSender.name, color: internalSender.color } } : {}) }).id : null; } }) !== PASS) return; const callSignal = turnCallSignals.signal(internalCapability, res); if (await publishedPages.internal({ method, path, res, json, botId: internalSender.id, threadId: internalCapability.threadId, readBody: readInternalBody, requireActive: requireActiveInternalCapability, signal: callSignal, folders: botFolders, post: (text, publishedPage, bundle) => { const source = connectorThread(internalSender.id, internalCapability.threadId); return !source ? null : (bundle && publishedPages.show({ threadId: internalCapability.threadId, card: publishedPage, bundle, bot: internalSender })) || store.appendMessage(internalCapability.threadId, { role: "bot", kind: "text", text, publishedPage, ...(source.group ? { from: { botId: internalSender.id, name: internalSender.name, color: internalSender.color } } : {}) }).id; } }) !== PASS) return;
      const delegatedThisTurn = (taskId: string) => {
        (internalCapability.delegatedThisTurn ??= new Set()).add(taskId);
      };
      const memorySource = (): string => memorySourceLabel({
        room: store.groupByThread(internalCapability.threadId),
        task: store.taskByThread(internalSender.id, internalCapability.threadId),
        threadId: internalCapability.threadId,
      });
      if (path === "/api/internal/computer/select" && (method === "GET" || method === "POST")) {
        const source = computerSelectionTurns.get(internalCapability.threadId);
        const bot = store.projectBotForTask(internalSender.id, internalCapability.threadId);
        const canSelect = Boolean(source && source.generation === internalCapability.generation && bot && bot.computer !== "off");
        if (!bot) return json(res, 403, { error: "Computer selection belongs to a direct bot conversation." });
        const asked = method === "POST" ? (await readInternalBody()).surface : undefined, browserOnly = canSelect && Boolean(source?.handoff);
        if (browserOnly && method === "POST" && !handoffSurface(asked)) return json(res, 403, { error: HANDOFF_BROWSER_ONLY }); const requested = browserOnly && method === "POST" ? handoffSurface(asked) : asked;
        const request = directRequestOwners.get(internalCapability.threadId);
        const refusal = canSelect ? undefined : bot.computer === "off" ? COMPUTER_OFF_REFUSAL : computerPickRefusal(request?.generation === internalCapability.generation ? request.kind : undefined);
        if (method === "POST" && refusal) return json(res, 403, { error: refusal });
        if (method === "POST" && requested !== "auto" && !parseSurface(requested)) {
          return json(res, 400, { error: "surface must be auto, cloud, vm, local, or browser" });
        }
        const unoffered = CLOUD_HOME && method === "POST" && requested !== "auto" ? cloudHomePlaceRefusal(parseSurface(requested)!) : undefined;
        const options = (await selectableComputers(bot)).filter(option => !browserOnly || option.surface === "browser"), chosen = browserOnly ? undefined : chosenPlace(store.taskByThread(bot.id, internalCapability.threadId), bot.computer);
        const current = source ? source.mounted ?? "off" : await computerPreviewSurface(bot, bot.threadId);
        requireActiveInternalCapability();
        if (method === "GET") return json(res, 200, { current, canSelect, browserProfile: { id: bot.browserProfile ?? "", name: browserProfileLabel(bot.browserProfile, cfg.browserProfiles ?? []), changedBy: "the person, in this bot's Browser tab; a Chief of Staff can set it for an idle teammate with propose_profile" }, ...(refusal ? { why: refusal } : browserOnly ? { why: HANDOFF_BROWSER_ONLY } : {}), ...(chosen ? { chosen, chosenNote: `The person chose ${surfaceLabel(chosen)} for this conversation, and auto keeps it while it is available. Select another place only when they ask for one or it is unavailable.` } : {}), options });
        if (computerSelectionTurns.get(internalCapability.threadId) !== source) return json(res, 409, { error: "The user request ended before its computer was selected." });
        if (unoffered) return json(res, 409, { error: unoffered, options });
        const claim = autoVmClaims.get(internalCapability.threadId);
        const startsOnFirstCall = claim?.owner.generation === internalCapability.generation && claim.startsComputer === true && !claim.failed;
        const picked = pickComputer(options, requested, current, startsOnFirstCall, chosen);
        const option = picked.option;
        if (!option?.available) return json(res, 409, { error: option?.reason ?? "No configured computer or browser is available. Open the Screen panel to set one up.", options });
        if (!source!.selected && picked.current) {
          return json(res, 200, { status: "ready", surface: current, message: option.ready
            ? "This computer is already selected. Use its mounted tools."
            : "This computer is already selected. It starts on its first call; use its mounted tools." });
        }
        if (!selectTurnPlace(internalCapability, option.surface, option.canCreate && !option.ready && !option.canStart)) return json(res, 409, { error: "A computer switch is already pending. End this turn to continue there." });
        return json(res, 200, { status: "pending", surface: option.surface,
          message: `End this turn now without using the previous computer tools. Workbench will continue the original request on ${option.label} with a fresh tool connection.` });
      }
      if (method === "POST" && path === "/api/internal/hook") {
        const body = await readBody(req), turnEnded = !internalCapabilityIsActive(internalCapability); if (turnEnded && !lateToolResults.holder(req.headers.authorization)) return json(res, 401, { error: TURN_ENDED_REFUSAL });
        const refused = internalBodyRefusal(body, internalSender.id, internalCapability.threadId); if (refused) return json(res, refused.status, { error: refused.error });
        return json(res, 200, ingestEngineHook(internalCapability, body, req.headers.authorization, turnEnded));
      }
      if (method === "POST" && path === "/api/internal/tool-result") {
        const body = await readInternalBody();
        if (!body || typeof body.text !== "string" || !body.text || body.text.length > TOOL_RESULT_MAX_CHARS ||
          (body.truncated !== undefined && typeof body.truncated !== "boolean")) {
          return json(res, 400, { error: "Expected bounded text and an optional truncated boolean." });
        }
        return json(res, 201, toolResults.save(internalCapability, body.text, body.truncated));
      }
      if (method === "GET" && path === "/api/internal/tool-result") {
        const id = url.searchParams.get("id") ?? "";
        const offset = Number(url.searchParams.get("offset") ?? "0");
        if (!/^r-[0-9a-f-]{36}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0) {
          return json(res, 400, { error: "Expected a saved result id and a non-negative integer offset." });
        }
        const result = toolResults.read(internalCapability, id, offset);
        return result ? json(res, 200, result) : json(res, 404, { error: "Saved result unavailable in this bot's conversation, expired, or offset out of range. Do not repeat an action to retrieve its output." });
      }
      if (method === "POST" && path === "/api/internal/options-card") {
        if (!connectorThread(internalSender.id, internalCapability.threadId)) {
          return json(res, 403, { error: "source conversation does not belong to sender" });
        }
        const body = await readInternalBody();
        requireActiveInternalCapability();
        const result = await createAgentCard({
          store,
          bot: internalSender, apps: chatApps, folders: async () => ({ roots: messageFileRootsForThread(internalSender.id, internalCapability.threadId).filter((root) => root !== ATTACHMENTS_DIR), vmWorkspace: (await attachmentVmForTurn(internalCapability))?.workspaceDir ?? null }),
          threadId: internalCapability.threadId,
          input: (body?.tool === "show_html" || body?.tool === "update_html") && cloudGuestDriven(internalCapability.threadId) ? { ...body, frameless: false } : body, authored: (id) => handoffs.authored(internalCapability.threadId, internalCapability.generation, id),
        });
        return result.ok
          ? json(res, 201, { messageId: result.messageId, ...("masked" in result && result.masked ? { masked: true } : {}), ...("leftOut" in result && result.leftOut ? { leftOut: result.leftOut } : {}) })
          : json(res, result.status, { error: result.error });
      }
      // Notes from a room fewer people can see than this bot would carry its words to everyone who can see the bot.
      if ((path === "/api/internal/memory" || path === "/api/internal/memory/log") && method === "POST") {
        // On a Cloud home only a provably-owner conversation writes memory: it loads into the owner's turns and can reach a lent Mac.
        if (CLOUD_PERSONAL && cloudHomeOwnTurnRefusal(cloudLendingTurn(internalCapability)) !== null) {
          return json(res, 403, { error: "Notes can only be saved from a conversation that only the owner of this Cloud has written in." });
        }
        if (internalSender.memoryEnabled === false) {
          return json(res, 403, { error: "Memory is disabled for this bot." });
        }
        if (cloudGuestDriven(internalCapability.threadId)) {
          const proposed = path.endsWith("/log") ? { status: 403, body: { error: OUTSIDE_STAYS_HERE } } : outsideWrites.submitMemory(internalSender, internalCapability.threadId, await readInternalBody());
          return json(res, proposed.status, proposed.body);
        }
        const room = store.groupByThread(internalCapability.threadId);
        if (room && !roomFeedsBot(room, internalSender)) {
          return json(res, 403, { error: "This room is visible to fewer people than you are, so notes from it can't go into your memory. Keep them in the room." });
        }
      }
      const ownersWrite = async <T,>(write: () => T): Promise<T> => lendingMemory ? lendingMemory.trustedWriteLater(internalSender.id, write) : write();
      if (method === "POST" && path === "/api/internal/memory") {
        const body = await readInternalBody();
        const ownersAsk = CLOUD_TEAM || (!store.groupByThread(internalCapability.threadId) && ownersOwnAsk(store.activePath(internalCapability.threadId)));
        const result = await ownersWrite(() => scopedMemoryUpdate(teamHost.layer(internalSender.id, internalCapability.threadId), body, { source: memorySource(), aboutMe: ownersAsk ? aboutMeFacts : null,
          prefer: body?.action === "prefer" ? personPreference.target(internalCapability, internalSender) : null }, threadScoped(internalSender.id, internalCapability.threadId) ? { botId: internalSender.id, threadId: internalCapability.threadId } : null)); if (result.ok && "scope" in result) threadSaveLines.saved(internalCapability.threadId);
        return json(res, result.ok ? 200 : result.code === "conflict" ? 409 : 400, result);
      }
      if (method === "POST" && path === "/api/internal/memory/log") {
        const body = await readInternalBody();
        const result = await ownersWrite(() => appendMemoryLog(teamHost.layer(internalSender.id, internalCapability.threadId), body.text, { source: memorySource() }));
        return json(res, result.ok ? 200 : 400, result);
      }
      if (method === "POST" && path === "/api/internal/browser/mcp") {
        const body = await readInternalBody();
        const bot = store.bot(internalCapability.botId);
        if (!bot || bot.browser === false || bot.computer === "off" || !builtInBrowserEnabled(cfg)) {
          return json(res, 403, { error: "browser tools are not enabled for this bot" });
        }
        let browser = await browserIntegration(bot.id, bot.browserProfile, undefined, teamHost.browserAudience(internalCapability.threadId));
        if (!browser || browser.session !== internalCapability.browserSession) {
          return json(res, 409, { error: "this browser profile changed; start a new turn" });
        }
        if (body?.method !== "tools/list" && body?.method !== "tools/call") {
          return json(res, 400, { error: "unsupported browser method" });
        }
        if (body.method === "tools/call") {
          const abort = new AbortController(); res.once("close", () => { if (!res.writableEnded) abort.abort(); });
          const refused = await browserSeats.take(internalCapability, browser.session, abort.signal); requireActiveInternalCapability();
          if (refused) return json(res, 200, { result: { isError: true, content: [{ type: "text", text: refused }] } }); if (!claimTurnResource(internalCapability, `browser:${browser.session}`)) throw Object.assign(new Error("another thread is using this browser — pause browser work until that thread finishes"), { status: 409 }); browser = (await browserIntegration(bot.id, bot.browserProfile, undefined, teamHost.browserAudience(internalCapability.threadId), { opening: String(body?.params?.name ?? "") || null, params: body?.params })) ?? browser; // Only now, past the seat and the claim, may it open the Cloud's browser sandbox: a refused call never spends a start.
        }
        let params = body.params;
        if (body.method === "tools/call" && params?.name === BROWSER_UPLOAD_TOOL) {
          const upload = uploadableFiles(params.arguments?.files, messageFileRootsForThread(bot.id, internalCapability.threadId));
          if ("error" in upload) return json(res, 200, { result: { isError: true, content: [{ type: "text", text: upload.error }] } });
          try {
            params = { ...params, arguments: { ...params.arguments, files: await uploadPaths(upload.files.map((file, i) => ({ file, name: attachmentNameInThread(internalCapability.threadId, params.arguments.files[i]) })), browser.session, browser.spec) } };
          } catch (error) { requireActiveInternalCapability(); if (!(error instanceof BrowserUploadRefusal)) throw error; return json(res, 200, { result: { isError: true, content: [{ type: "text", text: error.message }] } }); }
        }
        const result = await browserRuntime.agentRpc(browser.session, browser.spec, body.method, params, () => {
          requireActiveInternalCapability();
          const current = store.bot(bot.id);
          if (!current || current.browser === false || current.computer === "off" || !builtInBrowserEnabled(cfg) ||
              currentBrowserSession(current.id, current.browserProfile, teamHost.browserAudience(internalCapability.threadId)) !== browser.session) {
            throw Object.assign(new Error("Browser access changed while connecting."), { status: 409 });
          }
          if (body.method === "tools/call" && !claimTurnResource(internalCapability, `browser:${browser.session}`)) {
            throw Object.assign(new Error("another thread is using this browser — pause browser work until that thread finishes"), { status: 409 });
          }
        }, stepContext(bot, internalCapability, () => liveTurnByThread.get(internalCapability.threadId) ?? null));
        requireActiveInternalCapability(); if (body.method === "tools/call") browserSeats.used(internalCapability, browser.session);
        return json(res, 200, { result });
      }
      // The turn's capability names its cloud computer; its provider credential stays here.
      if (await dispatchRoutes([savedSteps.journalRoutes({ capability: internalCapability, readBody: readInternalBody }), createAppFindRoute({ host: appSuggestions, botId: internalSender.id, readBody: readInternalBody, bot: (botId) => { const bot = connectorThread(botId, internalCapability.threadId)?.bot; return bot && bot.composio !== false && composio.configured(cfg) ? bot : null; }, refusal: (slug) => managedConnectorUnavailableReason(composio.connectionMode(cfg), slug) ?? managedPolicy.appRefusal(slug) ?? teamConnections.connectRefusal(internalCapability, [slug]) })], { req, res, url, path, method, auth, json, readBody })) return; 
      // DuckDB runs here on the bot's own database; the agent process holds only the turn's capability.
      if (method === "POST" && path === DATA_INTERNAL_MCP_PATH) {
        const body = await readInternalBody();
        const unavailable = dataEngine.unavailable();
        if (unavailable !== null) return json(res, 503, { error: `Data tools are unavailable: ${unavailable}` });
        const abort = new AbortController();
        res.once("close", () => { if (!res.writableEnded) abort.abort(); });
        let database;
        try {
          database = await dataEngine.forBot(internalSender.id);
        } catch (error) {
          if (error instanceof DataFailure) return json(res, 503, { error: error.message });
          throw error;
        }
        requireActiveInternalCapability();
        return json(res, 200, { result: await dataRpc(body, {
          database, sheet: dataSheets.for(internalSender.id), cwd: messageFileRootsForThread(internalSender.id, internalCapability.threadId)[0],
          compileChart, validateVegaLite, renderer: chartRenderer,
          exportRoots: () => dataExportRoots(internalSender),
          signal: abort.signal, assertActive: requireActiveInternalCapability,
          onShow: (card) => {
            store.appendMessage(internalCapability.threadId, {
              role: "bot", kind: "activity", tool: { name: "data_show", ok: true },
              dataResult: { botId: internalSender.id, cardId: card.id, title: card.title, kind: card.kind, sql: card.sql },
              ...(store.groupByThread(internalCapability.threadId)
                ? { from: { botId: internalSender.id, name: internalSender.name, color: internalSender.color } } : {}),
            });
          },
        }) });
      }
      // The mail passwords stay here; the agent process holds only the turn's capability, and every call gets the live bot's verdict.
      if (method === "POST" && path === EMAIL_INTERNAL_MCP_PATH) { return json(res, 200, { result: await emailHost.handle(await readInternalBody(), internalCapability, requireActiveInternalCapability, linkLimits.held(internalCapability.threadId) ? LINK_APP_WRITE_REFUSAL : undefined, async (path) => readBotFile(turnFile(internalCapability, internalSender.id, await attachmentVmForTurn(internalCapability), path))) }); }
      // Off: a 404 like a route that never existed. On: a turn sees only the computers of the person it provably acts for.
      if (method === "GET" && path === "/api/internal/shared-computers" && botLending()) {
        await lendingMemory?.prime(internalCapability.botId); const principal = sharedComputerPrincipal(internalCapability); await sharedComputers.settledAfterWake(principal, () => internalCapabilityIsActive(internalCapability)); await lendingMemory?.prime(internalCapability.botId);
        // `say` too: the bot says why instead of asking the person to open Workbench, which can't help while the computer is lent already.
        const why = CLOUD_HOME && !principal && (CLOUD_TEAM || sharedComputers.status(CLOUD_HOME_LENDER).length > 0) ? cloudLendingRefusalNotice(internalCapability) : null, ownRefusal = !CLOUD_HOME && !principal && ownHome.ownServer() ? ownServerLendingRefusal(sharedComputers.known(OWN_SERVER_LENDER).filter((computer) => computer.lent)) : null;
        return json(res, 200, { computers: sharedComputers.list(principal), ...sharedComputers.away(principal), ...sharedComputers.screenNotLent(principal), ...(why ? { unavailable: cloudLendingRefusalForBot(internalCapability, false), say: why } : ownRefusal ?? {}), ...(!CLOUD_HOME && turnPlaces.get(internalCapability.threadId)?.place !== "local" ? { thisComputer: `This computer itself is never in this list and needs no sharing. ${thisComputerSwitchFor(internalCapability, internalSender)}` } : {}) });
      }
      if (method === "POST" && path === "/api/internal/shared-computers" && botLending()) {
        const parsed = sharedComputerOperation.safeParse(await readInternalBody());
        if (!botLending()) return json(res, 404, { error: "unknown internal endpoint" });
        if (!parsed.success) return json(res, 400, { error: "Invalid shared computer operation" });
        // The bot's own "no computer" setting holds on a lent screen too.
        if (["computer_tools", "computer_call"].includes(parsed.data.action) && store.bot(internalCapability.botId)?.computer === "off") {
          return json(res, 403, { error: "This bot has no computer: its Works on is Off. Change Works on in Bot's screen to use a shared computer's apps and screen." });
        }
        await lendingMemory?.prime(internalCapability.botId); const principal = sharedComputerPrincipal(internalCapability);
        const why = (CLOUD_TEAM ? managedPolicy.computerRefusal("thisComputer") : null) ?? (CLOUD_HOME && !principal ? cloudLendingRefusalForBot(internalCapability) : null);
        if (why) return json(res, 403, { error: why });
        return json(res, 200, { result: lentScreenResult(parsed.data, await sharedComputers.request(parsed.data, principal, () => botLending() && internalCapabilityIsActive(internalCapability), store.bot(internalCapability.botId))) });
      }
      if (method === "GET" && path === "/api/internal/agents") {
        const sender = internalSender;
        const bots = personalReach.peers(store.bots, sender, internalCapability.threadId)
          .map((b) => {
            const status = peerStatus(b.activity, b.busy);
            return {
              id: b.id,
              name: b.name,
              section: b.section?.trim() || "",
              model: b.modelSelection.model,
              busy: !!b.busy,
              status,
              statusText: peerStatusWords(status),
              title: b.title || undefined,
              description: b.description || undefined,
            };
          });
        return json(res, 200, { bots: [...bots, ...botLink.link.agents().filter((one) => linkedRoster.reaches(sender, one.id)), ...remoteHandoff.agents()], elsewhere: placesElsewhere.roster("tool", botLink.reaches) || undefined });
      }
      if (await dispatchRoutes([...createInternalThreadRoutes({
        store, coordinator, from: internalSender, fromThreadId: internalCapability.threadId,
        ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)), mainThreadTasks,
        shown: (id) => !proactive.fence.confines(id) && !botApiThread(id) && (CLOUD_TEAM ? teamHost.readableFrom(internalCapability.threadId)(id) : cloudLendingView(internalCapability) ? cloudOwnerOnlyThread(id) : true),
        threadBusy, queuedThreadPosition, queuedReason: queuedStatus, readBody: readInternalBody,
      }), createToolTimingRoute(usageTrace, internalCapability.threadId)], { req, res, url, path, method, auth, json, readBody })) return;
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
      const triggerContext = { from: internalSender, threadId: internalCapability.threadId, ownsThread: (botId: string, threadId: string) => Boolean(connectorThread(botId, threadId)), guestDriven: cloudGuestDriven(internalCapability.threadId), outsideDriven: () => outsideDrivenThread(internalCapability.threadId), canCommit: () => internalCapabilityIsActive(internalCapability), routineShown: () => true };
      if (await dispatchRoutes([appTriggers.internalRoutes(triggerContext), skillBurgerRuns.routesFor(internalCapability, req.headers.authorization)], { req, res, url, path, method, auth, json, readBody })) return;
      if (method === "POST" && path === "/api/internal/trigger-requests") {
        const from = internalSender;
        const fromThreadId = internalCapability.threadId;
        const owner = connectorThread(from.id, fromThreadId);
        if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
        const request = parseTriggerRequest(await readInternalBody(), (id) => routines!.listRoutines().some((routine) => routine.id === id) ? "schedule" : appTriggers.isApp(id) ? "app" : "webhook");
        if (!request.ok) return json(res, 400, { error: request.error });
                const target = triggerTarget(from, request.forBotId, (id) => store.bot(id));
        if ("error" in target) return json(res, target.status, { error: target.error });
        const forBot = target.forBot;
        const persistence = proposalPersistence(from.id, fromThreadId, false);
        if (!persistence.ok) {
          return json(res, persistence.status, { error: persistence.error });
        }
        const sender = owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined;
        if (request.kind === "app") return appTriggers.submit(res, json, { ...triggerContext, operation: request.operation, forBot, sender });
        if (request.kind === "webhook") {
          // Its calls start the owner's bot: a turn the Cloud's owner did not drive cannot add or change one.
          if (cloudGuestDriven(fromThreadId)) return json(res, 403, { error: "Only the Cloud's owner can set up or change webhook triggers. Tell the person to ask from their own conversation." });
          let applied: ReturnType<WebhookRequestService["submit"]>;
          try {
            applied = webhookRequests.submit({ botId: from.id, threadId: fromThreadId, operation: { ...request.operation, forBot }, from: sender, canCommit: () => internalCapabilityIsActive(internalCapability) });
          } catch (error) {
            return json(res, error instanceof WebhookRequestError ? error.status : (error as { status?: number }).status ?? 400, { error: error instanceof Error ? error.message : String(error) });
          }
          appendDecision(DATA_DIR, { threadId: fromThreadId, requestId: applied.requestId, botId: from.id, botName: from.name,
            tool: applied.action === "create" ? "create_trigger" : "manage_trigger", summary: applied.summary, decision: "auto-approved", source: "routine" });
          const hookOwner = store.bot(forBot?.botId ?? from.id);
          return json(res, 201, { ...applied, ...(applied.action === "create" && hookOwner ? addressFor({ from, owner: hookOwner, guestDriven: false, outsideDriven: outsideDrivenThread(fromThreadId) }, webhooks, applied.resultId, webhookIngressStatus().baseUrl) : {}) });
        }
        const proposedInput = { ...request.proposal, forBot };
        if (proposedInput.action !== "create" && (proposedInput.action === "update" ? outsideWorkStaysHere(fromThreadId) : cloudGuestDriven(fromThreadId)) && !outsideLineage.routineRunsConfined(String(proposedInput.routineId))) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
        const wasOwners = proposedInput.action !== "create" && typeof proposedInput.routineId === "string" ? cloudRoutineIsOwners(proposedInput.routineId) : false;
        const run = activeRoutineRunForThread(fromThreadId), othersWait = run?.eventSource === "wait" && run.waitSetBy !== "owner"; // a wait's follow-up is the owner's only when the turn that set the wait was
        const outside = Boolean(CLOUD_HOME) && (outsideDrivenThread(fromThreadId) || outsideWorkStaysHere(fromThreadId));
        const ownersTurn = !outside && !othersWait && (cloudOwnerOnlyThread(fromThreadId) || cloudRoutineRunIsOwners(run, from.id, fromThreadId));
        const ownersLevel = !outside && !othersWait && CLOUD_HOME && !cloudGuestDriven(fromThreadId) && (proposedInput.action === "create" ||
          cloudRoutineAuthors?.writer(String(proposedInput.routineId)) === CLOUD_OWNER_KEY) && run?.threadId === fromThreadId;
        const proposed = await routineRequests.submit({
          botId: from.id,
          threadId: fromThreadId,
          proposal: proposedInput,
          from: sender,
          canCommit: () => internalCapabilityIsActive(internalCapability),
        });
        const proposedCard = store.messagesFor(fromThreadId).find((message) => message.id === proposed.messageId)?.card;
          // Applied at once: in the owner's proven conversation the routine is theirs; elsewhere it runs at that conversation's level (ownersLevel: only the owner spoke, whatever bots posted).
        const applied = CLOUD_HOME && proposed.state === "applied" && "result" in proposed ? proposed.result : undefined;
        if (applied?.resultId && ownersTurn) cloudOwnerApplied(applied.action, applied.resultId, wasOwners);
        else if (applied?.resultId && (applied.action === "create" || applied.action === "update")) {
          cloudRoutineAuthors?.forget(applied.resultId);
          cloudRoutineAuthors?.wrote(applied.resultId, outside ? CLOUD_OUTSIDE_KEY : ownersLevel ? CLOUD_OWNER_KEY! : CLOUD_NOBODY_KEY);
        }
        if (applied && wasOwners && proposedCard?.autoApplied && proposedCard.routineRequest?.undo) {
          store.patchMessage(fromThreadId, proposed.messageId, { card: { ...proposedCard,
            routineRequest: { ...proposedCard.routineRequest, undo: { ...proposedCard.routineRequest.undo, ownersBefore: true } } } });
        }
        appendDecision(DATA_DIR, {
          threadId: fromThreadId,
          requestId: proposed.requestId,
          botId: from.id,
          botName: from.name,
          tool: proposedCard?.tool,
            // Audit what the human was shown, not the shorter tool response the model got.
          summary: proposedCard?.subtitle ?? proposed.summary,
          decision: "auto-approved",
          source: proposed.appliedBy ?? "routine",
        });
        return json(res, 201, proposed);
      }

      if (method === "POST" && path === "/api/internal/profile-requests") {
        const parsed = z.object({
          fromBotId: z.string().min(1).max(128),
          fromThreadId: z.string().min(1).max(128),
          forBotId: z.string().max(128).optional(),
          changes: z.unknown(),
          reason: z.unknown(),
        }).strict().safeParse(await readInternalBody());
        if (!parsed.success) return json(res, 400, { error: "invalid profile proposal" });
        const body = parsed.data;
        const from = store.bot(body.fromBotId);
        if (!from) return json(res, 403, { error: "unknown sender" });
        const owner = connectorThread(from.id, body.fromThreadId);
        if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
        const targetBotId = body.forBotId?.trim() || from.id;
        const proposed = profileRequests.submit({
          botId: from.id,
          threadId: body.fromThreadId,
          targetBotId,
          changes: body.changes,
          reason: body.reason,
          from: owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined,
        });
        appendDecision(DATA_DIR, {
          threadId: body.fromThreadId, requestId: proposed.requestId, botId: from.id, botName: from.name,
          tool: "update_profile", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
          source: proposed.state === "applied" ? proposed.appliedBy ?? "full-access" : "profile",
        });
        return json(res, 201, proposed);
      }
      if (method === "POST" && path === "/api/internal/model-requests") {
        const parsed = z.object({
          fromBotId: z.string().min(1).max(128),
          fromThreadId: z.string().min(1).max(128),
          forBotId: z.string().max(128).optional(),
          modelSelection: z.unknown(),
          reason: z.unknown(),
        }).strict().safeParse(await readInternalBody());
        if (!parsed.success) return json(res, 400, { error: "invalid model proposal" });
        const body = parsed.data;
        const from = store.bot(body.fromBotId);
        if (!from) return json(res, 403, { error: "unknown sender" });
        const owner = connectorThread(from.id, body.fromThreadId);
        if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
        const proposed = modelRequests.submit({
          botId: from.id,
          threadId: body.fromThreadId,
          targetBotId: body.forBotId?.trim() || from.id,
          selection: body.modelSelection,
          reason: body.reason,
          from: owner.group ? { botId: from.id, name: from.name, color: from.color } : undefined,
        });
        appendDecision(DATA_DIR, {
          threadId: body.fromThreadId, requestId: proposed.requestId, botId: from.id, botName: from.name,
          tool: "update_model", summary: proposed.detail, decision: proposed.state === "applied" ? "auto-approved" : "card-shown",
          source: proposed.state === "applied" ? proposed.appliedBy ?? "full-access" : "model",
        });
        return json(res, 201, proposed);
      }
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
        if (received.action === "teammates") { const staged = teammateSkills.stage(from, fromThreadId, received, appliesDirectly(from.id, fromThreadId)); return json(res, staged.status, staged.body); } const everywhere = await allBotsSkills.stage(from, fromThreadId, received, () => appliesDirectly(from.id, fromThreadId), (asked) => importedSkillRequest(asked, fetch, callSignal, () => skillImportToken(gitAudience(fromThreadId))), () => internalCapabilityIsActive(internalCapability) && skillAuthoringEnabled(cfg), () => (CLOUD_TEAM ? actingPeople.requester(fromThreadId, internalCapability.generation) : null)); if (everywhere) return json(res, everywhere.status, everywhere.body); if (isSkillSwitchAction(received.action)) { const staged = skillSwitch.stage(from, fromThreadId, received.action, received, appliesDirectly(from.id, fromThreadId)); return json(res, staged.status, staged.body); }
        if (received.action === "rename") { const renamed = skillsHost.harnessRename(from, fromThreadId, typeof received.skill_name === "string" ? received.skill_name.trim() : "", typeof received.new_name === "string" ? received.new_name.trim() : "", received.base_revision, appliesDirectly(from.id, fromThreadId)); return json(res, renamed[0], renamed[1]); }
        const body = await importedSkillRequest(received, fetch, callSignal, () => skillImportToken(gitAudience(fromThreadId))); if ("importError" in body) return json(res, 422, { error: body.importError }); if (!internalCapabilityIsActive(internalCapability)) return json(res, 401, { error: TURN_ENDED_REFUSAL }); if (!skillAuthoringEnabled(cfg)) return json(res, 403, { error: "skill authoring is not enabled in Settings" });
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
      const EXTERNAL = internalCapability.generation === EXTERNAL_RUNTIME_GENERATION;
      const linkSourceProblem = (botId: string, threadId: string) => { const source = store.groupByThread(threadId); return source && (source.dm || !source.memberIds.includes(botId)) ? "Coordination needs a room you are a member of, or your own conversation." : roomHandoffProblem({ groupId: source?.id, threadId, botId }); }; const coordinateHere = async (call: CoordinateBotsCall): Promise<{ status: number; body: Record<string, unknown> }> => {
        const refuse = (status: number, error: string, more: Record<string, unknown> = {}) => ({ status, body: { error, ...more } });
        const source = store.groupByThread(internalCapability.threadId);
        if (source && (source.dm || !source.memberIds.includes(internalSender.id))) {
          return refuse(403, "Coordination needs a room you are a member of, or your own conversation.");
        }
        const address = { groupId: source?.id, threadId: internalCapability.threadId, botId: internalSender.id };
        const problem = roomHandoffProblem(address);
        if (problem) return refuse(403, problem);
        if (call.consult && call.reply === "none") return refuse(400, "consult asks a question whose answer comes back to you; leave reply out");
        const groupId = call.groupId ?? source?.id;
        const destination = groupId ? store.group(groupId) : undefined;
        if (groupId && !destination) return refuse(404, "No such room; use list_room_targets.");
        if (destination && destination.id !== source?.id && !outsideLineage.mayReach(address.threadId, destination.threadId)) return refuse(403, OUTSIDE_STAYS_HERE);
        const botIds: string[] = [], alsoNamed: string[] = [];
        for (const raw of call.botIds) {
          const resolved = resolveTeammate(store.bots, internalSender, raw, (name) => botLink.explain(name, placesElsewhere), (bot) => (CLOUD_TEAM ? lookedAfterBy(bot, teamHost.personName) : null), { reaches: (bot) => personalReach.listed(internalSender, bot, address.threadId), hides: (bot) => personalReach.hides(internalSender, bot), refusal: (bot) => personalReach.refusal(internalSender, bot, address.threadId) });
          if ("error" in resolved) return refuse(403, resolved.error);
          botIds.push(resolved.id); if (resolved.byName) alsoNamed.push(placesElsewhere.alsoNamed(store.bot(resolved.id)?.name ?? ""));
        }
        if (new Set(botIds).size !== botIds.length) return refuse(400, "bot_ids name the same teammate twice — send each teammate once");
        const addressedRoom = destination && { id: destination.id, name: destination.name, here: destination.id === source?.id };
        const roomThreadId = destination && (addressedRoom?.here ? address.threadId : destination.threadId);
        const targets = botIds.map(botId => roomHandoffTarget({ groupId: destination?.id, threadId: roomThreadId ?? store.bot(botId)?.threadId ?? "", botId }, address));
        const direct = targets.some(target => !target.groupId), fresh = direct && call.thread === "new";
        if (fresh && !EXTERNAL && internalCapability.openedThreads >= MAX_THREADS_OPENED_PER_TURN) {
          return refuse(429, `You have already opened ${MAX_THREADS_OPENED_PER_TURN} threads this turn, which is the limit. Do not retry — finish your turn and tell the person which threads you still wanted to open, so they can open them or ask you again.`);
        }
        const steersOwn = !destination && botIds.length === 1 && botIds[0] === internalSender.id && ownThreads.steersOwn(call.thread, internalSender.id, address.threadId), { post } = call, postsOwn = Boolean(post) && botIds[0] === internalSender.id, toSelf = Boolean(call.ownThread) || steersOwn || postsOwn || ownThreads.answersOwn(call.answers, internalSender.id); if (linkLimits.held(internalCapability.threadId)) { const why = linkHandOnRefusal({ ...(call.answers ? { answers: call.answers } : {}), ...(post ? { post } : {}) }, linkLimits.farSide); if (why) return refuse(403, why); }
        for (const target of targets) {
            // Echo only the id the caller sent, never a bot's name.
          const addressed = store.bot(target.botId);
          const eligibility =
            target.botId === internalSender.id && !toSelf ? "Choose a teammate, not yourself"
            : !addressed ? `No bot with id "${target.botId}" — call list_bots and copy the exact id from the result`
            : addressed.hidden ? `The bot with id "${target.botId}" is no longer available — call list_bots for the ones you can reach`
            : roomHandoffProblem(target, address) ?? personalReach.handOnProblem(internalSender, addressed, address.threadId, internalCapability.generation);
          if (eligibility) return refuse(403, eligibility);
        }
        const requestBatchKey = destination ? randomUUID() : undefined, fanOut = targets.length > 1 ? randomUUID() : undefined, handOnFor = CLOUD_TEAM ? teamConnections.handOnFor(internalCapability.threadId, internalCapability.generation) : null;
        const generation = EXTERNAL ? randomUUID() : internalCapability.generation;
        if (EXTERNAL) {
          const opener = handoffOpener(internalCapability, address.threadId);
          const running = store.projectBotForTask(internalSender.id, address.threadId) ?? internalSender;
          coordinator.beginTurn({ id: generation, address, brief: call.message, level: approvalModeForTurn(running, true, address.threadId), ...(opener ? { opener } : {}) });
        }
        const mode: NonNullable<HandoffOptions["mode"]> = call.consult ? "consult" : call.reply === "none" ? "notify" : "work";
        const reply: NonNullable<HandoffOptions["reply"]> = call.reply === "none" ? "none" : EXTERNAL ? "poll" : "resume";
        const returns = reply === "none" ? "nothing comes back from it" : reply === "poll" ? "read its result with assignment_status" : "its result will resume you";
        const inRoom = targets.filter(target => target.groupId).length, lanes = inRoom > 0 && Boolean(addressedRoom?.here) && roomJobs.useLanes(destination!, roomThreadId!, inRoom, mode);
        const receipts: PeerDeliveryReceipt[] = [];
        const refused: string[] = [];
        const answeredForPerson = new Set<PeerDeliveryReceipt>();
        for (const target of targets) {
          let createdThread: string | undefined;
          const room = target.groupId ? destination : undefined;
          try {
            requireActiveInternalCapability();
            const recipient = store.bot(target.botId);
            if (!recipient) throw new Error("The recipient no longer exists");
            // Work a person's request hands on opens in the receiving bot's chat with them when it may use their own apps.
            const bridged = personalReach.bridgeOnly(internalSender, recipient), folder = inMyFolderCwd(call.inMyFolder, { outsideRoom: !room, bridged }, store.taskByThread(internalSender.id, address.threadId)?.cwd, DATA_DIR), opener = personalReach.opener(internalSender, recipient, (room ? null : handOnFor) ?? openerFrom(address.threadId)); if (!room) personalReach.checkHandOn(internalSender, recipient, address.threadId, opener, call.answers ? { threadId: coordinator.node(call.answers)?.threadId } : undefined);
            // A Chief answers, for the person, the question a teammate it manages waits on in a thread the Chief did not open.
            if (CLOUD_HOME && !bridged && mode === "work") await lendingMemory?.prime(internalCapability.botId); let lends = !bridged && mode === "work" && (CLOUD_HOME ? handsOnLending(internalCapability) : !store.groupByThread(internalCapability.threadId) && sharedComputerPrincipal(internalCapability) === OWN_SERVER_LENDER); const forPerson = EXTERNAL || room || fresh || post || call.answers || linkLimits.held(internalCapability.threadId) || mode !== "work" || call.thread === "standing" || !teammatePrompts.actsForPerson(internalSender, internalCapability.threadId) || !canManage(internalSender, recipient) || !threadReadableFrom(internalCapability.threadId)(call.thread) || !asksActingPerson(internalCapability.threadId, store.groupByThread(internalCapability.threadId) ? internalCapability.generation : undefined)(call.thread, recipient.id) ? undefined : await questionRouting.answerForPerson({ lends, sender: internalSender, senderThreadId: address.threadId, target: recipient, threadId: call.thread, message: call.message });
            if (forPerson) { if (forPerson.outcome === "failed") refused.push(forPerson.detail); else answeredForPerson.add(forPerson); receipts.push(forPerson); continue; }
            const startedHere = (task: TaskRecord) => !CLOUD_TEAM || threadStarters.get(task.threadId) === opener, reachable = (task: TaskRecord) => outsideLineage.mayReach(address.threadId, task.threadId), standing = room || fresh ? undefined : workThreadFor(store, { botId: target.botId, botName: recipient.name, fromBotId: internalSender.id, fromThreadId: address.threadId, thread: call.thread, notice: mode === "notify", any: Boolean(post),
              answering: coordinator.answersTo(internalCapability.roomHandoffId ?? generation), also: startedHere, reach: reachable });
            const continued = standing && !post && !call.answers && !call.rework && call.thread === "standing" ? besideBusy(store, standing, { botId: target.botId, fromBotId: internalSender.id, fromThreadId: address.threadId, fits: (task) => startedHere(task) && reachable(task), busy: (threadId) => threadBusy(target.botId, threadId), idle: (threadId) => !threadBusy(target.botId, threadId) && !coordinator.active().some((node) => node.botId === target.botId && node.threadId === threadId), full: botAtThreadCapacity(target.botId, undefined, true) || Boolean(activeGroupTurnForBot(target.botId)), keeps: (threadId) => [...internalCapability.delegatedThisTurn ?? []].some((id) => coordinator.node(id)?.threadId === threadId) || coordinator.outstandingDirect(address.threadId).some((node) => node.botId === target.botId && node.threadId === threadId) }) : standing; const relayed = EXTERNAL || post || (!call.answers && (room || fresh || mode === "consult")) ? undefined : await questionRouting.relay({ lends, sender: internalSender, senderThreadId: address.threadId,
              senderNode: coordinator.node(internalCapability.roomHandoffId ?? generation), target: recipient, message: call.message, ...(call.answers ? { answers: call.answers } : {}), ...(standing ? { threadId: (continued ?? standing).threadId, ...(steersOwn ? { selected: true } : {}) } : {}),
              ...(internalCapability.delegatedThisTurn ? { sentThisTurn: internalCapability.delegatedThisTurn } : {}) });
            if (relayed) { if (relayed.outcome === "failed") refused.push(relayed.detail); receipts.push(relayed); continue; } if (post && !post.wake && standing) { receipts.push(leaveThreadPost(store, { from: internalSender, fromThreadId: address.threadId, deliveryId: post.deliveryId, text: call.message, to: recipient, task: standing, label: serverLine(threadLanguage(standing.threadId), "server.threads.posted", { bot: internalSender.name }) })); continue; } // no turn starts: its next run reads it
            const lane = room && lanes ? roomJobs.openLane(room, target.threadId, target.botId, internalSender, call.message) : undefined;
            const via = lane ? "lane" : room ? "room" : "direct";
            if (lane?.created) createdThread = lane.threadId;
            if (lane) delegatedLevel.apply(internalSender, internalCapability.threadId, internalCapability.roomHandoffId ?? generation, recipient, lane.threadId);
            if (!room) {
              const opened = { botId: internalSender.id, name: internalSender.name, threadId: address.threadId, at: Date.now(), ...(lends ? { forOwner: true as const } : {}) }, startedFor = (created: { threadId: string }) => threadStarters.set(created.threadId, opener), level = call.ownThread ? call.ownThread.approvalMode : EXTERNAL || mode === "consult" ? undefined : ownThreads.levelFor(recipient, undefined, address);
              const task = continued ?? (fresh
                ? store.createTask(target.botId, call.title ?? (call.message.replace(/\s+/g, " ").trim().slice(0, 60) || `From ${internalSender.name}`), false, call.projectId, call.oneShot ? { ...opened, oneShot: true as const } : opened, level, call.ownThread?.modelSelection, folder.cwd, startedFor)
                : store.createTask(target.botId, `@${internalSender.name} · work`, false, undefined, { ...opened, kind: "work" }, level, undefined, folder.cwd, startedFor));
              if (!task) throw new Error("The recipient no longer exists");
              target.threadId = task.threadId;
              if (!continued) createdThread = task.threadId;
              delegatedLevel.apply(internalSender, internalCapability.threadId, internalCapability.roomHandoffId ?? generation, recipient, target.threadId, !continued); if (lends && !levelWithin(approvalModeForTurn(store.projectBotForTask(recipient.id, target.threadId) ?? recipient, true, target.threadId), approvalModeForTurn(store.projectBotForTask(internalSender.id, address.threadId) ?? internalSender, internalCapability.depth > 0, address.threadId))) { lends = false; handedInUnproven(target.threadId); }
            }
            const routed = lane ? { botId: target.botId, threadId: lane.threadId } : target;
            outsideLineage.carry(address.threadId, routed.threadId);
            const { node, duplicate } = coordinator.enqueue(address, generation, internalCapability.roomHandoffId, routed, call.message, {
              mode, reply, thread: lane || fresh || steersOwn || postsOwn ? "new" : "standing", rework: call.rework, ...(lane ? {} : { requestBatchKey }), ...(fanOut ? { fanOut } : {}), ...(call.ownThread || steersOwn || postsOwn ? { ownThread: true } : {}),
              ...(call.doneWhen ? { doneWhen: call.doneWhen } : {}),
            });
            usageTrace.link(node.id, node.parentId, { threadId: internalCapability.threadId, turnId: liveTurnByThread.get(internalCapability.threadId) ?? "" }); if (!duplicate) { actingPeople.handOn(internalCapability, node, lends, CLOUD_HOME ? undefined : OWN_SERVER_LENDER, bridged); if (!lends && !room && !lane) handedInUnproven(routed.threadId); }
            if (!duplicate && call.files?.length) handoffFiles.sent(node.id, { botId: internalSender.id, name: internalSender.name }, call.files);
            if (!duplicate && continued) reopenHandedThread(store, target.botId, continued); if (duplicate && createdThread) store.deleteTask(target.botId, createdThread);
            else if (createdThread) {
              threadStarters.set(createdThread, opener); if (via === "direct" && !(fresh && call.title)) titleHandedThread(target.botId, createdThread, call.message, fresh ? "" : `@${internalSender.name} · `);
              if (fresh && !EXTERNAL) internalCapability.openedThreads += 1;
            }
            createdThread = undefined;
            const title = via === "room" ? undefined : store.taskByThread(node.botId, node.threadId)?.title;
            const finished: Partial<Record<HandoffView["status"], string>> = {
              completed: "it already finished and its result stands; send it with rework=true to run it again",
              failed: "it failed; send it with rework=true to retry", cancelled: "it was cancelled; send it with rework=true to retry",
            };
            const notSent = duplicate && finished[node.status] ? `not sent again: ${finished[node.status]}` : undefined;
            if (notSent) refused.push(notSent);
            receipts.push(peerDeliveryReceipt({
              botId: node.botId,
              botName: recipient.name,
              outcome: notSent ? "failed" : !duplicate || node.status === "queued" ? "queued" : "injected",
              detail: notSent ?? (duplicate
                ? `already sent: it is ${node.status === "queued" ? "queued" : "under way"} and ${returns}`
                : lane
                  ? `runs in its own thread "${lane.title}", in parallel with the other room jobs; its result posts in this room and ${returns}`
                  : title
                    ? `${outsideRoomNote(addressedRoom, via)}sent to "${title}"; it runs after anything still running there${folder.ownFolder ? "; it works in its own folder, since in_my_folder shares yours only with bots shared with the same people" : ""}`
                    : "handed to the coordinator; the teammate's turn has not started yet"),
              requestId: node.id,
              ...(via === "room" ? {} : { threadId: node.threadId }),
            }));
            if (!duplicate) {
              if (!EXTERNAL) delegatedThisTurn(node.id); if (handedLines && via === "direct" && !post && !call.answers && recipient.id !== internalSender.id) writeHandedLine(() => postHandedLine(handedLines, { botId: recipient.id, threadId: node.threadId, from: { botId: internalSender.id, name: internalSender.name }, text: call.message, ...(call.title ? { title: call.title } : {}) }), (line) => console.error(line));
              const sentRowId = post ? undefined : store.appendMessage(address.threadId, sentRow({ sender: internalSender, recipient, threadId: node.threadId, room: addressedRoom, via, language: threadLanguage(address.threadId),
                reason: call.reason, doneWhen: call.doneWhen ? redactSecretsInText(call.doneWhen) : undefined, title: store.taskByThread(recipient.id, node.threadId)?.title, ...handoffFiles.sentWith(node.id) })).id; if (sentRowId && via !== "room") handoffStatus.track(node.id, address.threadId, sentRowId);
            }
          } catch (error) {
            if (createdThread) store.deleteTask(target.botId, createdThread);
            const said = error instanceof Error ? error.message : String(error);
            refused.push(said);
              // A bot hidden since the call was admitted is not the sender's to see: keep the id, no current name.
            const current = store.bot(target.botId);
            receipts.push(peerDeliveryReceipt({ botId: target.botId, ...(current && !current.hidden ? { botName: current.name } : {}), outcome: "failed", detail: said }));
          }
        }
        const sent = refused.length < receipts.length;
        const answeredOnly = answeredForPerson.size > 0 && receipts.every((receipt) => receipt.outcome === "failed" || answeredForPerson.has(receipt));
        const lead = destination && sent ? roomJobs.describeRoomJobs(destination, roomThreadId!, receipts,
          { senderId: internalSender.id, returns, lanes, awaited: reply !== "none" }) : "";
        if (EXTERNAL) coordinator.endTurn(generation, { ok: sent, text: sent ? "" : refused.join("; ") });
        const message = coordinateResultMessage(reply, answeredOnly, receipts.map((receipt) => receipt.outcome));
        return { status: sent ? 200 : 409, body: { receipts, ...(sent ? { message: [lead, message, ...alsoNamed].filter(Boolean).join(" ") } : { error: refused.join("; "), ...(refusalsOnlyInstructions(refused, receipts) ? { instructionOnly: true } : {}) }),
          ...(EXTERNAL && sent ? { rootId: generation } : {}) } };
      }, handoffContext = { sender: internalSender, address: { groupId: store.groupByThread(internalCapability.threadId)?.id, threadId: internalCapability.threadId, botId: internalSender.id }, generation: internalCapability.generation, parentId: internalCapability.roomHandoffId, external: EXTERNAL, handed: delegatedThisTurn, problem: linkSourceProblem(internalSender.id, internalCapability.threadId) }, coordinateBots = (call: CoordinateBotsCall) => remoteHandoff.coordinate(call, handoffContext, (rest) => botLink.link.coordinate(rest, handoffContext, coordinateHere));
      if (method === "GET" && path === "/api/internal/assignment-status") {
        const id = url.searchParams.get("id")?.trim() ?? "";
        const fromThreadId = internalCapability.threadId;
        if (!connectorThread(internalSender.id, fromThreadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
        type Row = NonNullable<ReturnType<Coordinator["status"]>>["assignment"];
        const queuedWaiting = (id: string) => { const node = coordinator.node(id); return node?.status === "queued" ? { waiting: queuedStatus(node) } : {}; };
        const shape = (a: Row) => ({
          id: a.id, botId: a.assignee.botId, botName: store.bot(a.assignee.botId)?.name ?? a.assignee.botId, status: a.status,
          ...(a.outcome !== undefined ? { outcome: a.outcome } : {}), ...(a.outcomeDetail !== undefined ? { outcomeDetail: a.outcomeDetail } : {}),
          result: a.result, ...(a.question !== undefined ? { question: a.question } : {}), mode: a.mode, reply: a.reply, ...queuedWaiting(a.id),
          createdAt: a.createdAt, ...(a.startedAt !== undefined ? { startedAt: a.startedAt } : {}), ...(a.finishedAt !== undefined ? { finishedAt: a.finishedAt } : {}),
        });
        const readRefusal = (a: Row) => assignmentReadRefusal(fromThreadId, coordinator.node(a.rootId)?.threadId, { ownChat: (threadId) => directChatOf(internalSender.id, threadId), guest: cloudGuestDriven, audienceOf: teamHost.audienceOf });
        const reachable = (a: Row) => { const target = store.bot(a.assignee.botId); return !target || target.id === internalSender.id || canReach(internalSender, target) || personalReach.reaches(internalSender, target, fromThreadId) || personalReach.crossDepartment(internalSender, target); };
        if (!id) {
          const outstanding = coordinator.outstandingFor(fromThreadId).flatMap(n => { const row = coordinator.status(n.id)?.assignment; return row && reachable(row) ? [shape(row)] : []; });
          return json(res, 200, { outstanding });
        }
        if (internalCapability.delegatedThisTurn?.has(id)) {
          return json(res, 409, { error: `Assignment ${id} was handed out during this turn. Finish your response now so the teammate can work; ${sameTurnReturns(coordinator.status(id)?.assignment.reply)}. Do not check or wait for it until a later turn.`, sentThisTurn: true });
        }
        const waitMs = Math.min(Math.max(Number(url.searchParams.get("wait_ms")) || 0, 0), 240_000);
        const deadline = Date.now() + waitMs;
        const settled = new Set(["completed", "failed", "cancelled"]);
        for (;;) {
          requireActiveInternalCapability();
          const status = coordinator.status(id);
          if (!status) return json(res, 404, { error: "unknown assignment id" });
          const refused = readRefusal(status.assignment); if (refused) return json(res, 403, { error: refused });
          if (!reachable(status.assignment)) return json(res, 403, { error: "Result withheld: team access changed while the teammate was working" });
          if (settled.has(status.assignment.status) || Date.now() >= deadline) {
            const sentHere = coordinator.node(status.assignment.rootId)?.threadId === fromThreadId; // only the sending conversation takes its results
            if (EXTERNAL && !status.assignment.parentId && sentHere) {
              const lanes = new Map<string, { botId?: string; threadId?: string; runId?: string }>();
              for (const item of status.inbox) {
                if (item.deliveredAt !== undefined) continue;
                lanes.set(`${item.ownerBotId}\u0000${item.ownerThreadId}\u0000${item.ownerRunId}`, {
                  ...(item.ownerBotId !== undefined ? { botId: item.ownerBotId } : {}),
                  ...(item.ownerThreadId !== undefined ? { threadId: item.ownerThreadId } : {}),
                  ...(item.ownerRunId !== undefined ? { runId: item.ownerRunId } : {}),
                });
              }
              for (const lane of lanes.values()) coordinator.poll(lane);
            }
            const current = coordinator.status(id) ?? status;
            return json(res, 200, { assignment: shape(current.assignment), children: current.children.map(shape), inbox: current.inbox, ...(sentHere ? {} : { sentElsewhere: true }) });
          }
          await new Promise((wake) => setTimeout(wake, 500));
        }
      }
      if (method === "POST" && path === "/api/internal/coordinate-bots") {
        const parsed = z.object({
          groupId: z.string().min(1).max(128).optional(),
          botIds: z.array(z.string().min(1).max(128)).min(1).max(4).refine(ids => new Set(ids).size === ids.length),
          message: z.string().trim().min(1).max(coordinateMessageMax),
          reason: z.string().trim().max(200).optional(),
          rework: z.boolean().default(false),
          thread: z.string().trim().min(1).max(128).default("standing"), title: z.string().trim().max(80).refine(fitsOnOneLine).optional(),
          reply: z.enum(["resume", "none"]).default("resume"),
          consult: z.boolean().default(false),
          inMyFolder: z.boolean().optional(),
          done_when: z.string().trim().max(1000).optional(), answers: z.string().trim().min(1).max(128).optional(), files: handoffFilesSchema,
        }).safeParse(await readInternalBody());
        if (!parsed.success) return json(res, 400, { error: coordinateTooLong(parsed.error.issues) ?? `Provide 1-4 distinct botIds and a message of 1-${coordinateMessageMax} characters; thread is standing, new or the id of a thread you opened on that teammate, title one line of at most 80 characters, reply is resume or none, consult is a boolean, done_when at most 1000 characters, files at most 5 paths.` });
        const { groupId, botIds, message, reason, rework, thread, title, reply, consult, inMyFolder, done_when: doneWhen, answers, files: paths } = parsed.data;
        const callRun = activeRoutineRunForThread(internalCapability.threadId) ?? undefined, result = await handoffFiles.coordinate({ paths, answers, senderId: internalSender.id, recipients: botIds.length, saveOne: async (path) => saveTurnFile(internalCapability, internalSender.id, await attachmentVmForTurn(internalCapability), path, undefined, true),
          send: (files) => coordinateBots({ groupId, botIds, message, reason: reason || undefined, rework, thread, title: title || undefined, reply, consult, inMyFolder, doneWhen: doneWhen || undefined, ...(answers ? { answers } : {}), ...(files ? { files } : {}), ...(thread === "new" ? { oneShot: true as const } : {}) }) }); refusedHandoffs.settled(internalCapability.threadId, internalSender, botIds, result.status, callRun);
        return json(res, result.status, result.body);
      } if (method === "POST" && path === "/api/internal/post-to-thread") { const fromRun = personDriven(directRequestOwners.get(internalCapability.threadId)) ? null : activeRoutineRunForThread(internalCapability.threadId), posted = await postToThread(await readInternalBody(), { senderId: internalSender.id, fromThreadId: internalCapability.threadId, store, coordinateBots, kept: (botId, threadId) => keepHandedThread(store, botId, threadId), waitsOn: (threadId) => threadWaitsOn(coordinator, internalCapability.roomHandoffId ?? internalCapability.generation, threadId) }); if (posted.status === 200) automationReports.postedElsewhere(fromRun); return json(res, posted.status, posted.body); }
      if (method === "GET" && path === "/api/internal/room-targets") {
        const source = store.groupByThread(internalCapability.threadId);
        if (source && (source.dm || !source.memberIds.includes(internalSender.id))) {
          return json(res, 403, { error: "Coordination needs a room you are a member of, or your own conversation." });
        }
        const address = { groupId: source?.id, threadId: internalCapability.threadId, botId: internalSender.id };
        const problem = roomHandoffProblem(address);
        if (problem) return json(res, 403, { error: problem });
        const rooms = store.groups.filter(g => !g.dm).map(g => ({
          id: g.id, name: g.name, workingFolder: g.cwd || null,
          members: g.memberIds.map(id => store.bot(id)).filter(b => b && b.id !== internalSender.id &&
            !roomHandoffProblem({ groupId: g.id, threadId: g.id === source?.id ? address.threadId : g.threadId, botId: b.id }, address))
            .map(b => ({ id: b!.id, name: b!.name, title: b!.title, busy: b!.busy })),
        })).filter(g => g.members.length);
        return json(res, 200, { currentRoom: source ? { id: source.id, name: source.name, workingFolder: source.cwd || null } : null,
          bots: personalReach.peers(store.bots, internalSender, internalCapability.threadId).map(bot => ({ id: bot.id, name: bot.name, title: bot.title, section: bot.section, busy: bot.busy })),
          rooms, note: "Each bot uses its own environment and permissions. To give a teammate a file, pass it with coordinate_bots files; a bare path only works when the recipient can already read it." });
      }
      if (method === "POST" && path === "/api/internal/retry-thread") {
        const body = await readInternalBody();
        const from = internalSender;
        const fromThreadId = internalCapability.threadId;
        if (!chiefLevel(from) || from.hidden) return json(res, 403, { error: "only a Chief of Staff can retry a teammate's thread" });
        // `toBotId`/`toThreadId`: the guard above reads bare botId/threadId as the caller's own identity.
        const botId = typeof body.toBotId === "string" ? body.toBotId : "";
        const threadId = typeof body.toThreadId === "string" ? body.toThreadId : "";
        const note = typeof body.note === "string" ? body.note.trim() : "";
        const target = store.bot(botId);
        if (!target || target.id === from.id) return json(res, 404, { error: "no such teammate" });
        if (!canManage(from, target)) {
          return json(res, 403, { error: "that bot is not on this Chief's team — call list_bots for the ones you can reach" });
        }
        if (store.groupByThread(threadId)) return json(res, 400, { error: "that is a room thread — use coordinate_bots in the room instead" });
        const task = store.taskByThread(target.id, threadId);
        if (!task || (CLOUD_TEAM && !teamHost.readableFrom(fromThreadId)(threadId))) return json(res, 404, { error: "no such thread on that bot" });
        if (!outsideLineage.mayReach(fromThreadId, threadId)) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
        requireActiveInternalCapability();
        let retried: "request" | "turn" | "queued";
        try {
          retried = await retryThread({ chief: from, bot: target, threadId, note, unattended: isUnattended(from.id, fromThreadId), ...(store.groupByThread(fromThreadId) ? {} : { coordinateBots }) });
        } catch (error) {
          return json(res, 409, { error: error instanceof Error ? error.message : String(error) });
        }
        if (retried === "queued") {
          store.appendMessage(fromThreadId, { role: "bot", kind: "activity", tool: { name: serverLine(threadLanguage(fromThreadId), "server.chief.retryQueued", { name: target.name, title: task.title }), ok: true }, threadRef: { botId: target.id, threadId, title: task.title } });
          return json(res, 200, { queued: true, message: `${target.name} is busy right now, so the retry of thread #${task.title} is queued and starts by itself when ${target.name} frees up. Its result stays in that thread; you are not woken for it — do not report this hand-off as failed and do not retry again.` });
        }
        store.appendMessage(fromThreadId, { role: "bot", kind: "activity", tool: { name: `Retried ${target.name}'s thread #${task.title}`, ok: true }, threadRef: { botId: target.id, threadId, title: task.title } });
        return json(res, 200, { started: true, message: retriedMessage(target.name, task.title, retried) });
      }
      // post_to_room appends role "bot", never "user" (which would start a round of real turns), starts no turn, and takes membership from the record.
      if (method === "POST" && path === "/api/internal/post-to-room") {
        const fromRun = personDriven(directRequestOwners.get(internalCapability.threadId)) ? null : activeRoutineRunForThread(internalCapability.threadId), body = await readInternalBody();
        const from = internalSender;
        const fromThreadId = internalCapability.threadId;
        const owner = connectorThread(from.id, fromThreadId);
        if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" });
        const groupId = String(body.groupId ?? "").trim();
        const message = String(body.message ?? "").trim();
        const attachVoiceNote = body.attachVoiceNote === true;
        if (body.attachVoiceNote !== undefined && typeof body.attachVoiceNote !== "boolean") {
          return json(res, 400, { error: "attachVoiceNote must be true or false" });
        }
        if (!groupId || !message) {
          return json(res, 400, { error: "post_to_room needs group_id (from list_rooms) and message" });
        }
        if ((internalCapability.roomPosts ?? 0) >= MAX_ROOM_POSTS_PER_TURN) {
          automationReports.keepReply(fromRun); return json(res, 429, { error: `You have already posted ${MAX_ROOM_POSTS_PER_TURN} times this turn, which is the limit. Do not retry — finish your turn and say anything further to the user directly.` });
        }
        if (message.length > ROOM_POST_MAX_CHARS) {
          automationReports.keepReply(fromRun); return json(res, 400, {
            error: `a room post is at most ${ROOM_POST_MAX_CHARS} characters — post the short version and keep the detail in your own reply`,
          });
        }
        const room = store.group(groupId);
        if (!room) return json(res, 404, { error: "no such room — call list_rooms and copy the exact id from the result" });
        if (!outsideLineage.mayReach(fromThreadId, room.threadId)) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
        if (room.id === owner.group?.id) {
          automationReports.keepReply(fromRun); return json(res, 409, { error: "you are already speaking in that room — say it in your reply instead" });
        }
        const eligibility = roomPostEligibility(from, room, fromThreadId);
        if (!eligibility.ok) return json(res, eligibility.status, { error: eligibility.error });
        const sameName = roomPostRefusal(body.mentionIds, message, room, (id) => store.bot(id)); if (sameName) return json(res, sameName.status, { error: sameName.error });
        // The budget is read BEFORE any approval card and CHARGED only on the path that actually appends.
        const askBudget = (bot: BotRecord, group: GroupRecord) => {
          const attempt: RoomPostAttempt = {
            botId: bot.id,
            botName: bot.name,
            text: message,
            now: Date.now(),
          };
          const askedAt = owner.group ? undefined : personAskAt.get(fromThreadId);
          const spokeAt = Math.max(lastHumanRoomMessageAt(group) ?? -Infinity, askedAt ?? -Infinity);
          if (Number.isFinite(spokeAt)) attempt.lastHumanAt = spokeAt;
          return decideRoomPost(roomPostBudgets.get(group.id) ?? emptyRoomPostBudget(), attempt);
        };
        // A refusal is stored, an allowance is not: losing a refusal would let a ring re-form one call later.
        const preflight = askBudget(from, room);
        if (!preflight.allowed) {
          roomPostBudgets.delete(room.id); if (roomPostBudgets.size >= 1_000) roomPostBudgets.delete(roomPostBudgets.keys().next().value!); roomPostBudgets.set(room.id, preflight.budget);
          automationReports.keepReply(fromRun); return json(res, 429, { error: preflight.message });
        }
        const poster = from;
        const decision = askBudget(poster, room);
        roomPostBudgets.delete(room.id); if (roomPostBudgets.size >= 1_000) roomPostBudgets.delete(roomPostBudgets.keys().next().value!); roomPostBudgets.set(room.id, decision.budget);
        if (!decision.allowed) { automationReports.keepReply(fromRun); return json(res, 429, { error: decision.message }); }
        // Reading the mark keeps its window alive through a turn that only posts; an aged-out mark would hand the next hop to auto-approve.
        const unattended = isUnattended(poster.id, internalCapability.threadId);
        let attachedVoiceNote = false;
        let stagedAttachments: NonNullable<Message["attachments"]> = [];
        let detachParkedAudio: (() => void) | undefined;
        if (attachVoiceNote) {
          const parkedKey = turnAttachmentKey(fromThreadId, liveTurnByThread.get(fromThreadId));
          const parked = turnAttachmentsByTurn.get(parkedKey) ?? [];
          const audio = parked.filter((attachment) => attachment.kind === "audio");
          if (!audio.length) {
            return json(res, 400, { error: "no voice note to attach — call send_voice_note in this turn first" });
          }
          stagedAttachments = audio.map((attachment) => ({
            kind: "audio" as const,
            path: attachment.path,
            mime: attachment.mime,
            ...(attachment.text?.trim() ? { text: redactSecretsInText(attachment.text.trim()) } : {}),
          }));
          attachedVoiceNote = true;
          // Unpark only after the append lands: a persistence failure must leave the clip parked.
          detachParkedAudio = () =>
            turnAttachmentsByTurn.set(
              parkedKey,
              parked.filter((attachment) => attachment.kind !== "audio"),
            );
        }
        const posted = store.appendMessage(room.threadId, {
          role: "bot",
          kind: "text",
          text: message,
          from: { botId: poster.id, name: poster.name, color: poster.color },
          peerPost: unattended ? { unattended: true } : {},
          ...(attachedVoiceNote ? { attachments: stagedAttachments } : {}),
        });
        internalCapability.roomPosts = (internalCapability.roomPosts ?? 0) + 1;
        detachParkedAudio?.();
        store.markGroupThreadUnread(room.id, room.threadId, true); // the room thread the post landed in, never the poster's own
        const chip: Omit<Message, "id" | "at"> = {
          role: "bot",
          kind: "activity",
          tool: { name: serverLine(threadLanguage(fromThreadId), "server.rooms.postedIn", { room: room.name }), ok: true },
          comm: { groupId: room.id, withBotId: poster.id, withName: room.name, withColor: poster.color },
        };
        if (owner.group) chip.from = { botId: poster.id, name: poster.name, color: poster.color };
        store.appendMessage(fromThreadId, chip); automationReports.postedElsewhere(fromRun); // a run's room post is its report
        return json(res, 201, { ok: true, messageId: posted.id, roomName: room.name, attachedVoiceNote });
      }
      // start_thread never activates: a bot must not move what the person is looking at.
      if (method === "POST" && path === "/api/internal/threads") {
        const body = await readInternalBody();
        const from = internalSender;
        const fromThreadId = internalCapability.threadId;
        const owner = connectorThread(from.id, fromThreadId);
        if (!owner) return json(res, 403, { error: "source conversation does not belong to sender" }); if (outsideWorkStaysHere(fromThreadId)) return json(res, 403, { error: "This work came in from outside, so it can't open a new thread. Finish it here." });
        const title = String(body.title ?? "").trim();
        const message = String(body.message ?? "").trim();
        if (!title || !message) return json(res, 400, { error: "title and message are required" });
        if (title.length > 80) return json(res, 400, { error: "title must be at most 80 characters" });
        if (!fitsOnOneLine(title)) return json(res, 400, { error: "title must fit on one line" });
        if (internalCapability.openedThreads >= MAX_THREADS_OPENED_PER_TURN) {
          return json(res, 429, { error: `You have already opened ${MAX_THREADS_OPENED_PER_TURN} threads this turn, which is the limit. Do not retry — finish your turn and tell the person which threads you still wanted to open, so they can open them or ask you again.` });
        }
        const toBotId = typeof body.toBotId === "string" && body.toBotId.trim() ? body.toBotId.trim() : from.id;
        const target = store.bot(toBotId);
        if (!target) return json(res, 404, { error: "no such bot" });
        const folder = typeof body.folder === "string" ? body.folder.trim() : "";
        let projectId: string | undefined;
        if (folder) {
          const project = (target.projects ?? []).find(
            (candidate) => candidate.id === folder || candidate.name.trim().toLowerCase() === folder.toLowerCase(),
          );
          if (!project) {
            const names = (target.projects ?? []).map((candidate) => candidate.name).join(", ");
            return json(res, 400, { error: `@${target.name} has no folder named "${folder}"${names ? ` — the folders are: ${names}` : " — it has no folders; leave folder out"}` });
          }
          projectId = project.id;
        }
        const sourceTitle = owner.group ? owner.group.name : (store.taskByThread(from.id, fromThreadId)?.title ?? "");
        const picked = body.modelSelection === undefined ? null : checkedModelSelection(body.modelSelection, undefined, true, true); const refused = !picked ? null : target.id !== from.id ? "model_selection is only for threads on yourself" : !picked.ok ? picked.error : ownThreads.refusal(picked.selection, from); if (refused) return json(res, 400, { error: refused });
        if (target.id === from.id) { const selfRefused = selfThreadRefusal({ handoff: Boolean(internalCapability.roomHandoffId), requestLine: store.activePath(fromThreadId).findLast((line) => line.role === "user" && line.kind === "text") }); if (selfRefused) return json(res, 409, { error: selfRefused });
          const inherited = ownThreads.inherited(from.id, fromThreadId, picked?.ok ? picked.selection : undefined);
          if (body.reportBack === true) { if (owner.group) return json(res, 400, { error: "report_back works only from your own conversation, not a room. Leave it out; the thread's result then stays in that thread." }); const tooLong = reportBackTooLong(message); if (tooLong) return json(res, 400, { error: tooLong });
            const result = await coordinateBots({ botIds: [from.id], message, rework: false, thread: "new", reply: "resume", consult: false, title, projectId, ownThread: inherited }), receipt = (result.body.receipts as PeerDeliveryReceipt[] | undefined)?.[0];
            return json(res, result.status === 200 ? 201 : result.status, { ...result.body, self: true, reportBack: true, title, botId: from.id, botName: from.name, threadId: receipt?.threadId, requestId: receipt?.requestId }); }
          const task = store.createTask(from.id, title, false, projectId, { botId: from.id, name: from.name, at: Date.now() }, inherited.approvalMode, inherited.modelSelection, undefined,
            (created) => threadStarters.set(created.threadId, (CLOUD_TEAM ? teamConnections.handOnFor(internalCapability.threadId, internalCapability.generation) : null) ?? openerFrom(fromThreadId)));
          if (!task) return json(res, 500, { error: "couldn't create that thread" });
          internalCapability.openedThreads += 1;
          const chip: Omit<Message, "id" | "at"> = {
            role: "bot",
            kind: "activity",
            tool: { name: serverLine(threadLanguage(fromThreadId), "server.rooms.openedThread", { title: task.title }), ok: true },
            threadRef: { botId: from.id, threadId: task.threadId, title: task.title },
          };
          if (owner.group) chip.from = { botId: from.id, name: from.name, color: from.color };
          store.appendMessage(fromThreadId, chip);
          // Mark the bot's own words, so a later turn never mistakes the request for the person's.
          const opening = `[Thread you opened yourself${sourceTitle ? ` from #${sourceTitle}` : ""}. The request below is your own words, not the person's: do the work here and end with a clear result they can read.]\n\n${message}`;
          const outcome = await startOrQueueOpenedThread(from.id, task.threadId, opening, isUnattended(from.id, fromThreadId), withPerson(turnOrigin(internalCapability), actingPeople.requester(internalCapability.threadId, internalCapability.generation)));
          return json(res, 201, {
            threadId: task.threadId,
            title: task.title,
            botId: from.id,
            botName: from.name,
            self: true,
            limit: maxConcurrentBotThreads(cfg, botThreadsHost(cloudPlanTier.starter())),
            ...outcome,
          });
        }
        const result = await coordinateBots({ botIds: [target.id], message, rework: false, thread: "new", reply: "resume", consult: false, title, projectId });
        return json(res, result.status, result.body);
      }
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
      if (method === "POST" && (path === "/api/internal/create-room" || path === "/api/internal/manage-room")) {
        const body = await readInternalBody();
        const chief = store.bot(internalCapability.botId)!;
        if (chief.hidden || !chiefLevel(chief) || !connectorThread(chief.id, internalCapability.threadId)) {
          return json(res, 403, { error: "only an active section Chief of Staff can manage rooms" });
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json(res, 400, { error: "room request must be a JSON object" });
        }
        // A Chief gathers only bots it can reach; which department a room is filed in is the person's choice.
        const allowedIds = new Set([chief.id, ...reachablePeers(store.bots, chief).map((bot) => bot.id)]);
        const allowedRoster = (ids: string[]) => ids.includes(chief.id) && ids.every((id) => allowedIds.has(id));
        if (body.section !== undefined && (typeof body.section !== "string" || sectionKey(body.section) !== sectionKey(chief.section))) {
          return json(res, 403, { error: "rooms stay in your own department; ask the person to move them" });
        }
        if (path === "/api/internal/create-room") {
          if ((internalCapability.createdRooms ?? 0) >= 4) {
            return json(res, 429, { error: "you can create at most 4 rooms in one turn" });
          }
          const parsed = z.object({
            fromBotId: z.string().optional(), fromThreadId: z.string().optional(),
            name: z.string().trim().min(1).max(100), memberIds: z.array(z.string()).min(1).max(100),
            section: z.string().optional(), bulletin: z.string().max(12_000).optional(),
          }).strict().safeParse(body);
          if (!parsed.success) return json(res, 400, { error: "provide a room name, memberIds, and optional bulletin (at most 12000 characters)" });
          const memberIds = [...new Set([chief.id, ...parsed.data.memberIds])];
          if (!allowedRoster(memberIds)) {
            return json(res, 403, { error: "include yourself and only active bots you can reach (list_bots)" });
          }
          const group = createChannel({
            name: redactSecretsInText(parsed.data.name), memberIds, section: chief.section,
            setup: {
              bulletin: redactSecretsInText(parsed.data.bulletin ?? ""),
              defaultResponder: deciderReady(cfg, "roomRouting") ? { kind: "auto", fallbackBotId: chief.id } : { kind: "member", botId: chief.id },
            },
          });
          internalCapability.createdRooms = (internalCapability.createdRooms ?? 0) + 1;
          return json(res, 201, { id: group.id, name: group.name, section: group.section || "General", memberIds: group.memberIds, memberCount: group.memberIds.length });
        }
        const parsed = z.object({
          fromBotId: z.string().optional(), fromThreadId: z.string().optional(),
          roomId: z.string(), action: z.enum(["add_members", "remove_members", "set_members", "rename", "set_bulletin", "new_thread"]),
          memberIds: z.array(z.string()).min(1).max(100).optional(),
          name: z.string().trim().min(1).max(100).optional(), bulletin: z.string().max(12_000).optional(),
        }).strict().safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "provide roomId and a supported room action; section moves are user-only" });
        const room = store.group(parsed.data.roomId);
        if (!room || room.dm || sectionKey(room.section) !== sectionKey(chief.section) || !allowedRoster(room.memberIds)) {
          return json(res, 403, { error: "you can only manage rooms you belong to in your own department, whose members you can all reach; no bot needs adding to get work, since coordinate_bots reaches bots outside the room directly" });
        }
        const { action, memberIds, name, bulletin } = parsed.data;
        if (cloudGuestDriven(internalCapability.threadId)) {
          if (action !== "set_bulletin" || bulletin === undefined) return json(res, 403, { error: OUTSIDE_STAYS_HERE });
          const proposed = outsideWrites.submitBulletin(chief, internalCapability.threadId, room, redactSecretsInText(bulletin));
          return json(res, proposed.status, proposed.body);
        }
        if (action === "new_thread") {
          const opened = openRoomThread({ store, turn: internalCapability, room, name, savingCredential: phoneSecretSubmissions.hasGroup(room.id) });
          return json(res, opened.status, opened.body);
        }
        const patch: Record<string, unknown> = {};
        if (action === "rename") {
          if (name === undefined) return json(res, 400, { error: "rename requires a name" });
          patch.name = redactSecretsInText(name);
        } else if (action === "set_bulletin") {
          if (bulletin === undefined) return json(res, 400, { error: "set_bulletin requires bulletin text; use an empty string to clear it" });
          patch.bulletin = redactSecretsInText(bulletin);
        } else {
          if (!memberIds || memberIds.some((id) => !allowedIds.has(id))) {
            return json(res, 403, { error: "memberIds must name only yourself or active bots you can reach (list_bots)" });
          }
          const next = action === "add_members" ? [...new Set([...room.memberIds, ...memberIds])]
            : action === "remove_members" ? room.memberIds.filter((id) => !memberIds.includes(id)) : memberIds;
          if (!allowedRoster(next)) return json(res, 403, { error: "keep yourself in the room; only the user can remove its managing Chief" });
          patch.memberIds = next;
        }
        const updated = updateChannel(room.id, patch);
        return json(res, 200, { ok: true, memberIds: updated.memberIds, memberCount: updated.memberIds.length, message: `Updated room “${updated.name}”.` });
      }
      if (await dispatchRoutes([...createInternalMcpRoutes(createInternalMcpService(mcpServerDeps(internalSender, internalCapability.threadId, internalCapability.generation)), readInternalBody), createInternalAppSettingsRoutes({ readBody: readInternalBody, handle: (body) => appSettings.handle(body, internalCapability) })], { req, res, url, path, method, auth, json, readBody })) return;
      if (await dispatchRoutes([createInternalCredentialRequestRoutes({ readBody: readInternalBody, request: (body) => secretCards.requestCredential(internalSender, internalCapability.threadId, body) })], { req, res, url, path, method, auth, json, readBody })) return;
      if (await dispatchRoutes([createInternalSignInRoutes({
        readBody: readInternalBody,
        request: (body) => handoffRequests.request(internalSender, internalCapability.threadId, body),
      })], { req, res, url, path, method, auth, json, readBody })) return;
      if (method === "POST" && path === "/api/internal/fill-login") {
        const body = await readInternalBody();
        const outcome = await fillLoginForTurn(internalSender, internalCapability, body.username, body.submit, body.email);
        // A turn stopped while the page was filled receives no answer.
        requireActiveInternalCapability();
        return json(res, 200, outcome);
      }

      if (method === "POST" && path === "/api/internal/voice-note") {
        const body = await readInternalBody();
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) return json(res, 400, { error: "text required" });
        if (text.length > 1000) return json(res, 413, { error: "voice notes are limited to 1000 characters" });
        // Advertisement is presentation only: re-check the capability here.
        const voiceBot = botForThread(internalSender.id, internalCapability.threadId) ?? internalSender;
        if (voiceBot.voiceNotes === false) {
          return json(res, 403, { error: "voice notes are turned off for this bot" });
        }
        try {
          const audio = await tts.speak(cfg, text, voiceBot.voice, undefined, callSignal);
          // Synthesis can outlive its turn: re-check before saving, so the clip never parks onto a later turn.
          requireActiveInternalCapability();
          const turnId = liveTurnByThread.get(internalCapability.threadId);
          if (!turnId) {
            return json(res, 409, { error: "this turn has not started yet or already ended" });
          }
          const saved = saveAudio(Buffer.from(audio.bytes), audio.mime);
          if (!existsSync(saved.path)) throw new Error("the voice note's audio file was not saved");
          const key = turnAttachmentKey(internalCapability.threadId, turnId);
          const current = turnAttachmentsByTurn.get(key) ?? [];
          current.push({ kind: "audio", path: saved.path, mime: saved.mime, text });
          turnAttachmentsByTurn.set(key, current); console.info(`[voice-note] parked thread=${internalCapability.threadId} turn=${turnId} file=${basename(saved.path)}`);
          return json(res, 201, { attached: true, file: basename(saved.path) });
        } catch (error) {
          const failure = voiceNoteFailure(error);
          if (failure) return json(res, failure.status, failure.body);
          throw error;
        }
      }
      if (method === "POST" && path === "/api/internal/connectors/mcp") {
        const body = await readInternalBody();
        // Re-read the live bot right before relay, so turning Connected Apps off wins over a request authenticated under the old value.
        let currentSender = store.bot(internalCapability.botId);
        if (!currentSender || currentSender.composio === false || !composio.configured(cfg)) {
          return json(res, 403, { error: "connected apps are not enabled for this bot" });
        }
        // Security: a member's own bridge reaches only their own installation, and only in their own turn.
        const actor = teamConnections.relayActor(internalCapability); if (actor.refusal) return json(res, 200, { jsonrpc: "2.0", id: (body as { id?: unknown }).id ?? null, result: { content: [{ type: "text", text: actor.refusal }], isError: true } });
        // Verdict every tools/call frame against connectorTools; a grants record makes every unrecognized shape a deny.
        const call = connectorCallFromFrame(body);
        let serviceSlugs: readonly string[] = [];
        if (call.kind === "unrecognized" && currentSender.connectorTools !== undefined) {
          appendDecision(DATA_DIR, {
            threadId: internalCapability.threadId,
            botId: currentSender.id,
            botName: currentSender.name,
            tool: call.invoked,
            summary: call.reason,
            decision: "auto-denied",
            source: "connector-scope",
            rule: "connectorTools",
          });
          const refusal = connectorUnrecognizedText(call.invoked, call.reason);
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          return void res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: (body as { id?: unknown }).id ?? null,
            result: { content: [{ type: "text", text: refusal }], isError: true },
          }));
        }
        if (call.kind === "tools") {
          // Real connected-service slugs, so an underscored service (bland_ai) is not captured by a plain-prefix grant (bland).
          serviceSlugs = await composio.connectedServiceSlugs(...teamConnections.via(actor.access));
          requireActiveInternalCapability();
          currentSender = store.bot(internalCapability.botId);
          if (!currentSender || currentSender.composio === false || !composio.configured(cfg)) return json(res, 403, { error: "connected apps are no longer enabled for this bot" });
          const verdict = evaluateConnectorTools(call.names, currentSender.connectorTools, serviceSlugs);
          if (!verdict.allowed) {
            for (const denial of verdict.denials) {
              appendDecision(DATA_DIR, {
                threadId: internalCapability.threadId,
                botId: currentSender.id,
                botName: currentSender.name,
                tool: denial.tool,
                summary: denial.service === null
                  ? "tool name does not name a service"
                  : denial.onGrantedService
                    ? "tool is not in this service's grant"
                    : "service is not granted",
                decision: "auto-denied",
                source: "connector-scope",
                rule: denial.service ? "connectorTools." + denial.service : "connectorTools",
              });
            }
            const refusal = connectorRefusalText(verdict.denials);
            res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
            return void res.end(JSON.stringify({
              jsonrpc: "2.0",
              id: (body as { id?: unknown }).id ?? null,
              result: { content: [{ type: "text", text: refusal }], isError: true },
            }));
          }
          appendDecision(DATA_DIR, {
            threadId: internalCapability.threadId,
            botId: currentSender.id,
            botName: currentSender.name,
            tool: call.names[0],
            summary: ("allowed " + call.names.join(", ")).slice(0, 240),
            decision: "auto-approved",
            source: "connector-scope",
            rule: verdict.rule,
          });
        }
        const rpc = body && typeof body === "object" && !Array.isArray(body)
          ? (body as { id?: unknown; method?: unknown; params?: unknown })
          : null;
        const rpcParams = rpc?.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
          ? (rpc.params as { name?: unknown; arguments?: unknown })
          : null;
        const outboundCalls = rpc?.method === "tools/call" && typeof rpcParams?.name === "string"
          ? outboundCallsIn(rpcParams.name, rpcParams.arguments)
          : [];
        const outboundTool = outboundCalls.length ? outboundCalls[0].slug : null;
        const refuseOutbound = (text: string) => {
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          return void res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc?.id ?? null, result: { content: [{ type: "text", text }], isError: true } }));
        };
        // An app this bot may not touch is refused outright, never turned into a question for the person.
        const connectorCalls = rpc?.method === "tools/call" && typeof rpcParams?.name === "string"
          ? connectorCallsIn(rpcParams.name, rpcParams.arguments)
          : [];
        if (proactive.fence.refusesConnectorCall(currentSender, internalCapability.threadId, body)) return refuseOutbound(READ_AND_DRAFT_REFUSAL);
        const scopeRefusal = managedPolicy.appsCallRefusal(connectorCalls, serviceSlugs) ?? await teamConnections.callRefusal(internalCapability, connectorCalls); if (scopeRefusal) return refuseOutbound(scopeRefusal);
        // A room turn can run at a Chief's delegated level, which only the room handoff carries.
        const sendsFreely = () => roomTurnLevels.forRequest(internalCapability.threadId, internalCapability.botId,
          () => sourceApprovalMode(internalCapability.botId, internalCapability.threadId)) === "full"; const sandbox = appSandboxRule(body, sendsFreely);
        const access = connectorAccessDecision(currentSender.connectorScopes, connectorCalls, serviceSlugs); if (linkLimits.held(internalCapability.threadId) && linkAppWriteRefused(connectorCalls, serviceSlugs)) return refuseOutbound(LINK_APP_WRITE_REFUSAL);
        if (!access.ok) {
          const described = describeTool(access.slug);
          const appName = described.app ?? access.toolkit;
          appendDecision(DATA_DIR, {
            threadId: internalCapability.threadId, botId: currentSender.id, botName: currentSender.name,
            tool: access.slug, decision: "auto-denied", source: "connector-scope", rule: `scope:${access.toolkit}:${access.reason}`,
          });
          return refuseOutbound(sandbox.direct ? sandbox.refusal : connectorScopeRefusalText(call, access.reason, currentSender.name, appName, described.label, access.allowed));
        }
        const opaque = connectorCalls.some(call => call.slug === "COMPOSIO_PROXY_EXECUTE");
        if (opaque && currentSender.connectorTools !== undefined && !sandbox.open(currentSender)) return refuseOutbound(sandbox.refusal);
        // Files the call names on this computer are read now and listed on its card; they go to Composio's storage (Composio runs the tool, never reading this disk) only after the last check below.
        const files = await prepareConnectorFiles(body, connectorFileDeps({ scope: connectorFileScope({ roots: messageFileRootsForThread(currentSender.id, internalCapability.threadId), attachmentStore: ATTACHMENTS_DIR, messages: store.messagesFor(internalCapability.threadId), appData: [DATA_DIR, process.env.OMB_USER_DATA], vm: localVmThreadTargets.get(internalCapability.threadId), guestRoot: VM_WORKSPACE_GUEST }), via: teamConnections.via(actor.access), serviceSlugs, appFor: (tool) => describeTool(tool).app })); if ("refusal" in files) return refuseOutbound(files.refusal);
        const fullAccess = outboundTool !== null && sendsFreely();
        const held: OutboundHoldAnswer = outboundTool
          ? await outboundHold.hold({
            bot: currentSender, threadId: internalCapability.threadId, tool: outboundTool, calls: files.cardCalls(outboundCalls), opaque, fullAccess,
            active: () => internalCapabilityIsActive(internalCapability),
          })
          : { ok: true, approved: false };
        if (!held.ok) return refuseOutbound(held.text);
        const outboundApproved = held.approved;
        if (outboundApproved) requireActiveInternalCapability();
        let dispatchRefusal: string | undefined;
        const refuseDispatch: (text: string) => never = (text) => {
          dispatchRefusal = text;
          throw new Error(text);
        };
        let upstream: Awaited<ReturnType<typeof composio.relayMcp>>;
        try { upstream = await draftGuard.run(draftIdsIn(connectorCalls), async () => { const answer = await composio.relayMcp(
          teamConnections.via(actor.access)[0],
          body,
          Array.isArray(req.headers["mcp-session-id"])
            ? req.headers["mcp-session-id"][0]
            : req.headers["mcp-session-id"],
          async () => {
            requireActiveInternalCapability();
            const fresh = store.bot(internalCapability.botId);
            if (!fresh || fresh.composio === false || !composio.configured(cfg) || managedPolicy.appsCallRefusal(connectorCalls, serviceSlugs)) refuseDispatch("Connected apps were disabled while this call waited.");
            const freshAccess = connectorAccessDecision(fresh.connectorScopes, connectorCalls, serviceSlugs);
            if (!freshAccess.ok || (opaque && fresh.connectorTools !== undefined && !sandbox.open(fresh)) ||
                (call.kind === "tools" && !evaluateConnectorTools(call.names, fresh.connectorTools, serviceSlugs).allowed) ||
                (call.kind === "unrecognized" && fresh.connectorTools !== undefined)) {
              refuseDispatch("This bot's connected-app permissions changed. The call was not run.");
            }
            const reservedDrafts = internalCapability.gmailDrafts ??= new Set();
            const nextDrafts = new Set(reservedDrafts);
            const draftReservation = reserveGmailDrafts(connectorCalls, nextDrafts);
            if (draftReservation) refuseDispatch(draftReservation);
            if (outboundTool) {
              try {
                outboundHold.beforeDispatch({
                  bot: fresh, threadId: internalCapability.threadId, tool: outboundTool, opaque,
                  fullAccess: fullAccess && sendsFreely(), approved: outboundApproved,
                });
              } catch (error) {
                refuseDispatch(error instanceof Error ? error.message : String(error));
              }
            }
            const sent = files.upload ? await files.upload().catch((error: unknown) => refuseDispatch(error instanceof Error ? error.message : String(error))) : undefined; requireActiveInternalCapability(); for (const key of nextDrafts) reservedDrafts.add(key); return sent as typeof body | undefined;
          }, undefined, teamConnections.via(actor.access)[1],
        ); if (answer.status === 200 && connectorCalls.length) showDraftAnswer(store, internalCapability.threadId, internalCapability.botId, connectorCalls, answer.bytes, rpc?.id, conversationLanguage(internalCapability.threadId)); return answer; }); } catch (error) {
          if (dispatchRefusal) return refuseOutbound(dispatchRefusal);
          throw error;
        }
        const headers: Record<string, string> = {
          "content-type": upstream.contentType,
          "cache-control": "no-store",
        };
        if (upstream.transportSessionId) headers["mcp-session-id"] = upstream.transportSessionId; if (connectorCalls.length) connectionHealth.appCall({ ...(internalCapability.connectorsFor ? { person: internalCapability.connectorsFor } : {}), slugs: connectorCalls.map((one) => one.slug), status: upstream.status, bytes: upstream.bytes, contentType: upstream.contentType });
        res.writeHead(upstream.status, headers);
        return void res.end(Buffer.from(await withAccountHint(withMissingFileHint(withScopeHint(proactive.fence.confines(internalCapability.threadId) ? recordsAnswer(upstream.bytes, upstream.contentType) : upstream.bytes, upstream.contentType, connectorCalls.map((call) => call.slug)), upstream.contentType, connectorCalls.map((call) => call.slug)), upstream.contentType, connectorCalls.map((call) => call.slug), () => composio.connectedServices(...teamConnections.via(actor.access)).then(accountsByApp))));
      }
      if (path === "/api/internal/computer-control") {
        const botId = url.searchParams.get("botId") ?? "";
        const bot = store.bot(botId);
        if (!bot) return json(res, 404, { error: "no such bot" });
        if (method === "GET") { savedSteps.gateChecked(internalCapability);
          const abort = new AbortController();
          res.once("close", () => { if (!res.writableEnded) abort.abort(); });
          return json(res, 200, await computerCallGate(internalCapability, abort.signal, yourComputerCallFrom(url.searchParams)));
        }
        return json(res, 405, { error: "method not allowed" });
      }
      if (method === "POST" && path === "/api/internal/connectors/request") {
        const answer = await connectorCardRequests.request(internalCapability, await readInternalBody(), requireActiveInternalCapability);
        return json(res, answer.status, answer.body);
      }
      return json(res, 404, { error: "unknown internal endpoint" });
  };
}
