/** The launcher a command names: its first word, without a path or a Windows `.cmd`/`.exe` suffix. */
const launcherOf = (command: string): string => {
  const first = command.trim().split(/\s+/)[0] ?? "";
  const base = first.split(/[/\\]/).pop() ?? "";
  return base.replace(/\.(?:cmd|exe)$/i, "");
};

/** A package runner fetches its program the first time it starts, and later starts are quick: its check waits for that. */
const PACKAGE_RUNNERS: ReadonlySet<string> = new Set(["uvx", "npx", "bunx", "pipx", "pnpm", "uv"]);
const PACKAGE_START_MS = 120_000;
/** A check after one that ran out of time: the computer was likely busy, so it waits longer than the first. */
const AFTER_TIMEOUT_START_MS = 20_000;

/** How long a command server gets to start: a package runner's wait, a longer one for a check after a timeout, or
 * undefined for the usual short wait. */
export const startCheckTimeout = (command: string, afterTimeout = false): number | undefined =>
  PACKAGE_RUNNERS.has(launcherOf(command)) ? PACKAGE_START_MS : afterTimeout ? AFTER_TIMEOUT_START_MS : undefined;
