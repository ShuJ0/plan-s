import { z, type ZodString } from "zod";
import * as cloudComputer from "../cloud-computer-provider.ts";
import type { ComputerControl } from "../computer-control.ts";
import { isValidSshAlias, localVmBackendKind, localVmEffectiveMode, localVmMaxInstances, localVmMode, localVmResources, perBotLocalVmLimitProblem, type AppConfig } from "../config.ts";
import {
  containerComputerAction,
  containerComputerExists,
  containerComputerScreenshot,
  containerComputerStatus,
  SHARED_LOCAL_VM_TARGET,
  type LocalVmTarget,
  type Runtime,
} from "../container-computer.ts";
import { localVmCommands, type LocalVmBackend } from "../local-vm-backend.ts";
import { viewerTargetId } from "../../shared/desktop-viewer.ts";
import { localVmViewerStatus } from "../desktop-viewer-targets.ts";
import { keepFirefoxProfileBeforeRemove } from "../local-vm-profiles.ts";
import type { ComputerIdleTimer } from "../computer-idle.ts";
import type { LocalVmLease } from "../local-vm-lease.ts";
import { redactSecretsInText } from "../redact.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RoutineManager } from "../routines.ts";
import type { SessionRegistry } from "../sessions.ts";
import { sectionKey, type BotRecord, type Store } from "../store.ts";
import { teamComputerAssignment, teamComputerCreate, teamComputerOwner, type TeamComputerRecord, type TeamComputers } from "../team-computers.ts";
import * as vps from "../vps-computer.ts";
import { vpsAliasesInPlay } from "../vps-hosts.ts";
import type { BusyFlag, RemoteComputerProvider } from "./config.ts";
import { createBotComputersRoute, type BotComputersHost } from "./bot-computers.ts";
import { createComputerBrowsingRoutes, type ComputerBrowsingRouteDeps } from "./computer-browsing.ts";
import { createComputerFramesRoutes, createMapFrames } from "./computer-frames.ts";
import { createComputerUsageRoutes } from "./computer-usage.ts";
import type { RouteContext, RouteEntry } from "./table.ts";

/** "Delete" and "Delete and recreate" keep the desktop's website sign-ins: its Firefox profile moves into the workspace first. */
async function keepSignInsBeforeRemove(target: LocalVmTarget): Promise<void> {
  const before = await containerComputerStatus(undefined, undefined, target);
  await keepFirefoxProfileBeforeRemove(target, before, () => containerComputerAction("stop", undefined, undefined, target));
}

