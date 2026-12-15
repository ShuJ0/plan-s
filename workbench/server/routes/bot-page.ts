// The bot page, routines, run history, the event stream and the bot defaults/soul/prompt/history reads.
import type { ServerFrame, WireBot } from "../../shared/wire.ts";
import type { TurnKind } from "../agents-turn.ts";
import type { BotOverview } from "../bot-overview.ts";
import type { Viewer } from "../bot-visibility.ts";
import type { AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import type { Coordinator } from "../coordinator.ts";
import type { SelectableInstance } from "../default-model-selection.ts";
import type { BotFrameForm } from "../host/bot-frames.ts";
import type { MemberProfile } from "../host/cloud-team-host.ts";
import type { SseClient, StreamView } from "../host/event-stream-types.ts";
import type { OwnGroupFrames } from "../host/room-reads.ts";
import type { ReplayFrame } from "../host/sse-replay.ts";
import type { WorkOrigin } from "../peer-provenance.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { EventWriter } from "../routes/event-feed.ts";
import type { RoutineAuthors } from "../routine-authors.ts";
import type { RoutineModelChecks } from "../routine-input.ts";
import type { Routine } from "../routines.ts";
import type { BotRecord } from "../store.ts";
import { BOT_PROFILE_LIMITS } from "../../shared/bot-profile.ts";
import { readSoulDrift, soulFile, writeSoulMirror } from "../bot-folder.ts";
import { parseBotProfilePatch } from "../bot-profile.ts";
import { routineVisible, routineForViewer, routineRunVisible, VisibleSet } from "../bot-visibility.ts";
import { otherProviderSelection } from "../checker-model.ts";
import { Handoffs } from "../delta-context.ts";
import { assertRequestTarget, requestConflict } from "../guarded-requests.ts";
import { ENGINE_LIST_REUSE_MS, ProviderRegistry } from "../harness/registry.ts";
import { createDispatchClaims } from "../host/dispatch-claims.ts";
import { createRunOwners } from "../host/run-owner.ts";
import { ReplayBuffer } from "../host/sse-replay.ts";
import { standInAmong } from "../host/stand-in-guard.ts";
import { SUGGESTION_MAX_AGE_MS, suggestedSelection } from "../host/suggested-selection.ts";
import { createTeamPresenceHost } from "../host/team-presence-host.ts";
import { hostedModelPolicy } from "../hosted-models.ts";
import { LiveTurns } from "../live-turns.ts";
import { lastRowAt } from "../message-db.ts";
import { pickBotName } from "../names.ts";
import { newBotDefaultsSchema, botSkillTemplateSchema } from "../new-bot-defaults.ts";
import { PersonStops } from "../person-stops.ts";
import { profileRevision, profileSnapshot } from "../profile-revision.ts";
import { recordProfileChange, flushProfileHistory, soulChanges, readHistory } from "../profile-versions.ts";
import { ownerOrAdmin } from "../request-auth.ts";
import { githubAudience } from "../routes/github-sign-in.ts";
import { localRoutineAuthors } from "../routine-authors.ts";
import { routineModelRefusal } from "../routine-input.ts";
import { routineLendRefusal } from "../routine-lending.ts";
import { routineRunLimits } from "../routine-run-limits.ts";
import { routineRunsFor, routineHistoryFor } from "../routine-run-window.ts";
import { RoutineManager } from "../routines.ts";
import { fetchSkillFromSource, skillImportToken } from "../skill-fetch.ts";
import { parseSkillMd, scanSkillText } from "../skills.ts";
import { Store } from "../store.ts";
import { refusalText } from "../user-errors.ts";
import { IncomingMessage } from "node:http";
import { z } from "zod";
import type { ServerResponse } from "node:http";
import type { Message } from "../store.ts";
import type { RoutineRun, RoutineRunTrigger } from "../routines.ts";
import type { ResolvedSender } from "../../shared/wire.ts";
import type { CardAnswerer } from "../../shared/wire.ts";
import { PASS, type RouteEntry } from "./table.ts";

export interface BotPageRouteDeps {
  store: Store;
  coordinator: Coordinator;
  routines: () => RoutineManager | null;
  hiddenRoutineTarget: (body: unknown, visible: VisibleSet) => string | null;
  ownHome: { owner: (auth: RequestAuth) => auth is Extract<RequestAuth, { kind: "session"; }>; ownServer: () => import("../person-key.ts").OwnServer; takesMove: () => boolean; here: () => boolean; };
  routineLending: () => boolean;
  routineModelChecks: RoutineModelChecks;
  actorKey: (auth: RequestAuth & { kind: "session"; }) => string;
  CLOUD_NOBODY_KEY: "cloud:nobody";
  withRoutineWriter: <T>(writer: string, work: () => T) => T;
  cloudRoutineAuthors: RoutineAuthors | null;
  cloudOwnerSession: (auth: RequestAuth) => boolean;
  moveFreeze: { frozen: () => boolean; cloud: () => string | null; place: () => string | null; refusal: () => string | null; screen(path: string): string | null; hold(start: () => void, stop: () => void): void; assertTurns(): void; refuses(method: string, path: string): string | null; freeze(cloud: string | null, named?: string | null): void; forget(): boolean; lifts: () => boolean; unfreeze(): boolean; };
  CLOUD_HOME: any;
  ownerStartedRoutineRuns: Set<string>;
  CLOUD_OWNER_KEY: string | null;
  CLOUD_OUTSIDE_KEY: "cloud:outside";
  CLOUD_TEAM: any;
  cloudOwnerPerson: (person: string | undefined) => boolean;
  openEventFeed: (req: IncomingMessage, res: ServerResponse, auth: RequestAuth, subscribe: (writer: EventWriter) => void, onClose: () => void) => void;
  streamView: (auth: RequestAuth, viewer?: Viewer) => StreamView;
  cursorSeq: (raw: string | string[] | undefined) => number | null;
  lastSeq: () => number;
  replayBuffer: ReplayBuffer;
  botFrames: { send(bot: BotRecord, threadId?: string, extra?: object): void; resumable: (since: number, threadFrames: boolean) => boolean; };
  threadFramesFor: (client: SseClient) => boolean;
  audienceChangedAt: () => number;
  STREAM_ID: string;
  streamJson: (client: SseClient, event: ReplayFrame, ownGroups?: OwnGroupFrames, projected?: Map<Record<string, unknown>, string>) => string | null;
  sseClients: ReturnType<typeof createTeamPresenceHost>["streams"];
  cfg: AppConfig;
  registry: ProviderRegistry;
  broadcast: (payload: Record<string, unknown>, options?: { adminOnly?: boolean; person?: string; frames?: BotFrameForm; }) => void;
  configStatus: () => { language: string; computerName: string; everyBotRules: string; rooms: { turnTimeoutMinutes: number; }; mcp: { callTimeoutMinutes: number; }; automaticRecovery: { enabled: boolean; backup?: ModelSelection; }; threadTitles: { model: { instanceId: string; model: string; } | null; followUp: boolean; instances: string[]; }; cacheKeepWarm: { enabled: boolean; windowMinutes: number; }; teammateSkills: "off" | "ask" | "apply"; newBots: { effort: "none" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"; } | { effort?: undefined; }; threads: { eventLogRetentionDays?: number | undefined; eventLogMaxBytes?: number | undefined; maxConcurrentPerBot: number; }; localVm: { mode: "shared" | "per-bot" | "pool"; maxInstances: number; idleTimeoutMinutes: number; preserveInstalledApps: boolean; }; features: { skillAuthoring: boolean; skillReview: boolean; skillReviewSteps: number; skillsLibrary: boolean; shareLearnedSkills: import("../skill-share.ts").ShareLearnedSkillsMode; showToolCalls: boolean; browser: boolean; sharedComputers: boolean; claudeUserMcp: boolean; continueAfterLimit: boolean; claudeUserSkills: boolean; autoRecall: boolean; roomMemoryCapture: boolean; parallelRoomJobs: boolean; savedSteps: boolean; savedStepsHere: boolean; skillBurger: boolean; threadTabs: boolean; suggestedReplies: boolean; promotions: boolean; allPlaces: boolean; roomFeed: boolean; roomFeedSince: number; }; onboarding: { firstTurnAt?: string | undefined; completedAt: string; version: number; reelSeen: boolean; hintsSeen: string[]; }; browserEngine: { kind: "engine" | "unavailable"; reason?: string; installable?: boolean; version?: string; chrome?: string; noChrome?: true; installing?: boolean; installError?: string; myChrome: boolean; proxyConfigured?: boolean; proxySaved?: boolean; myChromeOn?: { name: string; device: "PC" | "Mac" | "computer"; online: boolean; }; myChromeLendable?: true; serverSites?: boolean; idleTimeoutMinutes?: number; engine: "agent-browser" | "chrome"; desktopView?: true; }; browserProfiles: { attachedChrome?: true | undefined; name: string; id: string; browser?: "chrome" | undefined; partitionId?: string | undefined; }[]; signIn: { admins: string[]; members: string[]; }; membership: { authority: "local" | "portal"; pairingCodes: boolean; peopleUrl?: string; }; workspaceBanner: import("../routes/workspace-banner.ts").BannerSummary | null; team?: { cloudPage?: string | undefined; id: any; name: any; } | undefined; routineLending?: boolean | undefined; cloudHome?: boolean | undefined; budgets: { warnAtPercent?: number | undefined; monthlyUsd?: number | undefined; }; billing: { currency: string; prices: Record<string, { inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion?: number; }>; }; decisions: { retentionDays: number; }; safetyFloor: { enabled: boolean; }; privacy: import("../../shared/privacy.ts").PrivacyStatus; openaiCompat: { customHeaders?: import("../drivers/openai-compat-headers.ts").OpenAICompatCustomHeadersSummary | undefined; url: string; configured: boolean; last4?: string; }; composio: { configured: boolean; mode: "self-hosted" | "managed" | "unavailable"; last4?: string; }; box: { configured: boolean; included?: true; }; vps: { memoryGb: number; cpus: number; configured: boolean; sshAlias: string; servers: import("../vps-config.ts").VpsServer[]; }; opencodeGo: { providerKeys: string[]; configured: boolean; last4?: string; }; tts: { hearLanguage?: string | undefined; hearWith?: "elevenlabs" | undefined; playbackRate?: 1 | 2 | 0.75 | 1.25 | 1.5 | 1.75 | undefined; everyReply?: true | undefined; included?: true | undefined; fishSynthesis?: { temperature?: number | undefined; topP?: number | undefined; speed?: number | undefined; mp3Bitrate?: 64 | 128 | undefined; } | undefined; fishModel?: "s2.1-pro" | "s2.1-pro-free" | "drama-3" | undefined; configured: boolean; ready: boolean; voice: string; provider: "deepseek" | "xai" | "openai" | "elevenlabs" | "fish" | "system" | "chatterbox" | "gemini" | "cartesia"; baseUrl: string; model: string; }; decider: { enabled: boolean; jobs: { turnEffort?: true | undefined; roomRouting: boolean; }; included?: true | undefined; sharedKey?: true | undefined; keySource?: "shared" | "own" | undefined; configured: boolean; model?: string | undefined; api?: "systemone" | "decisions" | "chat" | undefined; baseUrl?: string | undefined; chosen: "jev"; provider: import("../decider/types.ts").DeciderProvider; } | { enabled: boolean; jobs: { turnEffort?: true | undefined; roomRouting: boolean; }; included?: true | undefined; sharedKey?: true | undefined; keySource?: "shared" | "own" | undefined; configured: boolean; model?: string | undefined; api?: "systemone" | "decisions" | "chat" | undefined; baseUrl?: string | undefined; chosen: "openrouter"; provider: import("../decider/types.ts").DeciderProvider; } | { enabled: boolean; jobs: { turnEffort?: true | undefined; roomRouting: boolean; }; included?: true | undefined; sharedKey?: true | undefined; keySource?: "shared" | "own" | undefined; configured: boolean; model?: string | undefined; api?: "systemone" | "decisions" | "chat" | undefined; baseUrl?: string | undefined; provider: import("../decider/types.ts").DeciderProvider; }; helpers: { extraction: { provider?: import("../decider/accounts.ts").HelperAccount["provider"]; included?: true; ready: boolean; }; workersAiAccountId?: string | undefined; sharedKey?: true | undefined; own: { jev: boolean; workersAi: boolean; openrouter: boolean; }; }; imageGen: { provider: "custom" | "modelgo" | "xai" | "openai" | "openrouter" | "gemini" | "higgsfield"; configured: boolean; model: string; primary: { configured: boolean; provider: import("../../shared/image-generation.ts").ImageProvider; model: string; }; fallback: { configured: boolean; provider: import("../../shared/image-generation.ts").ImageProvider; model: string; } | null; ready: boolean; auto: boolean; maxPerTurn: number; complexity: "low" | "medium" | "high" | undefined; customUrl: string; customModel: string; openaiConfigured: boolean; xaiConfigured: boolean; customKeyConfigured: boolean; geminiConfigured: boolean; openrouterConfigured: boolean; connections: Record<"modelgo" | "xai" | "openai" | "openrouter" | "gemini", boolean>; }; videoGen: { provider: "modelgo" | "xai" | "openrouter" | "gemini"; model: string; ready: boolean; auto: boolean; connections: Record<"modelgo" | "xai" | "openai" | "openrouter" | "gemini", boolean>; maxPerTurn: number; dailyUsd: number; }; savedKeys: { ttsKey: { configured: boolean; last4?: string; }; fishAudioKey: { configured: boolean; last4?: string; }; geminiTtsKey: { configured: boolean; last4?: string; }; cartesiaTtsKey: { configured: boolean; last4?: string; }; jevApiKey: { configured: boolean; last4?: string; }; openrouterDeciderKey: { configured: boolean; last4?: string; }; workersAiToken: { configured: boolean; last4?: string; }; customDeciderKey: { configured: boolean; last4?: string; }; openaiImageApiKey: { configured: boolean; last4?: string; }; customImageApiKey: { configured: boolean; last4?: string; }; geminiImageApiKey: { configured: boolean; last4?: string; }; openaiLiveKey: { configured: boolean; last4?: string; }; }; live: import("../../shared/live-call-wire.ts").LiveSettings; profile: MemberProfile; managedPolicy: { team?: true | undefined; organizationName: string; version: number; companyModelsOnly: boolean; allowedEngines: string[] | "all"; mcp: { allowCustom: boolean; allowlist: string[]; }; computers: { thisComputer: boolean; localVm: boolean; box: boolean; vps: boolean; }; remoteAccess: boolean; apps?: { allowAll: boolean; allowlist: string[]; } | undefined; } | null; botSandbox?: import("../../shared/bot-sandbox.ts").BotSandboxStatus; xai: { configured: boolean; last4?: string; }; mistral: { configured: boolean; last4?: string; }; minimax: { configured: boolean; last4?: string; }; cerebras: { configured: boolean; last4?: string; }; groq: { configured: boolean; last4?: string; }; greenference: { configured: boolean; last4?: string; }; modelgo: { configured: boolean; last4?: string; }; meta: { configured: boolean; last4?: string; }; deepseek: { configured: boolean; last4?: string; }; xResearch: { included: boolean; unavailable?: true; }; treg: { configured: boolean; last4?: string; }; anthropic: { everyClaudeBot: boolean; configured: boolean; last4?: string; }; openai: { configured: boolean; last4?: string; }; openrouter: { configured: boolean; last4?: string; }; fleet: { available: boolean; }; toolGroups: ("email" | "images" | "meetings" | "data" | "pages")[]; edition: { license?: { graceEndsAt?: string | undefined; expiresAt: string; expiresInDays: number; } | undefined; edition: "oss" | "enterprise"; features: string[]; }; routinesUnreadable?: boolean | undefined; cloudStarter: boolean; waitingForRoom: boolean; planTurns: { running: number; waiting: number; refusedAt?: number; refused?: import("../host/starter-caps.ts").PlanLimitReason; } | undefined; awakeLimit: number | undefined; pausedBots: string[]; pausedByPerson: import("../host/bot-holds.ts").PausedState; heldBots: string[]; };
  defaultSelection: (saved?: ModelSelection | null, instances?: readonly SelectableInstance[]) => Promise<ModelSelection>;
  hostedModels: ReturnType<typeof hostedModelPolicy>;
  selectableInstances: <T extends SelectableInstance>(instances: readonly T[]) => T[];
  selectionContext: { company: (instanceId: string) => boolean; refusal: (instance: SelectableInstance) => any; answered: (instance: SelectableInstance) => boolean | undefined; };
  wireBot: (bot: BotRecord, onlyThreadId?: string) => WireBot;
  previewSystemPrompt: (bot: BotRecord) => Promise<{ sections: import("../system-prompt.ts").PromptSection[]; totalBytes: number; approxTokens: number; heavy: boolean; note: string; }>;
  botOverview: (bot: BotRecord, shown?: { routine(routine: Routine): boolean; run(run: RoutineRun): boolean; }) => Promise<BotOverview>;
  requestedTaskBot: (botId: string, rawThreadId: unknown) => BotRecord;
  cloudCardRefusal: (auth: RequestAuth & { kind: "session"; }) => string | null;
  cardAnswererFor: (auth: RequestAuth) => CardAnswerer;
  guardedRequestSnapshot: (botId: string, threadId: string, sendId: string) => { messageId: string; activeLeafId: string | null; phase: string; activeTurnId: string | null; executionId: string | null; messages: (Record<string, unknown> | Message)[]; };
  directRequestOwners: Map<string, { generation: string; messageId?: string; generations: Set<string>; turnId: string | null; stopped?: boolean; automation?: RoutineRunTrigger; automationRunId?: string; origin?: WorkOrigin; personLine?: true; kind?: TurnKind; gmailDrafts?: Set<string>; checkBack?: { id: string; ownerLine: string; }; }>;
  runOwners: ReturnType<typeof createRunOwners>;
  runActor: (auth: RequestAuth) => import("../host/run-owner.ts").Actor;
  handoffs: Handoffs;
  personStops: PersonStops;
  liveTurns: LiveTurns;
  directTurnDispatchClaims: ReturnType<typeof createDispatchClaims>;
  messageSender: (auth: RequestAuth) => ResolvedSender | undefined;
  idleThreads: { free: (botId: string, threadId: string) => void; unheld(): Array<{ threadId: string; botId: string; }>; stopping(botId: string, threadId: string): () => void; };
  interruptDirectThread: (botId: string, threadId: string, cause?: string) => Promise<void>;
  viewerFor: (auth: RequestAuth) => Viewer;
  visibleTo: (viewer: Viewer) => VisibleSet;
}

export function createBotPageRoutes(deps: BotPageRouteDeps): RouteEntry[] {
  const { store, coordinator, hiddenRoutineTarget, ownHome, routineLending, routineModelChecks } = deps;
  const { actorKey, CLOUD_NOBODY_KEY, withRoutineWriter, cloudRoutineAuthors, cloudOwnerSession, moveFreeze } = deps;
  const { CLOUD_HOME, ownerStartedRoutineRuns, CLOUD_OWNER_KEY, CLOUD_OUTSIDE_KEY, CLOUD_TEAM, cloudOwnerPerson } = deps;
  const { openEventFeed, streamView, cursorSeq, replayBuffer, botFrames, threadFramesFor } = deps;
  const { STREAM_ID, streamJson, sseClients, cfg, registry, broadcast } = deps;
  const { configStatus, defaultSelection, hostedModels, selectableInstances, selectionContext, wireBot } = deps;
  const { previewSystemPrompt, botOverview, requestedTaskBot, cloudCardRefusal, cardAnswererFor, guardedRequestSnapshot } = deps;
  const { directRequestOwners, runOwners, runActor, handoffs, personStops, liveTurns } = deps;
  const { directTurnDispatchClaims, messageSender, idleThreads, interruptDirectThread, viewerFor, visibleTo } = deps;

  const routineBodyRefusal = (auth: RequestAuth, visible: ReturnType<BotPageRouteDeps["visibleTo"]>, body: unknown, existing?: Routine): { status: number; error: string } | null => {
    const hidden = hiddenRoutineTarget(body, visible), notYours = null, elsewhere = standInAmong(store.standIns, [(body as { botId?: unknown } | null)?.botId]); if (elsewhere) return { status: 409, error: elsewhere.error };
    return hidden ? { status: 404, error: hidden } : notYours ?? routineLendRefusal(body, existing, ownHome.owner(auth), routineLending()) ?? routineModelRefusal(body, routineModelChecks, existing);
  };
  return [
    {
      method: "GET",
      path: "/api/team-map",
      handler: async ({ res, auth, json }) => {
        const visible = visibleTo(viewerFor(auth));
        const mapped = new Set(store.bots.filter((bot) => !bot.hidden && visible.bot(bot.id)).map((bot) => bot.id));
        const collaborations = store.groups
          .filter(
            (group) =>
              group.dm === true &&
              group.memberIds.length === 2 &&
              group.memberIds.every((botId) => mapped.has(botId)),
          )
          .map((group) => ({
            groupId: group.id,
            botIds: [group.memberIds[0], group.memberIds[1]] as [string, string],
            lastAt: lastRowAt(group.threadId) ?? group.createdAt,
          }))
          .sort((a, b) => b.lastAt - a.lastAt);
        const handoffs = coordinator.liveEdges()
          .filter((edge) =>
            mapped.has(edge.sourceBotId)
            && mapped.has(edge.targetBotId)
            && (!edge.groupId || visible.group(edge.groupId)));
        const links = (state: "queued" | "running") =>
          handoffs.flatMap(({ state: edgeState, ...link }) => edgeState === state ? [link] : []);
        return json(res, 200, {
          collaborations,
          queued: links("queued"),
          running: links("running"),
        });
      },
    },
    {
      method: "GET",
      path: "/api/routines",
      handler: async ({ res, url, auth, json }) => {
        const visible = visibleTo(viewerFor(auth));
        const routines = deps.routines()!;
        return json(res, 200, {
          routines: routines.listRoutines().filter((routine) => routineVisible(routine, visible)).map((routine) => routineForViewer(routine, visible)),
          runs: routineRunsFor((from, to) => routines.listRuns(from, to), url.searchParams).filter((run) => routineRunVisible(run, visible)), ...routineHistoryFor(routines, url.searchParams, (routine) => routineVisible(routine, visible)), runLimits: routineRunLimits(),
        });
      },
    },
    {
      method: "POST",
      path: "/api/routines",
      handler: async ({ req, res, auth, json, readBody }) => {
        const visible = visibleTo(viewerFor(auth));
        const routines = deps.routines()!;
        const body = await readBody(req);
        const refused = routineBodyRefusal(auth, visible, body); if (refused) return json(res, refused.status, { error: refused.error });
        const writer = auth.kind === "session" ? actorKey(auth) : CLOUD_NOBODY_KEY;
        const routine = withRoutineWriter(writer, () => routines.create(body));
        if (cloudRoutineAuthors && cloudOwnerSession(auth)) cloudRoutineAuthors.record(routine.id, routine);
        cloudRoutineAuthors?.wrote(routine.id, writer);
        return json(res, 201, { routine });
      },
    },
    {
      method: "GET",
      path: "/api/routines/wake",
      handler: async ({ res, json }) => json(res, 200, moveFreeze.frozen() ? { hold: false } : deps.routines()!.wakeHold()),
    },
    {
      method: "POST",
      path: /^\/api\/routines\/([\w-]+)\/run$/,
      handler: async ({ res, auth, json }, routineMatch) => {
        const run = deps.routines()!.runNow(routineMatch![1]);
        if (run && (CLOUD_HOME ? cloudOwnerSession(auth) : ownerOrAdmin(auth))) { if (ownerStartedRoutineRuns.size >= 2_000) ownerStartedRoutineRuns.delete(ownerStartedRoutineRuns.values().next().value!); ownerStartedRoutineRuns.add(run.id); }
        return run ? json(res, 201, { run }) : json(res, 404, { error: "no such routine" });
      },
    },
    {
      method: "PATCH",
      path: /^\/api\/routines\/([\w-]+)$/,
      handler: async ({ req, res, auth, json, readBody }, routineMatch) => {
        const visible = visibleTo(viewerFor(auth));
        const routines = deps.routines()!;
        const body = await readBody(req);
        const refused = routineBodyRefusal(auth, visible, body, routines.listRoutines().find((candidate) => candidate.id === routineMatch![1])); if (refused) return json(res, refused.status, { error: refused.error });
        const authors = cloudRoutineAuthors ?? localRoutineAuthors;
        const before = authors ? routines.listRoutines().find((candidate) => candidate.id === routineMatch![1]) : undefined;
        const wasOwners = Boolean(before && authors?.authored(before.id, before));
        const previous = cloudRoutineAuthors?.writer(routineMatch![1]);
        // A fingerprint that no longer matches means someone else changed what the routine runs; only the owner rewriting its instructions renews it.
        const ownerWriterOnly = CLOUD_OWNER_KEY !== null && previous === CLOUD_OWNER_KEY && !cloudRoutineAuthors?.recorded(routineMatch![1]);
        const ownerAuthors = cloudOwnerSession(auth) && (wasOwners || ownerWriterOnly ||
          (body && typeof body === "object" && "prompt" in body));
        const writer = ownerAuthors && CLOUD_OWNER_KEY ? CLOUD_OWNER_KEY
          : previous === CLOUD_OUTSIDE_KEY && !(body && typeof body === "object" && "prompt" in body) ? previous
          : auth.kind === "session" && (!cloudOwnerSession(auth) || (CLOUD_TEAM && previous === CLOUD_OUTSIDE_KEY)) ? actorKey(auth)
            : previous && !cloudOwnerPerson(previous) ? previous : CLOUD_NOBODY_KEY;
        const routine = withRoutineWriter(writer, () => routines.update(routineMatch![1], body));
        if (routine && cloudRoutineAuthors) {
          if (!cloudOwnerSession(auth)) cloudRoutineAuthors.forget(routine.id);
          else if (ownerAuthors) cloudRoutineAuthors.record(routine.id, routine);
          cloudRoutineAuthors.wrote(routine.id, writer);
        }
        return routine ? json(res, 200, { routine }) : json(res, 404, { error: "no such routine" });
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/routines\/([\w-]+)$/,
      handler: async ({ res, json }, routineMatch) => {
        const removed = deps.routines()!.remove(routineMatch![1]);
        if (removed) (cloudRoutineAuthors ?? localRoutineAuthors)?.remove(routineMatch![1]);
        return removed ? json(res, 200, { ok: true }) : json(res, 404, { error: "no such routine" });
      },
    },
    {
      method: "POST",
      path: "/api/routine-runs/seen-all",
      handler: async ({ res, auth, json }) => {
        const visible = visibleTo(viewerFor(auth));
        return json(res, 200, { runs: deps.routines()!.markAllSeen((run) => routineVisible(run, visible)) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/routine-runs\/([\w-]+)\/(cancel|seen)$/,
      handler: async ({ res, json }, runMatch) => {
        const routines = deps.routines()!;
        const run = runMatch![2] === "cancel"
          ? await routines.cancelRun(runMatch![1])
          : routines.markSeen(runMatch![1]);
        return run ? json(res, 200, { run }) : json(res, 404, { error: "no such active run" });
      },
    },
    {
      method: "GET",
      path: "/api/events",
      handler: async ({ req, res, url, auth }) => {
        const viewer = viewerFor(auth);
        const lastSeq = deps.lastSeq();
        const audienceChangedAt = deps.audienceChangedAt();
        let active: SseClient | undefined;
        return openEventFeed(req, res, auth, writer => {
          const client: SseClient = {
            ...writer, ...streamView(auth, viewer),
            sessionId: auth.kind === "session" ? auth.session.id : undefined,
            screens: url.searchParams.get("screens") !== "off", threadFrames: url.searchParams.get("frames") === "thread", appWindow: url.searchParams.get("window") === "1",
          };
          active = client;
          const since = cursorSeq(req.headers["last-event-id"]) ?? cursorSeq(url.searchParams.get("since") ?? undefined);
          const resumed = since !== null && since <= lastSeq && replayBuffer.covers(since, lastSeq)
            && botFrames.resumable(since, threadFramesFor(client))
            && !(viewer.kind === "member" && audienceChangedAt > 0 && since <= audienceChangedAt);
          if (!client.send("hello", JSON.stringify({ kind: "hello", cursor: `${STREAM_ID}:${lastSeq}`, resumed } satisfies ServerFrame))) return;
          if (resumed) {
            for (const buffered of replayBuffer) {
              if (buffered.seq <= since) continue;
              const json = streamJson(client, buffered);
              if (json !== null && !client.send(buffered.kind, json, `${STREAM_ID}:${buffered.seq}`)) return;
            }
          }
          sseClients.add(client);
        }, () => { if (active) sseClients.delete(active); });
      },
    },
    {
      method: "GET",
      path: "/api/bot-defaults",
      handler: async ({ res, url, json }) => {
        const defaults = structuredClone(cfg.newBotDefaults ?? newBotDefaultsSchema.parse({})), reused = (ms: number) => registry.describe({ reuse: { ms, maxAgeMs: SUGGESTION_MAX_AGE_MS, changed: () => broadcast({ kind: "config", ...configStatus() }) } }), modelSelection = await suggestedSelection({ reused: (age) => reused(age.ms), fresh: () => registry.describe(), select: (instances) => defaultSelection(undefined, instances) });
        const checker = url.searchParams.get("checker") === "1" && !hostedModels ? otherProviderSelection(selectableInstances<SelectableInstance>(await reused(ENGINE_LIST_REUSE_MS)), defaults.profile.modelSelection?.instanceId ? defaults.profile.modelSelection : modelSelection, selectionContext) : undefined;
        return json(res, 200, { defaults, modelSelection, suggestedName: pickBotName(store.bots.map(bot => bot.name)), ...(checker === undefined ? {} : { checkerModelSelection: checker }) });
      },
    },
    {
      method: "POST",
      path: "/api/bot-defaults/skills/preview",
      handler: async ({ req, res, auth, json, readBody }) => {
        const checked = z.object({ source: z.string().min(1).max(2000) }).strict().safeParse(await readBody(req));
        if (!checked.success) return json(res, 400, { error: checked.error.message });
        const input = checked.data;
        const fetched = await fetchSkillFromSource(input.source, fetch, undefined, () => skillImportToken(githubAudience(auth, Boolean(CLOUD_TEAM))));
        if ("error" in fetched) return json(res, 422, { error: fetched.error });
        const skills = [];
        for (const skill of fetched.skills) {
          const text = skill.files.find(file => file.path === "SKILL.md")?.content.toString("utf8");
          if (text === undefined) continue;
          const parsed = parseSkillMd(text);
          if ("error" in parsed) return json(res, 422, { error: parsed.error });
          const extra = skill.files.length - 1, skippedWarnings = extra > 0 ? [`${extra} supporting file${extra === 1 ? "" : "s"} left out — a skill added while making a bot keeps only SKILL.md; import it from the bot's Skills afterwards for the whole folder`] : [];
          const template = botSkillTemplateSchema.safeParse({ name: parsed.name, description: parsed.description, source: skill.source, text,
            enabled: false, warnings: [...scanSkillText(text), ...skippedWarnings] });
          if (!template.success) return json(res, 422, { error: template.error.message });
          skills.push(template.data);
        }
        return json(res, 200, { skills });
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/soul$/,
      handler: async ({ res, json }, m) => {
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const soul = bot.soul ?? "";
        const drift = readSoulDrift(bot.id, soul, bot.soulHash ?? "");
        return json(res, 200, {
          soul,
          revision: profileRevision(bot),
          bytes: Buffer.byteLength(soul, "utf8"),
          limit: BOT_PROFILE_LIMITS.soul,
          file: soulFile(bot.id),
          drift: drift.drift,
          ...(drift.drift ? { fileText: drift.fileText } : {}),
        });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/soul\/apply-file$/,
      handler: async ({ req, res, json, readBody }, m) => {
        const body = await readBody(req);
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        if (body?.expectedRevision !== profileRevision(bot)) {
          return json(res, 409, { error: "This bot's profile changed; reload and look again" });
        }
        const drift = readSoulDrift(bot.id, bot.soul ?? "", bot.soulHash ?? "");
        if (!drift.drift) return json(res, 409, { error: "SOUL.md matches the record; nothing to apply" });
        if (typeof body?.fileText !== "string" || body.fileText !== drift.fileText) {
          return json(res, 409, { error: "SOUL.md changed since you read it; reload and look again" });
        }
        const parsed = parseBotProfilePatch({ soul: drift.fileText });
        if (!parsed.ok) return json(res, 400, { error: parsed.error });
        // store.bot() returns the live record and setSoul mutates it in place: snapshot before the call.
        const beforeProfile = profileSnapshot(bot);
        const updated = store.setSoul(bot.id, parsed.patch.soul ?? "");
        if (!updated) return json(res, 404, { error: "no such bot" });
        recordProfileChange(bot.id, "file", "ui", beforeProfile, profileSnapshot(updated));
        const visible = wireBot(updated);
        broadcast({ kind: "bot", bot: visible });
        return json(res, 200, { bot: visible });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/soul\/discard-file$/,
      handler: async ({ req, res, json, readBody }, m) => {
        const body = await readBody(req);
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        if (body?.expectedRevision !== profileRevision(bot)) {
          return json(res, 409, { error: "This bot's profile changed; reload and look again" });
        }
        const drift = readSoulDrift(bot.id, bot.soul ?? "", bot.soulHash ?? "");
        if (!drift.drift || typeof body?.fileText !== "string" || body.fileText !== drift.fileText) {
          return json(res, 409, { error: "SOUL.md changed since you read it; reload and look again" });
        }
        writeSoulMirror(bot.id, bot.soul ?? "");
        const updated = store.patchBot(bot.id, { soulDrift: false }) ?? bot;
        const visible = wireBot(updated);
        broadcast({ kind: "bot", bot: visible });
        return json(res, 200, { bot: visible });
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/system-prompt$/,
      handler: async ({ res, json }, m) => {
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, await previewSystemPrompt(bot));
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/overview$/,
      handler: async ({ res, auth, json }, m) => {
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const visible = visibleTo(viewerFor(auth));
        return json(res, 200, await botOverview(bot, { routine: (routine) => routineVisible(routine, visible), run: (run) => routineRunVisible(run, visible) }));
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/history$/,
      handler: async ({ res, url, json }, m) => {
        const botId = m![1];
        if (!store.bot(botId)) return json(res, 404, { error: "no such bot" });
        // Profile rows land asynchronously; flush so a client sees its own change.
        await flushProfileHistory(botId);
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 100));
        const full = url.searchParams.get("full") === "1";
        const rows = url.searchParams.get("view") === "changes" ? soulChanges(botId, readHistory(botId, limit)) : readHistory(botId, limit).map((row) => {
          if (full || row.field !== "soul") return row;
          const rest: typeof row = { ...row };
          delete rest.before;
          delete rest.after;
          return rest;
        });
        const bot = store.bot(botId);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { rows, revision: profileRevision(bot) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/history\/rollback$/,
      handler: async ({ req, res, json, readBody }, m) => {
        const body = await readBody(req);
        await flushProfileHistory(m![1]);
        const bot = store.bot(m![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        if (body?.expectedRevision !== profileRevision(bot)) {
          return json(res, 409, { error: "This bot's profile changed; reload history before undoing" });
        }
        const row = typeof body?.id === "string"
          ? readHistory(bot.id, Number.MAX_SAFE_INTEGER).find((r) => r.id === body.id && r.field === "soul")
          : undefined;
        if (!row || row.field !== "soul" || typeof row.before !== "string") {
          return json(res, 400, { error: "rollback is available for SOUL.md entries only" });
        }
        if (!row.canRestore) {
          return json(res, 400, { error: row.restoreUnavailableReason });
        }
        const parsed = parseBotProfilePatch({ soul: row.before });
        if (!parsed.ok) return json(res, 400, { error: parsed.error });
        const before = profileSnapshot(bot);
        const updated = store.setSoul(bot.id, parsed.patch.soul ?? "");
        if (!updated) return json(res, 404, { error: "no such bot" });
        recordProfileChange(bot.id, "user", "rollback", before, profileSnapshot(updated));
        const visible = wireBot(updated);
        broadcast({ kind: "bot", bot: visible });
        return json(res, 200, { bot: visible });
      },
    },
    {
      method: "PATCH",
      path: /^\/api\/bots\/([\w-]+)\/cards\/([\w-]+)$/,
      handler: async ({ req, res, auth, json, readBody }, m) => {
        const body = await readBody(req);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return json(res, 400, { error: "body must be a JSON object" });
        }
        const bot = requestedTaskBot(m![1], body.threadId);
        const existing = store.messagesFor(bot.threadId).find((msg) => msg.id === m![2]);
        if (!existing?.card) return json(res, 404, { error: "no such card" });
        if (existing.card.requestId) {
          return json(res, 409, { error: "request cards must be answered through the approval endpoint" });
        }
        const cloudRefusal = CLOUD_HOME && body.answered !== undefined && auth.kind === "session" ? cloudCardRefusal(auth) : null;
        if (cloudRefusal) return json(res, 403, refusalText(cloudRefusal));
        if (Object.keys(body).some((key) => key !== "answered" && key !== "dismissed" && key !== "threadId")) {
          return json(res, 400, { error: "only answered and dismissed may be changed" });
        }
        if (body.answered !== undefined && typeof body.answered !== "string") {
          return json(res, 400, { error: "answered must be a string" });
        }
        if (body.dismissed !== undefined && typeof body.dismissed !== "boolean") {
          return json(res, 400, { error: "dismissed must be true or false" });
        }
        const patched = store.patchMessage(bot.threadId, m![2]!, {
          card: {
            ...existing.card,
            ...(body.answered !== undefined ? { answered: body.answered } : {}),
            ...(body.dismissed !== undefined ? { dismissed: body.dismissed } : {}),
            ...(body.answered !== undefined ? { answeredBy: cardAnswererFor(auth) } : {}),
          },
        });
        return json(res, 200, { message: patched });
      },
    },
    ...(["GET", "POST"] as const).map((method): RouteEntry => ({
      method,
      path: /^\/api\/bots\/([\w-]+)\/requests\/([A-Za-z0-9_-]{16,80})(\/interrupt)?$/,
      handler: async ({ req, res, url, auth, json, readBody }, m) => {
        if (method === "GET" ? m![3] : !m![3]) return PASS;
        const body = method === "GET" ? { threadId: url.searchParams.get("threadId") } : await readBody(req);
        const id = z.string().regex(/^[\w-]+$/);
        const parsed = (method === "GET" ? z.object({ threadId: id }).strict() : z.object({
          threadId: id, messageId: id, expectedActiveLeafId: id.nullable(),
          expectedTurnId: z.string().min(1).max(200).nullable(), expectedExecutionId: id.nullable(),
        }).strict()).safeParse(body);
        if (!parsed.success) return json(res, 400, { error: "A pinned thread and exact request snapshot are required" });
        const threadId = parsed.data.threadId;
        const snapshot = guardedRequestSnapshot(m![1], threadId, m![2]);
        res.setHeader("cache-control", "private, no-store");
        if (method === "GET") return json(res, 200, snapshot);
        assertRequestTarget(snapshot, body);
        const owner = directRequestOwners.get(threadId);
        if (snapshot.phase === "untracked" || !owner || owner.messageId !== snapshot.messageId) {
          return json(res, 409, { error: "This continuation cannot be safely stopped from this interface", code: "guarded_request_untracked" });
        }
        if (snapshot.phase === "settled") throw requestConflict("This request has already settled"); const notYours = runOwners.stopRefusal(threadId, runActor(auth)); if (notYours) return json(res, 403, { error: notYours, code: "stop_not_yours" });
        // No await between comparing the exact lease and revoking it.
        owner.stopped = true;
        handoffs.stoppedByPerson(threadId); personStops.stop(threadId, liveTurns.running(threadId), directTurnDispatchClaims.has(threadId), messageSender(auth));
        const free = idleThreads.stopping(m![1], threadId); await interruptDirectThread(m![1], threadId); free();
        return json(res, 200, { ok: true, outcome: "stopped" });
      },
    })),
  ];
}
