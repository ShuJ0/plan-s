// H9 #237 real-data rollback drills: H3 backup/restore + 2a/2b/2c rollback points on an isolated real-data copy.
// 2a: stop new version -> export Hindsight window writes -> restore H3 backup -> old memory-v0-file-engine tag readback -> backfill -> zero loss.
// 2b: code back to pre-2a snapshot + Hindsight read disabled; frozen/restored old files + export backfill -> zero loss.
// 2c: code revert to pre-2c H6 merge only, Hindsight data untouched -> old runtime reads same real data.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { importMigration } from "../../../workbench/server/memory/migration/import.ts";
import { createBackup, restoreBackup, verifyBackup } from "../../../workbench/server/memory/migration/backup.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const outDir = resolve(process.argv[2] ?? join(HERE, "raw"));
const realCopy = resolve(argValue("real-copy", "/tmp/omb-237-real-copy"));
const RTO_BUDGET_MS = 15 * 60 * 1000;
const OLD_REF = "memory-v0-file-engine";
const OLD_EXPECTED_COMMIT = "2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6";
const PRE_2C_COMMIT = "a1e222c6";
const MARK = "（H9真实回退探针）";
type Json = Record<string, unknown>;
function argValue(name: string, fallback: string): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
const secrets = new Set<string>();
const addSecret = (v: string | undefined | null) => { if (v && v.trim()) secrets.add(v.trim()); };
let pseudo: Array<[string, string]> = [];
const sanitize = (text: string) => { let out = text; for (const s of secrets) out = out.split(s).join("[redacted]"); for (const [a, b] of pseudo) out = out.split(a).join(b); return out; };
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
function writeOut(name: string, value: unknown): void {
  mkdirSync(outDir, { recursive: true });
  const sanitizeVal = (v: unknown): unknown => typeof v === "string" ? sanitize(v) : Array.isArray(v) ? v.map(sanitizeVal) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, sanitizeVal(x)])) : v;
  writeFileSync(join(outDir, name), typeof value === "string" ? sanitize(value) : `${JSON.stringify(sanitizeVal(value), null, 2)}\n`, { mode: 0o600 });
}
function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { const a = server.address(); const port = typeof a === "object" && a ? a.port : 0; server.close(() => resolvePort(port)); });
  });
}
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 800): Promise<T> {
  const started = Date.now(); let last: unknown;
  while (Date.now() - started < timeoutMs) {
    try { const v = await fn(); if (v) return v as T; } catch (e) { last = e; }
    await new Promise((d) => setTimeout(d, intervalMs));
  }
  throw new Error(`timeout waiting for ${label}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`);
}

const report: Json = { version: 1, ticket: 237, ranAt: new Date().toISOString(), data: "isolated copy of real ~/.workbench legacy memory; no production writes", checks: {} as Record<string, boolean>, details: {} as Record<string, unknown> };
const checks = report.checks as Record<string, boolean>;
const details = report.details as Record<string, unknown>;
function pass(name: string, value: boolean): void { checks[name] = value; console.log(`${value ? "PASS" : "FAIL"}\t${name}`); }

