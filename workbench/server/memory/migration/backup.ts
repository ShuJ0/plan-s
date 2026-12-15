// Full tar.zst backup, SHA-256 verification, and restore of the file-based memory data outside the live data folder.
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { createZstdCompress, createZstdDecompress } from "node:zlib";
import { assertOutputOutsideDataDir } from "./plan.ts";
import { sha256Bytes } from "./legacy.ts";

export interface BackupFileEntry {
  path: string;
  bytes: number;
  sha256: string;
  source: string;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  label: string;
  files: BackupFileEntry[];
  counts: {
    bots: number;
    layers: number;
    workspaceFiles: number;
    memoryFiles: number;
    journalFiles: number;
    upkeepFiles: number;
    profileLearned: boolean;
    configProfile: boolean;
    aboutMeFiles: number;
    messagesDb: boolean;
  };
}

export interface BackupReport {
  version: 1;
  createdAt: string;
  label: string;
  archiveFile: string;
  archiveSha256: string;
  archiveBytes: number;
  checksumFile: string;
  manifestFile: string;
  files: BackupFileEntry[];
  counts: BackupManifest["counts"];
  timings: {
    stageMs: number;
    tarMs: number;
    compressMs: number;
    sha256Ms: number;
    totalMs: number;
  };
  secretsNote: string;
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch {
    return [];
  }
}

function walkFiles(dir: string, root: string, out: Array<{ rel: string; abs: string }> = []): Array<{ rel: string; abs: string }> {
  for (const name of listDir(dir)) {
    const full = join(dir, name);
    if (isRegularFile(full)) out.push({ rel: relative(root, full).split(sep).join("/"), abs: full });
    else if (isDirectory(full)) walkFiles(full, root, out);
  }
  return out;
}

export interface BackupSource {
  /** Archive member path, POSIX separators. */
  path: string;
  /** Absolute source path, or null for the synthesized config-profile.json entry. */
  sourcePath: string | null;
  category: "workspace" | "memory" | "journal" | "upkeep" | "profile-learned" | "about-me" | "messages-db" | "config-profile";
}

export function listBackupSources(dataDir: string): BackupSource[] {
  const sources: BackupSource[] = [];
  const workspaces = join(dataDir, "workspaces");
  for (const memoryId of listDir(workspaces)) {
    const workspace = join(workspaces, memoryId);
    if (!isDirectory(workspace)) continue;
    const memoryMd = join(workspace, "MEMORY.md");
    if (isRegularFile(memoryMd)) sources.push({ path: `workspaces/${memoryId}/MEMORY.md`, sourcePath: memoryMd, category: "workspace" });
    const memoryDir = join(workspace, "memory");
    if (isDirectory(memoryDir)) {
      for (const file of walkFiles(memoryDir, workspace)) {
        sources.push({ path: `workspaces/${memoryId}/${file.rel}`, sourcePath: file.abs, category: "memory" });
      }
    }
  }
  for (const file of walkFiles(join(dataDir, "memory-journal"), dataDir)) {
    sources.push({ path: file.rel, sourcePath: file.abs, category: "journal" });
  }
  for (const name of ["memory-upkeep.json", "memory-capture-pending.json"]) {
    const full = join(dataDir, name);
    if (isRegularFile(full)) sources.push({ path: name, sourcePath: full, category: "upkeep" });
  }
  const learned = join(dataDir, "profile-learned.json");
  if (isRegularFile(learned)) sources.push({ path: "profile-learned.json", sourcePath: learned, category: "profile-learned" });
  const people = join(dataDir, "people");
  for (const person of listDir(people)) {
    const about = join(people, person, "about.json");
    if (isRegularFile(about)) sources.push({ path: `people/${person}/about.json`, sourcePath: about, category: "about-me" });
  }
  for (const name of ["messages.db", "messages.db-wal", "messages.db-shm"]) {
    const full = join(dataDir, name);
    if (isRegularFile(full)) sources.push({ path: name, sourcePath: full, category: "messages-db" });
  }
  const config = join(dataDir, "config.json");
  if (isRegularFile(config)) {
    try {
      const parsed = JSON.parse(readFileSync(config, "utf8")) as { profile?: unknown };
      if (parsed && typeof parsed === "object" && parsed.profile && typeof parsed.profile === "object") {
        sources.push({ path: "config-profile.json", sourcePath: null, category: "config-profile" });
      }
    } catch {
      throw new Error("config.json is not valid JSON; refusing to back up an unreadable profile");
    }
  }
  return sources.sort((a, b) => a.path.localeCompare(b.path));
}