export interface ComputerServiceDeps {
  store: Pick<Store, "bot" | "bots" | "sections" | "tasks">;
  cfg: AppConfig;
  sessions: Pick<SessionRegistry, "isLive">;
  teamComputers: Pick<TeamComputers, "get" | "create" | "assign" | "setProblem" | "list" | "forBot">;
  computerControl: Pick<ComputerControl, "snapshot" | "take" | "release" | "acquireLease" | "releaseLease" | "beat">;
  routines(): Pick<RoutineManager, "activeRunForBot"> | null;
  controlLeaseIdSchema: ZodString;
  cloudLifecycleBusyBots: Pick<Set<string>, "has">;
  computerProviderConfigTransitions: Pick<Set<RemoteComputerProvider>, "has">;
  localVmActiveThreads: Pick<Map<string, string>, "has">;
  localVmLifecycleBusy: Pick<Set<string>, "has" | "add" | "delete">;
  localVmSeen: Pick<Set<string>, "add" | "has">;
  localVmImageBusy: BusyFlag;
  localVmProvisionBusy: BusyFlag;
  localVmModeChangeBusy: Pick<BusyFlag, "get">;
  localVmOwnerBusy(botId: string): boolean;
  localVmIdleMs(): number;
  localVmLeaseFor(target: LocalVmTarget): Pick<LocalVmLease, "current">;
  localVmIdleFor(target: LocalVmTarget): Pick<ComputerIdleTimer, "touch" | "cancel">;
  localVmTargetForBot(botId: string): LocalVmTarget;
  localVmTargetForStatus(botId: string, threadId?: string): LocalVmTarget;
  /** The one desktop the settings panel manages: the shared container target, or the configured Lume VM. */
  localVmTargetForSettings(): LocalVmTarget;
  localVmBackend: LocalVmBackend;
  localVmPayload(target: LocalVmTarget, auth: RequestAuth): Promise<unknown>;
  localVmInventoryPayload(): Promise<unknown>;
  existingPerBotLocalVmCount(runtime: Runtime): Promise<number>;
  teamComputersPayload(): Promise<unknown>;
  teamComputerInUse(computer: TeamComputerRecord): boolean;
  managedCloudComputerOwners(): cloudComputer.CloudComputerOwner[];
  providerTransitionMessage(provider: RemoteComputerProvider): string;
  botHasActiveTurn(botId: string): boolean;
  /** The control key whose lease opens this conversation's Local VM to a phone. */
  localVmLeaseKey(bot: BotRecord, threadId?: string): string;
  botComputerControlSnapshot(botId: string): ReturnType<ComputerControl["snapshot"]>;
  computerPreviewBot(botId: string, url: URL): BotRecord | null;
  computerPreviewSurface(bot: BotRecord, threadId?: string): Promise<string | undefined>;
  claimTeamComputerLifecycle(computer: TeamComputerRecord): () => void;
  /** `allowPreview`: a desktop link only reads the screen, so a panel's preview in flight does not refuse it. */
  claimBotComputerLifecycle(botId: string, allowPreview?: boolean): () => void;
  claimCloudInventoryRequest(boxId: string): () => void;
  claimManagedCloudComputerMutation(instance: cloudComputer.CloudComputerInstance): () => void;
  claimManagedVpsMutation(containerName: string): () => void;
  /** A cloud computer was just woken, created or opened: its idle window starts again. */
  cloudComputerUsed(owner: string): void;
  /** Whose cloud computer a bot uses: its own id, or its team computer's key. */
  cloudComputerOwner(bot: BotRecord): string;
  botComputers: BotComputersHost;
  browserPageUrl: ComputerBrowsingRouteDeps["browserPageUrl"];
}

