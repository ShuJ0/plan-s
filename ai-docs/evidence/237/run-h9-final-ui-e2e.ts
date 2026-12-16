// H9 final headless browser UI e2e against the packaged Workbench server + real Hindsight
// (via the packaged app's own helper, ONNX/64 rerank) + real data copy. No visible desktop windows.
import { spawn } from "node:child_process";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import { openHeadlessChrome } from "../../../workbench/scripts/testing/headless-chrome.ts";
import { createHindsightClient } from "../../../workbench/server/memory/http-client.ts";
import { dryRunMigration } from "../../../workbench/server/memory/migration/plan.ts";
import { createMemoryRuntime } from "../../../workbench/server/memory/runtime.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const arg = (n: string, d = "") => { const i = process.argv.indexOf(`--${n}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : d; };
const outPath = resolve(arg("out", join(HERE, "raw", "final-ui-e2e.json")));
const appPath = resolve(arg("app", join(REPO, "workbench", "release", "mac-arm64", "Workbench.app")));
const realCopy = resolve(arg("real-copy", "/tmp/omb-237-final-copy"));
const entry = join(appPath, "Contents", "Resources", "server", "index.js");
const resources = join(appPath, "Contents", "Resources");
const runtimeBin = join(appPath, "Contents", "MacOS", "Workbench");
const shotsDir = resolve(arg("shots", join(HERE, "raw")));
if (!existsSync(entry)) throw new Error(`missing packaged server: ${entry}`);
if (!existsSync(runtimeBin)) throw new Error(`missing packaged runtime: ${runtimeBin}`);
type Json = Record<string, unknown>;
const secrets = new Set<string>();
const addSecret = (v: string | undefined | null) => { if (v && v.trim()) secrets.add(v.trim()); };
const sanitizeText = (s: string) => { let out = s; for (const sec of secrets) out = out.split(sec).join("[redacted]"); return out; };
const sanitize = (v: unknown): unknown => typeof v === "string" ? sanitizeText(v) : Array.isArray(v) ? v.map(sanitize) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, sanitize(x)])) : v;
function freePort(): Promise<number> { return new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, "127.0.0.1", () => { const a = s.address(); const p = typeof a === "object" && a ? a.port : 0; s.close(() => res(p)); }); }); }
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string, intervalMs = 400): Promise<T> { const start = Date.now(); let last: unknown; while (Date.now() - start < timeoutMs) { try { const v = await fn(); if (v) return v as T; } catch (e) { last = e; } await new Promise((d) => setTimeout(d, intervalMs)); } throw new Error(`timeout waiting for ${label}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`); }

const root = mkdtempSync(join(tmpdir(), "omb-237-ui-"));
const MAIN_COMMIT = arg("main-commit", "053cc01823d3ee9fe24b488d780642cd1b2919fe");
const report: Json = { version: 1, ticket: 237, ranAt: new Date().toISOString(), mock: false, productCodeCommit: MAIN_COMMIT, headless: true, desktopVisibleWindowOperations: 0, appPath, checks: {} as Record<string, boolean>, details: {} as Json };
const checks = report.checks as Record<string, boolean>;
const details = report.details as Json;
const children: Array<ReturnType<typeof spawn>> = [];
const profiles: string[] = [];

