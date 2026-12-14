#!/usr/bin/env -S node --experimental-strip-types
// Verify #171's empty-conversation start in the real Workbench renderer against the disposable fake-engine fixture:
// one default once task, three editable samples, no blank message box, one click fills the whole default sentence,
// sending works and reaches a first reply, and the first-task path creates no routine and shows no routine editor.
//
//   OMB_AGENT_BROWSER_PATH=... AGENT_BROWSER_EXECUTABLE_PATH=... \
//     node --experimental-strip-types scripts/verify-start-tasks-ui.ts --out ../ai-docs/evidence/171/ui
//
// Needs the pinned test browser (as `control-omb ui launch`). The fixture's bot has browser=false for this run so the
// sandboxed test host's process-table restriction cannot interrupt the engine turn; it is not a product change.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runControlOmbUi } from "./testing/control-omb-ui.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { out: { type: "string" } } });
const out = resolve(values.out ?? join(ROOT, ".omb-scratch", "verify-start-tasks-ui"));
mkdirSync(out, { recursive: true });

interface Handle { ui: string; url: string; botId: string }
const ui = (handle: Handle, ...args: string[]) => runControlOmbUi([args[0]!, "--ui", handle.ui, ...args.slice(1)]) as Promise<any>;
const evaluate = async (handle: Handle, js: string): Promise<any> => {
  const result = await ui(handle, "eval", "--js", js);
  return result.result ?? result.data?.result;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (condition: unknown, message: string): asserts condition => {
  if (!condition) throw new Error(`assertion failed: ${message}`);
};

async function waitFor(handle: Handle, expression: string, label: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(handle, `Boolean(${expression})`)) return;
    await pause(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function clickByRole(handle: Handle, role: string, contains: string): Promise<void> {
  const snap = await ui(handle, "snapshot", "--interactive");
  const refs = (snap.refs ?? snap.data?.refs ?? {}) as Record<string, { name?: string; role?: string }>;
  const hit = Object.entries(refs).find(([, value]) => value.role === role && String(value.name ?? "").includes(contains));
  if (!hit) throw new Error(`no ${role} matching ${JSON.stringify(contains)} in snapshot: ${JSON.stringify(Object.entries(refs).filter(([,v])=>v.role===role).map(([k,v])=>[k,v.name]).slice(0,40))}`);
  await ui(handle, "click", "--ref", `@${hit[0]}`);
}
const clickByRoleName = (handle: Handle, contains: string) => clickByRole(handle, "button", contains);

const api = async (handle: Handle, method: string, path: string, body?: unknown): Promise<any> => {
  const response = await fetch(`${handle.url}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value)}`);
  return value;
};

function launch(): Promise<{ child: ChildProcess; handle: Handle }> {
  const child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts", "control-omb.ts"), "ui", "launch"], {
    cwd: ROOT,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let text = "";
    child.stdout!.on("data", (chunk) => {
      text += String(chunk);
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end < start) return;
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        if (parsed.ui) resolve({ child, handle: { ui: parsed.ui, url: parsed.url, botId: parsed.botId } });
      } catch {
      }
    });
    child.once("exit", (code) => reject(new Error(`ui launch exited ${code}: ${text.slice(-500)}`)));
  });
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGINT");
  await new Promise<void>((resolve) => child.once("exit", () => resolve()));
}

const screenshot = async (handle: Handle, name: string) => {
  await ui(handle, "screenshot", "--out", join(out, `${name}.png`));
  return `${name}.png`;
};

const readBot = async (handle: Handle, botId: string) => JSON.parse(await evaluate(handle, `fetch('/api/bots').then(r=>r.json()).then(d=>{
  const b=d.bots.find((one)=>one.id===${JSON.stringify(botId)});
  return JSON.stringify({ id:b.id, name:b.name, busy:b.busy, threadId:b.threadId, messages:b.messages ?? [] });
})`));

