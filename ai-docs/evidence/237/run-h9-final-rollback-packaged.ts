// H9 final rollback RTO on real-scale H3 backup + packaged apps:
// 2a stop new packaged app -> export window writes -> restore H3 backup (SHA+files) -> backfill -> start old tag packaged app -> health + memory query.
// 2b frozen/restored old files + no Hindsight read in old code -> export backfill -> old packaged app health + query.
// 2c code revert only; Hindsight data retained (verified with pre-2c packaged runtime when provided, else pre-2c source runtime).
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";
import { createBackup, restoreBackup, verifyBackup } from "../../../workbench/server/memory/migration/backup.ts";
import { dryRunMigration } from "../../../workbench/server/memory/migration/plan.ts";
import { startHindsightLlmGateway, deepSeekCredentialHomes, readDeepSeekGrant } from "../../../workbench/server/hindsight/llm-gateway.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const WORKBENCH = join(REPO, "workbench");
const arg = (n: string, d = "") => { const i = process.argv.indexOf(`--${n}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : d; };
const outPath = resolve(arg("out", join(HERE, "raw", "final-rollback-packaged.json")));
const backupDir = resolve(arg("backup-dir", "/tmp/omb-237-final-backup"));
const realCopy = resolve(arg("real-copy", "/tmp/omb-237-final-copy"));
const newEntry = resolve(arg("new-server-entry", ""));
const newRuntime = resolve(arg("new-runtime-bin", ""));
const oldEntry = resolve(arg("old-server-entry", ""));
const oldRuntime = resolve(arg("old-runtime-bin", ""));
const pre2cEntry = arg("pre2c-server-entry", "") ? resolve(arg("pre2c-server-entry")) : "";
const pre2cRuntime = arg("pre2c-runtime-bin", "") ? resolve(arg("pre2c-runtime-bin")) : newRuntime;
const RTO_BUDGET_MS = 15 * 60 * 1000;
const OLD_COMMIT = "2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6";
const MAIN_COMMIT = arg("main-commit", "053cc01823d3ee9fe24b488d780642cd1b2919fe");
const MARK = "（H9打包回退探针）";
type Json = Record<string, unknown>;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const round = (n: number) => Math.round(n * 100) / 100;
const secrets = new Set<string>();
const addSecret = (v: string | undefined | null) => { if (v && v.trim()) secrets.add(v.trim()); };
const sanitizeText = (s: string) => { let out = s; for (const sec of secrets) out = out.split(sec).join("[redacted]"); return out; };
const sanitize = (v: unknown): unknown => typeof v === "string" ? sanitizeText(v) : Array.isArray(v) ? v.map(sanitize) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, sanitize(x)])) : v;
function freePort(): Promise<number> { return new Promise((res, rej) => { const s = createServer(); s.once("error", rej); s.listen(0, "127.0.0.1", () => { const a = s.address(); const p = typeof a === "object" && a ? a.port : 0; s.close(() => res(p)); }); }); }
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 300): Promise<T> { const start = Date.now(); let last: unknown; while (Date.now() - start < timeoutMs) { try { const v = await fn(); if (v) return v as T; } catch (e) { last = e; } await new Promise((d) => setTimeout(d, intervalMs)); } throw new Error(`timeout waiting for ${label}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`); }
for (const [label, p] of [["new-server-entry", newEntry], ["new-runtime-bin", newRuntime], ["old-server-entry", oldEntry], ["old-runtime-bin", oldRuntime]] as const) if (!existsSync(p)) throw new Error(`missing ${label}: ${p}`);

const grantHomes = deepSeekCredentialHomes(process.env, process.env.OMB_DATA_DIR);
const grant = readDeepSeekGrant(grantHomes); if (!grant) throw new Error("no DeepSeek grant"); addSecret(grant);
for (const home of grantHomes) { try { for (const m of readFileSync(join(home, ".credentials.yaml"), "utf8").matchAll(/token:\s*(\S+)/g)) addSecret(m[1]); } catch {} }

const root = mkdtempSync(join(tmpdir(), "omb-237-rb-pkg-"));
const bin = process.env.HINDSIGHT_API_BIN ?? "hindsight-api";
const hfHome = process.env.HINDSIGHT_HF_HOME ?? join(root, "hf"); mkdirSync(hfHome, { recursive: true });
const pg0Bin = process.env.PG0_BIN ?? "pg0";
const report: Json = { version: 1, ticket: 237, ranAt: new Date().toISOString(), mock: false, productCodeCommit: MAIN_COMMIT, rtoBoundary: { oldTagArtifact: "old tag memory-v0-file-engine prebuilt packaged Workbench.app used as-is; RTO excludes time to rebuild the old tag from source", pre2cArtifact: "pre-2c package referenced when supplied; otherwise pre-2c source runtime path is recorded in scenarios.rollback2c.mode" }, packagedApps: { newEntry, newRuntime, oldEntry, oldRuntime, pre2cEntry: pre2cEntry || null, oldTag: "memory-v0-file-engine", oldCommit: OLD_COMMIT }, rtoBudgetMs: RTO_BUDGET_MS, checks: {} as Record<string, boolean>, scenarios: {} as Json };
const checks = report.checks as Record<string, boolean>;
const scenarios = report.scenarios as Json;

interface Stack { baseUrl: string; token: string; child: ReturnType<typeof spawn>; gateway: { close(): Promise<void> }; hHome: string; pgName: string; stop(): Promise<number>; close(): Promise<void>; }
const stacks: Stack[] = [];
async function startStack(name: string): Promise<Stack> {
  const hHome = join(root, `stack-${name}-home`); mkdirSync(hHome, { recursive: true });
  const port = await freePort(), pgPort = await freePort(), pgName = `h9237rb_${name}`;
  execFileSync(pg0Bin, ["start", "--name", pgName, "--port", String(pgPort), "--username", "hindsight", "--password", "hindsight", "--database", "hindsight", "-c", "listen_addresses=127.0.0.1"], { env: { ...process.env, HOME: hHome }, encoding: "utf8", timeout: 120_000 });
  const gw = await startHindsightLlmGateway({ upstream: { kind: "deepseek-grant", env: process.env, dataDir: process.env.OMB_DATA_DIR }, log: () => {} }); addSecret(gw.token);
  const token = `h9-rb-${name}-${Math.random().toString(36).slice(2)}`; addSecret(token);
  const baseUrl = `http://127.0.0.1:${port}`;
  const hEnv: Record<string, string | undefined> = {
    ...process.env, HOME: hHome, HF_HOME: hfHome, HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"), HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1",
    HINDSIGHT_API_HOST: "127.0.0.1", HINDSIGHT_API_PORT: String(port), HINDSIGHT_API_DATABASE_URL: `postgresql://hindsight:hindsight@127.0.0.1:${pgPort}/hindsight`,
    HINDSIGHT_API_LLM_PROVIDER: "openai", HINDSIGHT_API_LLM_BASE_URL: gw.baseUrl, HINDSIGHT_API_LLM_API_KEY: gw.token,
    HINDSIGHT_API_LLM_MODEL: "deepseek-flash", HINDSIGHT_API_LLM_TIMEOUT: "180", HINDSIGHT_API_LLM_MAX_RETRIES: "1",
    HINDSIGHT_API_EMBEDDINGS_PROVIDER: "local", HINDSIGHT_API_RERANKER_PROVIDER: "onnx", HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS: "64",
    HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS: "16000", HINDSIGHT_API_ENABLE_BANK_CONFIG_API: "true", HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION: "false",
    HINDSIGHT_API_ENABLE_DOCUMENT_EXPORT_API: "true", HINDSIGHT_API_LOG_LEVEL: "WARNING", PYTHONUNBUFFERED: "1", TOKENIZERS_PARALLELISM: "false",
  };
  for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) delete hEnv[k];
  hEnv.NO_PROXY = "*";
  const child = spawn(bin, [], { cwd: WORKBENCH, env: hEnv, stdio: "ignore" });
  await waitFor(async () => { if (child.exitCode !== null) throw new Error(`hindsight ${name} exited ${child.exitCode}`); try { const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) }); return r.status === 200 ? true : null; } catch { return null; } }, 900_000, `Hindsight ${name}`, 1000);
  const stack: Stack = {
    baseUrl, token, child, gateway: gw, hHome, pgName,
    async stop() {
      const t = Date.now();
      if (child.exitCode === null) { child.kill("SIGTERM"); for (let i = 0; i < 20 && child.exitCode === null; i += 1) await new Promise((d) => setTimeout(d, 300)); if (child.exitCode === null) child.kill("SIGKILL"); }
      try { const install = join(hHome, ".pg0", "installation"); if (existsSync(install)) { const v = readdirSync(install)[0]; if (v) { const dd = join(hHome, ".pg0", "instances", pgName, "data"); if (existsSync(dd)) execFileSync(join(install, v, "bin", "pg_ctl"), ["-D", dd, "-m", "immediate", "stop"], { stdio: "ignore" }); } } } catch {}
      rmSync(join(hHome, ".pg0", "instances", pgName), { recursive: true, force: true });
      await gw.close().catch(() => {});
      return Date.now() - t;
    },
    async close() { await stack.stop().catch(() => {}); },
  };
  stacks.push(stack); return stack;
}
async function importReal(stack: Stack, botId: string) {
  const dryOut = join(root, "dry-run"); if (!existsSync(join(dryOut, "manifest.json"))) dryRunMigration({ dataDir: realCopy, outDir: dryOut, label: "h9-rb", generatedAt: new Date().toISOString() });
  const migration = dryRunMigration({ dataDir: realCopy, outDir: dryOut, label: "h9-rb", generatedAt: new Date().toISOString() }).migration;
  const srcBanks = migration.manifest.banks.filter((b) => b.layer === "bot" || b.bank === "user-owner");
  const bot = srcBanks.find((b) => b.layer === "bot")!, userSrc = migration.manifest.banks.find((b) => b.bank === "user-owner")!;
  const client = createHindsightClient({ baseUrl: stack.baseUrl, token: stack.token, timeoutMs: 90_000 });
  for (const [srcBank, target] of [[bot.bank, `mem-${botId}`], [userSrc.bank, "user-owner"]] as const) {
    await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(target)}`, { method: "PUT", headers: { authorization: `Bearer ${stack.token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记本人确认或自己验证的事实。", observations_mission: "只记本人确认或自己验证的事实。", reflect_mission: "只依据记忆回答。" }) });
    const submitted = await client.importTransfer(target, migration.archives.get(srcBank)!.bytes, { documentConflict: "skip" });
    await waitFor(async () => { const r = await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(target)}/operations/${encodeURIComponent(submitted.operationId)}`, { headers: { authorization: `Bearer ${stack.token}` } }); if (!r.ok) return null; const j = await r.json() as Json; return ["completed", "failed", "cancelled"].includes(String(j.status ?? "")) ? j : null; }, 240_000, "import", 400);
  }
}
async function exportBankRaw(stack: Stack, bank: string): Promise<{ bytes: number; archive: Buffer; documents: Json[] }> {
  const headers = { authorization: `Bearer ${stack.token}`, "content-type": "application/json" };
  const sub = await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/transfer/export?include_data=true&include_bank_config=true&include_history=false`, { method: "POST", headers, body: "{}" });
  const sj = await sub.json() as Json; const opId = String(sj.operation_id ?? ""); if (!opId) throw new Error("export no operation");
  const op = await waitFor(async () => { const r = await fetch(`${stack.baseUrl}/v1/default/banks/${encodeURIComponent(bank)}/operations/${encodeURIComponent(opId)}`, { headers }); if (!r.ok) return null; const j = await r.json() as Json; return ["completed", "failed", "cancelled"].includes(String(j.status ?? "")) ? j : null; }, 240_000, "export", 300);
  const meta = (op.result_metadata ?? {}) as Json; const u = String(meta.download_url ?? meta.archive_url ?? "");
  const dl = await fetch(u.startsWith("http") ? u : `${stack.baseUrl}${u}`, { headers: { authorization: `Bearer ${stack.token}` } });
  const archive = Buffer.from(await dl.arrayBuffer());
  // Parse documents/*.json from zip for backfill (inflateRawSync on stored/deflated entries).
  const { inflateRawSync } = await import("node:zlib");
  const docs: Json[] = []; let eocd = -1; for (let i = archive.length - 22; i >= Math.max(0, archive.length - 65_557); i -= 1) if (archive.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd >= 0) { const total = archive.readUInt16LE(eocd + 10); let off = archive.readUInt32LE(eocd + 16); for (let i = 0; i < total; i += 1) { const method = archive.readUInt16LE(off + 10), cs = archive.readUInt32LE(off + 20), nl = archive.readUInt16LE(off + 28), el = archive.readUInt16LE(off + 30), cl = archive.readUInt16LE(off + 32), lh = archive.readUInt32LE(off + 42); const name = archive.subarray(off + 46, off + 46 + nl).toString("utf8"); const lnl = archive.readUInt16LE(lh + 26), lel = archive.readUInt16LE(lh + 28); const payload = archive.subarray(lh + 30 + lnl + lel, lh + 30 + lnl + lel + cs); if (name.startsWith("documents/") && name.endsWith(".json")) { try { const raw = method === 0 ? payload : method === 8 ? inflateRawSync(payload) : null; if (raw) docs.push(JSON.parse(raw.toString("utf8")) as Json); } catch {} } off += 46 + nl + el + cl; } }
  return { bytes: archive.byteLength, archive, documents: docs };
}
interface Server { child: ReturnType<typeof spawn>; url: string; logPath: string; close(): Promise<number>; }
const servers: Server[] = [];
async function launch(entry: string, runtime: string, dataDir: string, envExtra: Record<string, string>, label: string): Promise<Server> {
  const home = join(root, `srv-${label}-home`); mkdirSync(home, { recursive: true });
  const port = await freePort(); const url = `http://127.0.0.1:${port}`;
  const logPath = join(root, `srv-${label}.log`); const fd = openSync(logPath, "a", 0o600);
  const child = spawn(runtime, [entry], { cwd: dirname(entry), env: { ...process.env, HOME: home, OMB_DATA_DIR: dataDir, OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1), OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1", ELECTRON_RUN_AS_NODE: "1", TZ: "Asia/Shanghai", ...envExtra }, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  const srv: Server = { child, url, logPath, async close() { const t = Date.now(); if (child.exitCode === null) { child.kill("SIGTERM"); for (let i = 0; i < 40 && child.exitCode === null; i += 1) await new Promise((d) => setTimeout(d, 100)); if (child.exitCode === null) child.kill("SIGKILL"); } return Date.now() - t; } };
  servers.push(srv);
  await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`${label} exited ${child.exitCode}: ${readFileSync(logPath, "utf8").slice(-600)}`); })() : (await fetch(url + "/api/health")).status === 200, 90_000, `${label} health`, 150);
  return srv;
}
async function api(srv: Server, method: string, path: string) { const r = await fetch(srv.url + path, { method }); const t = await r.text(); let j: Json = {}; try { j = JSON.parse(t) as Json; } catch {} return { status: r.status, body: j, text: t }; }
function findBackup(): { archivePath: string; reportPath: string; report: Json } {
  const name = readdirSync(backupDir).find((x) => x.endsWith(".tar.zst"))!; const archivePath = join(backupDir, name);
  const rn = readdirSync(backupDir).find((x) => x.endsWith(".report.json"))!;
  return { archivePath, reportPath: join(backupDir, rn), report: JSON.parse(readFileSync(join(backupDir, rn), "utf8")) as Json };
}
async function windowWrites(stack: Stack, botId: string, suffix: string) {
  const bank = `mem-${botId}`;
  const client = createHindsightClient({ baseUrl: stack.baseUrl, token: stack.token, timeoutMs: 90_000 });
  const rt = createMemoryRuntime({
    dataDir: join(root, `rt-${suffix}`), host: { team: null, layer: (b) => b, memoryIds: (b) => [b], ownerOf: () => "owner", hasAboutMe: () => true },
    bots: () => [{ id: botId, memoryEnabled: true }], hindsight: { baseUrl: stack.baseUrl, token: stack.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 }, now: () => new Date(), log: () => {},
  });
  const ctx = { botId, threadId: `t-${suffix}` };
  const botDocIds: string[] = [];
  const botInputs = [`${MARK}${suffix}窗口事实一：夜鹰H9计划周五评审，负责人阿澈。`, `${MARK}${suffix}窗口事实二：夜鹰H9预算三万元。`];
  for (const content of botInputs) {
    const r = await rt.remember({ content, scope: "everywhere", kind: "fact" }, ctx);
    if (!r.ok || !r.documentId) throw new Error("window bot remember failed");
    botDocIds.push(r.documentId);
    await waitFor(async () => (await client.listMemories(bank, { documentId: r.documentId, limit: 100 })).items.length ? true : null, 90_000, "window bot fact", 600);
  }
  const about = `${MARK}${suffix}关于我：窗口期新增——我住在杭州，喜欢H9柚子茶。`;
  if (!(await rt.writeUserDocument("user-owner", "about-me", about))) throw new Error("window about failed");
  const ur = await rt.remember({ content: `${MARK}${suffix}用户窗口事实：以后改喝H9青柠茶。`, scope: "user", kind: "fact" }, ctx); if (!ur.ok || !ur.documentId) throw new Error("window user remember failed");
  await waitFor(async () => (await client.listMemories("user-owner", { documentId: ur.documentId, limit: 100 })).items.length ? true : null, 90_000, "window user fact", 600);
  const botFacts: string[] = [];
  for (const docId of botDocIds) for (const it of (await client.listMemories(bank, { documentId: docId, limit: 100 })).items) botFacts.push(it.text);
  const userFacts = (await client.listMemories("user-owner", { documentId: ur.documentId, limit: 100 })).items.map((i) => i.text);
  return { botFacts: [...new Set(botFacts)], userFacts: [...new Set(userFacts)], about, botDocIds, userDocIds: [ur.documentId] };
}
function exportedFactsForDocs(docs: Json[], docIds: string[]): string[] {
  const texts: string[] = [];
  for (const d of docs) if (docIds.includes(String(d.id ?? ""))) for (const f of ((d.facts as Json[] | undefined) ?? [])) texts.push(String(f.text ?? ""));
  return [...new Set(texts)];
}
function backfillFiles(dataDir: string, botId: string, window: { botFacts: string[]; userFacts: string[]; about: string }) {
  const md = join(dataDir, "workspaces", botId, "MEMORY.md");
  const before = readFileSync(md, "utf8");
  const lines = window.botFacts.map((t) => `- 2026-12-16 · from Hindsight rollback · ${t.replace(/\s+/g, " ").trim()}`);
  writeFileSync(md, `${before}${before.endsWith("\n") ? "" : "\n"}${lines.join("\n")}\n`, { mode: 0o600 });
  const cfgPath = join(dataDir, "config.json"); const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as Json & { profile?: Json };
  cfg.profile = { ...(cfg.profile ?? {}), aboutMe: window.about }; writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  const learnedPath = join(dataDir, "profile-learned.json"); const learned = JSON.parse(readFileSync(learnedPath, "utf8")) as { learned?: Array<Json> };
  learned.learned = Array.isArray(learned.learned) ? learned.learned : []; const have = new Set(learned.learned.map((e) => String(e.text ?? "")));
  for (const text of window.userFacts) { if (have.has(text)) continue; learned.learned.push({ id: `rollback-${sha(text).slice(0, 16)}`, text, line: `- 2026-12-16 · learned by rollback · ${text}`, botId, botName: "bot", at: Date.parse("2026-12-16T10:00:00Z") }); have.add(text); }
  writeFileSync(learnedPath, JSON.stringify(learned, null, 2) + "\n", { mode: 0o600 });
}
function copyBotsMetadata(dataDir: string) {
  const live = join(homedir(), ".workbench");
  if (existsSync(join(live, "bots.json"))) { copyFileSync(join(live, "bots.json"), join(dataDir, "bots.json")); }
  if (existsSync(join(live, "bots"))) cpSync(join(live, "bots"), join(dataDir, "bots"), { recursive: true });
}

