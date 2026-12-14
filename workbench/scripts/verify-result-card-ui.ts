#!/usr/bin/env -S node --experimental-strip-types
// Verify the result card in the real headless renderer against the disposable fake-engine fixture:
// a page result and a text result appear after their turns, the card stays inside 1280px and 360px,
// the three main actions hit-test and work, and the method confirmation comes from the bot's name.
//
//   OMB_AGENT_BROWSER_PATH=... AGENT_BROWSER_EXECUTABLE_PATH=... \
//     node --experimental-strip-types scripts/verify-result-card-ui.ts --out ../ai-docs/evidence/189/ui
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { runControlOmbUi, agentBrowser, sessionEnv, type UiHandle } from "./testing/control-omb-ui.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { out: { type: "string" } } });
const out = resolve(values.out ?? join(ROOT, ".omb-scratch", "verify-result-card-ui"));
mkdirSync(out, { recursive: true });

interface LaunchHandle { ui: string; url: string; botId: string }
const ui = (handle: LaunchHandle, ...args: string[]) => runControlOmbUi([args[0]!, "--ui", handle.ui, ...args.slice(1)]) as Promise<any>;
const evaluate = async (handle: LaunchHandle, js: string): Promise<any> => {
  const result = await ui(handle, "eval", "--js", js);
  return result.result ?? result.data?.result;
};
const pause = (ms: number) => new Promise((resolvePause) => setTimeout(resolvePause, ms));
const assert = (condition: unknown, message: string): asserts condition => {
  if (!condition) throw new Error(`assertion failed: ${message}`);
};

async function waitFor(handle: LaunchHandle, expression: string, label: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(handle, `Boolean(${expression})`)) return;
    await pause(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const api = async (handle: LaunchHandle, method: string, path: string, body?: unknown): Promise<any> => {
  const response = await fetch(`${handle.url}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: handle.url },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value).slice(0, 400)}`);
  return value;
};

function launch(toolCallsPath: string): Promise<{ child: ChildProcess; handle: LaunchHandle }> {
  const child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts", "control-omb.ts"), "ui", "launch"], {
    cwd: ROOT,
    env: {
      ...process.env,
      FAKE_CLAUDE_TOOL_CALLS_FILE: toolCallsPath,
      FAKE_CLAUDE_REPLIES: JSON.stringify(["I made the weekly summary page.", "Key points\nDecide by Friday.\nSend the recap."]),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolveLaunch, reject) => {
    let text = "", errors = "";
    child.stderr!.on("data", (chunk) => { errors += String(chunk); });
    child.stdout!.on("data", (chunk) => {
      text += String(chunk);
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end < start) return;
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        if (parsed.ui) resolveLaunch({ child, handle: { ui: parsed.ui, url: parsed.url, botId: parsed.botId } });
      } catch {
      }
    });
    child.once("exit", (code) => reject(new Error(`ui launch exited ${code}: ${text.slice(-500)} ${errors.slice(-1000)}`)));
  });
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGINT");
  await new Promise<void>((resolveStop) => child.once("exit", () => resolveStop()));
}

const screenshot = async (handle: LaunchHandle, name: string) => {
  await ui(handle, "screenshot", "--out", join(out, `${name}.png`));
  return `${name}.png`;
};

