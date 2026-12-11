import { localVmMode } from "../config.ts";
import type { LocalVmTarget } from "../container-computer.ts";
import { containerComputerMcp } from "../local-vm-box.ts";
import {
  leaseStillHeld, type ComputerMounts, type MountOutcome, type TurnLease, type TurnPlaceAttempt, type TurnPlaceRequest,
} from "./turn-place.ts";
import type { TurnRunnerDeps } from "./turn-runner.ts";

export type ComputerMountDeps = Pick<TurnRunnerDeps,
  | "bindTurnComputer"
  | "cfg"
  | "controlIntegration"
  | "localVmActiveThreads"
  | "localVmIdleFor"
  | "localVmImageBusy"
  | "localVmLeaseFor"
  | "localVmLifecycleBusy"
  | "localVmModeChangeBusy"
  | "localVmOwnerBusy"
  | "localVmSeatPool"
  | "localVmTargetForThread"
  | "localVmThreadTargets"
  | "mountBotCloudComputer"
  | "mountBotVps"
  | "mountHostComputer"
  | "mountTeamCloudComputer"
  | "readyLocalVmForTurn"
  | "releaseLocalVmThread"
  | "stopScreenPoller"
  | "turnResourceOwners"
  | "vpsThreadEnded"
  | "vpsThreadStarted"
  | "waitForLocalVmUpdate"
>;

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
    if (!leaseStillHeld(lease, { threadTargets: deps.localVmThreadTargets, resourceOwners: deps.turnResourceOwners })) return;
    finish();
  };
  const heldScreen = (lease: TurnLease, screen: { claimed: boolean }) => {
    held.set(lease, () => {
      if (screen.claimed) deps.stopScreenPoller(lease.botId, lease.threadId);
    });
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
        held.set(lease, () => {});
        try {
          const integration = await deps.mountHostComputer(owner, bot.id, request.localComputerAllowed, request.onRejected);
          return { mounted: true, kind: "host", integration, lease };
        } catch (error) {
          release(lease);
          throw error;
        }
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
            onClaimed: (capture) => { screen.claimed = true; request.claimed(capture); },
          });
        } catch (error) {
          release(lease);
          throw error;
        }
        if (!("integration" in mounted)) {
          release(lease);
          if (!request.isCurrent()) throw request.setupCancelled("the turn stopped while its VPS computer was being prepared");
          return { mounted: false, problem: mounted.problem ?? "the VPS computer could not be created or reached" };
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
      case "vm": {
        if (!request.mountsComputerMcp) throw request.vmUnsupported();
        const threadId = owner.threadId;
        const target = { ...deps.localVmTargetForThread(bot.id, threadId) };
        const lease = leaseOf("vm", request, target);
        held.set(lease, () => deps.releaseLocalVmThread(threadId));
        try {
          await deps.waitForLocalVmUpdate(target, threadId, request.isCurrent, { botId: bot.id, name: bot.name, color: bot.color });
          await deps.bindTurnComputer(owner, `computer:vm:${target.key}`, true);
          if (deps.localVmImageBusy() || deps.localVmModeChangeBusy() || deps.localVmLifecycleBusy.has(target.key)) {
            throw new Error("this Local VM is being started, stopped, or replaced");
          }
          if (!deps.localVmLeaseFor(target).claim(threadId, bot.id, deps.localVmOwnerBusy)) {
            throw new Error("this Local VM is already being used by another turn");
          }
          if (localVmMode(deps.cfg) === "pool") deps.localVmSeatPool.touch(threadId);
          deps.localVmThreadTargets.set(threadId, target);
          deps.localVmActiveThreads.set(target.key, threadId);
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
      }
    }
  };
  return { mount, release };
}