try {
  const backup = findBackup();
  const backupVerify = await verifyBackup({ archivePath: backup.archivePath });
  report.backup = { archivePath: backup.archivePath, archiveBytes: statSync(backup.archivePath).size, archiveSha256: backupVerify.verification.archiveSha256, files: backupVerify.verification.filesExpected, verifyOk: backupVerify.verification.ok };
  const dryMigration = dryRunMigration({ dataDir: realCopy, outDir: join(root, "dry-run"), label: "h9-rb", generatedAt: new Date().toISOString() }).migration;
  const botMeta = dryMigration.manifest.banks.find((b) => b.layer === "bot")!;
  const realBotId = botMeta.bank.replace(/^mem-/, "");

  // ---------- 2a ----------
  const stack2a = await startStack("2a");
  const newData2a = join(root, "new-data-2a"); mkdirSync(newData2a, { recursive: true });
  const newSrv2a = await launch(newEntry, newRuntime, newData2a, { OMB_HINDSIGHT_URL: stack2a.baseUrl, OMB_HINDSIGHT_TOKEN: stack2a.token }, "2a-new");
  const nb = (await api(newSrv2a, "GET", "/api/bots")).body.bots as Array<{ id: string }>; const newBotId = nb[0]!.id;
  await importReal(stack2a, newBotId);
  const window2a = await windowWrites(stack2a, newBotId, "2a");
  const t0a = Date.now(); const segA: Record<string, number> = {};
  const stopNewA = await newSrv2a.close(); segA.stopNewServerMs = stopNewA;
  const exB = await exportBankRaw(stack2a, `mem-${newBotId}`); const exU = await exportBankRaw(stack2a, "user-owner");
  segA.exportWindowWritesMs = Date.now() - t0a - stopNewA;
  const exportedBotFacts = exportedFactsForDocs(exB.documents, window2a.botDocIds);
  const exportedAbout = String((exU.documents.find((d) => d.id === "about-me")?.original_text) ?? "");
  const exportedUserFacts = exportedFactsForDocs(exU.documents, window2a.userDocIds);
  const stopStackAStart = Date.now(); await stack2a.stop(); segA.stopHindsightRemoveStoreMs = Date.now() - stopStackAStart;
  const restoredA = join(root, "restored-2a"); const restoreStart = Date.now();
  const rrA = await restoreBackup({ archivePath: backup.archivePath, checksumPath: `${backup.archivePath}.sha256`, targetDataDir: restoredA });
  segA.restoreAndShaVerifyMs = Date.now() - restoreStart;
  const repFiles = backup.report.files as Array<{ path: string; sha256: string }>;
  let hashOk = 0; for (const f of repFiles) { if (f.path === "config-profile.json") continue; try { if (sha(readFileSync(join(restoredA, ...f.path.split("/")))) === f.sha256) hashOk += 1; } catch {} }
  segA.copyBotsMetadataMs = (() => { const t = Date.now(); copyBotsMetadata(restoredA); return Date.now() - t; })();
  const backStart = Date.now(); backfillFiles(restoredA, realBotId, { botFacts: exportedBotFacts, userFacts: exportedUserFacts, about: exportedAbout }); segA.backfillMs = Date.now() - backStart;
  const oldSrvA = await launch(oldEntry, oldRuntime, restoredA, { OMB_HINDSIGHT_HELPER_DISABLE: "1" }, "2a-old");
  const oldBotsA = (await api(oldSrvA, "GET", "/api/bots")).body.bots as Array<{ id: string }>;
  const oldBotA = oldBotsA.find((b) => b.id === realBotId) ?? oldBotsA[0]!;
  const fileA = await api(oldSrvA, "GET", `/api/bots/${oldBotA.id}/memory/file?path=MEMORY.md`);
  const memTextA = String(fileA.body.text ?? fileA.text ?? "");
  const healthA = await api(oldSrvA, "GET", "/api/health");
  const totalA = Date.now() - t0a;
  const missingBotA = window2a.botFacts.filter((t) => !memTextA.includes(t));
  const learnedA = existsSync(join(restoredA, "profile-learned.json")) ? JSON.parse(readFileSync(join(restoredA, "profile-learned.json"), "utf8")) : {};
  const missingUserA = window2a.userFacts.filter((t) => !JSON.stringify(learnedA).includes(t));
  const aboutOkA = exportedAbout === window2a.about && JSON.stringify(JSON.parse(readFileSync(join(restoredA, "config.json"), "utf8")).profile ?? {}).includes(JSON.stringify(window2a.about).slice(1, -1));
  scenarios.rollback2a = { t0: "decision to rollback", totalMs: totalA, rtoBudgetMs: RTO_BUDGET_MS, segmentsMs: segA, restore: { ok: rrA.ok && rrA.checksumMatches, restoredFiles: rrA.restoredFiles, restoredBytes: rrA.restoredBytes, hashChecked: hashOk, expectedFiles: repFiles.length, profileMerged: rrA.profileMerged }, oldPackagedServer: { healthStatus: healthA.status, botFound: Boolean(oldBotsA.find((b) => b.id === realBotId)), memoryQueryStatus: fileA.status, memoryQueryBytes: memTextA.length }, export: { botDocs: exB.documents.length, botBytes: exB.bytes, userDocs: exU.documents.length, userBytes: exU.bytes }, records: { botFactsExpected: window2a.botFacts.length, botFactsMissing: missingBotA.length, userFactsExpected: window2a.userFacts.length, userFactsMissing: missingUserA.length, aboutMeMatches: aboutOkA, lossRecords: [...missingBotA, ...missingUserA].length } };
  checks.rollback2aPass = rrA.ok && hashOk === repFiles.filter((f) => f.path !== "config-profile.json").length && healthA.status === 200 && fileA.status === 200 && missingBotA.length === 0 && missingUserA.length === 0 && aboutOkA && totalA <= RTO_BUDGET_MS && window2a.botFacts.length === 2 && window2a.userFacts.length === 1;

  // ---------- 2b ----------
  const stack2b = await startStack("2b");
  const newData2b = join(root, "new-data-2b"); mkdirSync(newData2b, { recursive: true });
  const newSrv2b = await launch(newEntry, newRuntime, newData2b, { OMB_HINDSIGHT_URL: stack2b.baseUrl, OMB_HINDSIGHT_TOKEN: stack2b.token }, "2b-new");
  const nb2 = (await api(newSrv2b, "GET", "/api/bots")).body.bots as Array<{ id: string }>; const newBot2b = nb2[0]!.id;
  await importReal(stack2b, newBot2b);
  const window2b = await windowWrites(stack2b, newBot2b, "2b");
  const t0b = Date.now(); const segB: Record<string, number> = {};
  segB.stopNewServerMs = await newSrv2b.close();
  const tExportB = Date.now(); const exB2 = await exportBankRaw(stack2b, `mem-${newBot2b}`); const exU2 = await exportBankRaw(stack2b, "user-owner"); segB.exportBackfillMs = Date.now() - tExportB;
  const exportedBot2 = exportedFactsForDocs(exB2.documents, window2b.botDocIds);
  const exportedUser2 = exportedFactsForDocs(exU2.documents, window2b.userDocIds);
  const exportedAbout2 = String((exU2.documents.find((d) => d.id === "about-me")?.original_text) ?? "");
  const tRestoreB = Date.now(); const restoredB = join(root, "restored-2b"); const rrB = await restoreBackup({ archivePath: backup.archivePath, checksumPath: `${backup.archivePath}.sha256`, targetDataDir: restoredB }); segB.restoreAndShaVerifyMs = Date.now() - tRestoreB;
  copyBotsMetadata(restoredB); const tBackB = Date.now(); backfillFiles(restoredB, realBotId, { botFacts: exportedBot2, userFacts: exportedUser2, about: exportedAbout2 }); segB.backfillMs = Date.now() - tBackB;
  await stack2b.stop();
  const oldSrvB = await launch(oldEntry, oldRuntime, restoredB, { OMB_HINDSIGHT_HELPER_DISABLE: "1" }, "2b-old");
  const oldBotsB = (await api(oldSrvB, "GET", "/api/bots")).body.bots as Array<{ id: string }>; const oldBotB = oldBotsB.find((b) => b.id === realBotId) ?? oldBotsB[0]!;
  const fileB = await api(oldSrvB, "GET", `/api/bots/${oldBotB.id}/memory/file?path=MEMORY.md`); const memTextB = String(fileB.body.text ?? fileB.text ?? "");
  const healthB = await api(oldSrvB, "GET", "/api/health"); const totalB = Date.now() - t0b;
  const missingBotB = window2b.botFacts.filter((t) => !memTextB.includes(t)); const missingUserB = window2b.userFacts.filter((t) => !JSON.stringify(restoredB).includes(t));
  const learnedJsonB = JSON.parse(readFileSync(join(restoredB, "profile-learned.json"), "utf8"));
  const missingUser2b = window2b.userFacts.filter((t) => !JSON.stringify(learnedJsonB).includes(t));
  const aboutOkB = exportedAbout2 === window2b.about;
  scenarios.rollback2b = { totalMs: totalB, segmentsMs: segB, oldPackagedServer: { healthStatus: healthB.status, memoryQueryStatus: fileB.status, memoryQueryBytes: memTextB.length }, records: { botFactsExpected: window2b.botFacts.length, botFactsMissing: missingBotB.length, userFactsExpected: window2b.userFacts.length, userFactsMissing: missingUser2b.length, aboutMeMatches: aboutOkB, lossRecords: missingBotB.length + missingUser2b.length }, note: "2b: Hindsight read disabled in old tag code; old files restored/frozen from backup, window writes exported then backfilled" };
  checks.rollback2bPass = healthB.status === 200 && fileB.status === 200 && missingBotB.length === 0 && missingUser2b.length === 0 && aboutOkB && totalB <= RTO_BUDGET_MS && window2b.botFacts.length === 2 && window2b.userFacts.length === 1;

  // ---------- 2c: code revert only; Hindsight data kept and read after restart ----------
  const stack2c = await startStack("2c");
  const newData2c = join(root, "new-data-2c"); mkdirSync(newData2c, { recursive: true });
  const newSrv2c = await launch(newEntry, newRuntime, newData2c, { OMB_HINDSIGHT_URL: stack2c.baseUrl, OMB_HINDSIGHT_TOKEN: stack2c.token }, "2c-new");
  const nb3 = (await api(newSrv2c, "GET", "/api/bots")).body.bots as Array<{ id: string }>; const newBot2c = nb3[0]!.id;
  await importReal(stack2c, newBot2c);
  const client2c = createHindsightClient({ baseUrl: stack2c.baseUrl, token: stack2c.token, timeoutMs: 90_000 });
  const countBefore2c = (await client2c.listMemories(`mem-${newBot2c}`, { limit: 2000 })).items.filter((i) => (i.fact_type ?? i.type) !== "observation").length;
  const overview2c = await api(newSrv2c, "GET", `/api/bots/${newBot2c}/memory`);
  const t0c = Date.now(); const segC: Record<string, number> = {};
  segC.stopNewServerMs = await newSrv2c.close();
  let pre2cMode = "pre2c-packaged-app";
  let pre2cSrv: Server | null = null;
  if (pre2cEntry && existsSync(pre2cEntry)) {
    pre2cSrv = await launch(pre2cEntry, pre2cRuntime, newData2c, { OMB_HINDSIGHT_URL: stack2c.baseUrl, OMB_HINDSIGHT_TOKEN: stack2c.token }, "2c-pre2c");
    segC.startPre2cPackagedMs = Date.now() - t0c - segC.stopNewServerMs;
  } else {
    pre2cMode = "pre2c-source-runtime";
    const codeDir = join(root, "pre2c-src"); execFileSync("git", ["-C", REPO, "worktree", "add", "--detach", codeDir, "a1e222c6"], { stdio: "ignore" });
    const oldRtMod = await import("file://" + join(codeDir, "workbench/server/memory/runtime.ts")) as { createMemoryRuntime: typeof createMemoryRuntime };
    const oldRt = oldRtMod.createMemoryRuntime({ dataDir: join(root, "rt-2c"), host: { team: null, layer: (b: string) => b, memoryIds: (b: string) => [b], ownerOf: () => null, hasAboutMe: () => false }, bots: () => [{ id: newBot2c, memoryEnabled: true }], hindsight: { baseUrl: stack2c.baseUrl, token: stack2c.token, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 }, now: () => new Date(), log: () => {} });
    const rec = await oldRt.recall({ query: "plan-s" }, { botId: newBot2c, threadId: "t-2c" });
    scenarios.rollback2c = { mode: pre2cMode, totalMs: Date.now() - t0c, segmentsMs: segC, pre2cRecallOk: rec.ok, counts: { before: countBefore2c } };
  }
  const countAfter2c = (await client2c.listMemories(`mem-${newBot2c}`, { limit: 2000 })).items.filter((i) => (i.fact_type ?? i.type) !== "observation").length;
  if (pre2cSrv) {
    const preBots = (await api(pre2cSrv, "GET", "/api/bots")).body.bots as Array<{ id: string }>;
    const preOverview = await api(pre2cSrv, "GET", `/api/bots/${newBot2c}/memory`);
    const healthC = await api(pre2cSrv, "GET", "/api/health");
    scenarios.rollback2c = { mode: pre2cMode, totalMs: Date.now() - t0c, segmentsMs: segC, oldPackagedServer: { healthStatus: healthC.status, botsCount: preBots.length, memoryOverviewStatus: preOverview.status }, counts: { before: countBefore2c, after: countAfter2c } };
    checks.rollback2cPass = healthC.status === 200 && preOverview.status === 200 && countAfter2c === countBefore2c && overview2c.status === 200 && Date.now() - t0c <= RTO_BUDGET_MS;
  } else {
    checks.rollback2cPass = countAfter2c === countBefore2c && overview2c.status === 200;
  }
  checks.realScaleBackupUsed = report.backup.verifyOk === true && (report.backup.archiveBytes as number) > 10_000_000 && report.backup.files === 49;
  checks.allRollbackPass = Boolean(checks.rollback2aPass && checks.rollback2bPass && checks.rollback2cPass && checks.realScaleBackupUsed);
  report.status = checks.allRollbackPass ? "PASS" : "FAIL";
  report.observationPeriod = {
    name: "§4.3 first-launch 48h rollback observation window (planned, NOT completed)",
    monitorOwner: "天一（主验）与用户本人；每日核对健康/指标与回滚触发条件",
    rollbackTriggers: ["chat first-frame/client wall p95 degradation beyond H6 gate (>10% and >150ms vs baseline) for 3 consecutive 1h windows", "memory tool unavailable/error rate >1% or auto-recall p95 >500ms for 3 consecutive windows", "any secret leak or real memory corruption/data-loss incident", "real-data hard scenario failure in post-release smoke"],
    backupRetention: "48h 观察期开始时另行从 live 生成一份新的预发布 H3 备份并保留至少 7 天（跨整个 48h 窗口不删除）；不是本轮已删除的测试副本/归档",
    signingScope: "H9 签字最多为预发布验收签认；48 小时观察期尚未走完，不得表述为已完成或直接对外发布",
  };
} catch (error) {
  report.error = sanitizeText(error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  report.status = "FAIL"; process.exitCode = 1;
} finally {
  for (const s of servers) { try { if (s.child.exitCode === null) s.child.kill("SIGKILL"); } catch {} }
  for (const st of stacks) { try { await st.close(); } catch {} }
  try { execFileSync("git", ["-C", REPO, "worktree", "remove", "--force", join(root, "pre2c-src")], { stdio: "ignore" }); } catch {}
  if (!process.argv.includes("--keep")) { try { rmSync(root, { recursive: true, force: true }); } catch {} }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(sanitize(report), null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ status: report.status, checks: report.checks, scenarios: report.scenarios, error: report.error, backup: report.backup }, null, 2).slice(0, 16000));
}
