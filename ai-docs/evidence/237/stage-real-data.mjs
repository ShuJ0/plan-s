// Read-only snapshot of the real Workbench legacy memory data into an isolated directory.
// Never writes into the source data dir. Copies only memory inputs (not secrets) and extracts
// config.json#profile only. Uses sqlite3 .backup for a consistent messages.db snapshot.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const src = resolve(process.argv[2] || join(homedir(), ".workbench"));
const dest = resolve(process.argv[3] || "/tmp/omb-237-real-copy");
const summaryOut = process.argv[4] ? resolve(process.argv[4]) : null;
if (src === dest) throw new Error("source and destination must differ");
if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true, mode: 0o700 });

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const hashFile = (path) => sha256(readFileSync(path));
const listDir = (path) => { try { return readdirSync(path).sort(); } catch { return []; } };
const isFile = (p) => { try { return lstatSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
const staticSources = [];

function copyTreeFiltered(from, to) {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const name of listDir(from)) {
    const f = join(from, name);
    const t = join(to, name);
    if (isFile(f)) { copyFileSync(f, t); chmodSync(t, 0o600); staticSources.push(f); }
    else if (isDir(f)) copyTreeFiltered(f, t);
  }
}

const workspaces = join(src, "workspaces");
for (const id of listDir(workspaces)) {
  const ws = join(workspaces, id);
  if (!isDir(ws)) continue;
  const memMd = join(ws, "MEMORY.md");
  const memDir = join(ws, "memory");
  if (isFile(memMd)) {
    mkdirSync(join(dest, "workspaces", id), { recursive: true, mode: 0o700 });
    copyFileSync(memMd, join(dest, "workspaces", id, "MEMORY.md"));
    chmodSync(join(dest, "workspaces", id, "MEMORY.md"), 0o600);
    staticSources.push(memMd);
  }
  if (isDir(memDir)) copyTreeFiltered(memDir, join(dest, "workspaces", id, "memory"));
}

const journal = join(src, "memory-journal");
if (isDir(journal)) {
  mkdirSync(join(dest, "memory-journal"), { recursive: true, mode: 0o700 });
  for (const name of listDir(journal)) {
    const f = join(journal, name);
    if (isFile(f)) { copyFileSync(f, join(dest, "memory-journal", name)); chmodSync(join(dest, "memory-journal", name), 0o600); staticSources.push(f); }
  }
}
for (const name of ["memory-upkeep.json", "memory-capture-pending.json", "profile-learned.json"]) {
  const f = join(src, name);
  if (isFile(f)) { copyFileSync(f, join(dest, name)); chmodSync(join(dest, name), 0o600); staticSources.push(f); }
}
const people = join(src, "people");
if (isDir(people)) {
  for (const person of listDir(people)) {
    const f = join(people, person, "about.json");
    if (isFile(f)) {
      mkdirSync(join(dest, "people", person), { recursive: true, mode: 0o700 });
      copyFileSync(f, join(dest, "people", person, "about.json"));
      chmodSync(join(dest, "people", person, "about.json"), 0o600);
      staticSources.push(f);
    }
  }
}
const cfgPath = join(src, "config.json");
if (isFile(cfgPath)) {
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  writeFileSync(join(dest, "config.json"), JSON.stringify({ profile: cfg.profile ?? {} }, null, 2) + "\n", { mode: 0o600 });
  staticSources.push(cfgPath);
}
const msgDb = join(src, "messages.db");
let messagesDb = "absent";
if (isFile(msgDb)) {
  try {
    execFileSync("sqlite3", [msgDb, `.backup '${join(dest, "messages.db")}'`], { stdio: "ignore", timeout: 120_000 });
    chmodSync(join(dest, "messages.db"), 0o600);
    messagesDb = "sqlite-backup";
  } catch (error) {
    copyFileSync(msgDb, join(dest, "messages.db"));
    chmodSync(join(dest, "messages.db"), 0o600);
    messagesDb = "raw-copy";
  }
}

const sourceHashes = {};
for (const f of staticSources) {
  const rel = relative(src, f);
  sourceHashes[rel] = hashFile(f);
}
const summary = {
  generatedAt: new Date().toISOString(),
  sourceReadOnly: true,
  copiedMessagesDb: messagesDb,
  counts: {
    workspaces: listDir(join(dest, "workspaces")).length,
    memoryMd: staticSources.filter((f) => f.endsWith("/MEMORY.md")).length,
    memoryFiles: staticSources.filter((f) => /\/memory\//.test(f.replaceAll("\\", "/"))).length,
    journalFiles: staticSources.filter((f) => /\/memory-journal\//.test(f.replaceAll("\\", "/"))).length,
    aboutMeFiles: staticSources.filter((f) => /\/people\/.*\/about\.json$/.test(f.replaceAll("\\", "/"))).length,
    hasConfigProfile: staticSources.some((f) => f.endsWith("/config.json")),
    hasProfileLearned: existsSync(join(dest, "profile-learned.json")),
    messagesDbBytes: existsSync(join(dest, "messages.db")) ? statSync(join(dest, "messages.db")).size : 0,
  },
  sourceFilesTracked: Object.keys(sourceHashes).length,
  sourceTreeHash: sha256(JSON.stringify(Object.entries(sourceHashes).sort(([a], [b]) => a.localeCompare(b)))),
  sourceHashes,
};
if (summaryOut) {
  mkdirSync(dirname(summaryOut), { recursive: true });
  writeFileSync(summaryOut, JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 });
}
const publicSummary = { ...summary };
delete publicSummary.sourceHashes;
console.log(JSON.stringify(publicSummary, null, 2));