function countsFor(sources: readonly BackupSource[], manifestFiles: readonly BackupFileEntry[]): BackupManifest["counts"] {
  const botIds = new Set<string>();
  const layers = new Set<string>();
  for (const source of sources) {
    const match = /^workspaces\/([^/]+)\//.exec(source.path);
    if (match) {
      layers.add(match[1]!);
      botIds.add(match[1]!.split(/--(?:room|member)-/)[0]!);
    }
  }
  const has = (path: string) => manifestFiles.some((file) => file.path === path);
  return {
    bots: botIds.size,
    layers: layers.size,
    workspaceFiles: sources.filter((source) => source.category === "workspace").length,
    memoryFiles: sources.filter((source) => source.category === "memory").length,
    journalFiles: sources.filter((source) => source.category === "journal").length,
    upkeepFiles: sources.filter((source) => source.category === "upkeep").length,
    profileLearned: has("profile-learned.json"),
    configProfile: has("config-profile.json"),
    aboutMeFiles: sources.filter((source) => source.category === "about-me").length,
    messagesDb: has("messages.db"),
  };
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function copyPreservingStats(source: string, destination: string): void {
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  copyFileSync(source, destination);
  const stats = statSync(source);
  utimesSync(destination, stats.atime, stats.mtime);
  chmodSync(destination, 0o600);
}

export async function createBackup(input: { dataDir: string; outDir: string; label?: string; createdAt?: string }): Promise<BackupReport> {
  const totalStarted = Date.now();
  const dataDir = resolve(input.dataDir);
  const outDir = resolve(input.outDir);
  if (!existsSync(dataDir) || !isDirectory(dataDir)) throw new Error("data directory does not exist");
  assertOutputOutsideDataDir(dataDir, outDir);
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const createdAt = input.createdAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(createdAt))) throw new Error("createdAt must be an ISO date");
  const stamp = createdAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace(/Z$/, "Z");
  const baseName = `memory-backup-${stamp}`;
  const archiveFile = `${baseName}.tar.zst`;
  const archivePath = join(outDir, archiveFile);
  if (existsSync(archivePath)) throw new Error(`backup archive already exists: ${archiveFile}`);
  const stageDir = mkdtempSync(join(outDir, `.stage-${process.pid}-`));
  const tarPath = join(stageDir, "payload.tar");
  const stagingRoot = join(stageDir, "root");
  const extractRoot = join(outDir, `.extract-${process.pid}-`);
  const reportPath = join(outDir, `${baseName}.report.json`);
  const checksumPath = `${archivePath}.sha256`;
  let reportWritten = false;
  try {
    const stageStarted = Date.now();
    mkdirSync(stagingRoot, { recursive: true, mode: 0o700 });
    const sources = listBackupSources(dataDir);
    const stagedFiles: BackupFileEntry[] = [];
    for (const source of sources) {
      const destination = join(stagingRoot, ...source.path.split("/"));
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      if (source.category === "config-profile" && source.sourcePath === null) {
        const parsed = JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")) as { profile?: unknown };
        const bytes = Buffer.from(`${JSON.stringify({ version: 1, profile: parsed.profile }, null, 2)}\n`, "utf8");
        writeFileSync(destination, bytes, { mode: 0o600 });
        const sourceHash = sha256Bytes(bytes);
        stagedFiles.push({ path: source.path, bytes: bytes.length, sha256: sourceHash, source: "config.json#profile" });
      } else {
        const sourcePath = source.sourcePath!;
        copyPreservingStats(sourcePath, destination);
        const bytes = readFileSync(destination);
        stagedFiles.push({ path: source.path, bytes: bytes.length, sha256: sha256Bytes(bytes), source: relative(dataDir, sourcePath).split(sep).join("/") });
      }
    }
    const counts = countsFor(sources, stagedFiles);
    const manifest: BackupManifest = { version: 1, createdAt, label: input.label ?? "fixture", files: stagedFiles, counts };
    const manifestPath = join(stagingRoot, "backup-manifest.json");
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    const stageMs = Date.now() - stageStarted;

    const tarStarted = Date.now();
    const tar = await import("tar");
    const members = [...stagedFiles.map((file) => file.path), "backup-manifest.json"];
    await tar.c({ cwd: stagingRoot, file: tarPath, portable: false }, members);
    const tarMs = Date.now() - tarStarted;

    const compressStarted = Date.now();
    await pipeline(createReadStream(tarPath), createZstdCompress(), createWriteStream(archivePath, { mode: 0o600 }));
    const compressMs = Date.now() - compressStarted;

    const shaStarted = Date.now();
    const archiveSha256 = await sha256File(archivePath);
    const archiveBytes = statSync(archivePath).size;
    writeFileSync(checksumPath, `${archiveSha256}  ${archiveFile}\n`, { mode: 0o600 });
    const sha256Ms = Date.now() - shaStarted;

    const report: BackupReport = {
      version: 1,
      createdAt,
      label: input.label ?? "fixture",
      archiveFile,
      archiveSha256,
      archiveBytes,
      checksumFile: `${archiveFile}.sha256`,
      manifestFile: `${baseName}.report.json`,
      files: stagedFiles,
      counts,
      timings: { stageMs, tarMs, compressMs, sha256Ms, totalMs: Date.now() - totalStarted },
      secretsNote: "config.json is not copied wholesale; only config.json#profile is extracted into config-profile.json, so unrelated keys stay out of the backup archive.",
    };
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    reportWritten = true;
    return report;
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
    rmSync(extractRoot, { recursive: true, force: true });
    if (!reportWritten) {
      rmSync(archivePath, { force: true });
      rmSync(checksumPath, { force: true });
    }
  }
}

