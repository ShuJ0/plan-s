// The private desktop as the person's own Lume macOS VM: lume's CLI for its lifecycle, one SSH probe for the screen.
import { sh, wholeScreenshot, type CommandRunner, type LocalVmTarget } from "./container-computer.ts";
import type { AppConfig } from "./config.ts";
import type { LocalVmBackend, LocalVmLastStatus, LocalVmStatus, LocalVmWake } from "./local-vm-backend.ts";
import { lumeUserName } from "./local-vm-settings.ts";
import { SPAWNED_PROXIES } from "./proxy-paths.ts";

export const LUME_VM_NOT_INSTALLED_PROBLEM = "Lume is not installed. Install Lume first.";
export const LUME_MACOS_ONLY_PROBLEM = "Lume runs only on macOS.";
export const LUME_CUA_PROBLEM = "SSH works, but Cua Driver is not running in the Lume VM.";
export const LUME_SCREEN_PROBLEM = "The Lume VM did not return its screen. Check that it is running and Cua Driver is signed in.";
export const LUME_INCOMPLETE_SCREENSHOT = "Cua Driver returned an incomplete screenshot";

const CUA_DRIVER = "/usr/local/bin/cua-driver";
const PREVIEW_FILE = "/tmp/openmausbot-lume-preview.png";
/** Only base64 may reach the decoder: ssh warnings on stdout would otherwise become a silently corrupt image. */
const BASE64_ONLY = /^[A-Za-z0-9+/=\n]+$/;
const lumeCuaSocket = (user: string) => `/Users/${user}/Library/Caches/cua-driver/cua-driver.sock`;
const DESKTOP_WAIT_MS = 90_000;
const DESKTOP_POLL_MS = 2_000;
const LUME_GET_TIMEOUT_MS = 10_000;
const SSH_TIMEOUT_MS = 15_000;
const LUME_RUN_TIMEOUT_MS = 120_000;
const LUME_STOP_TIMEOUT_MS = 180_000;

export type LumeVmInfo = {
  name?: string;
  status?: string;
  ipAddress?: string;
  sshAvailable?: boolean;
};

export type LumeBackendDeps = {
  cfg: () => AppConfig;
  runner?: CommandRunner;
  platform?: NodeJS.Platform;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
  pollMs?: number;
};

export type LumeSetupCommands = {
  install: string | null;
  runtimeStart: string | null;
  pull: string | null;
  run: string | null;
  start: string | null;
  stop: string | null;
  remove: string | null;
  view: string;
};

/** What the panel tells a person to type when Lume itself is the desktop. */
export function lumeSetupCommands(target: LocalVmTarget): LumeSetupCommands {
  const vm = target.containerName;
  const run = `lume run ${vm} --detach --display none`;
  return { install: null, runtimeStart: null, pull: null, run, start: run, stop: `lume stop ${vm} --timeout 60`, remove: null, view: "" };
}

/** Whether this host can give a bot Lume: the CLI answers, whatever state its VMs are in. */
export async function lumeRuntimeStatus(
  runner: CommandRunner = sh,
  platform: NodeJS.Platform = process.platform,
): Promise<{ available: string[]; daemonUp: boolean }> {
  if (platform !== "darwin") return { available: [], daemonUp: false };
  try {
    await runner("/usr/bin/which", ["lume"], 4_000);
    await runner("lume", ["--version"], 4_000);
    return { available: ["lume"], daemonUp: true };
  } catch {
    return { available: [], daemonUp: false };
  }
}

const missingProblem = (vm: string) => `The Lume VM ${vm} does not exist. Create it in Lume first.`;
const stoppedProblem = (vm: string) => `The Lume VM ${vm} is stopped. A turn that needs this desktop starts it.`;
const sshProblem = (vm: string, user: string, address: string) =>
  `The Lume VM ${vm} is running, but SSH to ${user}@${address} does not answer. Check Remote Login in the VM.`;
const noConsoleProblem = (user: string) => `No one is signed in on the Lume VM screen. Sign in as ${user} in the VM.`;

/** One SSH round trip answers who owns the console and whether Cua Driver is up; its output is a line protocol. */
function parseProbe(stdout: string): { consoleUser: string | null; daemonRunning: boolean; driverVersion: string } {
  let consoleUser: string | null = null;
  let daemonRunning = false;
  let driverVersion = "";
  for (const line of stdout.split("\n")) {
    const console = /^console=(.*)$/.exec(line.trim());
    if (console) { consoleUser = console[1]!.trim(); continue; }
    if (line.trim() === "daemon=running") { daemonRunning = true; continue; }
    const version = /^cua-driver\s+(\S+)/.exec(line.trim());
    if (version) driverVersion = version[1]!;
  }
  return { consoleUser, daemonRunning, driverVersion };
}

