import { DEFAULT_DESKTOP_RESOURCES, type DesktopResources } from "./container-limits.ts";
import {
  containerComputerAction,
  containerComputerFrame,
  containerComputerStatus,
  lastLocalVmStatus as containerLastLocalVmStatus,
  localVmWakeAction,
  setupCommands,
  sh,
  type CommandRunner,
  type ContainerComputerStatus,
  type LocalVmTarget,
  type Runtime,
} from "./container-computer.ts";
import type { AppConfig } from "./config.ts";
import { lumeSetupCommands } from "./local-vm-lume.ts";
import { localVmBackendKind } from "./local-vm-settings.ts";
import { waitForLocalVmDesktop } from "./local-vm-availability.ts";
import { containerComputerMcp as mountContainerComputerMcp } from "./local-vm-box.ts";
import { startStoppedPodmanMachine } from "./podman-machine.ts";

export type LocalVmBackendKind = "container" | "lume";

export type LocalVmStatus = ContainerComputerStatus & {
  backend: LocalVmBackendKind;
  /** Whether this desktop may be stopped because it is idle right now. */
  idleStoppable: boolean;
  /** The VM and the account this app connects as, in Lume's own names; absent for containers. */
  lume?: { vm: string; user: string };
};

export type LocalVmWake = {
  /** The bot whose turn is waiting, for the provisioning notice. */
  botId: string;
  isCurrent?(): boolean;
  waitForRunning?: boolean;
};

export type LocalVmFrame = { png: string; format: "png" | "jpeg" };

/** The status a desktop's last successful screen capture read, and when: the computer list's state. */
export type LocalVmLastStatus = { status: LocalVmStatus; at: number };

export type LocalVmMcpLaunch = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

/** What a private desktop is asked to do: one seam for its status, lifecycle, screen, tools and idle rule. */
export interface LocalVmBackend {
  status(target: LocalVmTarget): Promise<LocalVmStatus>;
  /** Makes the desktop ready for a waiting turn: boots or resumes it, then waits for its screen within the readiness bound. */
  act(action: "start", target: LocalVmTarget, wake: LocalVmWake): Promise<LocalVmStatus>;
  act(action: "stop", target: LocalVmTarget): Promise<LocalVmStatus>;
  frame(target: LocalVmTarget): Promise<LocalVmFrame>;
  /** The status a screen capture proved, for the computer list: never a new read of the desktop. */
  lastStatus(target: LocalVmTarget): LocalVmLastStatus | null;
  computerMcp(status: LocalVmStatus, control: { url: string; token: string } | undefined, target: LocalVmTarget, deskJournal?: boolean): LocalVmMcpLaunch;
  mayStopWhenIdle(status: LocalVmStatus): boolean;
}

type BusyFlag = { get(): boolean; set(busy: boolean): void };

export interface ContainerLocalVmBackendDeps {
  runner?: CommandRunner;
  platform?: NodeJS.Platform;
  resources?(): DesktopResources;
  /** A desktop this turn is about to boot for the person to watch. */
  onProvisioning?(botId: string): void;
  /** A lifecycle action ran, so the idle backstop must be armed even if it failed. */
  onWakeAttempt?(target: LocalVmTarget): void;
  perBotLimitProblem?(runtime: Runtime): Promise<string | null>;
  provisionBusy?: BusyFlag;
  /** The container capture cache, read as-is so the computer list keeps its existing semantics. */
  lastStatus?(target: LocalVmTarget): { status: ContainerComputerStatus; at: number } | null;
}

/** Whether Auto may attach this desktop without a person: it is ready, startable, or recreatable. */
export function localVmAttachable(status: ContainerComputerStatus & { backend?: LocalVmBackendKind }): boolean {
  if (status.backend === "lume") return status.ready === true || status.container === "stopped";
  return status.ready === true || localVmWakeAction(status) !== null;
}

