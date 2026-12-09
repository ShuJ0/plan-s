import type { ApprovalMode } from "../../shared/approval-mode.ts";
import type { WireBot, WireGroup } from "../../shared/wire.ts";
import type { BrowserLive } from "../browser-live.ts";
import type { BrowserRuntime } from "../browser-runtime.ts";
import type { CacheKeepWarm } from "../cache-keepwarm.ts";
import type { AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import type { createApprovalModeSupport } from "../harness-capabilities.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import type { hostedModelPolicy } from "../hosted-models.ts";
import type { MemoryUpkeep } from "../memory-upkeep.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RoutineManager } from "../routines.ts";
import type { SessionRegistry } from "../sessions.ts";
import type { BotRecord, GroupRecord, Store, TaskRecord } from "../store.ts";
import type { ModelSelectionCheck } from "./bots-create.ts";

/** The host singletons and closures a bot patch needs, wired by server/index.ts. */
export interface BotPatchServiceDeps {
  store: Store;
  cfg: AppConfig;
  registry: Pick<ProviderRegistry, "get">;
  sessions: Pick<SessionRegistry, "isLive">;
  browserRuntime: Pick<BrowserRuntime, "heldBy">;
  browserLive: Pick<BrowserLive, "closeForBot">;
  memoryUpkeep: Pick<MemoryUpkeep, "dropBot">;
  cacheKeepWarm: Pick<CacheKeepWarm, "refresh">;
  hostedModels: ReturnType<typeof hostedModelPolicy>;
  supportsApprovalMode: ReturnType<typeof createApprovalModeSupport>;
  routines(): RoutineManager | null;
  activeVpsThreads: { has(botId: string): boolean };
  /** Full access comes only from the workspace policy. */
  hostedWorkspace: boolean;
  hostedFullAccessRefusal: string;
  desktopManaged: boolean;
  broadcast(payload: Record<string, unknown>): void;
  wireBot(bot: BotRecord): WireBot;
  publicGroupState(group: GroupRecord): WireGroup;
  audienceChanged(): void;
  storedAvatarExists(avatarUrl: string): boolean;
  requestedTaskBot(botId: string, rawThreadId: unknown): BotRecord;
  threadBusy(botId: string, threadId: string): boolean;
  activeGroupTurnForBot(botId: string): { group: GroupRecord; threadId: string } | null;
  groupTurnsForBot(botId: string): { group: GroupRecord; threadId: string }[];
  checkedModelSelection(raw: unknown, current?: { selection: ModelSelection; busy: boolean }, requireAvailableModel?: boolean): ModelSelectionCheck;
  engineSwitchNeedsAsk(mode: ApprovalMode, from: ModelSelection, to: ModelSelection): boolean;
  currentBrowserSession(botId: string, profile: string | undefined): string;
  interruptAllDirectThreads(botId: string): Promise<void>;
  cancelGroupTurnOperations(groupId: string, threadId: string): void;
  revokeInternalCapabilitiesForThread(threadId: string): void;
  runningTurnInstance(bot: BotRecord | null | undefined, threadId: string): ReturnType<ProviderRegistry["get"]>;
  closeOpenApprovals(threadId: string): void;
  assertTeamComputerChangeIdle(before: BotRecord, after: BotRecord): void;
  forgetTemporaryBrowser(botId: string): Promise<void>;
  /** What this session may do with the bot: off a Team Cloud a member chats with every bot they see. */
  levelOf(auth: RequestAuth, botId: string): "none" | "view" | "chat" | "edit";
  /** A Team Cloud, where a bot's sharing follows its visibility. */
  team: boolean;
  /** The bot's conversations the main-thread resolver may pick: a Team Cloud keeps only team-visible ones. */
  mainThreadTasks(botId: string): readonly TaskRecord[];
  /** A Team Cloud: marks a bot's shared conversation read or unread for this person alone; false for a private chat. */
  personMarkThread?(auth: RequestAuth, threadId: string, unread: boolean): boolean;
  /** The conversation this session sees the bot on (on a Team Cloud never someone else's private chat). */
  shownThread?(auth: RequestAuth, bot: BotRecord): string;
  /** The Chief of Staff of a scope changed: these bots' flags did. */
  chiefChanged?(changed: readonly BotRecord[]): void;
  /** The bots of the turns now running, each with the grants its turn reads. */
  turnBots?: { values(): Iterable<BotRecord> };
  /** A bot's model changed, from `before` to `after`, seen in `threadId` (host/no-terminal.ts says there what it takes away). */
  modelSwitched?(botId: string, threadId: string, before: ModelSelection, after: ModelSelection, routinesFollow: boolean): void;
  vpsServerSwitched?(bot: BotRecord): void;
}

/** The workspace a bot's patch runs in: its config, deployment limits, and stored assets. */
export interface BotPatchWorkspaceService {
  cfg: AppConfig;
  hostedWorkspace: boolean;
  hostedFullAccessRefusal: string;
  desktopManaged: boolean;
  storedAvatarExists(avatarUrl: string): boolean;
}

/** Who is asking, what they may change, and which conversation they see the bot on. */
export interface BotPatchAccessService {
  levelOf(auth: RequestAuth, botId: string): "none" | "view" | "chat" | "edit";
  team: boolean;
  mainThreadTasks(botId: string): readonly TaskRecord[];
  requestedTaskBot(botId: string, rawThreadId: unknown): BotRecord;
  personMarkThread?(auth: RequestAuth, threadId: string, unread: boolean): boolean;
  shownThread?(auth: RequestAuth, bot: BotRecord): string;
}

/** AI engines: the registry, hosted-model limits, and the checks a model selection passes. */
export interface BotPatchEngineService {
  registry: Pick<ProviderRegistry, "get">;
  hostedModels: ReturnType<typeof hostedModelPolicy>;
  supportsApprovalMode: ReturnType<typeof createApprovalModeSupport>;
  checkedModelSelection(raw: unknown, current?: { selection: ModelSelection; busy: boolean }, requireAvailableModel?: boolean): ModelSelectionCheck;
  engineSwitchNeedsAsk(mode: ApprovalMode, from: ModelSelection, to: ModelSelection): boolean;
  modelSwitched?(botId: string, threadId: string, before: ModelSelection, after: ModelSelection, routinesFollow: boolean): void;
}

/** Browser control and profiles. */
export interface BotPatchBrowserService {
  heldBy(session: string): string | null;
  closeForBot(botId: string): void;
  currentSession(botId: string, profile: string | undefined): string;
  forgetTemporary(botId: string): Promise<void>;
}

/** The bot's live runtime: sessions, turns, routines, and upkeep. */
export interface BotPatchRuntimeService {
  sessions: Pick<SessionRegistry, "isLive">;
  threadBusy(botId: string, threadId: string): boolean;
  activeGroupTurnForBot(botId: string): { group: GroupRecord; threadId: string } | null;
  groupTurnsForBot(botId: string): { group: GroupRecord; threadId: string }[];
  runningTurnInstance(bot: BotRecord | null | undefined, threadId: string): ReturnType<ProviderRegistry["get"]>;
  closeOpenApprovals(threadId: string): void;
  interruptAllDirectThreads(botId: string): Promise<void>;
  cancelGroupTurnOperations(groupId: string, threadId: string): void;
  revokeInternalCapabilitiesForThread(threadId: string): void;
  routines(): RoutineManager | null;
  memoryUpkeep: Pick<MemoryUpkeep, "dropBot">;
  cacheKeepWarm: Pick<CacheKeepWarm, "refresh">;
  turnBots?: { values(): Iterable<BotRecord> };
}

/** The bot's computers: threads active on a VPS, idle checks, and server switches. */
export interface BotPatchComputerService {
  activeThreads: { has(botId: string): boolean };
  assertChangeIdle(before: BotRecord, after: BotRecord): void;
  serverSwitched?(bot: BotRecord): void;
}

/** The app's live projections and broadcasts. */
export interface BotPatchWireService {
  broadcast(payload: Record<string, unknown>): void;
  bot(bot: BotRecord): WireBot;
  publicGroup(group: GroupRecord): WireGroup;
  audienceChanged(): void;
}

/** The bots whose Chief of Staff flags changed after a patch. */
export interface BotPatchRoomService {
  chiefChanged?(changed: readonly BotRecord[]): void;
}

/** The bot-patch route's dependencies, grouped by domain. */
export interface BotPatchService {
  store: Store;
  workspace: BotPatchWorkspaceService;
  access: BotPatchAccessService;
  engines: BotPatchEngineService;
  browser: BotPatchBrowserService;
  runtime: BotPatchRuntimeService;
  computers: BotPatchComputerService;
  wire: BotPatchWireService;
  rooms: BotPatchRoomService;
}

export function createBotPatchService(deps: BotPatchServiceDeps): BotPatchService {
  return {
    store: deps.store,
    workspace: {
      cfg: deps.cfg,
      hostedWorkspace: deps.hostedWorkspace,
      hostedFullAccessRefusal: deps.hostedFullAccessRefusal,
      desktopManaged: deps.desktopManaged,
      storedAvatarExists: deps.storedAvatarExists,
    },
    access: {
      levelOf: deps.levelOf,
      team: deps.team,
      mainThreadTasks: deps.mainThreadTasks,
      requestedTaskBot: deps.requestedTaskBot,
      personMarkThread: deps.personMarkThread,
      shownThread: deps.shownThread,
    },
    engines: {
      registry: deps.registry,
      hostedModels: deps.hostedModels,
      supportsApprovalMode: deps.supportsApprovalMode,
      checkedModelSelection: deps.checkedModelSelection,
      engineSwitchNeedsAsk: deps.engineSwitchNeedsAsk,
      modelSwitched: deps.modelSwitched,
    },
    browser: {
      heldBy: (session) => deps.browserRuntime.heldBy(session),
      closeForBot: (botId) => deps.browserLive.closeForBot(botId),
      currentSession: (botId, profile) => deps.currentBrowserSession(botId, profile),
      forgetTemporary: (botId) => deps.forgetTemporaryBrowser(botId),
    },
    runtime: {
      sessions: deps.sessions,
      threadBusy: deps.threadBusy,
      activeGroupTurnForBot: deps.activeGroupTurnForBot,
      groupTurnsForBot: deps.groupTurnsForBot,
      runningTurnInstance: deps.runningTurnInstance,
      closeOpenApprovals: deps.closeOpenApprovals,
      interruptAllDirectThreads: deps.interruptAllDirectThreads,
      cancelGroupTurnOperations: deps.cancelGroupTurnOperations,
      revokeInternalCapabilitiesForThread: deps.revokeInternalCapabilitiesForThread,
      routines: deps.routines,
      memoryUpkeep: deps.memoryUpkeep,
      cacheKeepWarm: deps.cacheKeepWarm,
      turnBots: deps.turnBots,
    },
    computers: {
      activeThreads: deps.activeVpsThreads,
      assertChangeIdle: deps.assertTeamComputerChangeIdle,
      serverSwitched: deps.vpsServerSwitched,
    },
    wire: {
      broadcast: deps.broadcast,
      bot: deps.wireBot,
      publicGroup: deps.publicGroupState,
      audienceChanged: deps.audienceChanged,
    },
    rooms: { chiefChanged: deps.chiefChanged },
  };
}
