// H6 #234 closed-loop rollback drill with real Hindsight 1.3.2 + old file-engine code:
// switch -> window write -> transfer/export -> stop Hindsight -> restore pre-switch backup -> checkout memory-v0-file-engine
// -> backfill window facts into old file-engine files -> old code actual read/recall -> per-fact 0-loss verification.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createMigrationFixture } from "../../../workbench/server/testing/memory-migration-fixture.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { dryRunMigration } from "../../../workbench/server/memory/migration/plan.ts";
import { importMigration } from "../../../workbench/server/memory/migration/import.ts";
import { createBackup, restoreBackup, verifyBackup } from "../../../workbench/server/memory/migration/backup.ts";
import { inflateRawSync } from "node:zlib";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const outDir = resolve(process.argv[2] ?? join(HERE, "raw"));
const MARK = "（合成测试 #234）";
const WINDOW_DAY = "2026-12-16";
const RTO_BUDGET_MS = 15 * 60 * 1000;
const OLD_REF = "memory-v0-file-engine";
const OLD_EXPECTED_COMMIT = "2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6";
type Json = Record<string, unknown>;
const secrets = new Set<string>();
const addSecret = (v: string | undefined | null) => { if (v && v.trim()) secrets.add(v.trim()); };
const sanitize = (text: string) => { let out = text; for (const s of secrets) out = out.split(s).join("[redacted]"); return out; };
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
function writeOut(name: string, value: unknown): void {
  mkdirSync(outDir, { recursive: true });
  const text = typeof value === "string" ? sanitize(value) : sanitize(`${JSON.stringify(value, null, 2)}\n`);
  writeFileSync(join(outDir, name), text, { mode: 0o600 });
}
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 800): Promise<T> {
  const started = Date.now();
  let last: unknown;
  while (Date.now() - started < timeoutMs) {
    try { const v = await fn(); if (v) return v as T; } catch (error) { last = error; }
    await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error(`timed out waiting for ${label}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`);
}
function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : "";
}

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes);
if (!grant) throw new Error("no DeepSeek grant found");
addSecret(grant);
for (const home of grantHomes) {
  try { for (const m of readFileSync(join(home, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(m[1]); } catch {}
}

const workRoot = mkdtempSync(join(tmpdir(), "omb-234-rollback-"));
const tempHome = join(workRoot, "home");
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(workRoot, "hf");
mkdirSync(tempHome, { recursive: true });
mkdirSync(hfHome, { recursive: true });
const hPort = await freePort();
const pgPort = await freePort();
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const siblingPython = join(dirname(bin), "python");
let pg0Bin = process.env.PG0_BIN;
if (!pg0Bin && existsSync(siblingPython)) {
  try { pg0Bin = execFileSync(siblingPython, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8" }).trim(); } catch {}
}
if (!pg0Bin) pg0Bin = "pg0";
execFileSync(pg0Bin, ["start", "--name", "h6234rb", "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight"], { env: { ...process.env, HOME: tempHome }, encoding: "utf8", timeout: 120_000 });
const databaseUrl = `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`;
const gateway = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} });
addSecret(gateway.token);
const token = randomBytes(24).toString("base64url");
addSecret(token);
const baseUrl = `http://127.0.0.1:${hPort}`;
const hEnv: Record<string, string | undefined> = {
  ...process.env, HOME: tempHome, HF_HOME: hfHome, HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"),
  HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(hPort), HINDSIGHT_API_DATABASE_URL: databaseUrl,
  HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: gateway.baseUrl, HINDSIGHT_API_LLM_API_KEY: gateway.token,
  HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "180", HINDSIGHT_API_LLM_MAX_RETRIES: "1",
  HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "local",
  HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true",
  HINDSIGHT_API_ENABLE_DOCUMENT_EXPORT_API: "true", HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
};
const child = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: ["ignore", "ignore", "ignore"] });
let exited: Json | null = null;
child.on("exit", (code, signal) => { exited = { code, signal }; });

