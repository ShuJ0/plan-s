// Rollback drill: remove a simulated Hindsight store, restore the tar.zst backup, check out the old tag and read memory with old code.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBackup, restoreBackup, verifyBackup } from "../server/memory/migration/backup.ts";
import { assertOutputOutsideDataDir, digestDataDir } from "../server/memory/migration/plan.ts";

const RTO_BUDGET_MS = 15 * 60 * 1000;

interface Args {
  options: Record<string, string>;
  flags: Set<string>;
}

function parseArgs(argv: readonly string[]): Args {
  const options: Record<string, string> = {};
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    if (key === "keep-work") {
      flags.add(key);
      continue;
    }
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    options[key] = next;
    index += 1;
  }
  return { options, flags };
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function copyWorktree(oldRef: string, repoRoot: string, destination: string, currentNodeModules: string): { commit: string; ms: number } {
  const started = Date.now();
  execFileSync("git", ["-C", repoRoot, "worktree", "add", "--detach", destination, oldRef], { stdio: ["ignore", "pipe", "pipe"] });
  const commit = execFileSync("git", ["-C", destination, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const oldWorkbench = join(destination, "workbench");
  if (!existsSync(join(oldWorkbench, "node_modules"))) symlinkSync(currentNodeModules, join(oldWorkbench, "node_modules"), "dir");
  return { commit, ms: Date.now() - started };
}

function removeWorktree(repoRoot: string, destination: string): void {
  if (!existsSync(destination)) return;
  try {
    execFileSync("git", ["-C", repoRoot, "worktree", "remove", "--force", destination], { stdio: "ignore" });
  } catch {
    rmSync(destination, { recursive: true, force: true });
  }
}

function runProbe(scriptPath: string, oldWorkbench: string, dataDir: string): { result: unknown; ms: number } {
  const started = Date.now();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "VITEST" && key !== "NODE_ENV") env[key] = value;
  }
  env.OMB_DATA_DIR = dataDir;
  const stdout = execFileSync(process.execPath, ["--experimental-strip-types", scriptPath, "--old-workbench", oldWorkbench, "--data-dir", dataDir], {
    encoding: "utf8",
    env,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
  });
  return { result: JSON.parse(stdout) as unknown, ms: Date.now() - started };
}

