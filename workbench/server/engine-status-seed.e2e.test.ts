import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { engineStatusFile, flushEngineStatusFiles } from "./harness/engine-status-file.ts";
import { editVerificationConfig, launchConfiguredVerificationServer } from "./testing/verification-fixture.ts";

it("restores a terminal-only update through the real engine API before the startup probe finishes", async () => {
  let release = "";
  const fixture = await launchConfiguredVerificationServer({
    waitForEnginesSettled: false,
    beforeStart: (prepared) => {
      const { dataDir } = prepared;
      release = join(dataDir, "release-codex-probe");
      const probed = join(dataDir, "codex-probe-started");
      const cli = join(dataDir, "codex-seed-fixture.mjs");
      writeFileSync(cli, `#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
if (process.argv[2] === "--version") {
  writeFileSync(${JSON.stringify(probed)}, "started");
  while (!existsSync(${JSON.stringify(release)})) await new Promise(resolve => setTimeout(resolve, 25));
  process.stdout.write("codex-cli 0.147.0\\n");
} else {
  await import(${JSON.stringify(new URL("./testing/fake-codex-app-server.ts", import.meta.url).href)});
}
`, { mode: 0o700 });
      editVerificationConfig(prepared, (config) => {
        config.instances.codex = { driver: "codex", config: { cli } };
      });
      const update = { title: "Update Codex to 0.169.0", message: "Use the terminal for the newer release.", command: "codex update", serverInstall: false as const };
      engineStatusFile(join(dataDir, "providers", "engine-status.json")).save([
        { instanceId: "codex", driverKind: "codex", cli, snapshot: { state: "available", version: "codex-cli 0.167.0", authenticated: true, update } },
      ]);
      flushEngineStatusFiles();
    },
  });
  const { dataDir, logPath } = fixture.info;
  try {
    const probed = join(dataDir, "codex-probe-started");
    const update = { title: "Update Codex to 0.169.0", message: "Use the terminal for the newer release.", command: "codex update", serverInstall: false as const };
    const url = fixture.info.url;
    const status = async () => {
      const response = await fetch(`${url}/api/instances`, { headers: { origin: url } });
      expect(response.status).toBe(200);
      const body = await response.json() as { instances: Array<{ instanceId: string; snapshot: { version?: string; update?: unknown } }> };
      return body.instances.find((instance) => instance.instanceId === "codex")!.snapshot;
    };
    await expect.poll(() => existsSync(probed), { timeout: 10_000 }).toBe(true);
    expect(existsSync(release)).toBe(false);
    expect(await status()).toMatchObject({ version: "codex-cli 0.167.0", update });
    writeFileSync(release, "continue");
    await expect.poll(async () => (await status()).version, { timeout: 15_000 }).toBe("codex-cli 0.147.0");
    console.info(`Codex status recovery fixture: ${url}; server log: ${logPath}`);
  } finally {
    writeFileSync(release, "cleanup");
    await fixture.close();
  }
}, 90_000);
