// H9 final: generate a fresh isolated copy of live ~/.workbench using the H3 backup
// command (createBackup/verifyBackup/restoreBackup), hash the live tracked files before
// and after the backup window, and emit only sanitized counts/SHA (never real ids/text).
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { createBackup, verifyBackup, restoreBackup, listBackupSources } from "../../../workbench/server/memory/migration/backup.ts";
import { sha256Bytes } from "../../../workbench/server/memory/migration/legacy.ts";

const src = resolve(process.argv[2] || `${process.env.HOME}/.workbench`);
const outDir = resolve(process.argv[3] || "/tmp/omb-237-final-backup");
const restoreDir = resolve(process.argv[4] || "/tmp/omb-237-final-copy");
const summaryOut = resolve(process.argv[5] || "/tmp/omb-237-final-backup-summary.json");
const label = process.argv[6] || "h9-real-final";

function arg(name: string, fallback = ""): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
const fullOut = arg("full-out", "/tmp/omb-237-final-backup-full.json");
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

function sourceSnapshot(root: string): { files: Map<string, string>; categories: Record<string, number>; treeHash: string } {
  const sources = listBackupSources(root);
  const files = new Map<string, string>();
  const categories: Record<string, number> = {};
  for (const s of sources) {
    let digest: string;
    if (s.category === "config-profile" && s.sourcePath === null) {
      const cfg = JSON.parse(readFileSync(resolve(root, "config.json"), "utf8")) as { profile?: unknown };
      digest = hash(JSON.stringify({ version: 1, profile: cfg.profile }, null, 2) + "\n");
    } else {
      digest = sha256Bytes(readFileSync(s.sourcePath!));
    }
    // Keep a sanitized category-level key counter, but full relative path only in local full snapshot.
    files.set(s.path, digest);
    categories[s.category] = (categories[s.category] ?? 0) + 1;
  }
  const sorted = [...files.entries()].sort(([a], [b]) => a.localeCompare(b));
  return { files, categories, treeHash: hash(JSON.stringify(sorted)) };
}

function layerCounts(report: Awaited<ReturnType<typeof createBackup>>): { bots: number; layers: number; perCategory: Record<string, number>; topLevel: string[] } {
  const perCategory: Record<string, number> = {};
  for (const f of report.files) {
    const p = f.path;
    const cat = p === "config-profile.json" ? "config-profile" : p === "profile-learned.json" ? "profile-learned" : p.startsWith("workspaces/") ? (/\/memory\//.test(p) ? (/\/memory\/log\//.test(p) ? "logs" : "topics") : p.endsWith("/MEMORY.md") ? "MEMORY.md" : "workspace-other") : p.startsWith("people/") ? "about-me" : p.startsWith("memory-journal/") ? "journals" : p.includes("messages.db") ? "messages-db" : p.match(/^(memory-upkeep|memory-capture|config|people)/)?.[0] ?? "other";
    perCategory[cat] = (perCategory[cat] ?? 0) + 1;
  }
  return { bots: report.counts.bots, layers: report.counts.layers, perCategory, topLevel: ["workspaces", "people", "memory-journal", "messages.db", "profile-learned.json", "config-profile.json"] };
}

// Remove any stale output from an earlier attempt (absolute paths explicitly constructed here).
if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
if (existsSync(restoreDir)) rmSync(restoreDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true, mode: 0o700 });
mkdirSync(dirname(summaryOut), { recursive: true });

