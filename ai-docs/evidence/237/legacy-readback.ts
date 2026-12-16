// Read an isolated data dir with the checked-out old file-engine code and emit actual memory/about-me/learned text.
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

function arg(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1]! : "";
}

async function main(): Promise<void> {
  const oldWorkbench = resolve(arg("old-workbench"));
  const dataDir = resolve(arg("data-dir"));
  if (!oldWorkbench || !existsSync(join(oldWorkbench, "server/workspace.ts"))) throw new Error("--old-workbench is required");
  if (!dataDir || !existsSync(dataDir)) throw new Error("--data-dir is required");
  process.env.OMB_DATA_DIR = dataDir;
  const old = (relative: string) => import(pathToFileURL(join(oldWorkbench, relative)).href);
  const workspace = await old("server/workspace.ts") as {
    loadMemory(botId: string): { text: string; lines: number; bytes: number; truncated: boolean } | null;
    listMemoryTopics(botId: string): Array<{ name: string; bytes: number }>;
    readMemoryTopic(botId: string, name: string): string | null;
    listMemoryLogs(botId: string): string[];
    readMemoryLog(botId: string, name: string): string | null;
  };
  const store = await old("server/memory-store.ts") as {
    readMemoryDoc(botId: string, path: string): { text: string; hash: string; exists: boolean };
  };
  const configModule = await old("server/config.ts") as { loadConfig(): { profile?: { aboutMe?: string } } };
  const learnedModule = await old("server/profile-learned.ts") as {
    learnedState(): { learned: Array<{ id: string; text: string; line: string; botId: string; botName: string; at: number }>; removed: string[] };
  };
  const workspacesDir = join(dataDir, "workspaces");
  const memoryIds = existsSync(workspacesDir)
    ? readdirSync(workspacesDir).filter((name) => { try { return lstatSync(join(workspacesDir, name)).isDirectory(); } catch { return false; } }).sort()
    : [];
  const workspaces: Record<string, unknown> = {};
  for (const memoryId of memoryIds) {
    const memory = workspace.loadMemory(memoryId);
    const topics = workspace.listMemoryTopics(memoryId).map((topic) => ({ name: topic.name, text: workspace.readMemoryTopic(memoryId, topic.name) ?? "" }));
    const logs = workspace.listMemoryLogs(memoryId).map((name) => ({ name, text: workspace.readMemoryLog(memoryId, name) ?? "" }));
    const threadDir = join(workspacesDir, memoryId, "memory", "threads");
    const threads = existsSync(threadDir)
      ? readdirSync(threadDir).filter((name) => name.endsWith(".md")).sort().map((name) => {
        const doc = store.readMemoryDoc(memoryId, `memory/threads/${name}`);
        return { name, text: doc.text, exists: doc.exists, hash: doc.hash };
      })
      : [];
    workspaces[memoryId] = {
      memoryText: memory?.text ?? "",
      memoryLines: memory?.lines ?? 0,
      memoryBytes: memory?.bytes ?? 0,
      topics,
      logs,
      threads,
      indexFileText: existsSync(join(workspacesDir, memoryId, "MEMORY.md")) ? readFileSync(join(workspacesDir, memoryId, "MEMORY.md"), "utf8") : null,
    };
  }
  const config = configModule.loadConfig();
  const learned = learnedModule.learnedState();
  const dbFile = join(dataDir, "messages.db");
  let messageRows: number | null = null;
  if (existsSync(dbFile)) {
    const database = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const row = database.prepare("SELECT COUNT(*) AS count FROM messages").get() as { count?: number } | undefined;
      messageRows = typeof row?.count === "number" ? row.count : null;
    } finally {
      database.close();
    }
  }
  process.stdout.write(`${JSON.stringify({ workspaces, aboutMe: config.profile?.aboutMe ?? "", learned, messageRows }, null, 2)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