/** The computer routes' use cases; the route module only matches paths and methods. */
export interface ComputerService {
  /** The computer usage, screens, bot list and browsing routes that share this domain's host closures. */
  usage: RouteEntry[];
  screens: RouteEntry[];
  computerBots: RouteEntry[];
  browsing: RouteEntry[];
  teamComputers(ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void>;
  cloudBoxes(ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void>;
  cloudVps(ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void>;
  localComputer(ctx: RouteContext, op: "status" | "instances" | "action" | "screenshot", m?: RegExpMatchArray): Promise<void>;
  botLocalComputer(ctx: RouteContext, op: "status" | "action" | "screenshot" | "join", m: RegExpMatchArray): Promise<void>;
}

export function createComputerService(deps: ComputerServiceDeps): ComputerService {
  const {
    store, cfg, sessions, teamComputers, computerControl, controlLeaseIdSchema, cloudLifecycleBusyBots,
    computerProviderConfigTransitions, localVmActiveThreads, localVmLifecycleBusy, localVmSeen, localVmImageBusy,
    localVmProvisionBusy, localVmModeChangeBusy, localVmOwnerBusy, localVmIdleMs, localVmLeaseFor, localVmIdleFor,
    localVmTargetForBot, localVmTargetForStatus, localVmTargetForSettings, localVmBackend, localVmPayload, localVmInventoryPayload, existingPerBotLocalVmCount,
    teamComputersPayload, teamComputerInUse, managedCloudComputerOwners, providerTransitionMessage, botHasActiveTurn,
    localVmLeaseKey, botComputerControlSnapshot, computerPreviewBot, computerPreviewSurface,
    claimTeamComputerLifecycle, claimBotComputerLifecycle, claimCloudInventoryRequest, claimManagedCloudComputerMutation,
    claimManagedVpsMutation, cloudComputerUsed,
  } = deps;
  const usage = createComputerUsageRoutes(deps);
  // A map owner is a bot id or a team computer's key; a bot's hold may sit on the shared desktop's key.
  const frameDeps = { ...deps, computerControl: { snapshot: botComputerControlSnapshot } };
  const mapFrames = createMapFrames(frameDeps);
  const frames = createComputerFramesRoutes(frameDeps, mapFrames);
  const botComputers = createBotComputersRoute({ ...deps, frames: mapFrames });
  const browsing = createComputerBrowsingRoutes(deps);
  const handleTeamComputers = async (ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void> => {
    const { req, res, method, auth, json, readBody } = ctx;
    if (!m) {
    res.setHeader("cache-control", "private, no-store");
    return json(res, 200, await teamComputersPayload());
    }
    const routines = deps.routines();
    const computerId = m[1];
    const action = m[2];
    let found = computerId ? teamComputers.get(computerId) : undefined;
    if (computerId && !found) return json(res, 404, { error: "No such team computer" });
    if (method === "GET" && action === "control" && found) {
      return json(res, 200, computerControl.snapshot(teamComputerOwner(found.id)));
    }
    if (method === "GET" && action !== "control") {
      return json(res, 404, { error: "unknown team computer action" });
    }
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) return json(res, 415, { error: "content-type must be application/json" });
    const body = await readBody(req);
    found = computerId ? teamComputers.get(computerId) : undefined;
    const assertCurrentOwner = () => {
      if (auth.kind === "session" && !sessions.isLive(auth.session.id)) throw Object.assign(new Error("Your session ended; sign in again"), { status: 401 });
      if (computerProviderConfigTransitions.has("box")) throw Object.assign(new Error(providerTransitionMessage("box")), { status: 409 });
    };
    assertCurrentOwner();
    if (action === "control" && method === "POST" && found) {
      const parsed = z.object({ action: z.enum(["take", "release"]), controlLeaseId: controlLeaseIdSchema.optional() }).strict().safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "Choose take or release with a valid optional controlLeaseId" });
      const key = teamComputerOwner(found.id);
      if (parsed.data.action === "take" && cloudLifecycleBusyBots.has(key)) return json(res, 409, { error: "Wait for this computer's action to finish before taking control" });
      if (parsed.data.controlLeaseId) {
        const result = parsed.data.action === "take"
          ? computerControl.acquireLease(key, parsed.data.controlLeaseId)
          : computerControl.releaseLease(key, parsed.data.controlLeaseId);
        return json(res, 200, { ...result.snapshot, ...result });
      }
      return json(res, 200, parsed.data.action === "take" ? computerControl.take(key) : computerControl.release(key));
    }
    if (method === "PATCH" && found && !action) {
      const parsed = teamComputerAssignment.safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "Confirm shared desktop access with section and acknowledgeSharedAccess: true" });
      const section = parsed.data.section;
      const checkAssignment = () => {
        assertCurrentOwner();
        if (section !== null && section !== "" && !store.sections.includes(section)) throw Object.assign(new Error("Create the team before assigning a computer"), { status: 404 });
        if (section !== null && store.bots.some(bot => sectionKey(bot.section) === section && (
          botHasActiveTurn(bot.id) || routines?.activeRunForBot(bot.id) || botComputerControlSnapshot(bot.id).held || cloudLifecycleBusyBots.has(bot.id)
        ))) throw Object.assign(new Error("Stop the target team's work and release computer control before assigning this computer"), { status: 409 });
      };
      checkAssignment();
      const release = claimTeamComputerLifecycle(found);
      try {
        if (section !== null && !(await cloudComputer.find(cfg, teamComputerOwner(found.id)))) return json(res, 409, { error: "Create or retry this computer before assigning it to a team" });
        checkAssignment();
        if (teamComputerInUse(found)) return json(res, 409, { error: "This team computer became busy; stop its work before assigning it" });
        teamComputers.assign(found.id, section);
        return json(res, 200, { ok: true });
      } finally { release(); }
    }
    if (method === "POST" && !computerId) {
      const parsed = teamComputerCreate.safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "Provide requestId (UUID), a name, and acknowledgeCost: true to create a paid cloud computer" });
      if (!cloudComputer.configured(cfg)) return json(res, 409, { error: "Connect a cloud computer in Settings before creating one" });
      const computer = teamComputers.create(parsed.data.name, parsed.data.requestId);
      const release = claimTeamComputerLifecycle(computer);
      try {
        await cloudComputer.provision(cfg, teamComputerOwner(computer.id), computer.name);
        teamComputers.setProblem(computer.id);
        return json(res, 201, { id: computer.id });
      } catch (error) {
        teamComputers.setProblem(computer.id, redactSecretsInText(error instanceof Error ? error.message : String(error)));
        throw error;
      } finally { release(); cloudComputerUsed(teamComputerOwner(computer.id)); }
    }
    if (method === "POST" && found && action && action !== "control") {
      if (action === "provision" && body?.acknowledgeCost !== true) return json(res, 400, { error: "Confirm cloud computer creation or wake costs with acknowledgeCost: true" });
      // A ready-only join never wakes, provisions or steals an agent's turn: human control takes its own lease first.
      if (action === "join") {
        const key = teamComputerOwner(found.id);
        if (cloudLifecycleBusyBots.has(key)) return json(res, 409, { error: "Wait for this computer's action to finish" });
        if (!computerControl.snapshot(key).held) return json(res, 409, { error: "Take control before opening this shared desktop" });
        const release = claimBotComputerLifecycle(key, true);
        try { return json(res, 200, await cloudComputer.joinReady(cfg, key)); }
        finally { release(); cloudComputerUsed(key); }
      }
      const release = claimTeamComputerLifecycle(found);
      try {
        const result = action === "provision"
          ? await cloudComputer.provision(cfg, teamComputerOwner(found.id), found.name)
          : await cloudComputer.sleep(cfg, teamComputerOwner(found.id));
        teamComputers.setProblem(found.id);
        return json(res, 200, result);
      } catch (error) {
        teamComputers.setProblem(found.id, redactSecretsInText(error instanceof Error ? error.message : String(error)));
        throw error;
      } finally { release(); if (action === "provision") cloudComputerUsed(teamComputerOwner(found.id)); }
    }
    return json(res, 405, { error: "method not allowed" });
  };
  const handleCloudBoxes = async (ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void> => {
    const { req, res, json, readBody } = ctx;
    if (!m) {
    res.setHeader("cache-control", "private, no-store");
    const inventory = await cloudComputer.listManaged(cfg, managedCloudComputerOwners());
    // A computer that stopped answering is not shown running, whatever the provider still says.
    return json(res, 200, { ...inventory, instances: inventory.instances.map((instance) =>
      cloudComputer.health.notRespondingSince(instance.boxId) === null ? instance : { ...instance, state: "error" }) });
    }
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const body = await readBody(req);
    if (computerProviderConfigTransitions.has("box")) {
      return json(res, 409, { error: providerTransitionMessage("box") });
    }
    const releaseInventoryRequest = claimCloudInventoryRequest(m[1]);
    try {
      const owners = managedCloudComputerOwners();
      if (m[2] === "sleep") {
        return json(res, 200, await cloudComputer.sleepManaged(cfg, owners, m[1], claimManagedCloudComputerMutation));
      }
      if (typeof body?.confirmName !== "string" || body.confirmName.length > 100) {
        return json(res, 400, { error: "confirmName must be the cloud computer name shown in Settings" });
      }
      return json(res, 202, await cloudComputer.deleteManaged(
        cfg,
        owners,
        m[1],
        body.confirmName,
        claimManagedCloudComputerMutation,
      ));
    } finally {
      releaseInventoryRequest();
    }
  };
  const handleCloudVps = async (ctx: RouteContext, m?: RegExpMatchArray | null): Promise<void> => {
    const { req, res, json, readBody } = ctx;
    if (!m) {
    res.setHeader("cache-control", "private, no-store");
    // Computers live on the default server and on each bot's own: list them all, tagged by alias.
    return json(res, 200, await vps.listManagedVpsComputers(
      cfg,
      managedCloudComputerOwners(),
      undefined,
      vpsAliasesInPlay(cfg, store.bots),
    ));
    }
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const body = await readBody(req);
    if (computerProviderConfigTransitions.has("vps")) {
      return json(res, 409, { error: providerTransitionMessage("vps") });
    }
    if (typeof body?.confirmName !== "string" || body.confirmName.length > 100) {
      return json(res, 400, { error: "confirmName must be the VPS computer name shown in Settings" });
    }
    const alias = body?.alias;
    if (alias !== undefined && !isValidSshAlias(alias)) {
      return json(res, 400, { error: "alias must be a simple SSH config alias" });
    }
    // An explicit alias may only name a server the inventory scans: anything else would open
    // docker-over-SSH to an arbitrary host from the user's SSH config.
    if (alias !== undefined && !vpsAliasesInPlay(cfg, store.bots).includes(alias)) {
      return json(res, 400, { error: "alias must be the default server or a bot's own SSH alias" });
    }
    const releaseComputerLifecycle = claimManagedVpsMutation(m[1]);
    try {
      return json(res, 200, await vps.removeManagedVpsComputer(
        alias ? { vps: { sshAlias: alias } } : cfg,
        managedCloudComputerOwners(),
        m[1],
        body.confirmName,
      ));
    } finally {
      releaseComputerLifecycle();
    }
  };
  const handleLocalComputer = async (ctx: RouteContext, op: "status" | "instances" | "action" | "screenshot", m?: RegExpMatchArray): Promise<void> => {
    // Lume has one configured VM; the container backend keeps the shared target its panel always used.
    const target = localVmTargetForSettings();
    const lume = localVmBackendKind(cfg) === "lume";
    if (op === "status") {
      const { res, auth, json } = ctx;
    return json(res, 200, await localVmPayload(target, auth));
    }
    if (op === "instances") {
      const { res, json } = ctx;
    res.setHeader("cache-control", "private, no-store");
    return json(res, 200, await localVmInventoryPayload());
    }
    if (op === "action") {
      const { req, res, auth, json } = ctx;
    // JSON-only makes these non-simple requests: a hostile page cannot form-post them, and with no CORS the preflight stops them.
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const action = z.enum(["pull", "run", "start", "stop", "remove"]).parse(m![1]);
    if (localVmImageBusy.get() || localVmModeChangeBusy.get() || localVmLifecycleBusy.has(target.key)) {
      return json(res, 409, { error: "another Local VM setup action is still running" });
    }
    if (lume && (action === "pull" || action === "remove")) {
      return json(res, 409, { error: "Lume VMs are managed outside Workbench; this desktop can only be started and stopped here" });
    }
    if (!lume && localVmMode(cfg) === "per-bot" && action === "run") {
      return json(res, 409, { error: "Per-bot mode creates each desktop from that bot's Computer panel" });
    }
    if (!lume && localVmMode(cfg) === "pool" && action === "run") {
      return json(res, 409, { error: "Pool mode creates its desktops automatically from conversation turns" });
    }
    const vmOwner = localVmLeaseFor(target).current(localVmOwnerBusy);
    if (vmOwner && (action === "stop" || action === "remove" || action === "run")) {
      return json(res, 409, { error: "the Local VM is being used by a bot — stop that turn first" });
    }
    // A lease can lapse under a long, quiet turn, so also refuse while the thread registry or a setup action pins it.
    if ((action === "stop" || action === "remove") && (localVmActiveThreads.has(target.key) || localVmLifecycleBusy.has(target.key))) {
      return json(res, 409, { error: localVmActiveThreads.has(target.key) ? "the Local VM is being used by a bot — stop that turn first" : "another Local VM setup action is still running" });
    }
    const starts = action === "run" || action === "start";
    if (!lume && action === "pull") localVmImageBusy.set(true);
    else localVmLifecycleBusy.add(target.key);
    try {
      if (!lume && action === "remove") await keepSignInsBeforeRemove(target);
      const status = lume
        ? (starts
          ? await localVmBackend.act("start", target, { botId: target.botId ?? target.label })
          : await localVmBackend.act("stop", target))
        : await containerComputerAction(action, undefined, undefined, target, localVmResources(cfg));
      if (starts) {
        localVmSeen.add(target.key);
        localVmIdleFor(target).touch();
      }
      if (action === "stop" || action === "remove") localVmIdleFor(target).cancel();
      return json(res, 200, {
        ...localVmViewerStatus(status, auth),
        commands: localVmCommands(status, process.platform, target),
        idle_timeout_ms: localVmIdleMs(),
        mode: localVmEffectiveMode(cfg),
        max_instances: localVmMaxInstances(cfg),
      });
    } finally {
      if (!lume && action === "pull") localVmImageBusy.set(false);
      else localVmLifecycleBusy.delete(target.key);
    }
    }
    if (op === "screenshot") {
      const { res, json } = ctx;
    if (lume) return json(res, 501, { error: "Lume desktop screen frames are not available yet" });
    localVmIdleFor(target).touch();
    res.setHeader("cache-control", "private, no-store");
    return json(res, 200, {
      image: await containerComputerScreenshot(undefined, undefined, target),
    });
    }
  };
  const handleBotLocalComputer = async (ctx: RouteContext, op: "status" | "action" | "screenshot" | "join", m: RegExpMatchArray): Promise<void> => {
    if (op === "status") {
      const { res, url, auth, json } = ctx;
    const bot = computerPreviewBot(m[1], url);
    if (!bot) return json(res, 404, { error: "no such bot" });
    return json(res, 200, await localVmPayload(localVmTargetForStatus(bot.id, bot.threadId), auth));
    }
    if (op === "action") {
      const { req, res, auth, json } = ctx;
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const bot = store.bot(m[1]);
    if (!bot) return json(res, 404, { error: "no such bot" });
    if (cloudLifecycleBusyBots.has(bot.id)) {
      return json(res, 409, { error: "this bot's computer is being changed or deleted — wait for it to finish" });
    }
    const action = z.enum(["run", "start", "stop", "remove"]).parse(m[2]);
    const target = localVmTargetForBot(bot.id);
    const lume = localVmBackendKind(cfg) === "lume";
    if (target.key === SHARED_LOCAL_VM_TARGET.key) {
      return json(res, 409, { error: "Shared mode manages this desktop in Settings → Desktops & browser" });
    }
    if (lume && action === "remove") {
      return json(res, 409, { error: "Lume VMs are managed outside Workbench; this desktop can only be started and stopped here" });
    }
    if (localVmImageBusy.get() || localVmModeChangeBusy.get() || localVmLifecycleBusy.has(target.key)) {
      return json(res, 409, { error: "this bot's Local VM setup action is still running" });
    }
    if (!lume && action === "run" && localVmProvisionBusy.get()) {
      return json(res, 409, { error: "another per-bot Local VM is being created — retry after it finishes" });
    }
    const vmOwner = localVmLeaseFor(target).current(localVmOwnerBusy);
    if (vmOwner) return json(res, 409, { error: "this bot is using its Local VM — stop the turn first" });
    if ((action === "stop" || action === "remove") && (localVmActiveThreads.has(target.key) || localVmLifecycleBusy.has(target.key))) {
      return json(res, 409, { error: localVmActiveThreads.has(target.key) ? "this bot is using its Local VM — stop the turn first" : "this bot's Local VM setup action is still running" });
    }
    // Fenced before the first await, so two requests cannot both pass the limit.
    localVmLifecycleBusy.add(target.key);
    if (!lume && action === "run") localVmProvisionBusy.set(true);
    try {
      if (!lume && action === "run") {
        const before = await containerComputerStatus(undefined, undefined, target);
        if (!before.runtime) return json(res, 409, { error: before.problem ?? "No container runtime is installed" });
        if (!(await containerComputerExists(before.runtime, target))) {
          const limit = perBotLocalVmLimitProblem(cfg, await existingPerBotLocalVmCount(before.runtime));
          if (limit) return json(res, 409, { error: limit });
        }
      }
      if (!lume && action === "remove") await keepSignInsBeforeRemove(target);
      const starts = action === "run" || action === "start";
      const status = lume
        ? (starts
          ? await localVmBackend.act("start", target, { botId: bot.id })
          : await localVmBackend.act("stop", target))
        : await containerComputerAction(action, undefined, undefined, target, localVmResources(cfg));
      if (starts) {
        localVmSeen.add(target.key);
        localVmIdleFor(target).touch();
      }
      if (action === "stop" || action === "remove") localVmIdleFor(target).cancel();
      return json(res, 200, {
        ...localVmViewerStatus(status, auth),
        commands: localVmCommands(status, process.platform, target),
        idle_timeout_ms: localVmIdleMs(),
        mode: localVmEffectiveMode(cfg),
        max_instances: localVmMaxInstances(cfg),
      });
    } finally {
      if (!lume && action === "run") localVmProvisionBusy.set(false);
      localVmLifecycleBusy.delete(target.key);
    }
    }
    if (op === "screenshot") {
      const { res, url, json } = ctx;
    const bot = computerPreviewBot(m[1], url);
    if (!bot) return json(res, 404, { error: "no such bot" });
    if (url.searchParams.has("threadId") && await computerPreviewSurface(bot, bot.threadId) !== "vm") {
      return json(res, 409, { error: "This conversation is not using the Local VM" });
    }
    const target = localVmTargetForStatus(bot.id, url.searchParams.has("threadId") ? bot.threadId : undefined);
    if (localVmBackendKind(cfg) === "lume") {
      return json(res, 501, { error: "Lume desktop screen frames are not available yet" });
    }
    localVmIdleFor(target).touch();
    res.setHeader("cache-control", "private, no-store");
    return json(res, 200, {
      image: await containerComputerScreenshot(undefined, undefined, target),
    });
    }
    const { req, res, url, auth, json } = ctx;
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const bot = computerPreviewBot(m[1], url);
    if (!bot) return json(res, 404, { error: "no such bot" });
    const threadId = url.searchParams.has("threadId") ? bot.threadId : undefined;
    if (threadId && await computerPreviewSurface(bot, threadId) !== "vm") {
      return json(res, 409, { error: "This conversation is not using the Local VM" });
    }
    if (localVmEffectiveMode(cfg) === "pool") {
      return json(res, 409, { error: "Phone control is not available in pool mode. Select shared or per-bot mode in Settings → Desktops & browser." });
    }
    const lease = controlLeaseIdSchema.safeParse(url.searchParams.get("controlLeaseId") ?? undefined);
    if (!lease.success) return json(res, 400, { error: "controlLeaseId is required" });
    if (!store.bot(bot.id) || !computerControl.beat(localVmLeaseKey(bot, threadId), lease.data)) {
      return json(res, 409, { error: "Take control of this computer first" });
    }
    const target = localVmTargetForStatus(bot.id, threadId);
    if (localVmBackendKind(cfg) === "lume") {
      const status = await localVmBackend.status(target);
      return json(res, 409, { error: status.problem ?? "The Lume desktop has no live viewer; watch its screen in the Computer panel" });
    }
    const status = await containerComputerStatus(undefined, undefined, target);
    if (!status.ready || !status.managed || status.container !== "running" || status.network !== "loopback"
      || !status.viewer_url) {
      return json(res, 409, { error: status.problem ?? "The Local VM is not ready" });
    }
    localVmIdleFor(target).touch();
    res.setHeader("cache-control", "private, no-store");
    if (auth.kind === "loopback") return json(res, 200, { joinUrl: status.viewer_url });
    const socket = new URLSearchParams({ botId: bot.id, ...(threadId ? { threadId } : {}), controlLeaseId: lease.data });
    return json(res, 200, {
      socketPath: `api/desktop-viewer/${viewerTargetId(target)}/websockify?${socket}`,
      password: new URLSearchParams(new URL(status.viewer_url).hash.slice(1)).get("password"),
    });
  };
  return {
    usage,
    screens: frames,
    computerBots: botComputers,
    browsing,
    teamComputers: handleTeamComputers,
    cloudBoxes: handleCloudBoxes,
    cloudVps: handleCloudVps,
    localComputer: handleLocalComputer,
    botLocalComputer: handleBotLocalComputer,
  };
}