const before = sourceSnapshot(src);
const t0 = performance.now();
const report = await createBackup({ dataDir: src, outDir, label });
const backupMs = Math.round(performance.now() - t0);
const archivePath = resolve(outDir, report.archiveFile);
const verifyStart = performance.now();
const verified = await verifyBackup({ archivePath });
const verifyMs = Math.round(performance.now() - verifyStart);
const restoreStart = performance.now();
const restored = await restoreBackup({ archivePath, checksumPath: resolve(outDir, `${report.archiveFile}.sha256`), targetDataDir: restoreDir });
const restoreMs = Math.round(performance.now() - restoreStart);
chmodSync(restoreDir, 0o700);
const after = sourceSnapshot(src);
const archiveSha = hash(readFileSync(archivePath));
const changed: string[] = [];
for (const [p, h] of before.files) if (after.files.get(p) !== h) changed.push(p);
for (const p of after.files.keys()) if (!before.files.has(p)) changed.push(p);
const sanitizePath = (p: string) => {
  let out = p;
  const ids = [...new Set([...before.files.keys(), ...after.files.keys()].map((x) => x.split("/")[1]).filter(Boolean))] as string[];
  ids.forEach((id, i) => { if (id) out = out.split(id).join(`[ws-${String.fromCharCode(97 + i)}]`); });
  return out;
};
const liveUnchanged = changed.length === 0 && before.treeHash === after.treeHash;
const archivedCompared = {
  filesInArchive: report.files.length,
  filesRestored: restored.restoredFiles,
  restoredBytes: restored.restoredBytes,
  verifyOk: verified.verification.ok && verified.verification.checksumMatches,
  archiveShaMatchesComputed: archiveSha === report.archiveSha256 && verified.verification.archiveSha256 === archiveSha,
  manifestCounts: report.counts,
  layerCounts: layerCounts(report),
  timings: { ...report.timings, backupTotalMsInclIo: backupMs, verifyMs, restoreMs, restoreDetailMs: restored.timings },
  checksumFile: `${report.archiveFile}.sha256`,
  archivePermissions: (statSync(archivePath).mode & 0o777).toString(8),
  copyPermissions: (statSync(restoreDir).mode & 0o777).toString(8),
  archiveRetainedLocally: archivePath,
  copyPath: restoreDir,
};

const publicSummary = {
  version: 2, ticket: 237, generatedAt: new Date().toISOString(),
  mock: false,
  dataSource: "live ~/.workbench read-only via H3 createBackup -> verifyBackup -> restoreBackup (fresh isolated copy)",
  backupTool: "workbench/server/memory/migration/backup.ts createBackup/verifyBackup/restoreBackup",
  archiveFile: report.archiveFile,
  archiveBytes: report.archiveBytes,
  computedArchiveBytes: statSync(archivePath).size,
  archiveSha256: archiveSha,
  reportSha256: report.archiveSha256,
  verifiedSha256: verified.verification.archiveSha256,
  files: report.files.length,
  filesCheckedByVerify: verified.verification.filesChecked,
  filesRestored: restored.restoredFiles,
  perCategoryCounts: layerCounts(report).perCategory,
  layerCounts: layerCounts(report),
  counts: report.counts,
  timings: archivedCompared.timings,
  restore: restored,
  verifyTimings: verified.verification.timings,
  liveSource: {
    trackedFiles: before.files.size,
    beforeTreeHash: before.treeHash,
    afterTreeHash: after.treeHash,
    beforeCategories: before.categories,
    afterCategories: after.categories,
    changedFilesCount: changed.length,
    changedSanitizedPaths: changed.map(sanitizePath),
    liveUnchanged,
    measurementWindow: "hash(before) immediately before createBackup -> createBackup/verify/restore -> hash(after); live app was not stopped or written by H9",
    caveat: liveUnchanged ? "no tracked file changed during the backup window" : "live app appended tracked files during the window (see changed paths); H9 wrote 0 bytes to live",
  },
  archiveRetainedLocally: archivePath,
  copyPath: restoreDir,
  archivePermissions: archivedCompared.archivePermissions,
  copyPermissions: archivedCompared.copyPermissions,
  deletionDueAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  note: "Raw archive/copy contain real memory text and are kept only in local /tmp (0700/0600), never committed; committed evidence has counts/hashes only.",
};
mkdirSync(dirname(summaryOut), { recursive: true });
writeFileSync(summaryOut, JSON.stringify(publicSummary, null, 2) + "\n", { mode: 0o600 });
writeFileSync(fullOut, JSON.stringify({ publicSummary, before: [...before.files.entries()], after: [...after.files.entries()], files: report.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256, category: f.source })) }, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify({ archiveBytes: publicSummary.archiveBytes, archiveSha256: publicSummary.archiveSha256, files: report.files.length, counts: report.counts, perCategory: publicSummary.perCategoryCounts, liveUnchanged, changed: changed.length, timings: publicSummary.timings, restoreOk: restored.ok }, null, 2));
