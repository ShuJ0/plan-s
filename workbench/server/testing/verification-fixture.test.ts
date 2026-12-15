import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { FIXTURE_STARTER_BOT_NAME } from "../../scripts/control-omb.ts";
import { prepareVerificationServer } from "../../scripts/control-omb-core.ts";
import {
  editVerificationConfig,
  launchConfiguredVerificationServer,
} from "./verification-fixture.ts";

it("edits config and environment before the one server boot, then starts the same fixture once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-fixture-once-"));
  const log = join(dir, "launches.log");
  const previous = process.env.OMB_FIXTURE_LAUNCH_LOG;
  process.env.OMB_FIXTURE_LAUNCH_LOG = log;
  try {
    const fixture = await launchConfiguredVerificationServer({
      beforeStart: (prepared) => {
        editVerificationConfig(prepared, (config) => {
          config.features.smartSetupChoices = true;
          config.instances.claude.displayName = "Pre-start fixture";
        });
        prepared.env.OMB_FIXTURE_TEST_MARKER = "set-before-start";
      },
    });
    try {
      const instances = (await (await fetch(fixture.info.url + "/api/instances", { headers: { origin: fixture.info.url } })).json() as any).instances;
      expect(instances.find((instance: any) => instance.instanceId === "claude").displayName).toBe("Pre-start fixture");
      const bots = await (await fetch(fixture.info.url + "/api/bots", { headers: { origin: fixture.info.url } })).json() as {
        bots: Array<{ name: string }>;
      };
      expect(bots.bots.map((bot) => bot.name)).toEqual([FIXTURE_STARTER_BOT_NAME]);
      expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
    } finally {
      await fixture.close();
    }
    expect(existsSync(log) && readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
  } finally {
    if (previous === undefined) delete process.env.OMB_FIXTURE_LAUNCH_LOG;
    else process.env.OMB_FIXTURE_LAUNCH_LOG = previous;
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

it("refuses a second start of the same prepared fixture", async () => {
  const prepared = await prepareVerificationServer();
  const fixture = await prepared.start();
  try {
    await expect(prepared.start()).rejects.toThrow(/already started/);
  } finally {
    await fixture.close();
  }
}, 60_000);

it("aborts without spawning or leaving the disposable home behind when beforeStart fails", async () => {
  let seen: { dataDir: string; logPath: string } | undefined;
  await expect(launchConfiguredVerificationServer({
    beforeStart: (prepared) => {
      seen = { dataDir: prepared.dataDir, logPath: prepared.logPath };
      throw new Error("pre-start setup failed");
    },
  })).rejects.toThrow("pre-start setup failed");
  expect(seen).toBeDefined();
  expect(existsSync(seen!.dataDir)).toBe(false);
  expect(existsSync(seen!.logPath)).toBe(false);
}, 30_000);