/** One round trip: the driver writes the PNG, then base64 reads that same file, so no second ssh is needed. */
function frameArgs(user: string, address: string): string[] {
  const remote = `${CUA_DRIVER} call get_desktop_state '{}' --socket ${lumeCuaSocket(user)} ` +
    `--screenshot-out-file ${PREVIEW_FILE} >/dev/null && base64 -i ${PREVIEW_FILE}`;
  return ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", `${user}@${address}`, remote];
}

function probeArgs(user: string, address: string): string[] {
  const remote = [
    "printf 'console=%s\\n' \"$(stat -f %Su /dev/console)\"",
    `if [ -x ${CUA_DRIVER} ]; then printf 'cua=installed\\n'; ${CUA_DRIVER} --version; ${CUA_DRIVER} status >/dev/null 2>&1 && printf 'daemon=running\\n' || printf 'daemon=stopped\\n'; else printf 'cua=missing\\n'; fi`,
  ].join("; ");
  return ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", `${user}@${address}`, remote];
}

/** The Lume adapter: status from lume get plus one SSH probe, lifecycle from lume run/stop, and its own memory of who started it. */
export function createLumeLocalVmBackend(deps: LumeBackendDeps): LocalVmBackend {
  const runner = deps.runner ?? sh;
  const platform = deps.platform ?? process.platform;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const waitMs = deps.waitMs ?? DESKTOP_WAIT_MS;
  const pollMs = deps.pollMs ?? DESKTOP_POLL_MS;
  // Never on the wire: a VM this adapter booted may be stopped when idle; one the person booted never is.
  const startedByUs = new Set<string>();
  const starting = new Map<string, Promise<LocalVmStatus>>();
  // Also never on the wire: the address the last SSH probe reached, for the bridge argv a turn mounts.
  const addresses = new Map<string, string>();
  // What a captured frame proved about the desktop, for the computer list; a failed capture writes nothing.
  const lastStatuses = new Map<string, LocalVmLastStatus>();

  const statusOf = (target: LocalVmTarget): LocalVmStatus => ({
    platform,
    runtime: null,
    available: [],
    daemonUp: false,
    image: false,
    imageMatches: false,
    managed: false,
    container: "missing",
    network: "unknown",
    security: "unknown",
    persistence: "unknown",
    desktopReady: false,
    desktop_error: null,
    stopped_at: null,
    resumable: false,
    create_supported: false,
    ready: false,
    problem: null,
    image_ref: "",
    image_id: null,
    base_image_ref: "",
    driver_version: "",
    container_name: target.containerName,
    target_key: target.key,
    workspace_path: "",
    workspace_guest_path: "",
    viewer_port: null,
    viewer_url: "",
    backend: "lume",
    idleStoppable: false,
    lume: { vm: target.containerName, user: lumeUserName(deps.cfg()) },
  });

  async function status(target: LocalVmTarget): Promise<LocalVmStatus> {
    const base = statusOf(target);
    const vm = target.containerName;
    const user = lumeUserName(deps.cfg());
    if (platform !== "darwin") return { ...base, problem: LUME_MACOS_ONLY_PROBLEM };
    try {
      await runner("/usr/bin/which", ["lume"], 4_000);
      await runner("lume", ["--version"], 4_000);
    } catch {
      return { ...base, problem: LUME_VM_NOT_INSTALLED_PROBLEM };
    }
    base.daemonUp = true;
    let info: LumeVmInfo | undefined;
    try {
      const read = await runner("lume", ["get", vm, "--format", "json"], LUME_GET_TIMEOUT_MS);
      const parsed: unknown = JSON.parse(read.stdout);
      info = (Array.isArray(parsed) ? parsed[0] : parsed) as LumeVmInfo | undefined;
    } catch {
      info = undefined;
    }
    if (!info) {
      addresses.delete(vm);
      return { ...base, problem: missingProblem(vm) };
    }
    if (info.status !== "running") {
      addresses.delete(vm);
      // A VM someone stopped is not one this app may stop when idle, even if they start it again later.
      if (!starting.has(vm)) startedByUs.delete(vm);
      return { ...base, container: "stopped", resumable: true, problem: stoppedProblem(vm) };
    }
    const address = info.ipAddress?.trim() || vm;
    const running = { ...base, container: "running" as const, idleStoppable: startedByUs.has(vm) };
    if (!info.ipAddress?.trim() || info.sshAvailable === false) {
      addresses.delete(vm);
      return { ...running, problem: sshProblem(vm, user, address) };
    }
    let probe;
    try {
      probe = parseProbe((await runner("ssh", probeArgs(user, address), SSH_TIMEOUT_MS)).stdout);
      addresses.set(vm, address);
    } catch {
      addresses.delete(vm);
      return { ...running, problem: sshProblem(vm, user, address) };
    }
    const withVersion = { ...running, driver_version: probe.driverVersion };
    if (probe.consoleUser !== user) return { ...withVersion, problem: noConsoleProblem(user) };
    if (!probe.daemonRunning) {
      return { ...withVersion, desktopReady: false, desktop_error: LUME_CUA_PROBLEM, problem: LUME_CUA_PROBLEM };
    }
    return { ...withVersion, desktopReady: true, ready: true, problem: null };
  }

  async function startOnce(target: LocalVmTarget, wake: LocalVmWake): Promise<LocalVmStatus> {
    const vm = target.containerName;
    let current = await status(target);
    if (current.container === "missing") {
      throw Object.assign(new Error(current.problem ?? missingProblem(vm)), { status: 409 });
    }
    if (current.container === "running") return current;
    const isCurrent = wake.isCurrent ?? (() => true);
    await runner("lume", ["run", vm, "--detach", "--display", "none"], LUME_RUN_TIMEOUT_MS);
    startedByUs.add(vm);
    current = await status(target);
    const deadline = now() + waitMs;
    while (!current.ready && isCurrent()) {
      if (now() >= deadline) break;
      await sleep(Math.max(0, Math.min(pollMs, deadline - now())));
      current = await status(target);
    }
    // A run that never produced a running VM is not ours to stop later, even if a person starts it afterwards.
    if (current.container !== "running") startedByUs.delete(vm);
    return current;
  }

  function start(target: LocalVmTarget, wake: LocalVmWake): Promise<LocalVmStatus> {
    const vm = target.containerName;
    const pending = starting.get(vm);
    if (pending) return pending;
    const run = startOnce(target, wake).finally(() => starting.delete(vm));
    starting.set(vm, run);
    return run;
  }

  async function stop(target: LocalVmTarget): Promise<LocalVmStatus> {
    const vm = target.containerName;
    await runner("lume", ["stop", vm, "--timeout", "60"], LUME_STOP_TIMEOUT_MS);
    startedByUs.delete(vm);
    addresses.delete(vm);
    const current = await status(target);
    return { ...current, stopped_at: new Date(now()).toISOString() };
  }

  return {
    status,
    act: (action: "start" | "stop", target: LocalVmTarget, wake?: LocalVmWake) => action === "stop"
      ? stop(target)
      : start(target, wake ?? { botId: target.botId ?? target.label }),
    frame: async (target) => {
      const vm = target.containerName;
      const user = lumeUserName(deps.cfg());
      let address = addresses.get(vm);
      if (!address) {
        // No probe has run yet: learn the address once, then still send a single frame ssh.
        const probed = await status(target);
        address = addresses.get(vm);
        if (!address) throw Object.assign(new Error(probed.problem ?? LUME_SCREEN_PROBLEM), { status: 409 });
      }
      let stdout: string;
      try {
        stdout = (await runner("ssh", frameArgs(user, address), SSH_TIMEOUT_MS)).stdout;
      } catch {
        // A new boot may hand the VM a new address; the next status read finds it again.
        addresses.delete(vm);
        throw Object.assign(new Error(LUME_SCREEN_PROBLEM), { status: 409 });
      }
      const data = stdout.trim();
      if (!data || !BASE64_ONLY.test(data)) throw Object.assign(new Error(LUME_INCOMPLETE_SCREENSHOT), { status: 502 });
      const checked = wholeScreenshot(Buffer.from(data, "base64"));
      if (!checked.ok) throw Object.assign(new Error(LUME_INCOMPLETE_SCREENSHOT), { status: 502 });
      const proved: LocalVmStatus = {
        ...statusOf(target),
        daemonUp: true,
        container: "running",
        desktopReady: true,
        ready: true,
        problem: null,
        idleStoppable: startedByUs.has(vm),
      };
      lastStatuses.set(target.key, { status: proved, at: now() });
      return { png: data, format: checked.mime === "image/jpeg" ? "jpeg" : "png" };
    },
    lastStatus: (target) => lastStatuses.get(target.key) ?? null,
    computerMcp: (_status, control, target, deskJournal) => {
      const address = addresses.get(target.containerName);
      if (!address) {
        throw Object.assign(
          new Error("The Lume VM's address is not known yet; check the desktop before using its tools"),
          { status: 409 },
        );
      }
      const user = lumeUserName(deps.cfg());
      return {
        command: process.execPath,
        args: [SPAWNED_PROXIES.containerMcp, "ssh", `${user}@${address}`, lumeCuaSocket(user)],
        // The control pair rides in env, not argv, which `ps` shows for the whole bridge life.
        env: {
          ELECTRON_RUN_AS_NODE: "1",
          ...(control ? { OMB_CONTROL_URL: control.url, OMB_CONTROL_TOKEN: control.token } : {}),
          ...(deskJournal && control ? { OMB_COMPUTER_JOURNAL: "desk" } : {}),
        },
      };
    },
    mayStopWhenIdle: (status) => status.container === "running" && startedByUs.has(status.container_name),
  };
}