const emptyState = (handle: Handle) => evaluate(handle, `JSON.stringify({
  empty: document.querySelectorAll('[data-empty-chat]').length,
  defaultTasks: document.querySelectorAll('[data-default-task]').length,
  samples: document.querySelectorAll('[data-sample-task]').length,
  sampleIds: [...document.querySelectorAll('[data-sample-task]')].map((one)=>one.getAttribute('data-sample-task')),
  textareas: document.querySelectorAll('main textarea').length,
  composers: document.querySelectorAll('[data-tour="composer"]').length,
  dialogs: document.querySelectorAll('[role="dialog"]').length,
  routineEditor: /New routine|Create routine|New automation|Create automation|新建议行任务|创建例行任务/.test(document.body.innerText),
  bodyText: document.body.innerText.slice(0, 1600),
  value: document.querySelector('main textarea')?.value ?? null,
  sendReady: Boolean(document.querySelector('[data-composer-send]') && !document.querySelector('[data-composer-send]').disabled),
})`).then((raw: string) => JSON.parse(raw));

const BANNED = /\bcron\b|工作流|提示词|workflow|prompt|routine/i;

const { child, handle } = await launch();
const evidence: Record<string, unknown> = {
  ticket: 171,
  environment: {
    url: handle.url,
    browser: process.env.AGENT_BROWSER_EXECUTABLE_PATH ? "test browser (env-provided)" : "(agent-browser default)",
    mode: "headless real renderer + fake-engine fixture",
    note: "Not a packaged desktop-app cold run; the fixture's scripted Claude engine is used for the timing.",
  },
  startedAt: new Date().toISOString(),
};
try {
  await waitFor(handle, "document.querySelector('[data-new-thread]')", "the chat shell");
  evidence.fixtureSetup = await api(handle, "PATCH", `/api/bots/${handle.botId}`, { browser: false }).then(() => ({ browser: false }));

  const routinesBefore = await api(handle, "GET", "/api/routines");
  evidence.routinesBefore = { count: routinesBefore.routines?.length ?? 0 };

  // Empty conversation start.
  await clickByRoleName(handle, "New thread");
  await waitFor(handle, "document.querySelector('[data-empty-chat]')", "the empty start");
  const initial = await emptyState(handle);
  evidence.initial = {
    defaultTasks: initial.defaultTasks,
    samples: initial.samples,
    sampleIds: initial.sampleIds,
    textareas: initial.textareas,
    composers: initial.composers,
    routineEditor: initial.routineEditor,
    bannedMatches: initial.bodyText.match(BANNED)?.filter(Boolean) ?? [],
    hasAskWhatToType: /What should I type|我该输入什么/.test(initial.bodyText),
    screenshot: await screenshot(handle, "empty-start"),
  };
  assert(initial.defaultTasks === 1, "exactly one default task card");
  assert(initial.samples === 3, "exactly three editable samples");
  assert(initial.textareas === 0 && initial.composers === 0, "no blank message box in the empty state");
  assert(initial.routineEditor === false, "no routine creation UI in the empty state");
  assert(evidence.initial.bannedMatches.length === 0, "no banned terminology in default/sample copy");
  assert(evidence.initial.hasAskWhatToType === false, "no 'what should I type' copy");

  // One click on the default task fills the whole sentence.
  const clickedAt = Date.now();
  await clickByRoleName(handle, "Turn this week's chats into one page");
  await waitFor(handle, "document.querySelector('main textarea') && document.querySelector('main textarea').value.length > 0", "the filled composer");
  const filledAt = Date.now();
  const filled = await emptyState(handle);
  evidence.defaultFill = {
    clickToFilledMs: filledAt - clickedAt,
    value: filled.value,
    textareas: filled.textareas,
    sendReady: filled.sendReady,
    screenshot: await screenshot(handle, "default-filled"),
  };
  assert(filled.value === "Turn this week's chats into a one-page summary, now.", "the whole default sentence is in the composer");
  assert(filled.sendReady, "the send button is ready after one click");

  // Send the filled sentence and wait for the first reply.
  const sentAt = Date.now();
  await clickByRoleName(handle, "Send message");
  let bot: any = null;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    bot = await readBot(handle, handle.botId);
    const userSent = bot.messages.some((message: any) => message.role === "user" && message.text === filled.value);
    const replied = bot.messages.some((message: any) => message.role === "bot" && message.kind === "text" && message.turnSucceeded === true);
    if (userSent && replied && !bot.busy) break;
    await pause(100);
  }
  const repliedAt = Date.now();
  bot = await readBot(handle, handle.botId);
  const userSent = bot.messages.some((message: any) => message.role === "user" && message.text === filled.value);
  const reply = bot.messages.findLast((message: any) => message.role === "bot" && message.kind === "text" && message.turnSucceeded === true);
  assert(userSent, "the default sentence was sent");
  assert(Boolean(reply), "a first bot reply arrived");
  evidence.defaultResult = {
    clickToFirstReplyMs: repliedAt - clickedAt,
    sendToFirstReplyMs: repliedAt - sentAt,
    replyText: reply.text,
    sentText: filled.value,
    routineEditorBeforeReply: /New routine|Create routine|New automation|Create automation|新建议行任务|创建例行任务/.test(await evaluate(handle, "document.body.innerText")),
    screenshot: await screenshot(handle, "first-result"),
  };

  const routinesAfter = await api(handle, "GET", "/api/routines");
  evidence.routinesAfter = { count: routinesAfter.routines?.length ?? 0, created: Math.max(0, (routinesAfter.routines?.length ?? 0) - (routinesBefore.routines?.length ?? 0)) };
  assert(evidence.routinesAfter.created === 0, "the first task created no routine");
  assert(evidence.defaultResult.routineEditorBeforeReply === false, "no routine creation UI appeared before the first result");

  // Samples: each opens an editable parameter form; edit one and put the composed sentence into the composer.
  await clickByRoleName(handle, "Open Pepper's profile");
  await waitFor(handle, "[...document.querySelectorAll('button')].some((b)=>b.textContent.trim()==='New conversation')", "the bot panel's new conversation");
  await clickByRoleName(handle, "New conversation");
  await waitFor(handle, "document.querySelector('[data-empty-chat]')", "the empty start again");
  const sampleEvidence: Array<Record<string, unknown>> = [];
  for (const title of ["Write an email", "Make a message clearer", "Plan a day"]) {
    await clickByRoleName(handle, title);
    await waitFor(handle, "document.querySelector('[data-sample-editor]')", `the ${title} editor`);
    const params = await evaluate(handle, `JSON.stringify([...document.querySelectorAll('[data-sample-editor] [data-param]')].map((el)=>({ id: el.getAttribute('data-param'), value: el.value })))`);
    sampleEvidence.push({ title, params: JSON.parse(params) });
    await clickByRoleName(handle, "Back");
    await waitFor(handle, "!document.querySelector('[data-sample-editor]')", "back to the samples");
  }
  await clickByRoleName(handle, "Write an email");
  await waitFor(handle, "document.querySelector('[data-sample-editor=\"email\"]')", "the email editor");
  await evaluate(handle, "(() => { const el=document.querySelector('[data-param=\"recipient\"]'); el.focus(); el.select(); return true; })()");
  await ui(handle, "press", "--keys", "Backspace");
  await ui(handle, "type", "--name", "Recipient", "--text", "Lin");
  const editorScreenshot = await screenshot(handle, "sample-editor-edited");
  await clickByRoleName(handle, "Put it in the message box");
  await waitFor(handle, "document.querySelector('main textarea') && document.querySelector('main textarea').value.includes('Lin')", "the edited sample in the composer");
  const edited = await emptyState(handle);
  evidence.samples = {
    inspected: sampleEvidence,
    editedValue: edited.value,
    editorScreenshot,
    screenshot: await screenshot(handle, "sample-edited"),
  };
  assert(edited.value === "Write an email to Lin about moving Friday's check-in to the afternoon. Tone: friendly and clear.", "the edited parameter is in the filled sentence");

  evidence.console = await ui(handle, "console").catch(() => null);
  evidence.finishedAt = new Date().toISOString();
  evidence.ok = true;
  writeFileSync(join(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, out, clickToFilledMs: evidence.defaultFill && (evidence.defaultFill as any).clickToFilledMs, clickToFirstReplyMs: evidence.defaultResult && (evidence.defaultResult as any).clickToFirstReplyMs }));
} catch (error) {
  evidence.ok = false;
  evidence.error = error instanceof Error ? error.message : String(error);
  writeFileSync(join(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.error(JSON.stringify({ ok: false, error: evidence.error, out }, null, 2));
  process.exitCode = 1;
} finally {
  await stop(child);
}