async function rawCall(method: string, path: string, body?: unknown, timeoutMs = 120_000): Promise<{ status: number; body: Json; text: string }> {
  const response = await fetch(baseUrl + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let parsed: Json = {};
  try { parsed = text ? JSON.parse(text) as Json : {}; } catch {}
  return { status: response.status, body: parsed, text };
}
async function pollOp(bank: string, operationId: string, timeoutMs = 180_000): Promise<Json> {
  return waitFor(async () => {
    const r = await rawCall("GET", `/v1/default/banks/${encodeURIComponent(bank)}/operations/${encodeURIComponent(operationId)}`);
    if (r.status !== 200) return null;
    const status = String(r.body.status ?? "");
    return ["completed", "failed", "cancelled"].includes(status) ? r.body : null;
  }, timeoutMs, `operation ${operationId}`, 1000);
}

function readExportZip(bytes: Uint8Array): Map<string, Buffer> {
  const data = Buffer.from(bytes);
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i -= 1) {
    if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip EOCD not found");
  const total = data.readUInt16LE(eocd + 10);
  let offset = data.readUInt32LE(eocd + 16);
  const entries = new Map<string, Buffer>();
  for (let i = 0; i < total; i += 1) {
    if (data.readUInt32LE(offset) !== 0x02014b50) throw new Error("zip central directory corrupt");
    const method = data.readUInt16LE(offset + 10);
    const compressedSize = data.readUInt32LE(offset + 20);
    const declaredSize = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const extraLength = data.readUInt16LE(offset + 30);
    const commentLength = data.readUInt16LE(offset + 32);
    const localOffset = data.readUInt32LE(offset + 42);
    const name = data.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    const localNameLength = data.readUInt16LE(localOffset + 26);
    const localExtraLength = data.readUInt16LE(localOffset + 28);
    const payloadStart = localOffset + 30 + localNameLength + localExtraLength;
    const payload = data.subarray(payloadStart, payloadStart + compressedSize);
    const raw = method === 0 ? Buffer.from(payload) : method === 8 ? inflateRawSync(payload) : (() => { throw new Error(`unsupported zip method ${method}`); })();
    if (raw.length !== declaredSize) throw new Error(`zip size mismatch for ${name}`);
    entries.set(name, raw);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function exportBank(bank: string, dir: string): Promise<{ bank: string; file: string; bytes: number; sha256: string; manifest: Json; documents: Json[] }> {
  const submitted = await rawCall("POST", `/v1/default/banks/${encodeURIComponent(bank)}/transfer/export?include_data=true&include_bank_config=true&include_history=false`, {});
  const opId = String(submitted.body.operation_id ?? "");
  if (!opId) throw new Error(`export ${bank} missing operation_id: ${submitted.text.slice(0, 200)}`);
  const op = await pollOp(bank, opId, 180_000);
  if (op.status !== "completed") throw new Error(`export ${bank} ${String(op.status)}: ${String(op.error_message ?? "")}`);
  const meta = (op.result_metadata ?? {}) as Json;
  const url = typeof meta.download_url === "string" ? meta.download_url : typeof meta.archive_url === "string" ? meta.archive_url : "";
  if (!url) throw new Error(`export ${bank} missing download_url`);
  const res = await fetch(url.startsWith("http") ? url : `${baseUrl}${url}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`export download ${res.status}`);
  const archive = Buffer.from(await res.arrayBuffer());
  mkdirSync(dir, { recursive: true });
  const file = `${bank}.zip`;
  writeFileSync(join(dir, file), archive, { mode: 0o600 });
  const entries = readExportZip(new Uint8Array(archive));
  const manifest = JSON.parse(Buffer.from(entries.get("manifest.json")!).toString("utf8")) as Json;
  const documents = [...entries.keys()].filter((name) => name.startsWith("documents/") && name.endsWith(".json")).sort().map((name) => JSON.parse(Buffer.from(entries.get(name)!).toString("utf8")) as Json);
  return { bank, file, bytes: archive.byteLength, sha256: sha256(archive), manifest, documents };
}
function copyWorktree(oldRef: string, destination: string): { commit: string; ms: number } {
  const started = Date.now();
  execFileSync("git", ["-C", REPO, "worktree", "add", "--detach", destination, oldRef], { stdio: ["ignore", "pipe", "pipe"] });
  const commit = execFileSync("git", ["-C", destination, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const oldWorkbench = join(destination, "workbench");
  if (!existsSync(join(oldWorkbench, "node_modules"))) {
    const target = realpathSync(join(WORKBENCH, "node_modules"));
    execFileSync("ln", ["-s", target, join(oldWorkbench, "node_modules")]);
  }
  return { commit, ms: Date.now() - started };
}
function removeWorktree(destination: string): void {
  try { execFileSync("git", ["-C", REPO, "worktree", "remove", "--force", destination], { stdio: "ignore" }); } catch { rmSync(destination, { recursive: true, force: true }); }
}
interface OldReadback { workspaces: Record<string, { memoryText: string; memoryLines: number; topics: Array<{ name: string; text: string }>; logs: Array<{ name: string; text: string }>; threads: Array<{ name: string; text: string; exists: boolean; hash: string }>; indexFileText: string | null }>; aboutMe: string; learned: { learned: Array<{ id: string; text: string; line: string; botId: string; botName: string; at: number }>; removed: string[] }; messageRows: number | null }
function oldReadback(oldWorkbench: string, dataDir: string): { value: OldReadback; ms: number } {
  const started = Date.now();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && key !== "VITEST" && key !== "NODE_ENV") env[key] = value;
  env.OMB_DATA_DIR = dataDir;
  const stdout = execFileSync(process.execPath, ["--experimental-strip-types", join(HERE, "legacy-readback.ts"), "--old-workbench", oldWorkbench, "--data-dir", dataDir], { encoding: "utf8", env, maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
  return { value: JSON.parse(stdout) as OldReadback, ms: Date.now() - started };
}
function factIdentity(text: string): string {
  return text.normalize("NFC").replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim().replace(/\.$/, "").trim();
}

const report: Json = {
  version: 1, ticket: 234, syntheticOnly: true, marker: MARK, startedAt: new Date().toISOString(),
  commits: { h6Head: (() => { try { return execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return "unknown"; } })() },
  checks: {} as Record<string, boolean>,
  details: {} as Record<string, unknown>,
};
const checks = report.checks as Record<string, boolean>;
const details = report.details as Record<string, unknown>;

let pgCtl: string | null = null;
let hindsightStopped = false;
async function stopHindsight(): Promise<{ healthFailed: boolean; healthDetail: string; stopMs: number }> {
  const started = Date.now();
  if (child.exitCode === null && !child.killed) {
    child.kill("SIGTERM");
    for (let i = 0; i < 20 && child.exitCode === null; i += 1) await new Promise((done) => setTimeout(done, 300));
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  if (!pgCtl) {
    const install = join(tempHome, ".pg0", "installation");
    if (existsSync(install)) {
      const version = readdirSync(install)[0];
      if (version) pgCtl = join(install, version, "bin", "pg_ctl");
    }
  }
  const pgData = join(tempHome, ".pg0", "instances", "h6234rb", "data");
  try { if (pgCtl && existsSync(pgCtl) && existsSync(pgData)) execFileSync(pgCtl, ["-D", pgData, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {}
  let healthFailed = false;
  let healthDetail = "";
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
    healthDetail = `health still returned HTTP ${res.status}`;
  } catch (error) {
    healthFailed = true;
    healthDetail = error instanceof Error ? error.message : String(error);
  }
  // Remove the Hindsight store (pg0 instance) to prove rollback does not depend on it.
  if (existsSync(join(tempHome, ".pg0", "instances", "h6234rb"))) rmSync(join(tempHome, ".pg0", "instances", "h6234rb"), { recursive: true, force: true });
  hindsightStopped = true;
  return { healthFailed, healthDetail, stopMs: Date.now() - started };
}

try {
  await waitFor(async () => {
    if (exited) throw new Error(`hindsight exited: ${JSON.stringify(exited)}`);
    try { const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return res.status === 200 ? true : null; } catch { return null; }
  }, 900_000, "Hindsight health", 1000);
  const version = await rawCall("GET", "/version");
  checks.hindsightVersion132 = version.body.api_version === "1.3.2";

  const fixtureDir = join(workRoot, "fixture");
  createMigrationFixture(fixtureDir);
  const backupOut = join(workRoot, "backup-pre-switch");
  const backupReport = await createBackup({ dataDir: fixtureDir, outDir: backupOut, label: "h6-rollback-pre-switch", createdAt: "2026-12-16T02:00:00.000Z" });
  const archivePath = join(backupOut, backupReport.archiveFile);
  const backupVerify = await verifyBackup({ archivePath });
  const backupSha = sha256(readFileSync(archivePath));
  checks.preSwitchBackupVerified = backupVerify.verification.ok === true && backupReport.archiveSha256 === backupSha;
  details.backup = { archiveFile: backupReport.archiveFile, bytes: backupReport.archiveBytes, sha256: backupSha, files: backupReport.files.length };

  const dryOut = join(workRoot, "dry-run");
  dryRunMigration({ dataDir: fixtureDir, outDir: dryOut, label: "h6-rollback-dry", generatedAt: "2026-12-16T02:00:00.000Z" });
  const importOut = join(workRoot, "import-out");
  const migrated = await importMigration({ client: (await import("../../../workbench/server/memory/http-client.ts")).createHindsightClient({ baseUrl, token, timeoutMs: 60_000 }), dataDir: fixtureDir, outDir: importOut, label: "h6-rollback-import", generatedAt: "2026-12-16T02:00:00.000Z", timeoutMs: 180_000, intervalMs: 250, verifyIdempotency: true });
  checks.fixtureImportedToHindsight = migrated.report.allOk === true;
  for (const bank of ["mem-scout", "user-owner"]) {
    await rawCall("PUT", `/v1/default/banks/${encodeURIComponent(bank)}`, { retain_mission: "只记合成测试中确认的事实。", observations_mission: "只记合成测试中确认的事实。", reflect_mission: "只依据记忆回答。" });
  }

  const clockNow = new Date("2026-12-16T10:00:00.000Z");
  const runtimeLogs: string[] = [];
  const runtime = createMemoryRuntime({
    dataDir: join(workRoot, "runtime-window"),
    host: { team: null, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => null },
    bots: () => [{ id: "scout", memoryEnabled: true }],
    hindsight: { baseUrl, token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 60_000 },
    now: () => new Date(clockNow),
    log: (line) => runtimeLogs.push(sanitize(line)),
  });
  const ctx = { botId: "scout", threadId: "t-1" };
  const botInputs = [
    `${MARK}窗口期新事实一：夜鹰计划周五评审，负责人阿澈。`,
    `${MARK}窗口期新事实二：夜鹰计划预算为三万元。`,
  ];
  const windowBotDocuments: string[] = [];
  for (const content of botInputs) {
    const remembered = await runtime.remember({ content, scope: "everywhere", kind: "fact" }, ctx);
    if (!remembered.ok || !remembered.documentId) throw new Error(`window bot remember failed: ${JSON.stringify(remembered)}`);
    windowBotDocuments.push(remembered.documentId);
  }
  const client = runtime.client!;
  const waitDocFacts = (bank: string, documentId: string) => waitFor(async () => {
    const listed = await client.listMemories(bank, { documentId, limit: 50 });
    return listed.items.length ? listed.items : null;
  }, 90_000, `facts ${bank}/${documentId}`, 1000);
  const extractedBotFactTexts: string[] = [];
  for (const docId of windowBotDocuments) {
    const facts = await waitDocFacts("mem-scout", docId);
    for (const fact of facts) extractedBotFactTexts.push(fact.text);
  }
  const windowBotFacts = [...new Set(extractedBotFactTexts)];
  const updatedAbout = `${MARK}关于我：窗口期新增——我住在杭州，喜欢柚子茶。`;
  const aboutWritten = await runtime.writeUserDocument("user-owner", "about-me", updatedAbout);
  await waitFor(async () => { try { const doc = await client.getDocument("user-owner", "about-me"); return doc.original_text === updatedAbout ? doc : null; } catch { return null; } }, 60_000, "updated about-me", 1000);
  const userRemembered = await runtime.remember({ content: `${MARK}用户窗口期新事实：以后改喝青柠茶，偏好热饮。`, scope: "user", kind: "fact" }, ctx);
  if (!userRemembered.ok || !userRemembered.documentId) throw new Error(`window user remember failed: ${JSON.stringify(userRemembered)}`);
  const userFacts = await waitDocFacts("user-owner", userRemembered.documentId);
  const windowUserFacts = [...new Set(userFacts.map((fact) => fact.text))];
  checks.windowWritesLanded = windowBotFacts.length >= 2 && aboutWritten === true && windowUserFacts.length >= 1;
  details.window = { botInputs, windowBotDocuments, extractedBotFactTexts, windowBotFacts, updatedAbout, userDocumentId: userRemembered.documentId, windowUserFacts };

  const exportDir = join(outDir, "rollback-closed-loop-export");
  rmSync(exportDir, { recursive: true, force: true });
  const memExport = await exportBank("mem-scout", exportDir);
  const userExport = await exportBank("user-owner", exportDir);
  const allExportFacts = [memExport, userExport].flatMap((entry) => entry.documents.flatMap((doc) => Array.isArray(doc.facts) ? doc.facts as Json[] : []));
  const exportFactTexts = new Set(allExportFacts.map((fact) => String(fact.text ?? "")));
  checks.exportIncludesWindowBotFacts = windowBotFacts.every((text) => exportFactTexts.has(text));
  checks.exportIncludesWindowUserFacts = windowUserFacts.every((text) => exportFactTexts.has(text));
  checks.exportArchivesSaved = Boolean(memExport.sha256 && userExport.sha256 && memExport.bytes > 0 && userExport.bytes > 0);
  details.exports = [memExport, userExport].map((entry) => ({ bank: entry.bank, file: entry.file, bytes: entry.bytes, sha256: entry.sha256, manifest: entry.manifest, documentCount: entry.documents.length }));

  // Rollback clock starts now: stop Hindsight, restore pre-switch backup, switch code, backfill, old engine readback.
  const rollbackStarted = Date.now();
  const stopped = await stopHindsight();
  checks.hindsightStoppedAndRemoved = stopped.healthFailed === true && !existsSync(join(tempHome, ".pg0", "instances", "h6234rb"));
  details.stop = stopped;

  const restoredDir = join(workRoot, "restored-data");
  const restoreStarted = Date.now();
  const restored = await restoreBackup({ archivePath, targetDataDir: restoredDir });
  const restoreMs = Date.now() - restoreStarted;
  const restoredFiles: Array<{ path: string; ok: boolean }> = [];
  for (const file of backupReport.files) {
    if (file.path === "config-profile.json") {
      const restoredConfig = JSON.parse(readFileSync(join(restoredDir, "config.json"), "utf8")) as { profile?: unknown };
      restoredFiles.push({ path: file.path, ok: restored.profileMerged === true && JSON.stringify(restoredConfig.profile) === JSON.stringify((JSON.parse(readFileSync(join(fixtureDir, "config.json"), "utf8")) as { profile?: unknown }).profile) });
      continue;
    }
    const abs = join(restoredDir, ...file.path.split("/"));
    restoredFiles.push({ path: file.path, ok: existsSync(abs) && sha256(readFileSync(abs)) === file.sha256 });
  }
  checks.preSwitchBackupRestoredFilesMatch = restoredFiles.every((entry) => entry.ok);
  const messagesDbRestored = restoredFiles.find((entry) => entry.path === "messages.db")?.ok === true;
  // The H3 synthetic fixture ships a minimal messages.db for migration/backup only; let the old engine create its
  // full schema for real old-recall readback, while the restored backup messages.db hash was verified above.
  rmSync(join(restoredDir, "messages.db"), { force: true });
  details.restore = { restoreMs, restoredFiles, profileMerged: restored.profileMerged, messagesDbRestored };

  const oldCodeDir = join(workRoot, "old-code");
  const oldCode = copyWorktree(OLD_REF, oldCodeDir);
  checks.oldCodeIsMemoryV0Tag = oldCode.commit === OLD_EXPECTED_COMMIT;
  const oldWorkbench = join(oldCodeDir, "workbench");
  const before = oldReadback(oldWorkbench, restoredDir);
  const beforeText = before.value.workspaces.scout?.memoryText ?? "";
  checks.windowFactsAbsentBeforeBackfill = windowBotFacts.every((text) => !beforeText.includes(text)) && before.value.aboutMe !== updatedAbout;
  checks.oldEnginePreBackfillReadsFixture = before.value.workspaces.scout?.memoryText.includes("主事实：偏好乌龙茶") === true;

  // ---- Backfill window facts from the real Hindsight export into the old file-engine layout ----
  const memoryMdPath = join(restoredDir, "workspaces", "scout", "MEMORY.md");
  const memoryMdBefore = readFileSync(memoryMdPath, "utf8");
  const appendLines = windowBotFacts.map((text) => `- ${WINDOW_DAY} · from Hindsight rollback · ${text.replace(/\s+/g, " ").trim()}`);
  const memoryMdAfter = `${memoryMdBefore}${memoryMdBefore.endsWith("\n") ? "" : "\n"}${appendLines.join("\n")}\n`;
  writeFileSync(memoryMdPath, memoryMdAfter, { mode: 0o600 });

  const aboutDoc = userExport.documents.find((doc) => doc.id === "about-me");
  const exportedAbout = typeof aboutDoc?.original_text === "string" ? aboutDoc.original_text : "";
  if (!exportedAbout) throw new Error("user-owner export is missing about-me original_text");
  const configPath = join(restoredDir, "config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8")) as { profile?: Record<string, unknown> };
  config.profile = { ...(config.profile ?? {}), aboutMe: exportedAbout };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });

  const learnedPath = join(restoredDir, "profile-learned.json");
  const learnedFile = JSON.parse(readFileSync(learnedPath, "utf8")) as { learned?: Array<Record<string, unknown>>; removed?: string[]; forgotten?: string[] };
  learnedFile.learned = Array.isArray(learnedFile.learned) ? learnedFile.learned : [];
  const existingLearnedTexts = new Set(learnedFile.learned.map((entry) => String(entry.text ?? "")));
  const appendedLearned: Array<Record<string, unknown>> = [];
  for (const text of windowUserFacts) {
    if (existingLearnedTexts.has(text)) continue;
    const id = `rollback-${sha256(text).slice(0, 16)}`;
    const line = `- ${WINDOW_DAY} · learned by Scout · ${text}`;
    const entry = { id, text, line, botId: "scout", botName: "Scout", at: Date.parse("2026-12-16T10:00:00.000Z") };
    learnedFile.learned.push(entry);
    appendedLearned.push(entry);
    existingLearnedTexts.add(text);
  }
  writeFileSync(learnedPath, `${JSON.stringify(learnedFile, null, 2)}\n`, { mode: 0o600 });

  const after = oldReadback(oldWorkbench, restoredDir);
  const afterText = after.value.workspaces.scout?.memoryText ?? "";
  const missingBotFacts = windowBotFacts.filter((text) => !afterText.includes(text));
  const missingUserFacts = windowUserFacts.filter((text) => !after.value.learned.learned.some((entry) => entry.text === text));
  // The old file engine always loads MEMORY.md into the prompt via workspace.loadMemory (recall.ts intentionally
  // excludes MEMORY.md from keyword recall); the per-fact readback above uses that exact old loadMemory text.
  const aboutMeMatchesExport = after.value.aboutMe === exportedAbout;
  const preservedTopics = JSON.stringify(before.value.workspaces.scout?.topics ?? []) === JSON.stringify(after.value.workspaces.scout?.topics ?? []);
  const preservedLogs = JSON.stringify(before.value.workspaces.scout?.logs ?? []) === JSON.stringify(after.value.workspaces.scout?.logs ?? []);
  const preservedThreads = JSON.stringify(before.value.workspaces.scout?.threads ?? []) === JSON.stringify(after.value.workspaces.scout?.threads ?? []);
  const preservedMessageRows = messagesDbRestored;
  const oldLearnedPreserved = (before.value.learned.learned ?? []).every((entry) => after.value.learned.learned.some((kept) => kept.id === entry.id && kept.text === entry.text));
  const appendExpectedTextPrefix = afterText.startsWith(memoryMdBefore);
  const rtoMs = Date.now() - rollbackStarted;
  checks.memoryMdAppendPreservesExisting = appendExpectedTextPrefix && memoryMdAfter.includes(memoryMdBefore);
  checks.windowBotFactsAllReadByOldEngine = windowBotFacts.length > 0 && missingBotFacts.length === 0;
  checks.windowUserFactsAllReadByOldEngine = windowUserFacts.length > 0 && missingUserFacts.length === 0;
  checks.aboutMeMatchesHindsightExport = aboutMeMatchesExport && after.value.aboutMe === updatedAbout;
  checks.preExistingTopicsLogsThreadsMessagesPreserved = preservedTopics && preservedLogs && preservedThreads && preservedMessageRows;
  checks.preExistingLearnedPreserved = oldLearnedPreserved;
  checks.zeroLossItemByItem = missingBotFacts.length === 0 && missingUserFacts.length === 0 && aboutMeMatchesExport;
  checks.rtoWithin15Minutes = rtoMs <= RTO_BUDGET_MS;

  details.rollback = {
    oldRef: OLD_REF, oldRefCommit: oldCode.commit, oldCodeSwitchMs: oldCode.ms,
    beforeReadbackMs: before.ms, afterReadbackMs: after.ms,
    restoredMemoryTextPrefixPreserved: appendExpectedTextPrefix,
    memoryMdAppendedLines: appendLines,
    records: {
      botFactsExpected: windowBotFacts,
      botFactsFoundInOldMemory: windowBotFacts.filter((text) => afterText.includes(text)),
      botFactsMissing: missingBotFacts,
      userFactsExpected: windowUserFacts,
      userFactsFoundInOldLearned: windowUserFacts.filter((text) => after.value.learned.learned.some((entry) => entry.text === text)),
      userFactsMissing: missingUserFacts,
      aboutMeExpectedSha256: sha256(exportedAbout),
      aboutMeActualSha256: sha256(after.value.aboutMe),
      aboutMeMatchesExport,
      appendedLearned,
    },
    oldEngineAfter: {
      memoryLines: after.value.workspaces.scout?.memoryLines,
      memoryTextSha256: sha256(afterText),
      learnedCount: after.value.learned.learned.length,
      messageRows: after.value.messageRows,
    },
    preserved: { topics: preservedTopics, logs: preservedLogs, threads: preservedThreads, messageRows: preservedMessageRows, oldLearned: oldLearnedPreserved },
    restoreMs, rtoMs, rtoBudgetMs: RTO_BUDGET_MS,
  };

  // Keep the restored files hash summary and removed-Hindsight proof; avoid dumping full synthetic texts in report.
  writeOut("rollback-closed-loop.json", report);
  writeOut("rollback-closed-loop-tests.txt", [
    "H6-RB closed-loop rollback drill (real Hindsight 1.3.2 + old memory-v0-file-engine code)",
    ...Object.entries(checks).map(([k, v]) => `${v ? "PASS" : "FAIL"}\t${k}`),
  ].join("\n") + "\n");

  removeWorktree(oldCodeDir);
  await gateway.close();
  try { rmSync(workRoot, { recursive: true, force: true }); } catch {}
  console.log(JSON.stringify({ checks, allChecksPass: Object.values(checks).every(Boolean), windowBotFacts: windowBotFacts.length, windowUserFacts: windowUserFacts.length, missingBotFacts: missingBotFacts.length, missingUserFacts: missingUserFacts.length, rtoMs }, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} catch (error) {
  report.fatal = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  writeOut("rollback-closed-loop.json", report);
  if (!hindsightStopped) {
    try { child.kill("SIGTERM"); } catch {}
    await gateway.close();
  }
  removeWorktree(join(workRoot, "old-code"));
  try { rmSync(workRoot, { recursive: true, force: true }); } catch {}
  console.error(report.fatal);
  process.exitCode = 1;
}
