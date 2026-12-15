// Run the old file-memory code from a checked-out tag against an isolated data dir and emit hashes/counts only.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

interface Args {
  options: Record<string, string>;
}

function parseArgs(argv: readonly string[]): Args {
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    options[key] = next;
    index += 1;
  }
  return { options };
}

function sha256(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

function listRegular(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => lstatSync(join(dir, name)).isFile()).sort();
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const { options } = parseArgs(process.argv.slice(2));
  const oldWorkbench = resolve(options["old-workbench"] ?? "");
  const dataDir = resolve(options["data-dir"] ?? process.env.OMB_DATA_DIR ?? "");
  if (!oldWorkbench || !existsSync(join(oldWorkbench, "server/workspace.ts"))) throw new Error("--old-workbench must point at the old workbench checkout");
  if (!dataDir || !existsSync(dataDir)) throw new Error("--data-dir is required");
  process.env.OMB_DATA_DIR = dataDir;
  const importOld = (relative: string) => import(pathToFileURL(join(oldWorkbench, relative)).href);
  const workspace = await importOld("server/workspace.ts") as {
    loadMemory(botId: string): { text: string; truncated: boolean; lines: number; bytes: number; expired: number } | null;
    listMemoryTopics(botId: string): Array<{ name: string; bytes: number }>;
    listMemoryLogs(botId: string): string[];
    readMemoryTopic(botId: string, name: string): string | null;
    readMemoryLog(botId: string, name: string): string | null;
  };
  const store = await importOld("server/memory-store.ts") as {
    memoryOverview(botId: string): {
      index: { lines: number; bytes: number; hash: string };
      topics: Array<{ path: string; bytes: number }>;
      logs: Array<{ path: string; bytes: number }>;
    };
    readMemoryDoc(botId: string, path: string): { text: string; hash: string; exists: boolean };
  };
  const configModule = await importOld("server/config.ts") as {
    loadConfig(): { profile?: { aboutMe?: string } };
  };
  const learnedModule = await importOld("server/profile-learned.ts") as {
    learnedState(): { learned: unknown[]; removed: unknown[] };
  };
  const workspacesDir = join(dataDir, "workspaces");
  const memoryIds = existsSync(workspacesDir)
    ? readdirSync(workspacesDir).filter((name) => {
      try {
        return lstatSync(join(workspacesDir, name)).isDirectory();
      } catch {
        return false;
      }
    }).sort()
    : [];
  const workspaces: Record<string, unknown> = {};
  for (const memoryId of memoryIds) {
    const loaded = workspace.loadMemory(memoryId);
    const overview = store.memoryOverview(memoryId);
    const topics = workspace.listMemoryTopics(memoryId).map((topic) => {
      const doc = store.readMemoryDoc(memoryId, `memory/${topic.name}`);
      return { name: topic.name, bytes: topic.bytes, readHash: doc.hash, textSha256: sha256(workspace.readMemoryTopic(memoryId, topic.name) ?? "") };
    });
    const logs = workspace.listMemoryLogs(memoryId).map((log) => ({
      name: log,
      textSha256: sha256(workspace.readMemoryLog(memoryId, log) ?? ""),
    }));
    const threadDir = join(workspacesDir, memoryId, "memory", "threads");
    const threads = listRegular(threadDir).map((name) => {
      const threadId = name.replace(/\.md$/, "");
      const doc = store.readMemoryDoc(memoryId, `memory/threads/${name}`);
      return { name, threadId, exists: doc.exists, hash: doc.hash, bytes: Buffer.byteLength(doc.text, "utf8") };
    });
    workspaces[memoryId] = {
      loadMemory: loaded ? { sha256: sha256(loaded.text), lines: loaded.lines, bytes: loaded.bytes, truncated: loaded.truncated } : null,
      overview: {
        indexHash: overview.index.hash,
        indexLines: overview.index.lines,
        indexBytes: overview.index.bytes,
        topics: overview.topics,
        logs: overview.logs,
      },
      topics,
      logs,
      threads,
      indexTextHash: existsSync(join(workspacesDir, memoryId, "MEMORY.md")) ? sha256(readFileSync(join(workspacesDir, memoryId, "MEMORY.md"))) : null,
    };
  }
  const config = configModule.loadConfig();
  const aboutMe = config.profile?.aboutMe ?? "";
  const learned = learnedModule.learnedState();
  const dbFile = join(dataDir, "messages.db");
  let messageRows: number | null = null;
  if (existsSync(dbFile)) {
    const database = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const rows = database.prepare("SELECT COUNT(*) AS count FROM messages").get() as { count?: number } | undefined;
      messageRows = typeof rows?.count === "number" ? rows.count : null;
    } finally {
      database.close();
    }
  }
  const journalDir = join(dataDir, "memory-journal");
  const journalFiles = listRegular(journalDir).map((name) => ({ name, sha256: sha256(readFileSync(join(journalDir, name))) }));
  const upkeepPresent = ["memory-upkeep.json", "memory-capture-pending.json"].filter((name) => existsSync(join(dataDir, name)));
  const result = {
    aboutMeSha256: sha256(aboutMe),
    aboutMeLength: aboutMe.length,
    learned: { learnedCount: learned.learned.length, removedCount: learned.removed.length },
    workspaces,
    messageRows,
    journalFiles,
    upkeepPresent,
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
