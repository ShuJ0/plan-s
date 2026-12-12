import { t } from "./i18n";
import type { LocaleKey } from "@/locales";

/** The fixed sentences the Lume backend reports, and what each one proves about the desktop. */
export type LumeProblemStage = "missing" | "stopped" | "ssh" | "console" | "driver" | "lume" | "macos";

type LumeRule = { stage: LumeProblemStage; key: LocaleKey; pattern: RegExp; params: readonly string[] };

// The server's exact words (#152), so the settings page can translate them and know how far a desktop got.
const LUME_RULES: readonly LumeRule[] = [
  { stage: "missing", key: "computer.problem.lumeMissing", pattern: /^The Lume VM (.+) does not exist\. Create it in Lume first\.$/, params: ["vm"] },
  { stage: "stopped", key: "computer.problem.lumeStopped", pattern: /^The Lume VM (.+) is stopped\. A turn that needs this desktop starts it\.$/, params: ["vm"] },
  { stage: "ssh", key: "computer.problem.lumeSsh", pattern: /^The Lume VM (.+) is running, but SSH to (\S+) does not answer\. Check Remote Login in the VM\.$/, params: ["vm", "address"] },
  { stage: "console", key: "computer.problem.lumeNoConsole", pattern: /^No one is signed in on the Lume VM screen\. Sign in as (.+) in the VM\.$/, params: ["user"] },
  { stage: "driver", key: "computer.problem.lumeCua", pattern: /^SSH works, but Cua Driver is not running in the Lume VM\.$/, params: [] },
  { stage: "lume", key: "computer.problem.lumeNotInstalled", pattern: /^Lume is not installed\. Install Lume first\.$/, params: [] },
  { stage: "macos", key: "computer.problem.lumeMacOnly", pattern: /^Lume runs only on macOS\.$/, params: [] },
];

function lumeRule(problem: string): { rule: LumeRule; params: Record<string, string> } | null {
  for (const rule of LUME_RULES) {
    const match = rule.pattern.exec(problem);
    if (match) return { rule, params: Object.fromEntries(rule.params.map((name, index) => [name, match[index + 1]!])) };
  }
  return null;
}

/** How far a Lume desktop got: "ready" with no problem, or the step that stopped it; null for any other text. */
export function lumeProblemStage(problem: string | null | undefined): "ready" | LumeProblemStage | null {
  if (!problem) return "ready";
  return lumeRule(problem)?.rule.stage ?? null;
}

/**
 * Computer status responses come from the server so they can also be useful
 * in logs and API clients. Translate the known user-facing status messages at
 * the UI boundary, including statuses that only occur in failure branches.
 */
export function localizeComputerProblem(problem: string | null | undefined): string | null {
  if (!problem) return problem ?? null;
  const exact: Record<string, LocaleKey> = {
    "Create the Local VM": "computer.problem.createVm",
    "The Local VM is stopped; start it to continue": "computer.problem.vmStopped",
    "The Local VM started, but Cua Driver is not ready yet": "computer.problem.cuaNotReady",
    "The existing Local VM uses an older desktop or Cua Driver; recreate it": "computer.problem.oldImage",
    "The existing container was not created by Workbench; recreate it": "computer.problem.unmanaged",
    "The existing Local VM exposes its viewer publicly; recreate it": "computer.problem.publicViewer",
    "The existing Local VM is missing safety limits; recreate it": "computer.problem.missingLimits",
    "The existing Local VM is missing its durable folder; recreate it": "computer.problem.missingDurableFolder",
    "Per-bot Local VMs require Docker or Podman because Apple container requires a fixed host port": "computer.problem.perBotRuntime",
    "Install a supported container runtime first": "computer.problem.noRuntime",
  };
  const key = exact[problem];
  if (key) return t(key);
  const lume = lumeRule(problem);
  if (lume) return t(lume.rule.key, lume.params);
  const stopped = /^Start (\S+) first$/.exec(problem);
  if (stopped) return t("computer.problem.startRuntime", { runtime: stopped[1]! });
  const desktopFailure = /^The Local VM desktop failed to start: (.+)$/.exec(problem);
  if (desktopFailure) return t("computer.problem.desktopFailed", { detail: desktopFailure[1]! });
  return problem;
}

/** A Computer panel error worded by locale key, so it is translated when shown rather than when thrown. */
export class LocalizedPanelError extends Error {
  constructor(
    readonly key: LocaleKey,
    readonly problem?: string | null,
    readonly fallbackKey?: LocaleKey,
  ) {
    super(key);
  }
}

export function panelErrorText(error: Error | string | null): string | null {
  if (error instanceof LocalizedPanelError) {
    return t(error.key, error.fallbackKey ? { problem: localizeComputerProblem(error.problem) ?? t(error.fallbackKey) } : undefined);
  }
  return localizeComputerProblem(error instanceof Error ? error.message : error);
}