async function sendAndSettle(handle: LaunchHandle, text: string, expect: (message: any) => boolean, label: string) {
  const bots = await api(handle, "GET", "/api/bots");
  const bot = bots.bots.find((one: any) => one.id === handle.botId);
  const threadId = bot.threadId;
  await api(handle, "POST", `/api/bots/${handle.botId}/messages`, { threadId, text, sendId: `result-card-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const list = await api(handle, "GET", "/api/bots");
    const current = list.bots.find((one: any) => one.id === handle.botId);
    const messages = current?.messages ?? [];
    if (current && !current.busy && messages.some(expect)) return messages;
    await pause(150);
  }
  const list = await api(handle, "GET", "/api/bots");
  const current = list.bots.find((one: any) => one.id === handle.botId);
  const full = await api(handle, "GET", `/api/threads/${threadId}/messages`).catch((error) => ({ error: String(error) }));
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify({ threadId, botThread: current?.threadId, botMessages: (current?.messages ?? []).slice(-6), full }).slice(0, 2400)}`);
}

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:16px;font-family:system-ui,sans-serif;color:var(--color-text-primary);background:var(--color-background-primary)}
h2{margin:0 0 8px;font-size:18px}p{margin:4px 0;font-size:14px}
</style></head><body><h2>Weekly summary</h2><p>Three decisions and two open questions.</p><p>Next check-in: Friday.</p></body></html>`;

const geometry = (handle: LaunchHandle) => evaluate(handle, `(() => {
  const cards = [...document.querySelectorAll('[data-result-card]')];
  return JSON.stringify(cards.map((card) => {
    card.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = card.getBoundingClientRect();
    const primary = [...card.querySelectorAll('[data-result-primary]')].map((button) => {
      const b = button.getBoundingClientRect();
      const x = b.left + b.width / 2, y = b.top + b.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { action: button.getAttribute('data-result-primary'), label: button.textContent.trim(),
        rect: { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) },
        hit: Boolean(hit && (hit === button || button.contains(hit))) };
    });
    const text = card.innerText;
    return {
      kind: card.getAttribute('data-result-card'), name: card.querySelector('[data-result-name]')?.textContent ?? '',
      summary: card.querySelector('[data-result-summary]')?.textContent ?? '', text,
      rect: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) },
      width: Math.round(r.width), fitsViewport: r.left >= -0.5 && r.right <= innerWidth + 0.5,
      overflowX: card.scrollWidth > card.clientWidth + 1, primary,
      moreVisible: Boolean(card.querySelector('[data-result-more]')),
      footerCount: card.querySelectorAll('[data-page-footer]').length,
    };
  }));
})()`).then((raw: string) => JSON.parse(raw));

const measurePage = (handle: LaunchHandle) => evaluate(handle, `JSON.stringify({
  innerWidth, innerHeight,
  documentScrollWidth: document.documentElement.scrollWidth,
  bodyScrollWidth: document.body.scrollWidth,
  horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
  cardBanned: [...document.querySelectorAll('[data-result-card]')].map((card) => card.innerText).join(' ').match(/端口|连线|节点|工作流|workflow|canvas|routine|provider|token/gi) ?? [],
  portLike: document.querySelectorAll('[data-result-card] [data-port], [data-result-card] [data-edge], [data-result-card] [data-node]').length,
})`).then((raw: string) => JSON.parse(raw));

const scratch = mkdtempSync(join(tmpdir(), "omb-result-card-"));
const toolCalls = join(scratch, "tool-calls.json");
writeFileSync(toolCalls, JSON.stringify({
  "Make the weekly page": [{ name: "show_html", server: "agents", input: { title: "Weekly summary", html: PAGE, fallback_text: "Three decisions and two open questions." } }],
}));
const { child, handle } = await launch(toolCalls);
const evidence: Record<string, unknown> = {
  ticket: 189,
  environment: {
    url: handle.url,
    browser: process.env.AGENT_BROWSER_EXECUTABLE_PATH ? "pinned test Chrome (env-provided)" : "(agent-browser default)",
    mode: "headless real renderer + fake-engine fixture",
    note: "Not a packaged desktop-app cold run; the fixture's scripted Claude engine produced the page and text results.",
  },
  startedAt: new Date().toISOString(),
};
try {
  const threadId = (await api(handle, "GET", "/api/bots")).bots.find((one: any) => one.id === handle.botId).threadId;
  await waitFor(handle, "document.querySelector('[data-new-thread]')", "the chat shell");
  evidence.fixtureSetup = await api(handle, "PATCH", `/api/bots/${handle.botId}`, { browser: false }).then(() => ({ browser: false }));
  const browser = JSON.parse(readFileSync(handle.ui, "utf8")) as UiHandle;
  const setViewport = (width: number, height: number) => agentBrowser(browser.binary, sessionEnv(browser), ["set", "viewport", String(width), String(height)]);
  await setViewport(1280, 900);

  await sendAndSettle(handle, "Make the weekly page", (message) => message.kind === "app" && message.app?.title === "Weekly summary", "the page result");
  await waitFor(handle, "document.querySelector('[data-result-card=\"page\"]')", "the page result card");
  await waitFor(handle, "document.querySelector('[data-result-card=\"page\"] [data-app][data-app-state=live]')", "the embedded page preview", 60_000);
  await sendAndSettle(handle, "Write the key points", (message) => message.kind === "text" && message.turnTerminal === true && String(message.text).startsWith("Key points"), "the text result");
  await waitFor(handle, "document.querySelector('[data-result-card=\"text\"]')", "the text result card");
  await pause(250);

  evidence.desktop1280 = { measure: await measurePage(handle), cards: await geometry(handle) };
  await evaluate(handle, `document.querySelector('[data-result-card="page"]')?.scrollIntoView({ block: 'start', inline: 'nearest' }); true`);
  await pause(100);
  (evidence.desktop1280 as any).screenshot = await screenshot(handle, "desktop-1280");
  assert((evidence.desktop1280 as any).measure.horizontalOverflow === false, "no horizontal overflow at 1280px");
  assert((evidence.desktop1280 as any).measure.portLike === 0, "no port/edge/node elements on the card");
  assert((evidence.desktop1280 as any).measure.cardBanned.length === 0, "no banned words on the card");
  const desktopCards = (evidence.desktop1280 as any).cards as any[];
  assert(desktopCards.length === 2, "page and text result cards both rendered");
  for (const card of desktopCards) {
    assert(card.fitsViewport && !card.overflowX, `${card.kind} card fits 1280px`);
    assert(card.name && card.summary, `${card.kind} card has a name and one-line result`);
    assert(card.primary.length === 3, `${card.kind} card has exactly three main actions`);
    assert(card.primary.every((button: any) => button.hit), `${card.kind} main actions hit-test at 1280px`);
    assert(card.footerCount === 0, `${card.kind} card hides the inner page footer`);
  }

  await evaluate(handle, `[...document.querySelectorAll('[data-result-card="page"] [data-result-primary="open"]')][0].click(); true`);
  await waitFor(handle, "document.querySelector('[data-page-fullscreen]')", "the page pane opened from the result card", 30_000);
  evidence.pageOpen = await evaluate(handle, `JSON.stringify({ pane: Boolean(document.querySelector('[data-page-fullscreen]')), label: document.querySelector('[data-result-card="page"] [data-result-primary="open"]').textContent.trim() })`).then((raw: string) => JSON.parse(raw));
  await evaluate(handle, `document.querySelector('[data-result-card="page"] [data-result-primary="open"]').click(); true`);
  await waitFor(handle, "!document.querySelector('[data-page-fullscreen]')", "the page pane closed from the result card");

  await evaluate(handle, `document.querySelector('[data-result-card="page"] [data-result-more-toggle]').click(); true`);
  await waitFor(handle, "document.querySelector('[data-result-card=\"page\"] [data-result-more]')", "the More menu");
  evidence.moreMenu = await evaluate(handle, `(() => { const item = document.querySelector('[data-result-card="page"] [data-result-more] [data-result-save-file]'); const r = item.getBoundingClientRect(); const x = r.left + r.width/2, y = r.top + r.height/2; const hit = document.elementFromPoint(x, y); return JSON.stringify({ present: Boolean(item), label: item.textContent.trim(), hit: Boolean(hit && (hit === item || item.contains(hit))), fits: r.left >= 0 && r.right <= innerWidth }); })()`).then((raw: string) => JSON.parse(raw));
  assert((evidence.moreMenu as any).present && (evidence.moreMenu as any).hit, "Save as one file is inside More and clickable");
  await evaluate(handle, `document.querySelector('[data-result-card="page"] [data-result-more-toggle]').click(); true`);

  await evaluate(handle, `document.querySelector('[data-result-card="page"] [data-result-primary="save-method"]').click(); true`);
  await waitFor(handle, "document.querySelector('[data-result-card=\"page\"] [data-result-method-draft]')", "the method draft panel");
  evidence.methodDraft = await evaluate(handle, `JSON.stringify({ name: document.querySelector('[data-result-card="page"] [data-result-method-draft]').getAttribute('data-proposed-name'), buttons: [...document.querySelectorAll('[data-result-card="page"] [data-result-method-draft] button')].map((b) => b.textContent.trim()), selects: document.querySelectorAll('[data-result-card="page"] [data-result-method-draft] select').length, inputs: document.querySelectorAll('[data-result-card="page"] [data-result-method-draft] input').length, note: document.querySelector('[data-result-card="page"] [data-result-method-note]').textContent })`).then((raw: string) => JSON.parse(raw));
  assert(Boolean((evidence.methodDraft as any).name), "bot proposed a method name");
  assert((evidence.methodDraft as any).buttons.length === 2, "method draft offers only confirm and cancel");
  assert((evidence.methodDraft as any).selects === 0 && (evidence.methodDraft as any).inputs === 0, "method draft has no category or text input");
  await evaluate(handle, `document.querySelector('[data-result-card="page"] [data-result-method-cancel]').click(); true`);
  await waitFor(handle, "!document.querySelector('[data-result-card=\"page\"] [data-result-method-draft]')", "the method draft closed");

  await evaluate(handle, `document.querySelector('[data-result-card="text"] [data-result-primary="open"]').click(); true`);
  await waitFor(handle, "document.querySelector('[data-result-reader]')", "the text reader");
  evidence.textReader = await evaluate(handle, `(() => { const r = document.querySelector('[data-result-reader]').getBoundingClientRect(); return JSON.stringify({ open: true, fits: r.left >= 0 && r.right <= innerWidth, text: document.querySelector('[data-result-reader]').innerText }); })()`).then((raw: string) => JSON.parse(raw));
  assert((evidence.textReader as any).fits, "the text reader fits the viewport");
  await evaluate(handle, `document.querySelector('[data-result-reader-close]').click(); true`);
  await waitFor(handle, "!document.querySelector('[data-result-reader]')", "the text reader closed");

  await setViewport(360, 800);
  await pause(400);
  evidence.mobile360 = { measure: await measurePage(handle), cards: await geometry(handle) };
  await evaluate(handle, `document.querySelector('[data-result-card="page"]')?.scrollIntoView({ block: 'start', inline: 'nearest' }); true`);
  await pause(100);
  (evidence.mobile360 as any).screenshot = await screenshot(handle, "mobile-360");
  assert((evidence.mobile360 as any).measure.horizontalOverflow === false, "no horizontal overflow at 360px");
  assert((evidence.mobile360 as any).measure.portLike === 0, "no port/edge/node elements on the card at 360px");
  const mobileCards = (evidence.mobile360 as any).cards as any[];
  assert(mobileCards.length === 2, "both cards still render at 360px");
  for (const card of mobileCards) {
    assert(card.fitsViewport && !card.overflowX, `${card.kind} card fits 360px`);
    assert(card.primary.length === 3, `${card.kind} card keeps three main actions at 360px`);
    assert(card.primary.every((button: any) => button.hit), `${card.kind} main actions hit-test at 360px`);
  }
  await evaluate(handle, `document.querySelector('[data-result-card="text"] [data-result-primary="open"]').click(); true`);
  await waitFor(handle, "document.querySelector('[data-result-reader]')", "the text reader at 360px");
  evidence.mobileReader = await evaluate(handle, `(() => { const r = document.querySelector('[data-result-reader] > [role=dialog]').getBoundingClientRect(); return JSON.stringify({ left: r.left, right: r.right, width: r.width, fits: r.left >= 0 && r.right <= innerWidth }); })()`).then((raw: string) => JSON.parse(raw));
  assert((evidence.mobileReader as any).fits, "the reader fits 360px");
  await evaluate(handle, `document.querySelector('[data-result-reader-close]').click(); true`);

  const beforeRerun = await api(handle, "GET", `/api/threads/${threadId}/messages`);
  await evaluate(handle, `document.querySelector('[data-result-card="text"] [data-result-primary="run-again"]').click(); true`);
  const deadline = Date.now() + 15_000;
  let afterRerun = beforeRerun;
  while (Date.now() < deadline) {
    afterRerun = await api(handle, "GET", `/api/threads/${threadId}/messages`);
    const userCount = (afterRerun.messages ?? []).filter((message: any) => message.role === "user").length;
    const beforeCount = (beforeRerun.messages ?? []).filter((message: any) => message.role === "user").length;
    if (userCount > beforeCount) break;
    await pause(150);
  }
  evidence.rerun = {
    beforeUsers: (beforeRerun.messages ?? []).filter((message: any) => message.role === "user").length,
    afterUsers: (afterRerun.messages ?? []).filter((message: any) => message.role === "user").length,
    lastUserText: [...(afterRerun.messages ?? [])].reverse().find((message: any) => message.role === "user")?.text,
  };
  assert((evidence.rerun as any).afterUsers > (evidence.rerun as any).beforeUsers, "Run again sent the same task");
  assert((evidence.rerun as any).lastUserText === "Write the key points", "Run again sent the same request text");

  evidence.console = await ui(handle, "console").catch(() => null);
  evidence.finishedAt = new Date().toISOString();
  evidence.ok = true;
  writeFileSync(join(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, out }));
} catch (error) {
  evidence.ok = false;
  evidence.error = error instanceof Error ? error.message : String(error);
  writeFileSync(join(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.error(JSON.stringify({ ok: false, error: evidence.error, out }, null, 2));
  process.exitCode = 1;
} finally {
  await stop(child);
  rmSync(scratch, { recursive: true, force: true });
}
