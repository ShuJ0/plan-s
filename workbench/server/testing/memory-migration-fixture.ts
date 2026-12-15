// Synthetic file-memory fixture for migration, backup and rollback tests. Every fact is marked as test data.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const FIXTURE_MTIME = Date.UTC(2026, 11, 15, 12, 0, 0);
export const FIXTURE_MARK = "（合成测试 #231）";
export const FIXTURE_PERSON = `p_${"a".repeat(22)}`;
export const FIXTURE_ABOUT_ME = `- 2026-12-01 · ${FIXTURE_MARK}关于我第一行\n- 2026-12-02 · learned by 合成机器人 · ${FIXTURE_MARK}学习行`;
export const FIXTURE_LEARNED_AT = 1765500000000;
export const FIXTURE_SECRET_SENTINEL = "SHOULD_NOT_BE_IN_BACKUP_231";

function write(root: string, relativePath: string, text: string, mtimeMs = FIXTURE_MTIME): void {
  const full = join(root, ...relativePath.split("/"));
  mkdirSync(dirname(full), { recursive: true, mode: 0o700 });
  writeFileSync(full, text, { mode: 0o600 });
  const time = new Date(mtimeMs);
  utimesSync(full, time, time);
}

export function createMigrationFixture(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  write(dataDir, "bots.json", `${JSON.stringify([{ id: "scout", name: "Scout" }], null, 2)}\n`);
  write(dataDir, "workspaces/scout/MEMORY.md", [
    "# 合成测试 #231 笔记",
    "",
    `- 2026-12-10 · from thread t1 · ${FIXTURE_MARK}主事实：偏好乌龙茶 · until 2026-12-20`,
    `  续行：${FIXTURE_MARK}续行内容`,
    `- 2026-12-09 · ~~${FIXTURE_MARK}已取代的旧事实~~ · superseded 2026-12-10`,
    `- 2026-12-11 · ${FIXTURE_MARK}项目使用本地记忆`,
    `手写备注：${FIXTURE_MARK}无日期`,
    "",
  ].join("\n"));
  write(dataDir, "workspaces/scout/memory/travel.md", [
    "---",
    "title: 合成主题",
    "description: 合成测试主题描述",
    "aliases: [合成别名, tea]",
    "---",
    "",
    `- 2026-12-12 · ${FIXTURE_MARK}第一段主题事实。`,
    "",
    "第二段没有日期。",
    "",
  ].join("\n"));
  write(dataDir, "workspaces/scout/memory/archive.md", `- 2026-11-01 · ${FIXTURE_MARK}已归档旧事项 · moved 2026-12-01\n`);
  write(dataDir, "workspaces/scout/memory/log/2026-12-13.md", [
    `- 09:30 · from thread t1 · ${FIXTURE_MARK}日志一`,
    `- 10:15 · ${FIXTURE_MARK}日志二`,
    "",
  ].join("\n"));
  write(dataDir, "workspaces/scout/memory/threads/t-1.md", `- 2026-12-12 · ${FIXTURE_MARK}线程笔记一\n`);
  write(dataDir, "workspaces/scout/memory/scratch.txt", `${FIXTURE_MARK}非导入源\n`);
  write(dataDir, "workspaces/scout--room-r1/MEMORY.md", `- 2026-12-11 · ${FIXTURE_MARK}房间层事实\n`);
  write(dataDir, "workspaces/seed-bot/MEMORY.md", `# Memory

Durable notes this bot keeps between tasks. The first 200 lines
load at the start of every session — keep this file short and curated.
Longer notes belong in memory/<topic>.md files, read on demand.
`);
  write(dataDir, "config.json", `${JSON.stringify({
    profile: { name: "合成用户", aboutMe: FIXTURE_ABOUT_ME },
    openaiCompat: { key: FIXTURE_SECRET_SENTINEL },
  }, null, 2)}\n`);
  write(dataDir, `people/${FIXTURE_PERSON}/about.json`, `${JSON.stringify({ version: 1, aboutMe: `${FIXTURE_MARK}团队成员画像` }, null, 2)}\n`);
  write(dataDir, "profile-learned.json", `${JSON.stringify({
    learned: [{ id: "learn-1", text: `${FIXTURE_MARK}学到的偏好`, line: `- 2026-12-02 · learned by Scout · ${FIXTURE_MARK}学到的偏好`, botId: "scout", botName: "Scout", at: FIXTURE_LEARNED_AT }],
    removed: [`${FIXTURE_MARK}已移除项`],
    forgotten: ["合成遗忘词"],
  }, null, 2)}\n`);
  write(dataDir, "memory-journal/scout.ndjson", `${JSON.stringify({ id: "j1", botId: "scout", kind: "edited" })}\n`);
  write(dataDir, "memory-upkeep.json", `${JSON.stringify({ version: 1, bots: {} }, null, 2)}\n`);
  write(dataDir, "memory-capture-pending.json", `${JSON.stringify({ version: 1, pending: [] }, null, 2)}\n`);
  const dbPath = join(dataDir, "messages.db");
  const database = new DatabaseSync(dbPath);
  try {
    database.exec("CREATE TABLE messages (thread_id TEXT, id TEXT, text TEXT)");
    database.exec("CREATE TABLE memory_fts (path TEXT, text TEXT)");
    database.prepare("INSERT INTO messages (thread_id, id, text) VALUES (?, ?, ?)").run("t-old", "m1", `${FIXTURE_MARK}旧对话`);
    database.prepare("INSERT INTO memory_fts (path, text) VALUES (?, ?)").run("MEMORY.md", `${FIXTURE_MARK}旧FTS`);
  } finally {
    database.close();
  }
  const time = new Date(FIXTURE_MTIME);
  utimesSync(dbPath, time, time);
}
