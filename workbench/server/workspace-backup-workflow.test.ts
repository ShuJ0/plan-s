import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verificationServerEnvironment } from "../scripts/control-omb.ts";
import { verifyWorkspaceBackup } from "../scripts/verify-workspace-backup.ts";
import { commitPendingWorkspaceRestore, createWorkspaceBackup, stageWorkspaceBackup } from "./workspace-backup.ts";
import { launchConfiguredVerificationServer } from "./testing/verification-fixture.ts";

it("starts the server with the original workspace after an interrupted restore preparation", async () => {
  let source = "";
  const fixture = await launchConfiguredVerificationServer({
    env: {},
    beforeStart: async (prepared) => {
      source = mkdtempSync(join(tmpdir(), "omb-restore-prepare-"));
      writeFileSync(join(source, "note.txt"), "new workspace");
      const target = prepared.dataDir;
      writeFileSync(join(target, "note.txt"), "original workspace");
      const password = "fixture-backup-password-only";
      const exported = await createWorkspaceBackup(source, { password });
      const staged = await stageWorkspaceBackup(target, exported.path, { password });
      commitPendingWorkspaceRestore(target, staged.id);
      mkdirSync(join(target, ".backups", `safety-${staged.id}`, "data"), { recursive: true });
      const env = verificationServerEnvironment({}, join(source, "home"), prepared.port);
      env.OMB_DATA_DIR = target;
      mkdirSync(env.TMPDIR!, { recursive: true });
      prepared.env = env;
    },
  });
  const restarted: ChildProcess = fixture.child;
  try {
    const target = fixture.info.dataDir;
    await expect.poll(async () => {
      try {
        const response = await fetch(`${fixture.info.url}/api/health`, { signal: AbortSignal.timeout(1_000) });
        const health = await response.json() as { pid?: number };
        return response.ok && health.pid === restarted.pid;
      } catch { return false; }
    }, { timeout: 20_000 }).toBe(true);
    const response = await fetch(`${fixture.info.url}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ app: "openmausbot", pid: restarted.pid });
    expect(readFileSync(join(target, "note.txt"), "utf8")).toBe("original workspace");
    expect(existsSync(join(target, ".backups", "pending-restore.json"))).toBe(false);
  } finally {
    await fixture.close();
    rmSync(source, { recursive: true, force: true });
  }
}, 60_000);

it("restores an encrypted workspace through the real server and continues its original chat", async () => {
  // The fixture puts its own node in the data folder as a link outside it; drop that scaffolding once the source
  // engine has run, so the backup is tested on workspace data rather than on a link it correctly refuses.
  let sourceDataDir: string | undefined;
  let nodeLinkRemoved = false;
  const result = await verifyWorkspaceBackup((event) => {
    const entry = event as { source?: { dataDir?: string }; command?: string[] };
    if (entry.source?.dataDir) sourceDataDir = entry.source.dataDir;
    if (!nodeLinkRemoved && sourceDataDir && entry.command?.[0] === "messages") {
      nodeLinkRemoved = true;
      rmSync(join(sourceDataDir, "bin", process.platform === "win32" ? "node.exe" : "node"), { force: true });
    }
  });
  console.info(JSON.stringify(result));
  expect(result).toMatchObject({
    ok: true, identicalIds: true, transcriptPreserved: true, conversationContinued: true,
    attachmentBytesPreserved: true, skillAndProfilePreserved: true, sourceCredentialsExcluded: true, destinationCredentialsUnchanged: true,
    clientStateAllowlisted: true, oldDataSafetyCopy: true,
  });
}, 150_000);
