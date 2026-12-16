// One-shot H7 migration step (never imported at runtime): move frozen legacy memory files into a read-only
// legacy-memory-backup/ folder outside every runtime read path.
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface LegacyBackupResult {
  dataDir: string;
  backupDir: string;
  moved: string[];
  skipped: string[];
}

function listDir(path: string): string[] {
  try { return readdirSync(path).sort(); } catch { return []; }
}

function isFile(path: string): boolean {
  try { return lstatSync(path).isFile(); } catch { return false; }
}

function isDir(path: string): boolean {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}

function portableRelative(dataDir: string, path: string): string {
  return relative(dataDir, path).split(sep).join("/");
}

function legacySources(dataDir: string): string[] {
  const sources: string[] = [];
  const workspaces = join(dataDir, "workspaces");
  for (const id of listDir(workspaces)) {
    const workspace = join(workspaces, id);
    if (!isDir(workspace)) continue;
    const memoryMd = join(workspace, "MEMORY.md");
    if (isFile(memoryMd)) sources.push(portableRelative(dataDir, memoryMd));
    const memoryDir = join(workspace, "memory");
    if (isDir(memoryDir)) {
      const walk = (dir: string) => {
        for (const name of listDir(dir)) {
          const full = join(dir, name);
          if (isFile(full)) sources.push(portableRelative(dataDir, full));
          else if (isDir(full)) walk(full);
        }
      };
      walk(memoryDir);
    }
  }
  if (isDir(join(dataDir, "memory-journal"))) {
    for (const name of listDir(join(dataDir, "memory-journal"))) {
      const full = join(dataDir, "memory-journal", name);
      if (isFile(full)) sources.push(portableRelative(dataDir, full));
    }
  }
  for (const name of ["memory-upkeep.json", "memory-capture-pending.json", "profile-learned.json"]) {
    if (isFile(join(dataDir, name))) sources.push(name);
  }
  const people = join(dataDir, "people");
  for (const person of listDir(people)) {
    const about = join(people, person, "about.json");
    if (isFile(about)) sources.push(portableRelative(dataDir, about));
  }
  return sources;
}

function lockDirsReadOnly(dir: string): void {
  for (const name of listDir(dir)) {
    const full = join(dir, name);
    if (isDir(full)) lockDirsReadOnly(full);
  }
  try { chmodSync(dir, 0o555); } catch { /* best effort */ }
}

export function moveLegacyMemoryToBackup(dataDir: string, backupDir = join(dataDir, "legacy-memory-backup")): LegacyBackupResult {
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const rel of legacySources(dataDir)) {
    const source = join(dataDir, rel);
    const target = join(backupDir, rel);
    if (existsSync(target)) { skipped.push(rel); continue; }
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    try {
      renameSync(source, target);
    } catch {
      copyFileSync(source, target);
      unlinkSync(source);
    }
    try { chmodSync(target, 0o444); } catch { /* best effort */ }
    moved.push(rel);
  }
  // Directories become read-only only after every file has landed.
  if (moved.length || existsSync(backupDir)) lockDirsReadOnly(backupDir);
  return { dataDir, backupDir, moved, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dataDir = process.argv[2];
  if (!dataDir) {
    console.error("usage: node --experimental-strip-types server/memory/migration/legacy-backup.ts <dataDir>");
    process.exit(2);
  }
  const result = moveLegacyMemoryToBackup(dataDir);
  console.log(JSON.stringify(result, null, 2));
}
