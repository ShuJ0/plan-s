// The seam between this server and a cloud computer: whatever provider is selected here supplies the machines that
// "cloud" turns run on. The local provider is the default and runs no remote machine; a person who wants a cloud
// computer of their own registers a provider for their own VM and selects it.
import { cloudLimitFromBody, cloudLimitSentence, type CloudLimit } from "../shared/place-view.ts";
import type { AppConfig } from "./config.ts";

/** Longest command one call may ask a remote computer to run. */
export const MAX_REMOTE_COMMAND_LENGTH = 4_000;

const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

/** Runs an owner-supplied console command without exposing this server's own credentials in its environment. */
export function isolatedRemoteCommand(command: string): string {
  return [
    "exec env -i",
    'HOME="$HOME"',
    'USER="${USER:-$(id -un)}"',
    'LOGNAME="${LOGNAME:-${USER:-$(id -un)}}"',
    'PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
    'DISPLAY="${DISPLAY:-:0}"',
    'XAUTHORITY="${XAUTHORITY:-$HOME/.Xauthority}"',
    'XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"',
    'DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}"',
    "/bin/bash -c",
    shellQuote(command),
  ].join(" ");
}

export const PANEL_FRAME_WIDTH = 1920;
export const PANEL_FRAME_QUALITY = 85;
const PANEL_FRAME_FFMPEG_Q = 3;

/** The shell command that captures a remote Linux desktop's screen to `framePath`, trying the usual X11 tools. */
export function panelShotCommand({ width = PANEL_FRAME_WIDTH, quality = PANEL_FRAME_QUALITY, framePath = "/tmp/ogb-panel.jpg", nativeSize = false } = {}): string {
  return [
    "export DISPLAY=${DISPLAY:-:0}",
    `f=${shellQuote(framePath)}`,
    'rm -f "$f"',
    'w=$(xdotool getdisplaygeometry 2>/dev/null | cut -d" " -f1)',
    'case "$w" in ""|*[!0-9]*) w=0;; esac',
    `scrot -o -p -q ${quality} "$f" 2>/dev/null || import -window root -quality ${quality} "$f" 2>/dev/null || ffmpeg -y -f x11grab -draw_mouse 1 -i "$DISPLAY" -frames:v 1 -q:v ${PANEL_FRAME_FFMPEG_Q} "$f" >/dev/null 2>&1`,
    ...(nativeSize ? [] : [`if [ "$w" -gt ${width} ] 2>/dev/null && command -v convert >/dev/null 2>&1; then convert "$f" -resize ${width}x -quality ${quality} "$f" 2>/dev/null || true; fi`]),
    'test -s "$f" && echo captured',
  ].join("; ");
}

/** Where a turn owner is named: the thread and the generation that may act for it. */
export interface CloudComputerTurn {
  threadId: string;
  generation: string;
}

/** A machine a provider holds for an owner (a bot, or a team computer's owner key). */
export interface CloudComputerMachine {
  id?: string;
  name?: string;
  state?: string;
  desktopAvailable?: boolean | null;
  [key: string]: unknown;
}

/** One cloud computer this installation manages, as a provider lists it. */
export interface CloudComputerInstance {
  boxId: string;
  name: string;
  state: string;
  ownerBotId: string | null;
  ownerName: string | null;
  orphaned: boolean;
  inUse: boolean;
}

export interface CloudComputerInventory {
  configured: boolean;
  /** False while the provider cannot be read: the caller keeps what it has and retries. */
  available: boolean;
  problem?: string | null;
  credentialRejected?: boolean;
  instances: CloudComputerInstance[];
}

/** An owner a provider may hold a machine for; `inUse` is true while any turn, person or lifecycle action needs it. */
export interface CloudComputerOwner {
  botId: string;
  name: string;
  inUse: boolean;
}

export interface CloudComputerStatus {
  configured: boolean;
  box: { boxId: string; state: string; desktopAvailable?: boolean | null } | null;
}

export interface CloudComputerAccount {
  /** The provider's plan includes computers, so its limits are not shown as a saved key's. */
  included?: true;
}