/** Which adapter answers now; the config is read at each call so a change applies without a restart. */
export function createLocalVmBackend(deps: { cfg: () => AppConfig; container: LocalVmBackend; lume: LocalVmBackend }): LocalVmBackend {
  const pick = (status?: LocalVmStatus) => status
    ? (status.backend === "lume" ? deps.lume : deps.container)
    : (localVmBackendKind(deps.cfg()) === "lume" ? deps.lume : deps.container);
  return {
    status: (target) => pick().status(target),
    act: (action: "start" | "stop", target: LocalVmTarget, wake?: LocalVmWake) => action === "stop"
      ? pick().act("stop", target)
      : pick().act("start", target, wake ?? { botId: target.botId ?? target.label }),
    frame: (target) => pick().frame(target),
    lastStatus: (target) => pick().lastStatus(target),
    computerMcp: (status, control, target, deskJournal) => pick(status).computerMcp(status, control, target, deskJournal),
    mayStopWhenIdle: (status) => pick(status).mayStopWhenIdle(status),
  };
}

/** The panel's setup steps, in the backend's own vocabulary. */
export function localVmCommands(
  status: { backend?: LocalVmBackendKind; runtime: Runtime | null },
  platform: NodeJS.Platform = process.platform,
  target: LocalVmTarget,
) {
  return status.backend === "lume" ? lumeSetupCommands(target) : setupCommands(status.runtime, platform, target);
}

export function createContainerLocalVmBackend(deps: ContainerLocalVmBackendDeps = {}): LocalVmBackend {
  const runner = deps.runner ?? sh;
  const platform = deps.platform ?? process.platform;
  const resources = deps.resources ?? (() => DEFAULT_DESKTOP_RESOURCES);
  const onProvisioning = deps.onProvisioning ?? (() => {});
  const onWakeAttempt = deps.onWakeAttempt ?? (() => {});
  const perBotLimitProblem = deps.perBotLimitProblem ?? (async () => null);
  const provisionBusy = deps.provisionBusy ?? { get: () => false, set: () => {} };
  const lastCapturedStatus = deps.lastStatus ?? containerLastLocalVmStatus;

  const asBackend = (status: ContainerComputerStatus): LocalVmStatus => ({
    ...status,
    backend: "container",
    idleStoppable: status.container === "running" && status.managed,
  });
  const status = async (target: LocalVmTarget) => asBackend(await containerComputerStatus(runner, platform, target));

  async function start(target: LocalVmTarget, wake: LocalVmWake): Promise<LocalVmStatus> {
    const isCurrent = wake.isCurrent ?? (() => true);
    const pooled = target.key.startsWith("pool:");
    const ownsProvision = !pooled && !provisionBusy.get();
    if (ownsProvision) provisionBusy.set(true);
    let current: LocalVmStatus;
    try {
      current = await status(target);
      current = await startStoppedPodmanMachine(current, () => status(target), () => onProvisioning(wake.botId));
      if (!isCurrent()) return current;
      const action = localVmWakeAction(current);
      if (current.ready || !current.runtime) return current;
      if (!action) {
        return wake.waitForRunning
          ? asBackend(await waitForLocalVmDesktop(current, () => status(target), isCurrent))
          : current;
      }
      if (action === "run" && target.key.startsWith("bot:")) {
        const limit = await perBotLimitProblem(current.runtime);
        if (!isCurrent() || limit) return { ...current, problem: limit ?? current.problem };
      }
      if (action === "run" && !pooled && !ownsProvision) return current;
      onProvisioning(wake.botId);
      try {
        current = asBackend(await containerComputerAction(action, runner, platform, target, resources()));
      } catch {
        onWakeAttempt(target);
        return { ...current, problem: "The container runtime could not start the Local VM. Check the runtime and try again" };
      }
    } finally {
      if (ownsProvision) provisionBusy.set(false);
    }
    onWakeAttempt(target);
    return asBackend(await waitForLocalVmDesktop(current, () => status(target), isCurrent));
  }

  async function act(action: "start" | "stop", target: LocalVmTarget, wake?: LocalVmWake): Promise<LocalVmStatus> {
    if (action === "stop") return asBackend(await containerComputerAction("stop", runner, platform, target));
    return start(target, wake ?? { botId: target.botId ?? target.label });
  }

  return {
    status,
    act,
    frame: (target) => containerComputerFrame(runner, platform, target),
    lastStatus: (target) => {
      const last = lastCapturedStatus(target);
      return last ? { status: asBackend(last.status), at: last.at } : null;
    },
    computerMcp(desktop, control, target, deskJournal) {
      if (!desktop.runtime) throw Object.assign(new Error(desktop.problem ?? "The Local VM is not ready"), { status: 409 });
      return mountContainerComputerMcp(desktop.runtime, control, target, deskJournal);
    },
    mayStopWhenIdle: (status) => status.idleStoppable,
  };
}
