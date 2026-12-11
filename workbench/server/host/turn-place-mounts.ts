import type { AutoVmClaimSlot } from "../auto-vm-claims.ts";
import { localVmMode, type AppConfig } from "../config.ts";
import {
  autoLocalVmAttachable, containerComputerFrame, containerComputerStatus, poolLocalVmTarget,
  type ContainerComputerStatus, type LocalVmTarget, type Runtime,
} from "../container-computer.ts";
import type { ComputerIdleTimer } from "../computer-idle.ts";
import type { SendTurnInput } from "../contracts.ts";
import { containerComputerMcp } from "../local-vm-box.ts";
import { gatedLocalComputer, type LocalComputerConnection } from "../local-computer.ts";
import type { LocalVmLease } from "../local-vm-lease.ts";
import type { LocalVmSeatHolder, LocalVmSeatPool } from "../local-vm-seat-pool.ts";
import type { BurgerDesk } from "../skill-burger/desk.ts";
import type { BotRecord, Message } from "../store.ts";
import type { PlaceSource, Surface } from "../surface.ts";
import type { TeamComputerRecord } from "../team-computers.ts";
import type { TurnOwner, TurnResources } from "../turn-resources.ts";
import { askToUseYourComputer, claimWithYourComputerConsent, type YourComputerBus } from "../your-computer-consent.ts";
import {
  leaseStillHeld, type ComputerMounts, type FrameCapture, type MountOutcome, type TurnLease, type TurnPlaceAttempt, type TurnPlaceRequest,
} from "./turn-place.ts";

/** The thread-scoped tables a mount reads and writes, as functions: the server owns the maps behind them. */
export type MountState = {
  /** The Local VM this thread last claimed, which a lazy claim mounts against. */
  threadTarget(threadId: string): LocalVmTarget | undefined;
  setThreadTarget(threadId: string, target: LocalVmTarget): void;
  clearThreadTarget(threadId: string): void;
  /** The thread holding a Local VM, by target key. */
  activeThread(targetKey: string): string | undefined;
  setActiveThread(targetKey: string, threadId: string): void;
  clearActiveThread(targetKey: string): void;
  /** A desktop this server has seen set up. */
  seenTarget(targetKey: string): boolean;
  /** A Local VM starting, stopping or being replaced right now. */
  lifecycleBusy(targetKey: string): boolean;
  /** The turn that owns this thread's work. */
  resourceOwner(threadId: string): TurnOwner | undefined;
  /** The computer resource the turn claimed, released with the lease. */
  computerResource(threadId: string): { owner: TurnOwner; resource: string } | undefined;
  clearComputerResource(threadId: string): void;
  /** The dispatch generation that owns this thread's turn. */
  generation(threadId: string): string | undefined;
  /** A lazy claim, for the first screen call to fire. */
  setClaim(threadId: string, slot: AutoVmClaimSlot): void;
};