export interface BackupVerification {
  ok: boolean;
  archiveFile: string;
  archiveSha256: string;
  checksumFile: string;
  checksumExpected: string;
  checksumMatches: boolean;
  archiveBytes: number;
  filesChecked: number;
  filesExpected: number;
  mismatches: Array<{ path: string; reason: string }>;
  timings: { sha256Ms: number; extractMs: number; verifyFilesMs: number; totalMs: number };
}

async function extractArchive(archivePath: string, destination: string, scratchDir: string): Promise<void> {
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  mkdirSync(scratchDir, { recursive: true, mode: 0o700 });
  const tarPath = join(scratchDir, "payload.tar");
  await pipeline(createReadStream(archivePath), createZstdDecompress(), createWriteStream(tarPath, { mode: 0o600 }));
  const tar = await import("tar");
  await tar.x({ cwd: destination, file: tarPath });
  rmSync(tarPath, { force: true });
}

export async function verifyBackup(input: { archivePath: string; checksumPath?: string; extractDir?: string }): Promise<{ verification: BackupVerification; manifest: BackupManifest }> {
  const totalStarted = Date.now();
  const archivePath = resolve(input.archivePath);
  if (!isRegularFile(archivePath)) throw new Error("backup archive does not exist");
  const checksumPath = input.checksumPath ? resolve(input.checksumPath) : `${archivePath}.sha256`;
  if (!isRegularFile(checksumPath)) throw new Error("backup checksum file does not exist");
  const checksumText = readFileSync(checksumPath, "utf8").trim();
  const checksumExpected = checksumText.split(/\s+/)[0] ?? "";
  if (!/^[0-9a-f]{64}$/.test(checksumExpected)) throw new Error("backup checksum file is malformed");
  const shaStarted = Date.now();
  const archiveSha256 = await sha256File(archivePath);
  const sha256Ms = Date.now() - shaStarted;
  const checksumMatches = archiveSha256 === checksumExpected;
  const tempRoot = input.extractDir ? null : mkdtempSync(join(tmpdir(), "omb-backup-verify-"));
  const destination = input.extractDir ? resolve(input.extractDir) : join(tempRoot!, "extract");
  const scratchDir = input.extractDir ? mkdtempSync(join(tmpdir(), "omb-backup-tar-")) : join(tempRoot!, "scratch");
  const extractStarted = Date.now();
  await extractArchive(archivePath, destination, scratchDir);
  const extractMs = Date.now() - extractStarted;
  if (input.extractDir && existsSync(scratchDir)) rmSync(scratchDir, { recursive: true, force: true });
  const filesStarted = Date.now();
  const mismatches: Array<{ path: string; reason: string }> = [];
  let manifest: BackupManifest | null = null;
  const manifestPath = join(destination, "backup-manifest.json");
  if (!isRegularFile(manifestPath)) {
    mismatches.push({ path: "backup-manifest.json", reason: "missing" });
  } else {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as BackupManifest;
    } catch {
      mismatches.push({ path: "backup-manifest.json", reason: "invalid json" });
    }
  }
  if (manifest && (!Array.isArray(manifest.files) || manifest.version !== 1)) {
    mismatches.push({ path: "backup-manifest.json", reason: "unsupported manifest shape" });
    manifest = null;
  }
  let filesChecked = 0;
  if (manifest) {
    for (const entry of manifest.files) {
      const file = join(destination, ...entry.path.split("/"));
      filesChecked += 1;
      if (!isRegularFile(file)) {
        mismatches.push({ path: entry.path, reason: "missing" });
        continue;
      }
      const raw = readFileSync(file);
      if (raw.length !== entry.bytes) mismatches.push({ path: entry.path, reason: "size mismatch" });
      if (sha256Bytes(raw) !== entry.sha256) mismatches.push({ path: entry.path, reason: "sha256 mismatch" });
    }
  }
  const verifyFilesMs = Date.now() - filesStarted;
  const verification: BackupVerification = {
    ok: checksumMatches && mismatches.length === 0,
    archiveFile: basename(archivePath),
    archiveSha256,
    checksumFile: basename(checksumPath),
    checksumExpected,
    checksumMatches,
    archiveBytes: statSync(archivePath).size,
    filesChecked,
    filesExpected: manifest?.files.length ?? 0,
    mismatches,
    timings: { sha256Ms, extractMs, verifyFilesMs, totalMs: Date.now() - totalStarted },
  };
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
  if (!verification.ok) throw new Error(`backup verification failed: checksumMatches=${checksumMatches} mismatches=${mismatches.length}`);
  return { verification, manifest: manifest! };
}