export interface CloudComputerCommandOutcome {
  ok: boolean;
  stdout: string;
  stderr: string;
  /** The command got no answer at all: a passing failure, not a run that failed. */
  unanswered?: boolean;
}

/** What a provider reports for a lifecycle mutation; `pending` means removal started and is still finishing. */
export interface CloudComputerMutationResult {
  ok?: boolean;
  pending?: boolean;
}

export interface CloudComputerBackgroundResult {
  isError?: boolean;
  content: Array<{ type?: string; text?: string }>;
}

/** A cloud computer's lifecycle, provider-neutral: what a turn does before it may use a machine. */
export type CloudComputerLifecycleAction = "attach" | "provision" | "wake";

export function turnAction(state: string | null): CloudComputerLifecycleAction {
  return state === null ? "provision" : state === "ready" ? "attach" : "wake";
}

/** What a turn's start tells the person while its cloud computer wakes, restores or is replaced. */
export interface CloudComputerReadyHooks {
  onRestoring?(): void;
  /** Woken and silent: the wait goes on. */
  onWaking?(): void;
  onRestarting?(): void;
  onReplacing?(): void;
}

export type CloudComputerWakeOutcome = { kind: "answers" | "replaced" | "gone" } | { kind: "kept"; why: string };

/** Keeping a remote computer on only while something uses it. The local provider runs no remote machine, so it is inert. */
export interface CloudComputerPower {
  start(bot: { id: string; name: string }, turn: CloudComputerTurn, opts: { existingOnly?: boolean; budgetMs?: number }): Promise<CloudComputerMachine | null>;
  answering(boxId: string, opts?: { woke?: boolean; onRestoring?(): void }): Promise<void>;
  ready(bot: { id: string; name: string }, turn: CloudComputerTurn, opts: { existingOnly?: boolean; budgetMs: number } & CloudComputerReadyHooks): Promise<CloudComputerMachine | null>;
  waiting(boxId: string): boolean;
  attached(turn: CloudComputerTurn, owner: string): void;
  released(turn: CloudComputerTurn): void;
  used(owner: string, windowMs?: number): void;
  awake(): boolean;
  renew(owner: string): void;
  armRunning(): Promise<void>;
  close(): void;
}

/** Recovering a remote machine that was woken for a turn and stayed silent. Inert on the local provider. */
export interface CloudComputerRecovery {
  wakeTimedOut(owner: string, boxId: string, ctx: { turn: CloudComputerTurn; onRestarting?(): void; onReplacing?(): void }): Promise<CloudComputerWakeOutcome>;
  /** What the person is told about a claim this recovery recorded, if anything. */
  claimSentence(owner: string, error: unknown): string | null;
  replacedRecently(owner: string): boolean;
  close(): void;
}

export interface CloudComputerHealth {
  answered(boxId: string): void;
  unanswered(boxId: string, sample?: { elapsedMs: number; timeoutMs: number }): void;
  notRespondingSince(boxId: string): number | null;
  silentSince(boxId: string): number | null;
  lastAnsweredAt(boxId: string): number | null;
  woke(boxId: string, fresh?: boolean): void;
  wokeAt(boxId: string): number | null;
  personUsed(boxId: string): void;
  personUsedWithin(boxId: string, ms: number): boolean;
  forget(boxId: string): void;
  clear(): void;
  /** Called when a machine counts as not responding; returns an unsubscribe. */
  onNotResponding?(listener: (boxId: string, since: number) => void): () => void;
}

export const CLOUD_COMPUTER_START_BUDGET_MS = Math.max(1_000, Number(process.env.OMB_CLOUD_COMPUTER_START_BUDGET_MS) || 150_000);
export const CLOUD_COMPUTER_STARTING = "The cloud computer is still starting. This call was not performed. Take a fresh screenshot in a moment.";
export const CLOUD_COMPUTER_DID_NOT_START = "the cloud computer didn't start in time";

