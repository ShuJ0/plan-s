import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

import { DATA_DIR } from "./config.ts";
import { ensureSearchIndex } from "./cjk-search.ts";
import { createAttachmentNameIndex } from "./message-db-attachment-names.ts";
import { BOT_TEXT_MESSAGE_INDEXES_SQL } from "./message-db-bot-text-indexes.ts";
import { ensureMemoryIndex } from "./message-db-memory-index.ts";

export const DB_FILE = () => join(DATA_DIR, "messages.db");
/** The rows the Today page reads, and among them the failed tool calls. JSON.stringify escapes every quote inside a
 * string value, so a stored row holds the bare text "ok":false only as a real key. */
export const WORK_KINDS = "kind IN ('activity', 'digest', 'options')";
export const CARD_KINDS = "kind IN ('secret', 'signin', 'connector')";
/** A routine's report that ended on a NEEDS INPUT question (automation-reports.ts): no card, yet it waits on the person. */
export const ROUTINE_ASK = "kind = 'text' AND json_extract(json, '$.automation.needsYou') IS NOT NULL AND json_extract(json, '$.automation.copyOf') IS NULL";
export const FAILED_CALL = "kind = 'activity' AND instr(json, '\"ok\":false') > 0";
/** The rows that order the thread list and the time each one counts at. SQLite uses messages_thread_order only for a
 * statement whose WHERE and MAX repeat these texts exactly. */
export const ORDERING_ROW = "((role = 'user' AND json_extract(json, '$.peerAsk') IS NULL) OR (role = 'bot' AND kind = 'text' AND (json_extract(json, '$.turnTerminal') = 1 OR json_extract(json, '$.turnId') IS NULL)))";
export const ORDERING_AT = "COALESCE(json_extract(json, '$.turnCompletedAt'), at)";

let handle: DatabaseSync | null = null;
let handlePath: string | null = null;
let handleCheckedAt = 0;
let statements = new Map<string, StatementSync>();
/** SQLite keeps writing to a database file deleted under it without an error, so the file is looked for again this often. */
const FILE_RECHECK_MS = 1_000;

export const STARTED_AT = "COALESCE(json_extract(json, '$.goalRun.startedAt'), at)";
export const GOAL_MESSAGE_INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS messages_thread_goals ON messages(thread_id, ${STARTED_AT}, at, id) WHERE kind = 'goal.run';
  CREATE INDEX IF NOT EXISTS messages_goal_run ON messages(at) WHERE kind = 'goal.run';`;

function open(): DatabaseSync {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const file = DB_FILE();
  // Transcripts are private: owner-only mode, also repairing an existing file's permissive umask.
  closeSync(openSync(file, "a", 0o600));
  try {
    chmodSync(file, 0o600);
  } catch {}
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = 67108864; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16384");
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      thread_id TEXT NOT NULL,
      id TEXT NOT NULL,
      at INTEGER NOT NULL,
      role TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT,
      json TEXT NOT NULL,
      PRIMARY KEY (thread_id, id)
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id);
    -- The primary key has no time column, so newest-per-thread reads need this index.
    CREATE INDEX IF NOT EXISTS messages_thread_at ON messages(thread_id, at);
    -- Partial, so no other query's plan can move onto them: only a statement that repeats the WHERE may use one.
    ${BOT_TEXT_MESSAGE_INDEXES_SQL}
    CREATE INDEX IF NOT EXISTS messages_thread_order ON messages(thread_id, ${ORDERING_AT}) WHERE ${ORDERING_ROW};
    CREATE INDEX IF NOT EXISTS messages_work_at ON messages(kind, at) WHERE ${WORK_KINDS};
    CREATE INDEX IF NOT EXISTS messages_cards_at ON messages(kind, at) WHERE ${CARD_KINDS};
    CREATE INDEX IF NOT EXISTS messages_failed_at ON messages(at) WHERE ${FAILED_CALL};
    ${GOAL_MESSAGE_INDEXES_SQL}
    -- For the periodic scans, whose WHERE clauses no index above repeats.
    CREATE INDEX IF NOT EXISTS messages_app ON messages(at) WHERE kind = 'app';
    CREATE INDEX IF NOT EXISTS messages_routine_asks ON messages(at) WHERE ${ROUTINE_ASK};
    CREATE INDEX IF NOT EXISTS messages_open_rescue ON messages(at) WHERE kind = 'activity' AND json_extract(json, '$.tool.rescue') IS NOT NULL AND json_extract(json, '$.tool.rescue.settled') IS NULL AND json_extract(json, '$.tool.rescue.over') IS NULL;
    CREATE TABLE IF NOT EXISTS thread_state (
      thread_id TEXT PRIMARY KEY,
      active_leaf_id TEXT
    );
    CREATE TABLE IF NOT EXISTS chat_followups (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      send_id TEXT,
      status TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_followups_receipt ON chat_followups(kind, owner_id, thread_id, send_id);
    CREATE TABLE IF NOT EXISTS command_receipts (
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      result TEXT NOT NULL,
      PRIMARY KEY (kind, key)
    );
    CREATE TABLE IF NOT EXISTS notification_log (
      id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      bot_name TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      group_id TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      avatar_url TEXT,
      read INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notification_log_at ON notification_log(at);
  `);
  const notificationColumns = db.prepare("PRAGMA table_info(notification_log)").all() as Array<{ name: string }>;
  for (const added of ["for_person", "read_by", "cleared_by"]) if (!notificationColumns.some((column) => column.name === added)) db.exec(`ALTER TABLE notification_log ADD COLUMN ${added} TEXT`);
  ensureRecallIndex(db);
  ensureMemoryIndex(db);
  return db;
}

export function describeMissingFts5(error: unknown): Error | null {
  const message = error instanceof Error ? error.message : String(error);
  if (!/no such module:\s*fts5/i.test(message)) return null;
  return new Error(
    `Workbench needs SQLite with FTS5, which is built into Node 24 and newer (and into the app). ` +
    `This Node (${process.version}) has none: install Node 24 or newer. (${message})`,
  );
}

function ensureRecallIndex(db: DatabaseSync): void {
  try {
    ensureSearchIndex(db, { table: "messages", fts: "messages_fts", view: "messages_search", triggerPrefix: "messages_fts" });
  } catch (error) {
    throw describeMissingFts5(error) ?? error;
  }
}

export function db(): DatabaseSync {
  const file = DB_FILE();
  if (handle && handlePath === file && Date.now() - handleCheckedAt < FILE_RECHECK_MS) return handle;
  if (handle && handlePath === file && existsSync(file)) {
    handleCheckedAt = Date.now();
    return handle;
  }
  try {
    handle?.close();
  } catch {}
  statements = new Map();
  handle = open(); attachmentNameIndex.reset();
  handlePath = file;
  handleCheckedAt = Date.now();
  return handle;
}

/** One prepared statement per SQL text for the life of the open database. A connection db() has since replaced (its file
 * went, or the data folder moved) prepares its own, uncached: a cached one would run on the other database. */
export function preparedOn(database: DatabaseSync, sql: string): StatementSync {
  if (database !== handle) return database.prepare(sql);
  let statement = statements.get(sql);
  if (!statement) statements.set(sql, statement = database.prepare(sql));
  return statement;
}
export function prepared(sql: string): StatementSync { return preparedOn(db(), sql); }

export const attachmentNameIndex = createAttachmentNameIndex({ prepare: (sql) => prepared(sql) }); // threadsReferencing's stored upload names; exported so tests can count builds

export function closeDatabase(): void {
  try {
    handle?.close();
  } catch {}
  handle = null;
  handlePath = null;
  statements = new Map();
}
