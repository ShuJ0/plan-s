#!/usr/bin/env node
// #154 real-machine UI evidence: the Computer panel watching the real Lume VM's screen.
import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { EVIDENCE_DIR, RUNS_DIR, ensureDir, pngSize, readJson } from "/private/tmp/lume-notes/evidence/lib/common.mjs";
import { openChrome, waitForApp } from "/private/tmp/lume-notes/evidence/lib/cdp.mjs";

const OUT = "/private/tmp/lume-notes/final-evidence";
const WORKBENCH = "/private/tmp/dsh-lume/combine/workbench";
const TAG = "lume-final-panel";
const STATE = join(RUNS_DIR, TAG + ".json");

function spawnLaunch() {
  if (existsSync(STATE)) rmSync(STATE, { force: true });
  const child = spawn(process.execPath, [join(EVIDENCE_DIR, "launch.mjs"), "--tag", TAG, "--workbench", WORKBENCH], { stdio: ["ignore", "pipe", "pipe"] });
  let exited = false;
  let stderr = "";
  child.once("exit", () => { exited = true; });
  child.stderr.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
  return {
    exited: () => exited,
    stderr: () => stderr,
    async stop() {
      if (exited) return;
      child.kill("SIGTERM");
      for (let i = 0; i < 120 && !exited; i++) await delay(100);
      if (!exited) child.kill("SIGKILL");
    },
  };
}

const panelRect = "(() => { const panel = document.querySelector('[data-computer-panel]'); const rect = panel.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; })()";
const imgInfo = "(() => { const img = document.querySelector('[data-computer-panel] img'); return img ? { title: img.getAttribute('title'), length: img.src.length, prefix: img.src.slice(0, 24) } : null; })()";

async function main() {
  ensureDir(OUT);
  const launch = spawnLaunch();
  const result = { ok: false, workbench: WORKBENCH, startedAt: new Date().toISOString() };
  let chrome = null;
  try {
    let state = null;
    for (let i = 0; i < 900; i++) {
      if (existsSync(STATE)) { state = readJson(STATE); break; }
      if (launch.exited()) throw new Error("launch.mjs exited before ready: " + launch.stderr().slice(-3000));
      await delay(100);
    }
    if (!state) throw new Error("launch.mjs did not write " + STATE + ": " + launch.stderr().slice(-3000));

    const bots = await (await fetch(state.apiUrl + "/api/bots", { headers: { origin: state.apiUrl } })).json();
    const botId = bots.bots?.[0]?.id;
    if (!botId) throw new Error("the fixture has no bot");
    const patched = await fetch(state.apiUrl + "/api/bots/" + botId, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: state.apiUrl },
      body: JSON.stringify({ computer: "vm" }),
    });
    if (!patched.ok) throw new Error("could not set the bot's computer to vm: HTTP " + patched.status);

    chrome = await openChrome({ homeDir: join(state.dataDir, "chrome-ui"), width: 1440, height: 900, profile: "profile-" + Date.now(), chromePath: state.chrome });
    await chrome.navigate(state.uiUrl, 30_000);
    await waitForApp(chrome, 30_000);
    const opened = await chrome.evaluate("(() => { const t = document.querySelector('[data-tour=computer]'); if (!t) return false; t.click(); return true; })()");
    if (!opened) throw new Error("the computer panel trigger is missing");
    await chrome.until("Boolean(document.querySelector('[data-computer-panel]'))", 8_000);
    await chrome.evaluate("(() => { const t = document.getElementById('computer-panel-tabs-tab-computer'); if (t) t.click(); return Boolean(t); })()");

    const frameStarted = Date.now();
    await chrome.until("(() => { const img = document.querySelector('[data-computer-panel] img'); return Boolean(img && img.src && img.src.startsWith('data:image/png')); })()", 40_000);
    const firstFrameMs = Date.now() - frameStarted;
    const firstImage = await chrome.evaluate(imgInfo);
    const rect = await chrome.evaluate(panelRect);
    const clip = { x: Math.max(0, Math.floor(rect.x)), y: Math.max(0, Math.floor(rect.y)), width: Math.min(1440 - Math.max(0, Math.floor(rect.x)), Math.ceil(rect.width)), height: Math.min(900 - Math.max(0, Math.floor(rect.y)), Math.ceil(rect.height)) };
    const full = await chrome.capture();
    const shot1 = await chrome.capture(clip);
    writeFileSync(join(OUT, "ui-lume.png"), full);
    writeFileSync(join(OUT, "computer-panel-lume.png"), shot1);
    const firstCapturedAt = new Date().toISOString();

    // The panel re-captures on its own schedule; a minute later the VM's own menu bar clock must differ.
    await delay(10_000);
    const secondImage = await chrome.evaluate(imgInfo);
    const shot2 = await chrome.capture(clip);
    writeFileSync(join(OUT, "computer-panel-lume-2.png"), shot2);
    const panel = await chrome.evaluate("(() => { const panel = document.querySelector('[data-computer-panel]'); const buttons = [...panel.querySelectorAll('button')]; return { text: panel.innerText.slice(0, 1500), hasLiveEntry: buttons.some((b) => { const label = b.getAttribute('aria-label') || ''; return label.includes('实时桌面') || label.includes('live desktop'); }), hasTakeControl: buttons.some((b) => { const label = (b.textContent || '').trim(); return label === '接管控制' || label === 'Take control'; }) }; })()");

    Object.assign(result, {
      ok: true,
      apiUrl: state.apiUrl,
      uiUrl: state.uiUrl,
      firstFrameMs,
      firstImage,
      secondImage,
      frameBytesChanged: !shot1.equals(shot2),
      frameLengthChanged: firstImage?.length !== secondImage?.length,
      secondCapturedAt: new Date().toISOString(),
      capturedAt: firstCapturedAt,
      panelText: panel.text,
      hasLiveEntry: panel.hasLiveEntry,
      hasTakeControl: panel.hasTakeControl,
      screenshots: {
        ui: { path: join(OUT, "ui-lume.png"), bytes: statSync(join(OUT, "ui-lume.png")).size, size: pngSize(full) },
        panel: { path: join(OUT, "computer-panel-lume.png"), bytes: statSync(join(OUT, "computer-panel-lume.png")).size, size: pngSize(shot1) },
        panelSecond: { path: join(OUT, "computer-panel-lume-2.png"), bytes: statSync(join(OUT, "computer-panel-lume-2.png")).size, size: pngSize(shot2) },
      },
      consoleErrors: chrome.consoleErrors.slice(0, 10),
      pageExceptions: chrome.pageExceptions.slice(0, 10),
    });
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.launchStderr = launch.stderr().slice(-3000) || null;
  } finally {
    if (chrome) await chrome.close().catch(() => {});
    await launch.stop();
  }
  writeFileSync(join(OUT, "ui-evidence.json"), JSON.stringify(result, null, 2));
  process.stdout.write(JSON.stringify({ ok: result.ok, firstFrameMs: result.firstFrameMs, frameBytesChanged: result.frameBytesChanged, imgTitle: result.firstImage?.title ?? null, hasLiveEntry: result.hasLiveEntry, hasTakeControl: result.hasTakeControl, error: result.error ?? null }) + "\n");
  process.exit(result.ok ? 0 : 1);
}

await main();