if (!existsSync(join(realCopy, "workspaces"))) throw new Error(`real copy missing: ${realCopy}`);
const workspaceIds = readdirSync(join(realCopy, "workspaces")).filter((n) => existsSync(join(realCopy, "workspaces", n, "MEMORY.md"))).sort();
workspaceIds.forEach((id, i) => { const alias = `bot-${String.fromCharCode(97 + i)}`; pseudo.push([`mem-${id}`, `mem-${alias}`]); pseudo.push([id, alias]); });
pseudo.push([realCopy, "[real-copy]"]);
const targetBotId = workspaceIds[0]!;
const targetBank = `mem-${targetBotId}`;

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes);
if (!grant) throw new Error("no DeepSeek grant found");
addSecret(grant);
for (const home of grantHomes) { try { for (const m of readFileSync(join(home, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(m[1]); } catch {} }

const workRoot = mkdtempSync(join(tmpdir(), "omb-237-rollback-"));
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(workRoot, "hf");
mkdirSync(hfHome, { recursive: true });
const siblingPython = join(dirname(bin), "python");
let pg0Bin = process.env.PG0_BIN;
if (!pg0Bin && existsSync(siblingPython)) {
  try { pg0Bin = execFileSync(siblingPython, ["-c", "from pg0 import _find_pg0; print(_find_pg0())"], { encoding: "utf8" }).trim(); } catch {}
}
if (!pg0Bin) pg0Bin = "pg0";

interface Stack { name: string; baseUrl: string; token: string; pgName: string; hHome: string; child: ReturnType<typeof spawn>; gateway: { close(): Promise<void> }; stop(): Promise<{ healthFailed: boolean; stopMs: number; removedStore: boolean }>; }
async function startStack(name: string): Promise<Stack> {
  const stackRoot = join(workRoot, `stack-${name}`);
  const hHome = join(stackRoot, "home");
  mkdirSync(hHome, { recursive: true });
  const port = await freePort(), pgPort = await freePort();
  const pgName = `h9237rb_${name}`;
  const hf = process.env.HINDSIGHT_HF_HOME ?? join(stackRoot, "hf"); mkdirSync(hf, { recursive: true });
  execFileSync(pg0Bin, ["start", "--name", pgName, "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight", "-c", "listen_addresses=127.0.0.1"], { env: { ...process.env, HOME: hHome }, encoding: "utf8", timeout: 120_000 });
  const gw = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} });
  addSecret(gw.token);
  const token = randomBytes(24).toString("base64url"); addSecret(token);
  const baseUrl = `http://127.0.0.1:${port}`;
  const hEnv: Record<string, string | undefined> = {
    ...process.env, HOME: hHome, HF_HOME: hf, HF_HUB_DISABLE_XET: "1", HUGGINGFACE_HUB_CACHE: join(hf, "hub"),
    HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(port), HINDSIGHT_API_DATABASE_URL: `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`,
    HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: gw.baseUrl, HINDSIGHT_API_LLM_API_KEY: gw.token,
    HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "180", HINDSIGHT_API_LLM_MAX_RETRIES: "1",
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "local",
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true", HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION: "false",
    HINDSIGHT_API_ENABLE_DOCUMENT_EXPORT_API: "true", HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
  };
  for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) delete hEnv[k];
  hEnv.NO_PROXY = "*";
  hEnv.HF_ENDPOINT = "https://hf-mirror.com";
  const child = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: ["ignore", "ignore", "ignore"] });
  await waitFor(async () => { if (child.exitCode !== null) throw new Error(`stack ${name} exited ${child.exitCode}`); try { const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return r.status === 200 ? true : null; } catch { return null; } }, 900_000, `stack ${name} health`, 1000);
  const stack: Stack = {
    name, baseUrl, token, pgName, hHome, child, gateway: gw,
    async stop() {
      const started = Date.now();
      if (child.exitCode === null) { child.kill("SIGTERM"); for (let i = 0; i < 15 && child.exitCode === null; i += 1) await new Promise((d) => setTimeout(d, 400)); if (child.exitCode === null) child.kill("SIGKILL"); }
      try {
        const install = join(hHome, ".pg0", "installation");
        if (existsSync(install)) { const v = readdirSync(install)[0]; if (v) { const dataDir = join(hHome, ".pg0", "instances", pgName, "data"); if (existsSync(dataDir)) execFileSync(join(install, v, "bin", "pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" }); } }
      } catch {}
      let healthFailed = false;
      try { const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) }); void r; } catch { healthFailed = true; }
      rmSync(join(hHome, ".pg0", "instances", pgName), { recursive: true, force: true });
      const removedStore = !existsSync(join(hHome, ".pg0", "instances", pgName));
      await gw.close();
      return { healthFailed, stopMs: Date.now() - started, removedStore };
    },
  };
  return stack;
}
async function rawCall(stack: Stack, method: string, path: string, body?: unknown, timeoutMs = 180_000) {
  const res = await fetch(`${stack.baseUrl}${path}`, { method, headers: { authorization: `Bearer ${stack.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let parsed: Json = {}; try { parsed = text ? JSON.parse(text) as Json : {}; } catch {}
  return { status: res.status, body: parsed, text };
}
async function pollOp(stack: Stack, bank: string, operationId: string, timeoutMs = 240_000): Promise<Json> {
  return waitFor(async () => {
    const r = await rawCall(stack, "GET", `/v1/default/banks/${encodeURIComponent(bank)}/operations/${encodeURIComponent(operationId)}`);
    if (r.status !== 200) return null;
    const s = String(r.body.status ?? "");
    return ["completed", "failed", "cancelled"].includes(s) ? r.body : null;
  }, timeoutMs, `operation ${operationId}`, 600);
}
function readExportZip(bytes: Uint8Array): Map<string, Buffer> {
  const data = Buffer.from(bytes);
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i -= 1) if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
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
async function exportBank(stack: Stack, bank: string, dir: string): Promise<{ bank: string; file: string; bytes: number; sha256: string; manifest: Json; documents: Json[]; archive: Buffer }> {
  const submitted = await rawCall(stack, "POST", `/v1/default/banks/${encodeURIComponent(bank)}/transfer/export?include_data=true&include_bank_config=true&include_history=false`, {});
  const opId = String(submitted.body.operation_id ?? "");
  if (!opId) throw new Error(`export missing operation_id for bank`);
  const op = await pollOp(stack, bank, opId);
  if (op.status !== "completed") throw new Error(`export ended ${String(op.status)}`);
  const meta = (op.result_metadata ?? {}) as Json;
  const url = typeof meta.download_url === "string" ? meta.download_url : typeof meta.archive_url === "string" ? meta.archive_url : "";
  if (!url) throw new Error("export missing download_url");
  const res = await fetch(url.startsWith("http") ? url : `${stack.baseUrl}${url}`, { headers: { authorization: `Bearer ${stack.token}` }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`export download HTTP ${res.status}`);
  const archive = Buffer.from(await res.arrayBuffer());
  mkdirSync(dir, { recursive: true });
  const file = `${bank}.zip`;
  writeFileSync(join(dir, file), archive, { mode: 0o600 });
  const entries = readExportZip(archive);
  const manifest = JSON.parse((entries.get("manifest.json") ?? Buffer.from("{}")).toString("utf8")) as Json;
  const documents = [...entries.keys()].filter((n) => n.startsWith("documents/") && n.endsWith(".json")).sort().map((n) => JSON.parse(entries.get(n)!.toString("utf8")) as Json);
  return { bank, file, bytes: archive.byteLength, sha256: sha256(archive), manifest, documents, archive };
}
function copyWorktree(ref: string, dest: string): { commit: string; ms: number } {
  const started = Date.now();
  execFileSync("git", ["-C", REPO, "worktree", "add", "--detach", dest, ref], { stdio: ["ignore", "pipe", "pipe"] });
  const commit = execFileSync("git", ["-C", dest, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const oldWb = join(dest, "workbench");
  if (!existsSync(join(oldWb, "node_modules"))) execFileSync("ln", ["-s", realpathSync(join(WORKBENCH, "node_modules")), join(oldWb, "node_modules")]);
  return { commit, ms: Date.now() - started };
}
function removeWorktree(dest: string): void { try { execFileSync("git", ["-C", REPO, "worktree", "remove", "--force", dest], { stdio: "ignore" }); } catch { rmSync(dest, { recursive: true, force: true }); } }
interface OldReadback { workspaces: Record<string, { memoryText: string; memoryLines: number; memoryBytes?: number; topics: Array<{ name: string; text: string }>; logs: Array<{ name: string; text: string }>; threads: Array<{ name: string; text: string; exists: boolean; hash: string }>; indexFileText: string | null }>; aboutMe: string; learned: { learned: Array<{ id: string; text: string }>; removed: string[] }; messageRows: number | null }
function oldReadback(oldWorkbench: string, dataDir: string): { value: OldReadback; ms: number } {
  const started = Date.now();
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "VITEST" && k !== "NODE_ENV") env[k] = v;
  env.OMB_DATA_DIR = dataDir;
  const stdout = execFileSync(process.execPath, ["--experimental-strip-types", join(HERE, "legacy-readback.ts"), "--old-workbench", oldWorkbench, "--data-dir", dataDir], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
  return { value: JSON.parse(stdout) as OldReadback, ms: Date.now() - started };
}

const liveWorktrees: string[] = [];
const liveStacks: Stack[] = [];
let restoredDirForCleanup = "";
try {
  // ---------- Pre-switch H3 backup on real copy ----------
  const drillData = join(workRoot, "drill-2a-data");
  cpSync(realCopy, drillData, { recursive: true });
  const backupOut = join(workRoot, "backup");
  const backupReport = await createBackup({ dataDir: drillData, outDir: backupOut, label: "h9-rollback-real-pre-switch", createdAt: "2026-12-16T13:40:00.000Z" });
  const archivePath = join(backupOut, backupReport.archiveFile);
  const backupVerify = await verifyBackup({ archivePath });
  const backupSha = sha256(readFileSync(archivePath));
  pass("h3_backup_verified", backupVerify.verification.ok === true && backupReport.archiveSha256 === backupSha);
  details.backup = { archiveBytes: backupReport.archiveBytes, sha256: backupSha, files: backupReport.files.length, counts: backupReport.counts, timings: backupReport.timings };

  // ---------- 2a drill: real migration -> window writes -> export -> stop/remove store -> restore backup -> old code readback -> backfill ----------
  const stack2a = await startStack("2a"); liveStacks.push(stack2a);
  const migrated = await importMigration({ client: createHindsightClient({ baseUrl: stack2a.baseUrl, token: stack2a.token, timeoutMs: 90_000 }), dataDir: drillData, outDir: join(workRoot, "import-2a"), label: "h9-dry", generatedAt: "2026-12-16T13:40:00.000Z", timeoutMs: 240_000, intervalMs: 250, verifyIdempotency: true });
  pass("real_data_imported_for_2a", migrated.report.allOk === true);
  details.import2a = { allOk: migrated.report.allOk, summary: migrated.report.manifestSummary, timings: migrated.report.timings };
  const client = createHindsightClient({ baseUrl: stack2a.baseUrl, token: stack2a.token, timeoutMs: 90_000 });
  const clockNow = new Date("2026-12-16T10:00:00.000Z");
  const runtimeLogs: string[] = [];
  const runtime = createMemoryRuntime({
    dataDir: join(workRoot, "runtime-window"), host: { team: null, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: targetBotId, memoryEnabled: true }],
    hindsight: { baseUrl: stack2a.baseUrl, token: stack2a.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 },
    now: () => new Date(clockNow), log: (line) => runtimeLogs.push(line),
  });
  const ctx = { botId: targetBotId, threadId: "t-rb" };
  const botInputs = [
    `${MARK}窗口期新事实一：夜鹰H9计划周五评审，负责人阿澈。`,
    `${MARK}窗口期新事实二：夜鹰H9计划预算为三万元。`,
  ];
  const windowBotDocuments: string[] = [];
  for (const content of botInputs) {
    const r = await runtime.remember({ content, scope: "everywhere", kind: "fact" }, ctx);
    if (!r.ok || !r.documentId) throw new Error(`window bot remember failed`);
    windowBotDocuments.push(r.documentId);
  }
  const waitDocFacts = (bank: string, documentId: string) => waitFor(async () => { const listed = await client.listMemories(bank, { documentId, limit: 100 }); return listed.items.length ? listed.items : null; }, 120_000, `facts in bank/${documentId}`, 800);
  const extracted: string[] = [];
  for (const docId of windowBotDocuments) for (const f of await waitDocFacts(targetBank, docId)) extracted.push(f.text);
  const windowBotFacts = [...new Set(extracted)];
  const updatedAbout = `${MARK}关于我：窗口期新增——我住在杭州，喜欢H9柚子茶。`;
  const aboutWritten = await runtime.writeUserDocument("user-owner", "about-me", updatedAbout);
  await waitFor(async () => { try { const doc = await client.getDocument("user-owner", "about-me"); return doc.original_text === updatedAbout ? doc : null; } catch { return null; } }, 60_000, "updated about-me", 1000);
  const userRemembered = await runtime.remember({ content: `${MARK}用户窗口期新事实：以后改喝H9青柠茶，偏好热饮。`, scope: "user", kind: "fact" }, ctx);
  if (!userRemembered.ok || !userRemembered.documentId) throw new Error("window user remember failed");
  const windowUserFacts = [...new Set((await waitDocFacts("user-owner", userRemembered.documentId)).map((f) => f.text))];
  pass("window_writes_landed", windowBotFacts.length >= 2 && aboutWritten === true && windowUserFacts.length >= 1);
  details.window = { botInputs, windowBotDocuments, extractedBotFactTexts: windowBotFacts, updatedAbout, userDocumentId: userRemembered.documentId, windowUserFacts };

  const exportDir = join(workRoot, "exports");
  const memExport = await exportBank(stack2a, targetBank, exportDir);
  const userExport = await exportBank(stack2a, "user-owner", exportDir);
  const exportFactTexts = new Set([memExport, userExport].flatMap((e) => e.documents.flatMap((d) => Array.isArray(d.facts) ? (d.facts as Json[]).map((f) => String(f.text ?? "")) : [])));
  const exportIncludesBot = windowBotFacts.every((t) => exportFactTexts.has(t));
  const exportIncludesUser = windowUserFacts.every((t) => exportFactTexts.has(t));
  pass("export_includes_window_facts", exportIncludesBot && exportIncludesUser && memExport.bytes > 0 && userExport.bytes > 0);
  details.exports = [memExport, userExport].map((e) => ({ bank: e.bank, bytes: e.bytes, sha256: e.sha256, documentCount: e.documents.length, manifestCounts: e.manifest.document_count }));

  // Rollback clock starts now: stop Hindsight + remove store, restore backup, switch old code tag, backfill, old-engine readback.
  const rollbackStarted = Date.now();
  const stopped = await stack2a.stop();
  pass("hindsight_stopped_and_store_removed", stopped.healthFailed === true && stopped.removedStore === true);
  details.stop2a = stopped;

  const restoredDir = join(workRoot, "restored-2a-data"); restoredDirForCleanup = restoredDir;
  const restoreStarted = Date.now();
  const restored = await restoreBackup({ archivePath, targetDataDir: restoredDir });
  const restoreMs = Date.now() - restoreStarted;
  const restoredFiles: Array<{ path: string; ok: boolean }> = [];
  for (const file of backupReport.files) {
    if (file.path === "config-profile.json") {
      const restoredConfig = JSON.parse(readFileSync(join(restoredDir, "config.json"), "utf8")) as { profile?: unknown };
      const sourceConfig = JSON.parse(readFileSync(join(drillData, "config.json"), "utf8")) as { profile?: unknown };
      restoredFiles.push({ path: file.path, ok: restored.profileMerged === true && JSON.stringify(restoredConfig.profile) === JSON.stringify(sourceConfig.profile) });
      continue;
    }
    const abs = join(restoredDir, ...file.path.split("/"));
    restoredFiles.push({ path: file.path, ok: existsSync(abs) && sha256(readFileSync(abs)) === file.sha256 });
  }
  const allRestoredFilesMatch = restoredFiles.length === backupReport.files.length && restoredFiles.every((x) => x.ok);
  pass("h3_restore_all_files_hash_match", allRestoredFilesMatch);
  details.restore2a = { restoreMs, filesChecked: restoredFiles.length, allRestoredFilesMatch, profileMerged: restored.profileMerged };

  const oldCodeDir = join(workRoot, "old-code-2a"); const oldCode = copyWorktree(OLD_REF, oldCodeDir); liveWorktrees.push(oldCodeDir);
  const oldWorkbench = join(oldCodeDir, "workbench");
  pass("old_code_is_memory_v0_tag", oldCode.commit === OLD_EXPECTED_COMMIT);
  const before = oldReadback(oldWorkbench, restoredDir);
  const realPresenceBefore = {
    workspaces: Object.keys(before.value.workspaces).length,
    memoryLinesTotal: Object.values(before.value.workspaces).reduce((s, w) => s + w.memoryLines, 0),
    topicsTotal: Object.values(before.value.workspaces).reduce((s, w) => s + w.topics.length, 0),
    logsTotal: Object.values(before.value.workspaces).reduce((s, w) => s + w.logs.length, 0),
    threadsTotal: Object.values(before.value.workspaces).reduce((s, w) => s + w.threads.length, 0),
    learnedCount: before.value.learned.learned.length,
    aboutMeSha256: sha256(before.value.aboutMe),
  };
  const beforeText = before.value.workspaces[targetBotId]?.memoryText ?? "";
  const realRestoredReadable = realPresenceBefore.workspaces === 3 && realPresenceBefore.topicsTotal >= 21 && realPresenceBefore.logsTotal >= 12 && realPresenceBefore.threadsTotal >= 1 && realPresenceBefore.learnedCount >= 6 && beforeText.length > 0;
  const windowAbsentBefore = windowBotFacts.every((t) => !beforeText.includes(t)) && before.value.aboutMe !== updatedAbout;
  pass("old_engine_reads_restored_real_data", realRestoredReadable);
  pass("window_facts_absent_before_backfill", windowAbsentBefore);
  details.realPresence = { before: realPresenceBefore };

  const memoryMdPath = join(restoredDir, "workspaces", targetBotId, "MEMORY.md");
  const memoryMdBefore = readFileSync(memoryMdPath, "utf8");
  const appendLines = windowBotFacts.map((t) => `- 2026-12-16 · from Hindsight rollback · ${t.replace(/\s+/g, " ").trim()}`);
  writeFileSync(memoryMdPath, `${memoryMdBefore}${memoryMdBefore.endsWith("\n") ? "" : "\n"}${appendLines.join("\n")}\n`, { mode: 0o600 });
  const aboutDoc = userExport.documents.find((d) => d.id === "about-me");
  const exportedAbout = typeof aboutDoc?.original_text === "string" ? aboutDoc.original_text : "";
  if (!exportedAbout) throw new Error("user-owner export missing about-me original_text");
  const configPath = join(restoredDir, "config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8")) as { profile?: Record<string, unknown> };
  config.profile = { ...(config.profile ?? {}), aboutMe: exportedAbout };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  const learnedPath = join(restoredDir, "profile-learned.json");
  const learnedFile = JSON.parse(readFileSync(learnedPath, "utf8")) as { learned?: Array<Record<string, unknown>>; removed?: string[]; forgotten?: string[] };
  learnedFile.learned = Array.isArray(learnedFile.learned) ? learnedFile.learned : [];
  const existingLearned = new Set(learnedFile.learned.map((e) => String(e.text ?? "")));
  const appendedLearned: Array<Record<string, unknown>> = [];
  for (const text of windowUserFacts) {
    if (existingLearned.has(text)) continue;
    const entry = { id: `rollback-${sha256(text).slice(0, 16)}`, text, line: `- 2026-12-16 · learned by rollback · ${text}`, botId: targetBotId, botName: "bot", at: Date.parse("2026-12-16T10:00:00.000Z") };
    learnedFile.learned.push(entry); appendedLearned.push(entry); existingLearned.add(text);
  }
  writeFileSync(learnedPath, `${JSON.stringify(learnedFile, null, 2)}\n`, { mode: 0o600 });

  const after = oldReadback(oldWorkbench, restoredDir);
  const afterText = after.value.workspaces[targetBotId]?.memoryText ?? "";
  const missingBot = windowBotFacts.filter((t) => !afterText.includes(t));
  const missingUser = windowUserFacts.filter((t) => !after.value.learned.learned.some((e) => e.text === t));
  const aboutMatches = after.value.aboutMe === exportedAbout;
  const preservedTopics = JSON.stringify(before.value.workspaces[targetBotId]?.topics ?? []) === JSON.stringify(after.value.workspaces[targetBotId]?.topics ?? []);
  const preservedLogs = JSON.stringify(before.value.workspaces[targetBotId]?.logs ?? []) === JSON.stringify(after.value.workspaces[targetBotId]?.logs ?? []);
  const preservedThreads = JSON.stringify(before.value.workspaces[targetBotId]?.threads ?? []) === JSON.stringify(after.value.workspaces[targetBotId]?.threads ?? []);
  const preservedLearned = before.value.learned.learned.every((e) => after.value.learned.learned.some((k) => k.id === e.id && k.text === e.text));
  const otherBotsPreserved = workspaceIds.filter((id) => id !== targetBotId).every((id) => JSON.stringify(before.value.workspaces[id]?.topics ?? []) === JSON.stringify(after.value.workspaces[id]?.topics ?? []) && sha256(before.value.workspaces[id]?.memoryText ?? "") === sha256(after.value.workspaces[id]?.memoryText ?? ""));
  const zeroLoss2a = missingBot.length === 0 && missingUser.length === 0 && aboutMatches;
  const rto2a = Date.now() - rollbackStarted;
  pass("2a_old_engine_reads_backfilled_window_facts", windowBotFacts.length > 0 && missingBot.length === 0 && windowUserFacts.length > 0 && missingUser.length === 0 && aboutMatches);
  pass("2a_existing_real_data_preserved", preservedTopics && preservedLogs && preservedThreads && preservedLearned && otherBotsPreserved);
  pass("2a_zero_loss_and_rto_under_15min", zeroLoss2a && rto2a <= RTO_BUDGET_MS);
  details.rollback2a = {
    rollbackPoint: `${OLD_REF}@${oldCode.commit}`, codeSwitchMs: oldCode.ms,
    beforeReadbackMs: before.ms, afterReadbackMs: after.ms, restoreMs, rtoMs: rto2a, rtoBudgetMs: RTO_BUDGET_MS,
    records: { botFactsExpected: windowBotFacts.length, botFactsMissing: missingBot.length, userFactsExpected: windowUserFacts.length, userFactsMissing: missingUser.length, aboutMeMatchesExport: aboutMatches, exportedAboutSha256: sha256(exportedAbout), actualAboutSha256: sha256(after.value.aboutMe), appendedLearnedCount: appendedLearned.length },
    preserved: { topics: preservedTopics, logs: preservedLogs, threads: preservedThreads, learned: preservedLearned, otherBots: otherBotsPreserved },
    zeroLoss: zeroLoss2a,
  };

  // ---------- 2b drill: code back to pre-2a snapshot + Hindsight read disabled; old files frozen/restored + export backfill ----------
  const start2b = Date.now();
  const drill2b = join(workRoot, "drill-2b-data");
  cpSync(realCopy, drill2b, { recursive: true });
  const oldCode2bDir = join(workRoot, "old-code-2b"); const oldCode2b = copyWorktree(OLD_REF, oldCode2bDir); liveWorktrees.push(oldCode2bDir);
  const oldWb2b = join(oldCode2bDir, "workbench");
  const oldIndex2b = readFileSync(join(oldWb2b, "server/index.ts"), "utf8");
  const hindsightDisabledInOld = !/createMemoryRuntime|OMB_HINDSIGHT_URL|memory\/runtime/.test(oldIndex2b);
  const before2b = oldReadback(oldWb2b, drill2b);
  const before2bPresent = Object.keys(before2b.value.workspaces).length === 3 && (before2b.value.workspaces[targetBotId]?.memoryText.length ?? 0) > 0 && before2b.value.learned.learned.length >= 6;
  const windowAbsent2b = windowBotFacts.every((t) => !(before2b.value.workspaces[targetBotId]?.memoryText ?? "").includes(t));
  const md2b = join(drill2b, "workspaces", targetBotId, "MEMORY.md");
  const md2bBefore = readFileSync(md2b, "utf8");
  writeFileSync(md2b, `${md2bBefore}${md2bBefore.endsWith("\n") ? "" : "\n"}${windowBotFacts.map((t) => `- 2026-12-16 · from Hindsight rollback · ${t.replace(/\s+/g, " ").trim()}`).join("\n")}\n`, { mode: 0o600 });
  const cfg2bPath = join(drill2b, "config.json");
  const cfg2b = JSON.parse(readFileSync(cfg2bPath, "utf8")) as { profile?: Record<string, unknown> };
  cfg2b.profile = { ...(cfg2b.profile ?? {}), aboutMe: exportedAbout };
  writeFileSync(cfg2bPath, `${JSON.stringify(cfg2b, null, 2)}\n`, { mode: 0o600 });
  const learned2bPath = join(drill2b, "profile-learned.json");
  const learned2b = JSON.parse(readFileSync(learned2bPath, "utf8")) as { learned?: Array<Record<string, unknown>> };
  learned2b.learned = Array.isArray(learned2b.learned) ? learned2b.learned : [];
  const existing2b = new Set(learned2b.learned.map((e) => String(e.text ?? "")));
  for (const text of windowUserFacts) {
    if (existing2b.has(text)) continue;
    learned2b.learned.push({ id: `rollback-${sha256(text).slice(0, 16)}`, text, line: `- 2026-12-16 · learned by rollback · ${text}`, botId: targetBotId, botName: "bot", at: Date.parse("2026-12-16T10:00:00.000Z") });
    existing2b.add(text);
  }
  writeFileSync(learned2bPath, `${JSON.stringify(learned2b, null, 2)}\n`, { mode: 0o600 });
  const after2b = oldReadback(oldWb2b, drill2b);
  const missingBot2b = windowBotFacts.filter((t) => !(after2b.value.workspaces[targetBotId]?.memoryText ?? "").includes(t));
  const missingUser2b = windowUserFacts.filter((t) => !after2b.value.learned.learned.some((e) => e.text === t));
  const aboutMatches2b = after2b.value.aboutMe === exportedAbout;
  const zeroLoss2b = missingBot2b.length === 0 && missingUser2b.length === 0 && aboutMatches2b;
  const rto2b = Date.now() - start2b;
  pass("2b_code_pre2a_and_hindsight_read_disabled", oldCode2b.commit === OLD_EXPECTED_COMMIT && hindsightDisabledInOld);
  pass("2b_old_files_readable_zero_loss_after_export_backfill", before2bPresent && windowAbsent2b && zeroLoss2b && rto2b <= RTO_BUDGET_MS);
  details.rollback2b = {
    rollbackPoint: `${OLD_REF}@${oldCode2b.commit}`, codeSwitchMs: oldCode2b.ms, hindsightReadDisabledInOldCode: hindsightDisabledInOld,
    oldFilesFrozenBeforeBackfill: windowAbsent2b, realDataPresentBeforeBackfill: before2bPresent,
    records: { botFactsMissing: missingBot2b.length, userFactsMissing: missingUser2b.length, aboutMeMatchesExport: aboutMatches2b, zeroLoss: zeroLoss2b },
    rtoMs: rto2b, rtoBudgetMs: RTO_BUDGET_MS,
    note: "2b rollback requires old files frozen or restored; window writes exist only in Hindsight and need export backfill for zero loss",
  };

  // ---------- 2c drill: code revert only; Hindsight data stays and is read by pre-2c runtime ----------
  const t2c = Date.now();
  const stack2c = await startStack("2c"); liveStacks.push(stack2c);
  const migrated2c = await importMigration({ client: createHindsightClient({ baseUrl: stack2c.baseUrl, token: stack2c.token, timeoutMs: 90_000 }), dataDir: drillData, outDir: join(workRoot, "import-2c"), label: "h9-2c", generatedAt: "2026-12-16T13:40:00.000Z", timeoutMs: 240_000, intervalMs: 250, verifyIdempotency: false });
  const client2c = createHindsightClient({ baseUrl: stack2c.baseUrl, token: stack2c.token, timeoutMs: 90_000 });
  const rawCount2cBefore = (await client2c.listMemories(targetBank, { limit: 2000 })).items.filter((x) => (x.fact_type ?? x.type) !== "observation").length;
  const docsCount2cBefore = (await client2c.listDocuments(targetBank, { limit: 1000 })).items.length;
  const oldCode2cDir = join(workRoot, "old-code-2c"); const oldCode2c = copyWorktree(PRE_2C_COMMIT, oldCode2cDir); liveWorktrees.push(oldCode2cDir);
  const oldWb2c = join(oldCode2cDir, "workbench");
  const oldRuntimeModule = await import(pathToFileURL(join(oldWb2c, "server/memory/runtime.ts")).href) as { createMemoryRuntime: typeof createMemoryRuntime };
  const oldRuntime = oldRuntimeModule.createMemoryRuntime({
    dataDir: join(workRoot, "runtime-2c"),
    host: { team: null, layer: (botId: string) => botId, memoryIds: (botId: string) => [botId], ownerOf: () => null, hasAboutMe: () => false },
    bots: () => [{ id: targetBotId, memoryEnabled: true }],
    hindsight: { baseUrl: stack2c.baseUrl, token: stack2c.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 },
    now: () => new Date(clockNow), log: () => {},
  });
  const realFactFor2c = migrated2c.migration.archives.get(targetBank)!.documents.flatMap((d) => d.facts).find((f) => f.text.trim().length >= 6)!;
  const recall2c = await oldRuntime.recall({ query: realFactFor2c.text.trim().slice(0, 30) }, { botId: targetBotId, threadId: "t-2c" });
  const prompt2c = await oldRuntime.memoryPrompt({ botId: targetBotId, threadId: "t-2c" });
  const recallMatches = recall2c.results.some((r) => sha256(r.text) === sha256(realFactFor2c.text) || r.text.includes(realFactFor2c.text.trim().slice(0, 30)));
  const rawCount2cAfter = (await client2c.listMemories(targetBank, { limit: 2000 })).items.filter((x) => (x.fact_type ?? x.type) !== "observation").length;
  const docsCount2cAfter = (await client2c.listDocuments(targetBank, { limit: 1000 })).items.length;
  const rto2c = Date.now() - t2c;
  const import2cOk = migrated2c.report.banks.every((bank) => bank.first.status === "completed" && bank.first.countsMatch && bank.verification.ok);
  pass("2c_code_revert_reads_same_hindsight_data", oldCode2c.commit.startsWith(PRE_2C_COMMIT) && import2cOk && recallMatches && rawCount2cAfter === rawCount2cBefore && docsCount2cAfter === docsCount2cBefore);
  pass("2c_no_data_rollback_and_rto_under_15min", rawCount2cBefore === 172 && docsCount2cBefore === 10 && rto2c <= RTO_BUDGET_MS);
  details.rollback2c = {
    rollbackPoint: `pre-2c commit ${oldCode2c.commit}`, codeSwitchMs: oldCode2c.ms,
    importVerificationOk: import2cOk, dataRollback: "none (Hindsight data kept)", rawFactsBefore: rawCount2cBefore, rawFactsAfter: rawCount2cAfter, documentsBefore: docsCount2cBefore, documentsAfter: docsCount2cAfter,
    recallMatchedRealFact: recallMatches, memoryPromptChars: prompt2c.length, rtoMs: rto2c, rtoBudgetMs: RTO_BUDGET_MS,
  };

  report.allChecksPass = Object.values(checks).every(Boolean);
  writeOut("real-rollback-drills.json", report);
  writeOut("real-rollback-tests.txt", Object.entries(checks).map(([k, v]) => `${v ? "PASS" : "FAIL"}\t${k}`).join("\n") + "\n");
  console.log(JSON.stringify({ allChecksPass: report.allChecksPass, checks, rto: { "2a": rto2a, "2b": rto2b, "2c": rto2c } }, null, 2));
} catch (error) {
  report.fatal = sanitize(error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  writeOut("real-rollback-drills.json", report);
  console.error(report.fatal);
  process.exitCode = 1;
} finally {
  for (const wt of liveWorktrees) removeWorktree(wt);
  for (const stack of liveStacks) { try { await stack.stop(); } catch {} }
  try { rmSync(workRoot, { recursive: true, force: true }); } catch {}
}