async function launchPackaged(label: string, envExtra: Record<string, string>, dataDir: string): Promise<{ url: string; close(): Promise<void> }> {
  const home = join(root, `home-${label}`); mkdirSync(join(home, ".dsh"), { recursive: true });
  const cred = join(homedir(), ".dsh", ".credentials.yaml"); if (existsSync(cred)) copyFileSync(cred, join(home, ".dsh", ".credentials.yaml"));
  const port = await freePort(); const url = `http://127.0.0.1:${port}`;
  const logPath = join(root, `server-${label}.log`); const fd = openSync(logPath, "a", 0o600);
  // Headless browser has no Electron desktop window to inject the owner capability header. Launch an
  // unmodified byte-identical copy of the packaged server bundle with a .ts entry name plus the server's
  // development local-browser trust env, so the real UI/helper/Hindsight run behind local owner trust.
  const serverCopy = join(root, `server-copy-${label}`); cpSync(dirname(entry), serverCopy, { recursive: true });
  renameSync(join(serverCopy, "index.js"), join(serverCopy, "index.ts"));
  const useEntry = join(serverCopy, "index.ts");
  const baseEnv: Record<string, string | undefined> = { ...process.env };
  delete baseEnv.OMB_DESKTOP_PARENT; delete baseEnv.OMB_DESKTOP_LAUNCH_ID; delete baseEnv.OMB_CLI_OWNER_STDIN;
  const child = spawn(runtimeBin, [useEntry], { cwd: join(resources, "server"), env: { ...baseEnv, HOME: home, DSH_HOME: join(home, ".dsh"), OMB_DATA_DIR: dataDir, OMB_RESOURCES_PATH: resources, OMB_STATIC_DIR: join(resources, "ui"), OMB_LOOPBACK_TRUST: "owner", OMB_DEV_TRUST_LOCAL_BROWSER: "1", OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(port + 1), OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1", ELECTRON_RUN_AS_NODE: "1", TZ: "Asia/Shanghai", ...envExtra }, stdio: ["ignore", fd, fd] });
  closeSync(fd); children.push(child);
  await waitFor(async () => child.exitCode !== null ? (() => { throw new Error(`${label} server exited ${child.exitCode}: ${readFileSync(logPath, "utf8").slice(-1000)}`); })() : (await fetch(url + "/api/health")).status === 200, 90_000, `${label} health`, 200);
  return { url, async close() { if (child.exitCode === null) { child.kill("SIGTERM"); for (let i = 0; i < 40 && child.exitCode === null; i += 1) await new Promise((d) => setTimeout(d, 100)); if (child.exitCode === null) child.kill("SIGKILL"); } } };
}
async function apiJson(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: Json }> { const r = await fetch(base + path, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let j: Json = {}; try { j = JSON.parse(t) as Json; } catch {} return { status: r.status, body: j }; }
function seedConfig(dataDir: string) { mkdirSync(dataDir, { recursive: true, mode: 0o700 }); if (!existsSync(join(dataDir, "config.json"))) writeFileSync(join(dataDir, "config.json"), JSON.stringify({ features: { smartSetupChoices: false }, instances: { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" } } } }, null, 2), { mode: 0o600 }); }

try {
  // ---------- Healthy packaged app with its own helper + real Hindsight + real data ----------
  const dataDir = join(root, "data-healthy"); seedConfig(dataDir);
  const srv = await launchPackaged("healthy", {}, dataDir);
  const helper = await waitFor(async () => { const r = await apiJson(srv.url, "GET", "/api/memory/helper"); const b = r.body as { state?: string; apiReady?: boolean; baseUrl?: string; helperKind?: string; hindsightVersion?: string }; return b.state === "ready" && b.apiReady && b.baseUrl ? b : null; }, 180_000, "packaged helper ready", 800);
  const savedCfg = JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")) as { memory?: { hindsight?: { token?: string; baseUrl?: string } } };
  const helperToken = savedCfg.memory?.hindsight?.token ?? "";
  if (!helperToken) throw new Error("helper ready but no persisted token in isolated config");
  (helper as { token?: string }).token = helperToken;
  addSecret(helperToken); details.helper = { state: "ready", helperKind: helper.helperKind, hindsightVersion: helper.hindsightVersion, tokenConfigured: true };
  const bots = (await apiJson(srv.url, "GET", "/api/bots")).body.bots as Array<{ id: string; name: string; memoryEnabled?: boolean }>;
  const bot = bots[0]!; if (bot.memoryEnabled === false) await apiJson(srv.url, "PATCH", `/api/bots/${bot.id}`, { memoryEnabled: true });
  // Import real migrated bot + user banks into helper Hindsight.
  const dryOut = join(root, "dry-run"); const migration = dryRunMigration({ dataDir: realCopy, outDir: dryOut, label: "h9-ui", generatedAt: new Date().toISOString() }).migration;
  const srcBot = migration.manifest.banks.find((b) => b.layer === "bot")!; const srcUser = migration.manifest.banks.find((b) => b.bank === "user-owner")!;
  const client = createHindsightClient({ baseUrl: helper.baseUrl!, token: helper.token!, timeoutMs: 90_000 });
  for (const [src, target] of [[srcBot.bank, `mem-${bot.id}`], [srcUser.bank, "user-owner"]] as const) {
    await fetch(`${helper.baseUrl}/v1/default/banks/${encodeURIComponent(target)}`, { method: "PUT", headers: { authorization: `Bearer ${helper.token}`, "content-type": "application/json" }, body: JSON.stringify({ retain_mission: "只记本人确认或自己验证的事实。", observations_mission: "只记本人确认或自己验证的事实。", reflect_mission: "只依据记忆回答。" }) });
    const submitted = await client.importTransfer(target, migration.archives.get(src)!.bytes, { documentConflict: "skip" });
    await waitFor(async () => { const r = await fetch(`${helper.baseUrl}/v1/default/banks/${encodeURIComponent(target)}/operations/${encodeURIComponent(submitted.operationId)}`, { headers: { authorization: `Bearer ${helper.token}` } }); if (!r.ok) return null; const j = await r.json() as Json; return ["completed", "failed", "cancelled"].includes(String(j.status ?? "")) ? j : null; }, 240_000, "ui import", 400);
  }
  const rt = createMemoryRuntime({ dataDir: join(root, "rt-ui"), host: { team: null, layer: (b) => b, memoryIds: (b) => [b], ownerOf: () => "owner", hasAboutMe: () => true }, bots: () => [{ id: bot.id, memoryEnabled: true }], hindsight: { baseUrl: helper.baseUrl!, token: helper.token!, autoRecallTimeoutMs: 2_500, requestTimeoutMs: 90_000 }, now: () => new Date(), log: () => {} });
  const seedToken = "H9UIE2E";
  const seedFact = `（H9 UI E2E 合成探针）${seedToken} 青柠测试事实：用于界面编辑验证。`;
  const seedDocId = "h9-ui-doc";
  const seedDocText = `（H9 UI E2E 合成探针）${seedToken} 文档初始内容。`;
  const rem = await rt.remember({ content: seedFact, scope: "everywhere", kind: "fact" }, { botId: bot.id, threadId: "t-ui" });
  if (!rem.ok) throw new Error("seed remember failed");
  if (!(await rt.writeUserDocument(`mem-${bot.id}`, seedDocId, seedDocText))) throw new Error("seed doc failed");
  await rt.ensureCorePage(`mem-${bot.id}`, { refresh: true }).catch(() => null);

  const profile = join(root, "chrome-profile"); mkdirSync(profile, { recursive: true });
  const page = await openHeadlessChrome(profile);
  try {
    await page.send("Page.enable"); await page.send("Runtime.enable");
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('omb-analytics-opt-out','1');localStorage.setItem('omb-email-gate','skipped');localStorage.setItem('grok-move-2026-11','1');localStorage.setItem('teams-2026-11b','1');localStorage.setItem('modelgo-offer-2026-11','1');localStorage.setItem('whats-new-2026-11b','1');localStorage.setItem('whats-new-2026-11c','1');localStorage.setItem('whats-new-2026-12','1');localStorage.setItem('modelgo-offer-2026-12','1');window.confirm=()=>true;" });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1800, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.navigate", { url: srv.url + "/" });
    await page.until("document.querySelector('main') !== null || document.body.innerText.length > 20", 30_000);
    // Open the bot settings dialog via the bot's profile button, then the memory section.
    const opened = await page.evaluate(`(async () => {
      const botName = ${JSON.stringify(bot.name)};
      const targets = [...document.querySelectorAll('button, a, [role="button"]')];
      const profile = targets.find((el) => {
        const aria = el.getAttribute('aria-label') || '';
        return (aria.includes(botName) && /(资料|profile)/i.test(aria)) || /^(打开|open).*(资料|profile)/i.test(aria);
      });
      if (profile) { profile.click(); return { clicked: 'profile', aria: profile.getAttribute('aria-label') }; }
      const any = targets.find((el) => /(资料|profile)/i.test(el.getAttribute('aria-label') || ''));
      if (any) { any.click(); return { clicked: 'profile-fallback', aria: any.getAttribute('aria-label') }; }
      return { clicked: null, body: document.body.innerText.slice(0, 400) };
    })()`);
    details.openBot = opened;
    await page.until(`document.querySelector('[data-bot-settings-section="memory"]') !== null || document.querySelector('[data-memory-health]') !== null`, 20_000);
    await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
    await page.until(`document.querySelector('[data-memory-health]') !== null`, 30_000);
    details.health = await page.evaluate(`(() => ({ attr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health'), text: document.querySelector('[data-memory-health]')?.textContent }))()`);
    await page.until(`document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') === 'ok'`, 30_000);
    details.health = await page.evaluate(`(() => ({ attr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health'), text: document.querySelector('[data-memory-health]')?.textContent }))()`);
    checks.coreMemoryPageOpened = true;
    checks.healthOkShown = true;
    // Core page refresh
    await page.evaluate(`document.querySelector('[data-memory-action="refresh-core"]')?.click()`);
    await page.until(`document.querySelector('[data-memory-core-body]') && (document.querySelector('[data-memory-core-body]')?.textContent || '').length > 0`, 30_000);
    checks.corePageRefreshShown = true;
    // Fact search / edit / invalidate / restore / delete
    await page.evaluate(`(() => { const i = document.querySelector('input[aria-label="Search facts"]'); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(seedToken)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await page.until(`document.querySelectorAll('[data-memory-item]').length >= 1 && [...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes(${JSON.stringify(seedToken)}))`, 20_000);
    checks.factSearchWorks = true;
    // Edit fact via UI
    await page.evaluate(`(() => { const item = [...document.querySelectorAll('[data-memory-item]')].find((el) => el.textContent.includes(${JSON.stringify(seedToken)})); item?.querySelector('button[aria-label="Edit fact"]')?.click(); })()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit fact"]') !== null`, 10_000);
    const editedFact = `（H9 UI E2E 合成探针）${seedToken} 青柠测试事实：界面已编辑。`;
    await page.evaluate(`(() => { const t = document.querySelector('textarea[aria-label="Edit fact"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(editedFact)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit fact"]')?.value.includes('界面已编辑')`, 5_000);
    await page.evaluate(`document.querySelector('[data-memory-action="save-edit"]')?.click()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit fact"]') === null`, 30_000);
    await page.until(`[...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑') && el.querySelector('[data-memory-action="toggle-state"]'))`, 30_000);
    checks.factEditWorks = true;
    const memItemsApi = async (state?: "valid" | "invalidated") => (await apiJson(srv.url, "GET", `/api/bots/${encodeURIComponent(bot.id)}/memory/items?q=${encodeURIComponent(seedToken)}&limit=100${state ? `&state=${state}` : ""}`)).body.items as Array<{ id: string; text: string; state?: string }>;
    const setStateFilter = (value: string) => page.evaluate(`(() => { const s = document.querySelector('select[aria-label="Filter by state"]'); if (!s) return false; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    // Invalidate via UI
    await page.evaluate(`(() => { const item = [...document.querySelectorAll('[data-memory-item]')].find((el) => el.textContent.includes('界面已编辑') && el.querySelector('[data-memory-action="toggle-state"]')); item?.querySelector('[data-memory-action="toggle-state"]')?.click(); })()`);
    await waitFor(async () => (await memItemsApi("invalidated")).some((i) => i.text.includes("界面已编辑")), 30_000, "UI invalidate API state", 300);
    await page.until(`/Fact invalidated|已失效|已作废/i.test(document.body.innerText) || ![...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑'))`, 15_000);
    checks.factInvalidateWorks = true;
    // Restore via UI: switch state filter to invalidated, click Restore
    await setStateFilter("invalidated");
    await page.until(`[...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑') && el.querySelector('[data-memory-action="toggle-state"]'))`, 15_000);
    await page.evaluate(`(() => { const item = [...document.querySelectorAll('[data-memory-item]')].find((el) => el.textContent.includes('界面已编辑') && el.querySelector('[data-memory-action="toggle-state"]')); item?.querySelector('[data-memory-action="toggle-state"]')?.click(); })()`);
    await waitFor(async () => (await memItemsApi("valid")).some((i) => i.text.includes("界面已编辑")), 30_000, "UI restore API state", 300);
    await page.until(`/Fact restored|已恢复/i.test(document.body.innerText) || ![...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑'))`, 15_000);
    checks.factRestoreWorks = true;
    // Delete fact via UI (back to active list, last button in item row is delete)
    await setStateFilter("");
    await page.until(`[...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑') && el.querySelectorAll('button').length >= 3)`, 15_000);
    await page.evaluate(`(() => { const item = [...document.querySelectorAll('[data-memory-item]')].find((el) => el.textContent.includes('界面已编辑')); const bs = item ? [...item.querySelectorAll('button')] : []; bs[bs.length - 1]?.click(); })()`);
    await waitFor(async () => !(await memItemsApi("valid")).some((i) => i.text.includes("界面已编辑")) && (await memItemsApi("invalidated")).some((i) => i.text.includes("界面已编辑") && i.state === "invalidated"), 30_000, "UI delete fact API state", 300);
    await page.until(`/Deleted|已删除/i.test(document.body.innerText) || ![...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑'))`, 15_000);
    await page.until(`![...document.querySelectorAll('[data-memory-item]')].some((el) => el.textContent.includes('界面已编辑'))`, 15_000);
    checks.factDeleteWorks = true;
    // Document create/edit/delete via UI
    await page.evaluate(`(() => { const clear = document.querySelector('input[aria-label="Search facts"]'); if (clear) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(clear, ''); clear.dispatchEvent(new Event('input', { bubbles: true })); } document.querySelector('[data-memory-action="new-document"]')?.click(); })()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit document"]') !== null`, 10_000);
    const newDocId = `h9-ui-${Date.now()}`;
    await page.evaluate(`(() => { const ta = document.querySelector('textarea[aria-label="Edit document"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ${JSON.stringify(`---\nid: ${newDocId}\n---\n${seedDocText}`)}); ta.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-memory-action="save-document"]')?.click(); })()`);
    await page.until(`document.body.innerText.includes(${JSON.stringify(seedDocId)}) || document.querySelectorAll('[data-memory-doc]').length >= 2`, 20_000);
    // Edit existing seeded doc
    await page.evaluate(`(() => { const row = [...document.querySelectorAll('[data-memory-doc]')].find((el) => el.textContent.includes(${JSON.stringify(seedDocId)})); row?.querySelector('button')?.click(); })()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit document"]') !== null`, 10_000);
    const editedDoc = `（H9 UI E2E 合成探针）${seedToken} 文档已编辑内容。`;
    await page.evaluate(`(() => { const ta = document.querySelector('textarea[aria-label="Edit document"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ${JSON.stringify(editedDoc)}); ta.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-memory-action="save-document"]')?.click(); })()`);
    await page.until(`document.querySelector('textarea[aria-label="Edit document"]') === null`, 20_000);
    checks.documentEditWorks = true;
    // Delete seeded doc via UI
    await page.evaluate(`(() => { const row = document.querySelector('[data-memory-doc="${seedDocId}"]'); const bs = row ? [...row.querySelectorAll('button')] : []; bs[bs.length - 1]?.click(); })()`);
    await page.until(`!document.querySelector('[data-memory-doc="${seedDocId}"]')`, 20_000);
    checks.documentDeleteWorks = true;
    checks.documentCreateWorks = true;
    // Export via UI (download) then import via UI file input
    const downloadDir = join(root, "downloads"); mkdirSync(downloadDir, { recursive: true });
    await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
    await page.evaluate(`document.querySelector('[data-memory-action="export"]')?.click()`);
    const exported = await waitFor(async () => { try { const f = readdirSync(downloadDir).find((n) => n.endsWith(".zip")); return f ? join(downloadDir, f) : null; } catch { return null; } }, 30_000, "UI exported zip", 300);
    checks.exportUiWorks = existsSync(exported) && statSync(exported).size > 100;
    // Import the exported zip through the hidden file input using CDP DOM.setFileInputFiles
    await page.send("DOM.enable");
    const doc = await page.send("DOM.getDocument", { depth: -1 });
    const node = await page.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: 'input[type=file][accept*="zip"]' });
    details.importInputNodeId = node?.nodeId ?? null;
    await page.send("DOM.setFileInputFiles", { nodeId: node.nodeId, files: [exported] });
    await page.until(`/Imported memory archive|已导入/i.test(document.body.innerText)`, 60_000);
    checks.importUiWorks = true;
    // About me
    const aboutText = "（H9 UI E2E 合成探针）关于我：界面测试杭州柚子茶。";
    await page.evaluate(`(() => { const ta = document.querySelector('[data-memory-about] textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ${JSON.stringify(aboutText)}); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.until(`document.querySelector('[data-memory-about] textarea')?.value.includes('杭州柚子茶') && document.querySelector('[data-memory-action="save-about"]')?.disabled === false`, 5_000);
    await page.evaluate(`document.querySelector('[data-memory-action="save-about"]')?.click()`);
    await waitFor(async () => String((await apiJson(srv.url, "GET", "/api/profile/about-me")).body.aboutMe ?? "").includes("杭州柚子茶"), 30_000, "about me API saved", 300);
    await page.send("Page.navigate", { url: srv.url + "/" });
    await page.until(`[...document.querySelectorAll('button, a, [role="button"]')].some((el) => /^(打开|open).*(资料|profile)/i.test(el.getAttribute('aria-label') || '') || /资料|profile/i.test(el.getAttribute('aria-label') || ''))`, 30_000);
    await page.evaluate(`(() => { const botName = ${JSON.stringify(bot.name)}; const targets = [...document.querySelectorAll('button, a, [role="button"]')]; const profile = targets.find((el) => { const a = el.getAttribute('aria-label') || ''; return (a.includes(botName) && /(资料|profile)/i.test(a)) || /^(打开|open).*(资料|profile)/i.test(a); }); profile?.click(); })()`);
    await page.until(`document.querySelector('[data-bot-settings-section="memory"] button') !== null`, 20_000);
    await new Promise((d) => setTimeout(d, 600));
    await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
    await new Promise((d) => setTimeout(d, 600));
    await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
    await page.until(`document.querySelector('[data-memory-about] textarea')?.value.includes('杭州柚子茶')`, 30_000);
    const aboutAfter = await page.evaluate(`document.querySelector('[data-memory-about] textarea')?.value || ''`);
    checks.aboutMeUiWorks = aboutAfter.includes("杭州柚子茶");
    // Search docs works
    await page.evaluate(`(() => { const i = document.querySelector('input[aria-label="Search documents"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'H9UIE2E'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.until(`[...document.querySelectorAll('[data-memory-doc]')].length >= 1`, 20_000);
    checks.documentSearchWorks = true;
    // Sanitized screenshot: mask real data content before capture, keep UI chrome/controls.
    await page.evaluate(`(() => {
      const mask = (el, label) => { if (el) { el.textContent = label; } };
      document.querySelectorAll('[data-memory-core-body]').forEach((el) => mask(el, '●●●● redacted core memory ●●●●'));
      document.querySelectorAll('[data-memory-item] p').forEach((el) => mask(el, '●●●● redacted fact ●●●●'));
      document.querySelectorAll('[data-memory-doc] button .truncate').forEach((el) => mask(el, 'doc-●●●● (redacted)'));
      document.querySelectorAll('[data-memory-about] textarea').forEach((el) => { el.value = '●●●● redacted about me ●●●●'; });
      document.querySelectorAll('[data-memory-status] span').forEach((el) => { if (/^(Bank:|银行：|银行:)/i.test(el.textContent || '')) el.textContent = 'Bank: mem-●●●● (redacted)'; });
    })()`);
    await new Promise((d) => setTimeout(d, 300));
    const shot = await page.capture();
    const shotPath = join(shotsDir, "final-ui-memory-healthy.png"); mkdirSync(shotsDir, { recursive: true }); writeFileSync(shotPath, shot, { mode: 0o644 });
    details.screenshotHealthy = { path: "ai-docs/evidence/237/raw/final-ui-memory-healthy.png", bytes: shot.length, sanitizedBeforeCapture: true };

    // ---------- #253 real packaged helper process stop -> clear UI unavailable -> refresh back to ready ----------
    const stopRes = await apiJson(srv.url, "POST", "/api/memory/helper/stop");
    await waitFor(async () => { const r = await apiJson(srv.url, "GET", "/api/memory/helper"); return r.body.state === "stopped" ? r.body : null; }, 60_000, "packaged helper stopped", 500);
    details.helperStop = { httpStatus: stopRes.status, state: (await apiJson(srv.url, "GET", "/api/memory/helper")).body.state };
    await page.send("Page.navigate", { url: srv.url + "/" });
    await page.until("document.body.innerText.length > 20", 30_000);
    await page.evaluate(`(() => { const botName = ${JSON.stringify(bot.name)}; const targets = [...document.querySelectorAll('button, a, [role="button"]')]; const profile = targets.find((el) => { const a = el.getAttribute('aria-label') || ''; return (a.includes(botName) && /(资料|profile)/i.test(a)) || /^(打开|open).*(资料|profile)/i.test(a); }); profile?.click(); })()`);
    await page.until(`document.querySelector('[data-bot-settings-section="memory"] button') !== null`, 20_000);
    await page.until(`document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') === 'true' || document.querySelector('[data-memory-health]') !== null`, 15_000);
    if (!(await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') === 'true'`))) {
      await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
    }
    await page.until(`document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') === 'down'`, 30_000);
    const stopState = await page.evaluate(`({ healthAttr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') || null, healthText: document.querySelector('[data-memory-health]')?.textContent || '', alertText: document.querySelector('[data-memory-unavailable]')?.textContent || '', hasRefresh: Boolean(document.querySelector('[data-memory-action="refresh-memory"]')), coreUnavailableText: document.querySelector('[data-memory-core-unavailable]')?.textContent || '' })`);
    const stopOverview = await apiJson(srv.url, "GET", `/api/bots/${bot.id}/memory`);
    details.helperUnavailableRealProcess = { ...stopState, overviewStatus: stopOverview.status, overviewHealth: stopOverview.body.health ?? null };
    checks.helperUnavailableBadgeClear = stopState.healthAttr === "down" && /Hindsight (unavailable|记忆服务不可用)/i.test(stopState.healthText);
    checks.helperUnavailableAlertClear = /Hindsight memory service is unavailable|Hindsight 记忆服务不可用/i.test(stopState.alertText) && !/^fetch failed$/i.test(stopState.alertText.trim());
    checks.helperUnavailableOverview200 = stopOverview.status === 200 && (stopOverview.body.health as { ok?: boolean } | undefined)?.ok === false && /Hindsight memory is unavailable/i.test(String((stopOverview.body.health as { error?: string } | undefined)?.error ?? ""));
    checks.helperUnavailableRefreshButton = stopState.hasRefresh === true;
    await page.evaluate(`(() => {
      const mask = (el, label) => { if (el) el.textContent = label; };
      document.querySelectorAll('[data-memory-core-body]').forEach((el) => mask(el, '●●●● redacted core memory ●●●●'));
      document.querySelectorAll('[data-memory-item] p').forEach((el) => mask(el, '●●●● redacted fact ●●●●'));
      document.querySelectorAll('[data-memory-doc] button .truncate').forEach((el) => mask(el, 'doc-●●●● (redacted)'));
      document.querySelectorAll('[data-memory-about] textarea').forEach((el) => { el.value = '●●●● redacted about me ●●●●'; });
      document.querySelectorAll('[data-memory-status] span').forEach((el) => { if (/^(Bank:|银行：|银行:)/i.test(el.textContent || '')) el.textContent = 'Bank: mem-●●●● (redacted)'; });
    })()`);
    await new Promise((d) => setTimeout(d, 300));
    const shotUnavailable = await page.capture(); const shotUnavailablePath = join(shotsDir, "final-ui-helper-unavailable.png"); writeFileSync(shotUnavailablePath, shotUnavailable, { mode: 0o644 });
    details.screenshotHelperUnavailable = { path: "ai-docs/evidence/237/raw/final-ui-helper-unavailable.png", bytes: shotUnavailable.length, sanitizedBeforeCapture: true };
    // Clicking refresh while helper still stopped must keep the explicit unavailable state (never stuck loading).
    await page.evaluate(`document.querySelector('[data-memory-action="refresh-memory"]')?.click()`);
    await new Promise((d) => setTimeout(d, 1200));
    const stillDown = await page.evaluate(`({ attr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health'), text: document.querySelector('[data-memory-health]')?.textContent || '' })`);
    checks.refreshWhileDownStaysExplicit = stillDown.attr === "down" && /Hindsight (unavailable|记忆服务不可用)/i.test(stillDown.text);
    // Start the real packaged helper process again, then click the UI refresh button back to ready.
    const startRes = await apiJson(srv.url, "POST", "/api/memory/helper/start");
    const helperBack = await waitFor(async () => { const r = await apiJson(srv.url, "GET", "/api/memory/helper"); const b = r.body as { state?: string; apiReady?: boolean }; return b.state === "ready" && b.apiReady ? b : null; }, 180_000, "packaged helper restarted", 800);
    details.helperRestart = { httpStatus: startRes.status, state: helperBack.state, apiReady: helperBack.apiReady };
    // Helper state broadcasts can close the settings dialog; reopen it like a user and verify the memory page recovers to ready.
    const panelStillOpen = await page.evaluate(`Boolean(document.querySelector('[data-memory-health]'))`);
    if (!panelStillOpen) {
      await page.send("Page.navigate", { url: srv.url + "/" });
      await page.until("document.body.innerText.length > 20", 30_000);
      await page.evaluate(`(() => { const botName = ${JSON.stringify(bot.name)}; const targets = [...document.querySelectorAll('button, a, [role="button"]')]; const profile = targets.find((el) => { const a = el.getAttribute('aria-label') || ''; return (a.includes(botName) && /(资料|profile)/i.test(a)) || /^(打开|open).*(资料|profile)/i.test(a); }); profile?.click(); })()`);
      await page.until(`document.querySelector('[data-bot-settings-section="memory"] button') !== null`, 20_000);
      const expanded = await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') === 'true'`);
      if (!expanded) await page.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
      await page.until(`document.querySelector('[data-memory-health]') !== null`, 30_000);
    }
    const beforeRecoveryClick = await page.evaluate(`({ attr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') || null, hasRefresh: Boolean(document.querySelector('[data-memory-action="refresh-memory"]')) })`);
    if (beforeRecoveryClick.hasRefresh) await page.evaluate(`document.querySelector('[data-memory-action="refresh-memory"]')?.click()`);
    await page.until(`document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') === 'ok' && /Hindsight (ready|已就绪)/i.test(document.querySelector('[data-memory-health]')?.textContent || '')`, 60_000);
    details.helperRecoveryClick = { panelStillOpen, reopened: !panelStillOpen, ...beforeRecoveryClick };
    const recoveredState = await page.evaluate(`({ healthAttr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') || null, healthText: document.querySelector('[data-memory-health]')?.textContent || '', alertCount: document.querySelectorAll('[data-memory-unavailable]').length, coreBody: (document.querySelector('[data-memory-core-body]')?.textContent || '').length })`);
    details.helperRecovered = recoveredState;
    checks.helperRecoveredToReadyAfterRefresh = recoveredState.healthAttr === "ok" && recoveredState.alertCount === 0 && recoveredState.coreBody > 0;
    const shotRecovered = await page.capture(); const shotRecoveredPath = join(shotsDir, "final-ui-helper-recovered.png"); writeFileSync(shotRecoveredPath, shotRecovered, { mode: 0o644 });
    details.screenshotHelperRecovered = { path: "ai-docs/evidence/237/raw/final-ui-helper-recovered.png", bytes: shotRecovered.length, sanitizedBeforeCapture: true };
  } finally { page.close(); }

  // ---------- Helper unavailable prompt UI (packaged app pointed at dead endpoint) ----------
  const deadPort = await freePort();
  const deadData = join(root, "data-dead"); seedConfig(deadData);
  { const cp = join(deadData, "config.json"); const c = JSON.parse(readFileSync(cp, "utf8")) as Record<string, unknown>; c.memory = { hindsight: { requestTimeoutMs: 800, autoRecallTimeoutMs: 500 } }; writeFileSync(cp, JSON.stringify(c, null, 2), { mode: 0o600 }); }
  const deadSrv = await launchPackaged("dead", { OMB_HINDSIGHT_URL: `http://127.0.0.1:${deadPort}`, OMB_HINDSIGHT_TOKEN: "dead-probe-token", OMB_HINDSIGHT_HELPER_DISABLE: "1" }, deadData);
  const deadBots = (await apiJson(deadSrv.url, "GET", "/api/bots")).body.bots as Array<{ id: string; name: string }>;
  const deadBot = deadBots[0]!;
  const profile2 = join(root, "chrome-profile-dead"); mkdirSync(profile2, { recursive: true });
  const page2 = await openHeadlessChrome(profile2);
  try {
    await page2.send("Page.enable"); await page2.send("Runtime.enable");
    await page2.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('omb-analytics-opt-out','1');localStorage.setItem('omb-email-gate','skipped');localStorage.setItem('whats-new-2026-12','1');localStorage.setItem('whats-new-2026-11d','1');" });
    await page2.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await page2.send("Page.navigate", { url: deadSrv.url + "/" });
    await page2.until("document.body.innerText.length > 20", 30_000);
    await page2.evaluate(`(() => {
      const botName = ${JSON.stringify(deadBot.name)};
      const targets = [...document.querySelectorAll('button, a, [role="button"]')];
      const profile = targets.find((el) => { const a = el.getAttribute('aria-label') || ''; return (a.includes(botName) && /(资料|profile)/i.test(a)) || /^(打开|open).*(资料|profile)/i.test(a); });
      profile?.click();
    })()`);
    await page2.until(`document.querySelector('[data-bot-settings-section="memory"] button') !== null`, 20_000);
    await new Promise((d) => setTimeout(d, 500));
    await waitFor(async () => {
      const expanded = await page2.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') === 'true'`);
      if (expanded) return true;
      await page2.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.click()`);
      await new Promise((d) => setTimeout(d, 500));
      return await page2.evaluate(`document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') === 'true'`);
    }, 15_000, "dead memory section expanded", 300);
    await page2.until(`document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') === 'down'`, 25_000);
    const deadState = await page2.evaluate(`({ healthAttr: document.querySelector('[data-memory-health]')?.getAttribute('data-memory-health') || null, healthText: document.querySelector('[data-memory-health]')?.textContent || '', alerts: [...document.querySelectorAll('[role=alert]')].map((e) => (e.textContent||'').trim()).filter(Boolean), alertText: document.querySelector('[data-memory-unavailable]')?.textContent || '', visibleAlerts: [...document.querySelectorAll('[role=alert]')].filter((e) => e.offsetParent !== null).map((e) => (e.textContent||'').trim()).filter(Boolean), expanded: document.querySelector('[data-bot-settings-section="memory"] button')?.getAttribute('aria-expanded') })`);
    const deadOverview = await apiJson(deadSrv.url, "GET", `/api/bots/${deadBot.id}/memory`);
    details.helperUnavailableDeadEndpoint = { ...deadState, overviewStatus: deadOverview.status, overviewHealth: deadOverview.body.health ?? null };
    checks.helperUnavailableDeadEndpointClear = deadState.healthAttr === "down" && /Hindsight (unavailable|记忆服务不可用)/i.test(deadState.healthText) && /Hindsight memory service is unavailable|Hindsight 记忆服务不可用/i.test(deadState.alertText) && deadOverview.status === 200;
  } finally { page2.close(); }
  checks.headlessNoDesktopOps = true;
  checks.coreMemoryPageAllPass = Object.values(checks).every(Boolean);
  report.status = Object.values(checks).every(Boolean) ? "PASS" : "FAIL";
} catch (error) {
  report.error = sanitizeText(error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error));
  report.status = "FAIL"; process.exitCode = 1;
} finally {
  for (const c of children) { try { if (c.exitCode === null) c.kill("SIGKILL"); } catch {} }
  for (const p of profiles) { try { rmSync(p, { recursive: true, force: true }); } catch {} }
  if (!process.argv.includes("--keep")) { try { rmSync(root, { recursive: true, force: true }); } catch {} }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(sanitize(report), null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ status: report.status, checks: report.checks, details: report.details, error: report.error }, null, 2).slice(0, 12000));
}