/** The local facts a mount adapter reads; the remote mounts themselves stay in the modules that own them. */
export type ComputerMountDeps = {
  approvalBus: YourComputerBus;
  bindTurnComputer: (owner: TurnOwner, resource: string, exclusive?: boolean) => Promise<void>;
  burgerDesk: BurgerDesk;
  cfg: AppConfig;
  /** A status probe, never a start; Auto attaches only a desktop already seen and ready (or wakeable). */
  containerComputerStatus: typeof containerComputerStatus;
  controlIntegration: (botId: string, threadId: string, generation: string, machine?: "this computer" | {
    localVmTarget?: LocalVmTarget;
    boxId?: string | null;
}) => { url: string; token: string; };
  /** The desktop app's connection to this computer; only the server that app launched has one. */
  hostConnection: () => LocalComputerConnection | null;
  localVmIdleFor: (target: LocalVmTarget) => ComputerIdleTimer;
  localVmImageBusy: () => boolean;
  localVmLeaseFor: (target: LocalVmTarget) => LocalVmLease;
  localVmModeChangeBusy: () => boolean;
  localVmOwnerBusy: (botId: string) => boolean;
  localVmPoolSeatHolder: (seat: number) => LocalVmSeatHolder | null;
  localVmSeatPool: LocalVmSeatPool;
  localVmTargetForThread: (botId: string, threadId: string) => LocalVmTarget;
  localVmUpdates: { observe: (target: LocalVmTarget, status: ContainerComputerStatus | null | undefined) => boolean; pending: (target: LocalVmTarget) => boolean; kick(target: LocalVmTarget): string; describe(target: LocalVmTarget, status: ContainerComputerStatus): ContainerComputerStatus; waitFor(target: LocalVmTarget, hooks: import("../desktop-updates.ts").WaitHooks): Promise<void>; sweep(): Promise<void>; };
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
  readyLocalVmForTurn: (botId: string, target: LocalVmTarget, isCurrent: () => boolean, waitForRunning?: boolean) => Promise<ContainerComputerStatus>;
  recordTurnPlace: (botId: string, threadId: string, place: Surface | null) => void;
  releaseLocalVmThread: (threadId: string) => void;
  state: MountState;
  stopScreenPoller: (botId: string, threadId?: string) => void;
  turnResources: TurnResources;
  vpsThreadEnded: (botId: string, threadId: string) => void;
  vpsThreadStarted: (botId: string, threadId: string) => void;
  waitForLocalVmUpdate: (target: LocalVmTarget, threadId: string, isCurrent: () => boolean, from?: Message["from"]) => Promise<void>;
};

/** The five computers behind one port. Each mount returns the integration plus the lease that releases only what that
 * mount still holds; a retained end simply never calls release. */
