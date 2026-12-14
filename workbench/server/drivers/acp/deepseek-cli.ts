// Locating the `dsh` that DeepSeek Harness actually ships. A person who installed the
// desktop app has a newer, self-contained runtime inside the app bundle; PATH can still
// hold an older npm copy, so a bare `dsh` must prefer the app copy before falling back
// to PATH. Explicit custom CLI paths are left to the caller.
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";

import { cliVersionProbe } from "../../cli-version-probe.ts";
import { findCliCandidates, userHome } from "../../env-path.ts";
import { semVerAtLeast } from "./version-probe.ts";

export const DEEPSEEK_DEFAULT_CLI = "dsh";
/** 0.3.0-rc.2 is the first dsh release whose account catalog, Node engines and ACP profile this driver is tested on. */
export const DEEPSEEK_MIN_CLI_VERSION = "0.3.0-rc.2";

export interface DeepSeekCliResolution {
  ok: boolean;
  command: string;
  version?: string;
  reason?: string;
  busy?: true;
  source: "desktop" | "path" | "missing";
}

type CliProbe = { version?: string; reason?: string; busy?: true };

const versionProbes = new Map<string, ReturnType<typeof cliVersionProbe>>();

async function probeCli(cli: string, env: Record<string, string | undefined>): Promise<CliProbe> {
  let probe = versionProbes.get(cli);
  if (!probe) {
    probe = cliVersionProbe(cli);
    versionProbes.set(cli, probe);
  }
  return probe(env as NodeJS.ProcessEnv);
}

/** The installed DeepSeek Harness desktop app's bundled CLI, in the order to try them. */
export function deepseekDesktopCliCandidates(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
  home: string = userHome(env),
): string[] {
  if (platform === "darwin") {
    const join = posix.join;
    return [
      "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
      join(home, "Applications", "DeepSeek Harness.app", "Contents", "Resources", "runtime", "cli", "bin", "dsh"),
    ];
  }
  if (platform === "win32") {
    const join = win32.join;
    const local = env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local");
    const roaming = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
    const programFiles = env.ProgramFiles?.trim() || "C:\\Program Files";
    const programFilesX86 = env["ProgramFiles(x86)"]?.trim() || "C:\\Program Files (x86)";
    const tail = ["resources", "runtime", "cli", "bin", "dsh.cmd"];
    return [
      join(local, "Programs", "DeepSeek Harness", ...tail),
      join(local, "DeepSeek Harness", ...tail),
      join(roaming, "DeepSeek Harness", ...tail),
      join(programFiles, "DeepSeek Harness", ...tail),
      join(programFilesX86, "DeepSeek Harness", ...tail),
    ];
  }
  return [];
}

function tooOld(path: string, version: string): DeepSeekCliResolution {
  return {
    ok: false,
    command: path,
    version,
    source: "path",
    reason: `DeepSeek Harness needs dsh ${DEEPSEEK_MIN_CLI_VERSION} or newer, but the copy at ${path} is ${version}. Update the DeepSeek Harness desktop app (Workbench uses its bundled runtime automatically), or run \`npm install -g @deepseek-ai/dsh@${DEEPSEEK_MIN_CLI_VERSION}\`, then check again.`,
  };
}

function missing(): DeepSeekCliResolution {
  return {
    ok: false,
    command: DEEPSEEK_DEFAULT_CLI,
    source: "missing",
    reason: `DeepSeek Harness needs dsh ${DEEPSEEK_MIN_CLI_VERSION} or newer, but no \`dsh\` was found in the DeepSeek Harness desktop app or on PATH. Install or update the DeepSeek Harness desktop app (its bundled runtime is found automatically), or run \`npm install -g @deepseek-ai/dsh@${DEEPSEEK_MIN_CLI_VERSION}\`, then check again.`,
  };
}

/**
 * Resolve the default `dsh`: prefer the DeepSeek Harness desktop app's bundled runtime, then
 * fall back to PATH. A copy older than the supported floor is reported rather than used.
 */
export async function resolveDeepSeekDefaultCli(
  env: Record<string, string | undefined>,
  options: { platform?: NodeJS.Platform; desktopCandidates?: readonly string[] } = {},
): Promise<DeepSeekCliResolution> {
  const desktop = (options.desktopCandidates ?? deepseekDesktopCliCandidates(env, options.platform ?? process.platform))
    .filter((path) => existsSync(path));
  const pathCandidates = findCliCandidates(DEEPSEEK_DEFAULT_CLI, env.PATH ?? env.Path ?? "")
    .filter((path) => !desktop.includes(path) && existsSync(path));
  const seen: Array<{ path: string; source: "desktop" | "path" } & CliProbe> = [];

  for (const path of desktop) {
    const result = await probeCli(path, env);
    seen.push({ path, source: "desktop", ...result });
    if (result.version && semVerAtLeast(result.version, DEEPSEEK_MIN_CLI_VERSION)) {
      return { ok: true, command: path, version: result.version, source: "desktop" };
    }
  }
  for (const path of pathCandidates) {
    const result = await probeCli(path, env);
    seen.push({ path, source: "path", ...result });
    if (result.version && semVerAtLeast(result.version, DEEPSEEK_MIN_CLI_VERSION)) {
      return { ok: true, command: path, version: result.version, source: "path" };
    }
  }

  const withVersion = seen.find((entry) => entry.version);
  if (withVersion?.version) return { ...tooOld(withVersion.path, withVersion.version), source: withVersion.source };
  if (seen.length) {
    const first = seen[0]!;
    return {
      ok: false,
      command: first.path,
      source: first.source,
      reason: first.reason ?? `\`${first.path}\` could not report its version.`,
      ...(first.busy ? { busy: true as const } : {}),
    };
  }
  return missing();
}