export interface RestoreResult {
  ok: boolean;
  archiveSha256: string;
  checksumMatches: boolean;
  restoredFiles: number;
  restoredBytes: number;
  profileMerged: boolean;
  timings: { verifyMs: number; copyMs: number; totalMs: number };
}

export async function restoreBackup(input: { archivePath: string; checksumPath?: string; targetDataDir: string }): Promise<RestoreResult> {
  const totalStarted = Date.now();
  const targetDataDir = resolve(input.targetDataDir);
  mkdirSync(targetDataDir, { recursive: true, mode: 0o700 });
  const extractRoot = mkdtempSync(join(tmpdir(), "omb-backup-restore-"));
  try {
    const verifyStarted = Date.now();
    const { verification, manifest } = await verifyBackup({ archivePath: input.archivePath, checksumPath: input.checksumPath, extractDir: join(extractRoot, "extract") });
    const verifyMs = Date.now() - verifyStarted;
    const copyStarted = Date.now();
    const extractedRoot = join(extractRoot, "extract");
    const backupFiles = manifest.files;
    const backupPaths = new Set(backupFiles.map((file) => file.path));
    if (backupPaths.has("messages.db")) {
      for (const sidecar of ["messages.db-wal", "messages.db-shm"]) {
        if (!backupPaths.has(sidecar)) rmSync(join(targetDataDir, sidecar), { force: true });
      }
    }
    let restoredFiles = 0;
    let restoredBytes = 0;
    let profileMerged = false;
    for (const entry of backupFiles) {
      const source = join(extractedRoot, ...entry.path.split("/"));
      if (entry.path === "config-profile.json") {
        const extracted = JSON.parse(readFileSync(source, "utf8")) as { profile?: unknown };
        const configPath = join(targetDataDir, "config.json");
        let current: Record<string, unknown> = {};
        if (isRegularFile(configPath)) {
          try {
            const parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed as Record<string, unknown>;
          } catch {
            current = {};
          }
        }
        if (extracted.profile !== undefined) {
          current.profile = extracted.profile;
          mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
          writeFileSync(configPath, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
          profileMerged = true;
        }
        restoredFiles += 1;
        restoredBytes += entry.bytes;
        continue;
      }
      const destination = join(targetDataDir, ...entry.path.split("/"));
      mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
      copyFileSync(source, destination);
      const stats = statSync(source);
      utimesSync(destination, stats.atime, stats.mtime);
      chmodSync(destination, 0o600);
      restoredFiles += 1;
      restoredBytes += entry.bytes;
    }
    const copyMs = Date.now() - copyStarted;
    return {
      ok: verification.ok,
      archiveSha256: verification.archiveSha256,
      checksumMatches: verification.checksumMatches,
      restoredFiles,
      restoredBytes,
      profileMerged,
      timings: { verifyMs, copyMs, totalMs: Date.now() - totalStarted },
    };
  } finally {
    rmSync(extractRoot, { recursive: true, force: true });
  }
}