export function createComputerMounts(deps: ComputerMountDeps): ComputerMounts {
  const held = new WeakMap<TurnLease, () => void>();
  const leaseOf = (mount: TurnLease["mount"], request: TurnPlaceRequest, localVm?: LocalVmTarget): TurnLease => ({
    mount,
    botId: request.bot.id,
    threadId: request.owner.threadId,
    generation: request.owner.generation,
    localVm,
  });
  const release = (lease: TurnLease) => {
    const finish = held.get(lease);
    if (!finish) return;
    held.delete(lease);
    if (!leaseStillHeld(lease, { threadTarget: deps.state.threadTarget, resourceOwner: deps.state.resourceOwner })) return;
    finish();
  };
  const heldScreen = (lease: TurnLease, screen: { claimed: boolean }) => {
    held.set(lease, () => {
      if (screen.claimed) deps.stopScreenPoller(lease.botId, lease.threadId);
    });
  };

  /** A preview of the Local VM this turn now owns; another thread's work is never pictured under this bot's name. */
  const localVmPreviewFor = (target: LocalVmTarget, claimThreadId: string): FrameCapture => () => {
    const owner = deps.localVmLeaseFor(target).current(deps.localVmOwnerBusy);
    if (owner && owner.threadId !== claimThreadId) throw new Error("the Local VM moved on to another turn");
    return containerComputerFrame(undefined, undefined, target);
  };

  /** The direct turn's claim: the target it mounted against or the one this thread already held; leased before the first
   * await, its lease and turn resources dropped when the readiness walk fails. */
  const claimDirectLocalVm = async (request: TurnPlaceRequest, pinnedTarget?: LocalVmTarget): Promise<{ target: LocalVmTarget; runtime: Runtime; capture: FrameCapture }> => {
    const { bot, owner } = request;
    const threadId = owner.threadId;
    const target = pinnedTarget ?? deps.state.threadTarget(threadId) ?? { ...deps.localVmTargetForThread(bot.id, threadId) };
    await deps.waitForLocalVmUpdate(target, threadId, request.isCurrent);
    await deps.bindTurnComputer(owner, `computer:vm:${target.key}`, true);
    if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || deps.state.lifecycleBusy(target.key)) {
      throw new Error("this Local VM is being started, stopped, or replaced — wait for setup to finish");
    }
    // Claim before the first await; the lifecycle route checks synchronously too.
    if (!deps.localVmLeaseFor(target).claim(threadId, bot.id, deps.localVmOwnerBusy)) {
      throw new Error("this Local VM is already being used by another turn — wait for that turn to finish");
    }
    if (localVmMode(deps.cfg) === "pool") deps.localVmSeatPool.touch(threadId);
    deps.state.setThreadTarget(threadId, target);
    deps.state.setActiveThread(target.key, threadId);
    deps.localVmIdleFor(target).touch();
    const dropLease = () => {
      if (deps.state.threadTarget(threadId) !== target) return;
      deps.localVmLeaseFor(target).release(threadId);
      if (deps.state.activeThread(target.key) === threadId) deps.state.clearActiveThread(target.key);
      deps.state.clearThreadTarget(threadId);
      const resource = `computer:vm:${target.key}`;
      deps.turnResources.releaseOne(resource, owner);
      if (deps.state.computerResource(threadId)?.resource === resource) deps.state.clearComputerResource(threadId);
    };
    let localVm: Awaited<ReturnType<ComputerMountDeps["readyLocalVmForTurn"]>>;
    try {
      localVm = await deps.readyLocalVmForTurn(bot.id, target, request.isSetupCurrent, request.automation === "schedule");
      if (!request.isSetupCurrent()) throw request.setupCancelled("turn stopped while its Local VM was being prepared");
    } catch (error) {
      dropLease();
      throw error;
    }
    if (!localVm.ready || !localVm.runtime) {
      dropLease();
      throw new Error(`${localVm.problem ?? "the Local VM is not ready"} (Settings → Desktops & browser)`);
    }
    // Re-validate after the readiness walk, so a turn never attaches MCP to a desktop another turn now owns.
    const current = deps.localVmLeaseFor(target).current(deps.localVmOwnerBusy);
    if (current?.threadId !== threadId || current.botId !== bot.id) {
      dropLease();
      throw new Error("the Local VM lease expired while preparing the turn");
    }
    const capture = localVmPreviewFor(target, threadId);
    request.pin("vm");
    return { target, runtime: localVm.runtime, capture };
  };

  /** The direct turn's Local VM: chosen is strict; Auto attaches only a desktop it has seen, and updates an old one. */
  const mountDirectLocalVm = async (request: TurnPlaceRequest, strict: boolean): Promise<MountOutcome> => {
    const { bot, owner } = request;
    const threadId = owner.threadId;
    if (!request.mountsComputerMcp) {
      if (!strict) return { mounted: false, problem: "this model cannot use the private desktop" };
      throw request.vmUnsupported();
    }
    if (!strict && localVmMode(deps.cfg) === "pool") {
      const poolCandidate = poolLocalVmTarget(deps.localVmSeatPool.candidate(threadId, deps.localVmPoolSeatHolder));
      if (!deps.state.seenTarget(poolCandidate.key) && !request.automation) return { mounted: false, problem: "this Local VM has not been set up" };
    }
    const target = { ...deps.localVmTargetForThread(bot.id, threadId) };
    let lazyReadyVm: { runtime: Runtime } | null = null;
    if (strict) {
      const seen = request.automation === "schedule" ? null : await deps.containerComputerStatus(undefined, undefined, target).catch(() => null);
      if (seen?.ready && seen.runtime && !deps.localVmUpdates.observe(target, seen) && !deps.localVmImageBusy() && !deps.localVmModeChangeBusy() && !deps.state.lifecycleBusy(target.key)) lazyReadyVm = { runtime: seen.runtime };
    } else {
      if (!deps.state.seenTarget(target.key) && !request.automation) return { mounted: false, problem: "this Local VM has not been set up" };
      let seen = await deps.containerComputerStatus(undefined, undefined, target).catch(() => null);
      // An old desktop is updated, never swapped for this computer: an unattended run waits for it, a chat is told.
      if (deps.localVmUpdates.observe(target, seen)) {
        if (!request.automation) return { mounted: false, problem: "this Local VM is being updated", vmUpdate: deps.localVmUpdates.kick(target) };
        await deps.waitForLocalVmUpdate(target, threadId, request.isCurrent);
        seen = await deps.containerComputerStatus(undefined, undefined, target).catch(() => null);
      }
      if (!seen || !autoLocalVmAttachable(seen)) return { mounted: false, problem: "this Local VM is not ready" };
      if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || deps.state.lifecycleBusy(target.key)) return { mounted: false, problem: "this Local VM is being started, stopped, or replaced" };
      if (seen.ready && seen.runtime) lazyReadyVm = { runtime: seen.runtime };
    }
    try {
      if (lazyReadyVm) {
        const integration = containerComputerMcp(lazyReadyVm.runtime, deps.controlIntegration(bot.id, threadId, owner.generation), target, deps.burgerDesk.enabled());
        const lease = leaseOf("vm", request, target);
        held.set(lease, () => deps.releaseLocalVmThread(threadId));
        deps.state.setClaim(threadId, {
          owner, lazy: true, label: "the Local VM", localVm: true,
          onRejected: request.onRejected,
          claim: async () => {
            const claimed = await claimDirectLocalVm(request, target);
            request.claimed(claimed.capture);
          },
        });
        return { mounted: true, kind: "vm", integration, lease };
      }
      const claimed = await claimDirectLocalVm(request);
      const integration = containerComputerMcp(claimed.runtime, deps.controlIntegration(bot.id, threadId, owner.generation), claimed.target, deps.burgerDesk.enabled());
      const lease = leaseOf("vm", request, claimed.target);
      held.set(lease, () => deps.releaseLocalVmThread(threadId));
      deps.state.setClaim(threadId, {
        owner,
        label: "the Local VM",
        claim: async () => { await claimDirectLocalVm(request); },
      });
      return { mounted: true, kind: "vm", integration, lease, capture: claimed.capture };
    } catch (error) {
      if (strict || request.failureKind(error) === "parked") throw error;
      if (deps.state.generation(threadId) === owner.generation) deps.releaseLocalVmThread(threadId);
      return { mounted: false, problem: error instanceof Error ? error.message : String(error) };
    }
  };

  /** The room member's Local VM is claimed eagerly: a channel names the desktop, and the first screen call must find it held. */
  const mountRoomLocalVm = async (request: TurnPlaceRequest): Promise<MountOutcome> => {
    const { bot, owner } = request;
    const threadId = owner.threadId;
    if (!request.mountsComputerMcp) throw request.vmUnsupported();
    const target = { ...deps.localVmTargetForThread(bot.id, threadId) };
    const lease = leaseOf("vm", request, target);
    held.set(lease, () => deps.releaseLocalVmThread(threadId));
    try {
      await deps.waitForLocalVmUpdate(target, threadId, request.isCurrent, { botId: bot.id, name: bot.name, color: bot.color });
      await deps.bindTurnComputer(owner, `computer:vm:${target.key}`, true);
      if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || deps.state.lifecycleBusy(target.key)) {
        throw new Error("this Local VM is being started, stopped, or replaced");
      }
      if (!deps.localVmLeaseFor(target).claim(threadId, bot.id, deps.localVmOwnerBusy)) {
        throw new Error("this Local VM is already being used by another turn");
      }
      if (localVmMode(deps.cfg) === "pool") deps.localVmSeatPool.touch(threadId);
      deps.state.setThreadTarget(threadId, target);
      deps.state.setActiveThread(target.key, threadId);
      deps.localVmIdleFor(target).touch();
      const vm = await deps.readyLocalVmForTurn(bot.id, target, request.isSetupCurrent);
      if (!request.isSetupCurrent()) throw request.setupCancelled("the turn stopped while its Local VM was being prepared");
      if (!vm.ready || !vm.runtime) throw new Error(vm.problem ?? "the Local VM is not ready");
      const current = deps.localVmLeaseFor(target).current(deps.localVmOwnerBusy);
      if (current?.threadId !== threadId || current.botId !== bot.id) throw new Error("the Local VM lease expired while preparing the turn");
      return {
        mounted: true,
        kind: "vm",
        lease,
        integration: containerComputerMcp(vm.runtime, deps.controlIntegration(bot.id, threadId, owner.generation, { localVmTarget: target }), target),
      };
    } catch (error) {
      release(lease);
      throw error;
    }
  };

  const mount = async (attempt: TurnPlaceAttempt, request: TurnPlaceRequest): Promise<MountOutcome> => {
    const { bot, owner } = request;
    switch (attempt.mount) {
      case "team": {
        const screen = { claimed: false };
        const lease = leaseOf("team", request);
        heldScreen(lease, screen);
        try {
          const integration = deps.mountTeamCloudComputer(attempt.computer, bot.id, owner, request.teamCanMount, {
            onClaimed: (capture) => { screen.claimed = true; request.claimed(capture); },
            onRejected: request.onRejected,
          });
          return { mounted: true, kind: "team", integration, lease };
        } catch (error) {
          release(lease);
          throw error;
        }
      }
      case "host": {
        const lease = leaseOf("host", request);
        if (attempt.why === "chosen") {
          const integration = await deps.mountHostComputer(owner, bot.id, request.localComputerAllowed, request.onRejected,
            () => request.placeSource === "auto-pin" && !request.approvalFullNow(), request.wantJournal);
          return { mounted: true, kind: "host", integration, lease };
        }
        const cua = deps.hostConnection();
        if (!cua) return { mounted: false, problem: "this computer is not available" };
        deps.state.setClaim(owner.threadId, {
          owner, lazy: true, label: "this computer", onRejected: request.onRejected,
          claim: async (call) => {
            await claimWithYourComputerConsent(() => !request.approvalFullNow(), () => askToUseYourComputer(deps.approvalBus, bot, owner, call), () => deps.bindTurnComputer(owner, "computer:host", true));
            request.pin("local");
            deps.recordTurnPlace(bot.id, owner.threadId, "local");
          },
        });
        return { mounted: true, kind: "host", integration: gatedLocalComputer(cua, deps.controlIntegration(bot.id, owner.threadId, owner.generation, "this computer"), request.wantJournal), lease };
      }
      case "vps": {
        const screen = { claimed: false };
        deps.vpsThreadStarted(bot.id, owner.threadId);
        const lease = leaseOf("vps", request);
        held.set(lease, () => {
          if (screen.claimed) deps.stopScreenPoller(lease.botId, lease.threadId);
          deps.vpsThreadEnded(lease.botId, lease.threadId);
        });
        let mounted: Awaited<ReturnType<ComputerMountDeps["mountBotVps"]>>;
        try {
          mounted = await deps.mountBotVps(bot, owner, {
            start: attempt.start,
            onClaimed: (capture) => { screen.claimed = true; request.pin("cloud"); request.claimed(capture); },
            ...(request.vpsRejected ? { onRejected: request.vpsRejected } : {}),
          });
        } catch (error) {
          release(lease);
          if (attempt.why === "chosen") throw error;
          return { mounted: false, problem: error instanceof Error ? error.message : String(error), reachable: undefined, outdated: false };
        }
        if (!("integration" in mounted)) {
          release(lease);
          if (request.kind === "room-member" && !request.isCurrent()) throw request.setupCancelled("the turn stopped while its VPS computer was being prepared");
          if (attempt.why === "chosen") throw new Error(mounted.problem ?? "the VPS computer could not be created or reached");
          return { mounted: false, problem: mounted.problem ?? "the VPS computer could not be reached", reachable: mounted.reachable, outdated: mounted.outdated };
        }
        return { mounted: true, kind: "vps", integration: mounted.integration, lease };
      }
      case "cloud": {
        const screen = { claimed: false };
        const lease = leaseOf("cloud", request);
        heldScreen(lease, screen);
        try {
          const integration = deps.mountBotCloudComputer(bot, owner, {
            source: attempt.source,
            onClaimed: (capture) => { screen.claimed = true; request.claimed(capture); },
            onRejected: request.onRejected,
            existingOnly: attempt.existingOnly,
          });
          return { mounted: true, kind: "cloud", integration, lease };
        } catch (error) {
          release(lease);
          throw error;
        }
      }
      case "vm":
        return request.kind === "room-member" ? mountRoomLocalVm(request) : mountDirectLocalVm(request, attempt.why === "chosen");
    }
  };
  return { mount, release };
}