function listWorkspaceDirs(dataDir: string): string[] {
  const dir = join(dataDir, "workspaces");
  try {
    return readdirSync(dir).filter((name) => lstatSync(join(dir, name)).isDirectory());
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const { options, flags } = parseArgs(process.argv.slice(2));
  const sourceData = resolve(options["source-data"] ?? "");
  if (!options["source-data"] || !existsSync(sourceData)) throw new Error("--source-data is required");
  const workDir = options["work-dir"] ? resolve(options["work-dir"]) : mkdtempSync(join(tmpdir(), "omb-231-rollback-"));
  const reportPath = resolve(options.out ?? join(workDir, "rollback-drill.json"));
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(options.repo ?? join(here, "..", ".."));
  const oldRef = options["old-ref"] ?? "memory-v0-file-engine";
  const scriptPath = join(here, "memory-legacy-probe.ts");
  const currentNodeModules = join(here, "..", "node_modules");
  assertOutputOutsideDataDir(sourceData, workDir);
  assertOutputOutsideDataDir(sourceData, reportPath);
  mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const sourceBefore = digestDataDir(sourceData);
  const totalStarted = Date.now();
  const liveData = join(workDir, "live-data");
  cpSync(sourceData, liveData, { recursive: true, preserveTimestamps: true });
  const preSwitchDigest = digestDataDir(liveData);
  const oldCodePre = join(workDir, "old-code-pre");
  let preSwitchOldCode: unknown;
  try {
    copyWorktree(oldRef, repoRoot, oldCodePre, currentNodeModules);
    preSwitchOldCode = runProbe(scriptPath, join(oldCodePre, "workbench"), liveData).result;
  } finally {
    removeWorktree(repoRoot, oldCodePre);
  }
  const backupOut = join(workDir, "backup-out");
  const backupReport = await createBackup({ dataDir: liveData, outDir: backupOut, label: "rollback-drill-231", createdAt: options["created-at"] ?? "2026-12-16T02:00:00.000Z" });
  const backupArchivePath = join(backupOut, backupReport.archiveFile);
  const backupVerify = await verifyBackup({ archivePath: backupArchivePath });

  const hindsightDataDir = options["hindsight-data-dir"] ? resolve(options["hindsight-data-dir"]) : join(workDir, "hindsight-data");
  if (hindsightDataDir === sourceData) throw new Error("hindsight data dir must not be the source data dir");
  mkdirSync(hindsightDataDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(hindsightDataDir, "simulated-import.json"), `${JSON.stringify({ label: "simulated Hindsight store after migration", at: "2026-12-16T02:00:00.000Z" })}\n`);
  for (const memoryId of listWorkspaceDirs(liveData)) {
    const memoryMd = join(liveData, "workspaces", memoryId, "MEMORY.md");
    if (existsSync(memoryMd)) writeFileSync(memoryMd, "# simulated mid-switch loss\n");
    rmSync(join(liveData, "workspaces", memoryId, "memory"), { recursive: true, force: true });
  }

  const rollbackStarted = Date.now();
  const step = async <T>(fn: () => T | Promise<T>): Promise<{ value: T; ms: number }> => {
    const started = Date.now();
    const value = await fn();
    return { value, ms: Date.now() - started };
  };
  let hindsightHealthFailed = true;
  let hindsightHealthDetail = "no --hindsight-url provided";
  if (options["hindsight-url"]) {
    try {
      const response = await fetch(`${options["hindsight-url"].replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(2000) });
      hindsightHealthFailed = false;
      hindsightHealthDetail = `health still returned HTTP ${response.status}`;
    } catch (error) {
      hindsightHealthDetail = error instanceof Error ? error.message : String(error);
    }
  }
  const removed = await step(() => {
    if (existsSync(hindsightDataDir)) rmSync(hindsightDataDir, { recursive: true, force: true });
    return !existsSync(hindsightDataDir);
  });
  const restoredData = join(workDir, "restored-data");
  const restore = await step(() => restoreBackup({ archivePath: backupArchivePath, targetDataDir: restoredData }));
  const oldCodeDir = join(workDir, "old-code");
  const codeSwitch = await step(() => copyWorktree(oldRef, repoRoot, oldCodeDir, currentNodeModules));
  const probe = await step(() => runProbe(scriptPath, join(oldCodeDir, "workbench"), restoredData));
  const rollbackFinished = Date.now();
  const rtoMs = rollbackFinished - rollbackStarted;
  const preSwitchConfig = (() => {
    const parsed = JSON.parse(readFileSync(join(sourceData, "config.json"), "utf8")) as { profile?: unknown };
    return parsed.profile;
  })();
  const restoredConfig = (() => {
    const parsed = JSON.parse(readFileSync(join(restoredData, "config.json"), "utf8")) as { profile?: unknown };
    return parsed.profile;
  })();
  const profileOk = JSON.stringify(preSwitchConfig) === JSON.stringify(restoredConfig);
  const restoredFiles: Array<{ path: string; ok: boolean }> = [];
  for (const entry of backupReport.files) {
    if (entry.path === "config-profile.json") {
      restoredFiles.push({ path: entry.path, ok: restore.value.profileMerged && profileOk });
      continue;
    }
    const file = join(restoredData, ...entry.path.split("/"));
    restoredFiles.push({ path: entry.path, ok: existsSync(file) && sha256File(file) === entry.sha256 });
  }
  const oldCodeMatches = JSON.stringify(probe.value.result) === JSON.stringify(preSwitchOldCode);
  const restoredDigest = digestDataDir(restoredData);
  const sourceAfter = digestDataDir(sourceData);
  const report = {
    version: 1,
    label: "rollback-drill-231",
    oldRef,
    oldRefCommit: codeSwitch.value.commit,
    sourceTreeHashBefore: sourceBefore.treeHash,
    sourceTreeHashAfter: sourceAfter.treeHash,
    sourceUnchanged: sourceBefore.treeHash === sourceAfter.treeHash,
    preSwitchTreeHash: preSwitchDigest.treeHash,
    restoredTreeHash: restoredDigest.treeHash,
    backup: {
      archiveFile: backupReport.archiveFile,
      archiveSha256: backupReport.archiveSha256,
      archiveBytes: backupReport.archiveBytes,
      files: backupReport.files.length,
      fileHashes: backupReport.files.map((file) => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })),
      checksumVerified: backupVerify.verification.ok,
      timings: backupReport.timings,
    },
    rollbackSteps: {
      hindsightHealthFailed,
      hindsightHealthDetail,
      hindsightDataRemoved: removed.value,
      hindsightRemovalMs: removed.ms,
      backupRestoreMs: restore.ms,
      restore: restore.value,
      codeSwitchMs: codeSwitch.ms,
      oldCodeReadMs: probe.ms,
    },
    restoredFiles,
    restoredAllFilesMatch: restoredFiles.every((entry) => entry.ok) && profileOk,
    profileRestored: profileOk,
    oldCodeProbeMatchesPreSwitch: oldCodeMatches,
    oldCodeProbe: {
      probeDigest: createHash("sha256").update(JSON.stringify(preSwitchOldCode)).digest("hex"),
      aboutMeSha256: (preSwitchOldCode as { aboutMeSha256?: string } | undefined)?.aboutMeSha256,
      learned: (preSwitchOldCode as { learned?: unknown } | undefined)?.learned,
      workspaces: Object.keys((preSwitchOldCode as { workspaces?: Record<string, unknown> } | undefined)?.workspaces ?? {}),
      messageRows: (preSwitchOldCode as { messageRows?: number | null } | undefined)?.messageRows,
    },
    rtoMs,
    rtoBudgetMs: RTO_BUDGET_MS,
    rtoPass: rtoMs <= RTO_BUDGET_MS,
    totalDrillMs: Date.now() - totalStarted,
    checks: {
      sourceUnchanged: sourceBefore.treeHash === sourceAfter.treeHash,
      backupChecksumVerified: backupVerify.verification.ok,
      hindsightRemoved: removed.value && hindsightHealthFailed,
      restoredAllFilesMatch: restoredFiles.every((entry) => entry.ok) && profileOk,
      oldCodeReadsRestoredMemory: oldCodeMatches,
      rtoWithin15Minutes: rtoMs <= RTO_BUDGET_MS,
    },
  };
  removeWorktree(repoRoot, oldCodeDir);
  const reportText = `${JSON.stringify(report, null, 2)}\n`;
  if (flags.has("keep-work")) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, reportText, { mode: 0o600 });
  } else {
    rmSync(workDir, { recursive: true, force: true });
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, reportText, { mode: 0o600 });
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  const allChecks = Object.values(report.checks).every(Boolean);
  if (!allChecks) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