/** A cloud computer's provider. Every remote capability of a "cloud" turn goes through this interface. */
export interface CloudComputerProvider {
  /** Stable id; `local` is this server's own desktops and browser. */
  readonly id: string;
  readonly label: string;
  /** Whether a remote cloud computer is available at all; false keeps every cloud branch off. */
  configured(cfg: AppConfig): boolean;
  account(cfg: AppConfig): CloudComputerAccount | null;
  describeAccount(cfg: AppConfig): { configured: boolean; included?: true };
  verify(cfg: AppConfig): Promise<{ ok: true } | { ok: false; message: string; rejected?: true }>;
  listManaged(cfg: AppConfig, owners: readonly CloudComputerOwner[], options?: { adoptLegacy?: boolean }): Promise<CloudComputerInventory>;
  find(cfg: AppConfig, owner: string): Promise<CloudComputerMachine | null>;
  status(cfg: AppConfig, owner: string): Promise<CloudComputerStatus>;
  provision(cfg: AppConfig, owner: string, name: string): Promise<unknown>;
  ready(cfg: AppConfig, owner: string, budgetMs?: number): Promise<CloudComputerMachine | null>;
  join(cfg: AppConfig, owner: string): Promise<unknown>;
  joinReady(cfg: AppConfig, owner: string): Promise<unknown>;
  sleep(cfg: AppConfig, owner: string): Promise<unknown>;
  sleepManaged(cfg: AppConfig, owners: readonly CloudComputerOwner[], boxId: string, claim?: (instance: CloudComputerInstance) => () => void): Promise<CloudComputerMutationResult>;
  deleteManaged(cfg: AppConfig, owners: readonly CloudComputerOwner[], boxId: string, confirmName: string, claim?: (instance: CloudComputerInstance) => () => void): Promise<CloudComputerMutationResult>;
  runCommand(cfg: AppConfig, boxId: string, command: string, options?: { timeoutMs?: number; signal?: AbortSignal; probe?: boolean }): Promise<CloudComputerCommandOutcome>;
  startInBackground(cfg: AppConfig, boxId: string, command: string, signal: AbortSignal): Promise<CloudComputerBackgroundResult>;
  screenshot(cfg: AppConfig, owner: string, knownBoxId?: string, options?: { signal?: AbortSignal; nativeSize?: boolean }): Promise<{ png: string; format: string }>;
  readFileBase64(cfg: AppConfig, boxId: string, path: string, signal?: AbortSignal): Promise<string | null>;
  boxIdOf(owner: string): string | null;
  deadOf(owner: string): { boxId: string; name: string } | null;
  readonly health: CloudComputerHealth;
  readonly power: CloudComputerPower;
  readonly recovery: CloudComputerRecovery;
}

const notConfigured = (): Error => Object.assign(
  new Error("No cloud computer is connected here. Local VM desktops and the built-in browser run on this server; to use a cloud computer, connect one you run yourself in Settings → Desktops & browser."),
  { status: 409 },
);

/** What a provider may be given when it is selected: an endpoint and its credential, for a VM the person runs. */
export type CloudComputerProviderSelection = {
  /** `local`, or an id passed to `registerCloudComputerProviderFactory`. */
  id: string;
  /** Settings for the computer the person selected, never this server's own account. */
  settings?: Readonly<Record<string, unknown>>;
};

export type CloudComputerProviderFactory = (settings: Readonly<Record<string, unknown>>) => CloudComputerProvider;

/** Probes in a row that got no answer, and the span that separates a blip from a dead machine. */
const DEAD_COMPUTER = {
  failures: 3,
  spanMs: 60_000,
  reportGapMs: 5 * 60_000,
} as const;

