// Launch a verification fixture with its disposable config and files edited before the one and only server boot.
// Tests that used to boot the default fixture, stop it just to patch config.json or add a preload, and boot again
// use this instead: the same fixture is started once with the final setup.
import { readFileSync, writeFileSync } from "node:fs";

import {
  prepareVerificationServer,
  type PreparedVerificationServer,
  type VerificationServer,
} from "../../scripts/control-omb-core.ts";

export type { PreparedVerificationServer, VerificationServer };

type ExtraProvider = "codex" | "cline" | "copilot" | "customAcp" | "opencode" | "kimi" | "omp";

export interface FixtureLaunchOptions {
  /** The parent environment the fixture's sealed child environment is derived from. */
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  localVm?: { binDir: string; host: string; sshKey: string; staticDir: string };
  browser?: { binaryPath: string; executablePath: string };
  enterprise?: { dir: string; licenseKey: string };
  scripted?: boolean;
  extraProviders?: Array<ExtraProvider>;
  boatFixtureApi?: string;
  staticDir?: string;
  /** Wait for the initial engine read to settle before returning. Defaults to true. */
  waitForEnginesSettled?: boolean;
  /** Edits files, config and environment after the disposable home exists and before the server starts. */
  beforeStart?: (fixture: PreparedVerificationServer) => void | Promise<void>;
}

/** Read config.json, apply `edit`, and write it back with stable formatting. Call from beforeStart. */
export function editVerificationConfig(
  fixture: PreparedVerificationServer,
  edit: (config: any) => void | Promise<void>,
): void {
  const config = JSON.parse(readFileSync(fixture.configPath, "utf8"));
  const result = edit(config);
  if (result instanceof Promise) throw new Error("editVerificationConfig expects a synchronous edit; await it in beforeStart instead");
  writeFileSync(fixture.configPath, JSON.stringify(config, null, 2));
}

/** Prepare a fixture, run its pre-start edits, then boot the server once. */
export async function launchConfiguredVerificationServer(options: FixtureLaunchOptions = {}): Promise<VerificationServer> {
  const fixture = await prepareVerificationServer(
    options.env ?? process.env,
    options.signal,
    options.localVm,
    options.browser,
    options.enterprise,
    options.scripted === undefined ? undefined : { scripted: options.scripted },
    options.extraProviders ?? [],
    options.boatFixtureApi,
    options.staticDir,
  );
  fixture.waitForEngines = options.waitForEnginesSettled !== false;
  try {
    await options.beforeStart?.(fixture);
  } catch (error) {
    await fixture.abort();
    throw error;
  }
  return fixture.start();
}