/** Whether the remote machine still answers its commands. A failed command is only a suspicion; only probes count. */
export function createCloudComputerHealth(now: () => number = Date.now): CloudComputerHealth & { onNotResponding(listener: (boxId: string, since: number) => void): () => void } {
  type Reading = { failures: number; firstFailureAt: number | null; lastFailureAt: number | null; lastAnsweredAt: number | null; wokeAt: number | null; personAt: number | null; reportedAt: number | null };
  const boxes = new Map<string, Reading>();
  const listeners = new Set<(boxId: string, since: number) => void>();
  const entry = (boxId: string): Reading => {
    let found = boxes.get(boxId);
    if (!found) boxes.set(boxId, found = { failures: 0, firstFailureAt: null, lastFailureAt: null, lastAnsweredAt: null, wokeAt: null, personAt: null, reportedAt: null });
    return found;
  };
  const dead = (reading: Reading | undefined): reading is Reading & { firstFailureAt: number } =>
    Boolean(reading && reading.failures >= DEAD_COMPUTER.failures && reading.firstFailureAt !== null && reading.lastFailureAt !== null
      && reading.lastFailureAt - reading.firstFailureAt >= DEAD_COMPUTER.spanMs);
  return {
    answered(boxId) {
      const reading = entry(boxId);
      Object.assign(reading, { failures: 0, firstFailureAt: null, lastFailureAt: null, lastAnsweredAt: now(), reportedAt: null });
    },
    unanswered(boxId) {
      const reading = entry(boxId), at = now();
      reading.failures += 1;
      reading.firstFailureAt ??= at;
      reading.lastFailureAt = at;
      if (!dead(reading) || (reading.reportedAt !== null && at - reading.reportedAt < DEAD_COMPUTER.reportGapMs)) return;
      reading.reportedAt = at;
      for (const listener of listeners) listener(boxId, reading.firstFailureAt);
    },
    notRespondingSince: (boxId) => {
      const reading = boxes.get(boxId);
      return dead(reading) ? reading.firstFailureAt : null;
    },
    silentSince: (boxId) => boxes.get(boxId)?.firstFailureAt ?? null,
    lastAnsweredAt: (boxId) => boxes.get(boxId)?.lastAnsweredAt ?? null,
    woke(boxId, fresh = false) {
      const reading = entry(boxId);
      reading.wokeAt = now();
      if (fresh) Object.assign(reading, { failures: 0, firstFailureAt: null, lastFailureAt: null, reportedAt: null });
    },
    wokeAt: (boxId) => boxes.get(boxId)?.wokeAt ?? null,
    personUsed: (boxId) => { entry(boxId).personAt = now(); },
    personUsedWithin: (boxId, ms) => {
      const at = boxes.get(boxId)?.personAt;
      return at !== null && at !== undefined && now() - at <= ms;
    },
    forget: (boxId) => { boxes.delete(boxId); },
    clear: () => boxes.clear(),
    onNotResponding(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The process-wide health of the machines the active provider hands out. */
export const cloudComputerHealth = createCloudComputerHealth(() => Date.now());

/** The provider this server runs with: its own desktops, and no remote machine. */
export const localCloudComputerProvider: CloudComputerProvider = {
  id: "local",
  label: "This server's Local VM desktops and built-in browser",
  configured: () => false,
  account: () => null,
  describeAccount: () => ({ configured: false }),
  verify: async (): Promise<{ ok: true } | { ok: false; message: string; rejected?: true }> => ({ ok: false, message: notConfigured().message }),
  listManaged: async () => ({ configured: false, available: false, problem: null, instances: [] }),
  find: async () => null,
  status: async () => ({ configured: false, box: null }),
  provision: async () => { throw notConfigured(); },
  ready: async () => null,
  join: async () => { throw notConfigured(); },
  joinReady: async () => { throw notConfigured(); },
  sleep: async () => { throw notConfigured(); },
  sleepManaged: async () => { throw notConfigured(); },
  deleteManaged: async () => { throw notConfigured(); },
  runCommand: async () => { throw notConfigured(); },
  startInBackground: async () => { throw notConfigured(); },
  screenshot: async () => { throw notConfigured(); },
  readFileBase64: async () => null,
  boxIdOf: () => null,
  deadOf: () => null,
  health: cloudComputerHealth,
  // No remote machine is billed or woken here, so there is no power to keep or give back.
  power: {
    start: async () => null,
    ready: async () => null,
    answering: async () => { throw notConfigured(); },
    waiting: () => false,
    attached: () => {},
    released: () => {},
    used: () => {},
    awake: () => false,
    renew: () => {},
    armRunning: async () => {},
    close: () => {},
  },
  // Nothing here can go silent between a wake and its turn.
  recovery: {
    wakeTimedOut: async () => { throw notConfigured(); },
    claimSentence: () => null,
    replacedRecently: () => false,
    close: () => {},
  },
};

const factories = new Map<string, CloudComputerProviderFactory>([["local", () => localCloudComputerProvider]]);
let active: CloudComputerProvider = localCloudComputerProvider;

export function getCloudComputerProvider(): CloudComputerProvider {
  return active;
}

/** How a person's own cloud VM joins: register a factory under a new id, then select it. */
export function registerCloudComputerProviderFactory(id: string, factory: CloudComputerProviderFactory): () => void {
  if (!id.trim() || id === "local") throw new Error("A cloud computer provider needs its own id; `local` is this server's own desktops");
  factories.set(id, factory);
  return () => { if (factories.get(id) === factory) factories.delete(id); };
}

/** Select the provider cloud turns use. Without this, cloud turns stay off and Local VM/browser run as usual. */
export function configureCloudComputerProvider(selection: CloudComputerProviderSelection): CloudComputerProvider {
  const factory = factories.get(selection.id);
  if (!factory) throw new Error(`No cloud computer provider is registered as ${JSON.stringify(selection.id)}; register it with registerCloudComputerProviderFactory first`);
  active = factory(selection.settings ?? {});
  return active;
}

// Convenience for call sites: each names the active provider's capability.
export const configured = (cfg: AppConfig): boolean => active.configured(cfg);
export const account = (cfg: AppConfig): CloudComputerAccount | null => active.account(cfg);
export const describeAccount = (cfg: AppConfig): { configured: boolean; included?: true } => active.describeAccount(cfg);
export const verify = (cfg: AppConfig) => active.verify(cfg);
export const listManaged = (cfg: AppConfig, owners: readonly CloudComputerOwner[], options?: { adoptLegacy?: boolean }) => active.listManaged(cfg, owners, options);
export const find = (cfg: AppConfig, owner: string) => active.find(cfg, owner);
export const status = (cfg: AppConfig, owner: string) => active.status(cfg, owner);
export const provision = (cfg: AppConfig, owner: string, name: string) => active.provision(cfg, owner, name);
export const ready = (cfg: AppConfig, owner: string, budgetMs?: number) => active.ready(cfg, owner, budgetMs);
export const join = (cfg: AppConfig, owner: string) => active.join(cfg, owner);
export const joinReady = (cfg: AppConfig, owner: string) => active.joinReady(cfg, owner);
export const sleep = (cfg: AppConfig, owner: string) => active.sleep(cfg, owner);
export const sleepManaged = (cfg: AppConfig, owners: readonly CloudComputerOwner[], boxId: string, claim?: (instance: CloudComputerInstance) => () => void) => active.sleepManaged(cfg, owners, boxId, claim);
export const deleteManaged = (cfg: AppConfig, owners: readonly CloudComputerOwner[], boxId: string, confirmName: string, claim?: (instance: CloudComputerInstance) => () => void) => active.deleteManaged(cfg, owners, boxId, confirmName, claim);
export const runCommand = (cfg: AppConfig, boxId: string, command: string, options?: { timeoutMs?: number; signal?: AbortSignal; probe?: boolean }) => active.runCommand(cfg, boxId, command, options);
export const startInBackground = (cfg: AppConfig, boxId: string, command: string, signal: AbortSignal) => active.startInBackground(cfg, boxId, command, signal);
export const screenshot = (cfg: AppConfig, owner: string, knownBoxId?: string, options?: { signal?: AbortSignal; nativeSize?: boolean }) => active.screenshot(cfg, owner, knownBoxId, options);
export const readFileBase64 = (cfg: AppConfig, boxId: string, path: string, signal?: AbortSignal) => active.readFileBase64(cfg, boxId, path, signal);
export async function execOn(cfg: AppConfig, owner: string, command: string, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<CloudComputerCommandOutcome> {
  const machine = await active.find(cfg, owner);
  if (!machine?.id) throw Object.assign(new Error(`the cloud computer for ${owner} was not found`), { status: 404 });
  return active.runCommand(cfg, machine.id, command, options);
}
export const boxIdOf = (owner: string): string | null => active.boxIdOf(owner);
export const deadOf = (owner: string) => active.deadOf(owner);
export const health: CloudComputerHealth = {
  answered: (boxId) => active.health.answered(boxId),
  unanswered: (boxId, sample) => active.health.unanswered(boxId, sample),
  notRespondingSince: (boxId) => active.health.notRespondingSince(boxId),
  silentSince: (boxId) => active.health.silentSince(boxId),
  lastAnsweredAt: (boxId) => active.health.lastAnsweredAt(boxId),
  woke: (boxId, fresh) => active.health.woke(boxId, fresh),
  wokeAt: (boxId) => active.health.wokeAt(boxId),
  personUsed: (boxId) => active.health.personUsed(boxId),
  personUsedWithin: (boxId, ms) => active.health.personUsedWithin(boxId, ms),
  forget: (boxId) => active.health.forget(boxId),
  clear: () => active.health.clear(),
  onNotResponding: (listener) => active.health.onNotResponding?.(listener) ?? (() => {}),
};

// One object per capability, so a call site that starts a turn, renews a machine or shuts down needs no getter.
export const power: CloudComputerPower = {
  start: (bot, turn, opts) => active.power.start(bot, turn, opts),
  answering: (boxId, opts) => active.power.answering(boxId, opts),
  ready: (bot, turn, opts) => active.power.ready(bot, turn, opts),
  waiting: (boxId) => active.power.waiting(boxId),
  attached: (turn, owner) => active.power.attached(turn, owner),
  released: (turn) => active.power.released(turn),
  used: (owner, windowMs) => active.power.used(owner, windowMs),
  awake: () => active.power.awake(),
  renew: (owner) => active.power.renew(owner),
  armRunning: () => active.power.armRunning(),
  close: () => active.power.close(),
};

export const recovery: CloudComputerRecovery = {
  wakeTimedOut: (owner, boxId, ctx) => active.recovery.wakeTimedOut(owner, boxId, ctx),
  claimSentence: (owner, error) => active.recovery.claimSentence(owner, error),
  replacedRecently: (owner) => active.recovery.replacedRecently(owner),
  close: () => active.recovery.close(),
};

// Limits a provider returns travel in the error itself; these read them without knowing the provider.
type CloudFailure = { message: string; code?: string; status?: number; limit?: CloudLimit };

export function cloudFailureOf(error: unknown): CloudFailure {
  const failure = error instanceof Error ? error : new Error(String(error));
  const { providerCode, providerStatus, status } = failure as { providerCode?: unknown; providerStatus?: unknown; status?: unknown };
  const httpStatus = typeof providerStatus === "number" ? providerStatus : typeof status === "number" ? status : undefined;
  const limit = cloudLimitFields(failure).cloudLimit;
  return {
    message: failure.message,
    ...(typeof providerCode === "string" ? { code: providerCode } : {}),
    ...(httpStatus !== undefined ? { status: httpStatus } : {}),
    ...(limit ? { limit } : {}),
  };
}

/** What the bot is told when the person running the provider turned its cloud computer away by one of its limits. */
export const cloudLimitText = (error: unknown): string | undefined => cloudLimitSentence(cloudFailureOf(error)) ?? undefined;

/** An HTTP error body's `cloudLimit`: the limit, beside the words, for the app to read. */
export function cloudLimitFields(error: unknown): { cloudLimit?: CloudLimit } {
  const limit = error && typeof error === "object" ? cloudLimitFromBody((error as { cloudLimit?: unknown }).cloudLimit) : undefined;
  return limit ? { cloudLimit: limit } : {};
}
