// Assert the first-run workflow against a handle from `control-omb ui launch`.
// The handle gate refuses live-app URLs and stopped fixtures. All profile,
// bot and onboarding writes below stay inside that launch's disposable home.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runControlOmb } from "./control-omb.ts";
import { agentBrowser, sessionEnv } from "./testing/control-omb-ui.ts";
import { TOUR_STEPS } from "../src/lib/guided-tour.ts";
import { normalModeCopyViolations } from "../src/lib/normal-mode-vocabulary.ts";

const handle = process.argv[2];
if (!handle) throw new Error("Usage: node --experimental-strip-types scripts/verify-onboarding-ui.ts /path/to/fixture/ui.json");
const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", handle, ...args]) as Promise<Record<string, any>>;
const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
const click = async (name: string) => {
  // Let the 320ms spotlight transition land before sending a real pointer
  // click; the browser CLI does not wait for moving controls to stabilize.
  await delay(400);
  return ui("click", "--name", name);
};
const type = (name: string, text: string) => ui("type", "--name", name, "--text", text);
const snapshot = async () => (await ui("snapshot")).snapshot as string;
const config = () => evaluate("fetch('/api/config').then(r => r.json())");
const poll = async (read: () => Promise<unknown>, expected: unknown, label: string) => {
  const end = Date.now() + 15_000;
  let result;
  do {
    result = await read();
    if (JSON.stringify(result) === JSON.stringify(expected)) return;
    await delay(100);
  } while (Date.now() < end);
  assert.deepEqual(result, expected, label);
};
const textVisible = (text: string) => poll(async () => (await snapshot()).includes(text), true, text);
const evidence = resolve(".omb-scratch/verify-evidence/onboarding");
mkdirSync(evidence, { recursive: true });
const screenshot = (name: string) => ui("screenshot", "--out", resolve(evidence, `${name}.png`));
const openSettings = async () => {
  // Replay app tour lives in Advanced mode's app page (shown as This browser in the browser fixture) and the profile
  // menu leading to Settings only exists there; turn it on without losing the current page.
  await evaluate("localStorage.setItem('omb-advanced-mode','1'); window.dispatchEvent(new StorageEvent('storage',{key:'omb-advanced-mode',storageArea:localStorage})); true");
  await delay(300);
  if ((await snapshot()).includes("Onboarding fixture")) await click("Onboarding fixture");
  await click("Settings");
  await textVisible("Close settings");
  await delay(200);
  if (!(await snapshot()).includes("Replay app tour")) {
    await evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('This browser'))?.click(); true");
  }
  await textVisible("Replay app tour");
};
const holdConfigWrite = () => evaluate(`(() => {
  const original = window.fetch.bind(window);
  window.heldWrites = 0;
  window.fetch = (input, init) => {
    if (String(input) === '/api/config' && init?.method === 'PUT') {
      window.heldWrites++;
      window.fetch = original;
      return new Promise(resolve => { window.releaseWrite = () => resolve(original(input, init)); });
    }
    return original(input, init);
  };
  return true;
})()`);

// The standard fixture suppresses onboarding. This opt-in entry skips that
// suppression; only this fixture browser's localStorage is cleared. The name
// is the one the person already gave (the welcome no longer asks for it).
await evaluate("fetch('/api/config', {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({profile:{name:'Onboarding fixture'}})}).then(r => r.ok)");
// The standard fixture has Workbench met already (no first-launch card); a new install's has met nobody yet.
await evaluate("fetch('/api/bots').then(r => r.json()).then(data => Promise.all(data.bots.filter(bot => bot.defaultBot).map(bot => fetch('/api/bots/' + bot.id, {method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({welcomed:false})}).then(r => r.ok)))).then(oks => oks.length > 0 && oks.every(Boolean))");
// A new install opens in Simple mode; this page's own writes after the clear would otherwise read as an earlier run.
await evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('omb-advanced-mode', '0'); setTimeout(() => { location.search = '?onboarding=1'; }, 0); true");
// With an AI working (the fixture's fake engine), the first run shows no screen: it lands in Workbench's chat.
const first = await evaluate("fetch('/api/bots').then(r => r.json()).then(data => data.bots.find(bot => bot.chiefOfStaff && !bot.hidden))");
assert.ok(first?.name, "the Chief");
const composer = `Message ${first.name}`;
await textVisible(composer);
await textVisible(`Hey! I'm ${first.name}. I'm new here.`);
await textVisible("I looked around");
await screenshot("chat");
const snap = await snapshot();
// plan-s v3 vocabulary: Simple mode visible text carries none of the retired words (product names and {placeholders} allowed).
const simpleText = await evaluate("document.body.innerText");
assert.deepEqual(normalModeCopyViolations(String(simpleText)), [], "Simple mode visible copy");
assert.deepEqual(normalModeCopyViolations(snap), [], "Simple mode snapshot copy");
for (const gone of ["Meet Workbench", "Introducing your Chief of Staff", "Create Chief of Staff"]) assert.equal(snap.includes(gone), false, gone);
assert.equal(await evaluate("document.querySelectorAll('[data-welcome]').length"), 0, "no welcome screen");
const met = await evaluate("fetch('/api/bots').then(r => r.json()).then(data => data.bots.find(bot => bot.defaultBot && !bot.hidden))");
assert.equal(met?.welcomed, true, "Workbench is introduced, so its old first-launch card never comes");
const followups = await evaluate(`fetch('/api/threads/${first.threadId}/messages?limit=20').then(r => r.json()).then(data => data.messages.filter(message => message.helperFollowup).length)`);
assert.equal(followups, 1, "its follow-up is written once, as a message the model reads");
assert.equal((await config()).profile.email, "", "the welcome saves no email");
await poll(async () => Boolean((await config()).onboarding.completedAt), true, "welcome completion saved");
const hints: string[] = (await config()).onboarding.hintsSeen;
assert.ok(hints.includes("met-chief-v1"), "the first chat is marked to stay quiet");
assert.ok(hints.includes("whats-new-2026-12") && hints.includes("teams-2026-11b"), "someone new has no What's new to catch up on");
console.log("PASS a first run with an AI lands straight in the Chief's chat with its first messages, and no What's new");

const starter = await evaluate("fetch('/api/bots').then(r => r.json()).then(data => data.bots.find(bot => bot.name === 'Pepper'))");
assert.ok(starter?.modelSelection?.instanceId && starter.modelSelection.model, "starter has a model without opening the picker");
const engines = await evaluate("fetch('/api/instances').then(r => r.json()).then(data => data.instances)");
const selected = engines.find((engine: any) => engine.instanceId === starter.modelSelection.instanceId);
assert.equal(selected?.snapshot.state, "available", "starter uses an available provider");
assert.notEqual(selected?.snapshot.authenticated, false, "starter uses a connected account");
assert.equal(starter.modelSelection.model, selected.models.default);
await delay(1500);
assert.equal(await evaluate("document.querySelectorAll('[data-welcome], [data-tour-card]').length"), 0, "no app tour after the welcome");
await evaluate("setTimeout(() => location.reload(), 0); true");
await textVisible(composer);
await delay(1500);
assert.equal(await evaluate("document.querySelectorAll('[data-welcome], [data-tour-card]').length"), 0, "no app tour after a reload");
assert.equal((await config()).onboarding.hintsSeen.filter((id: string) => id.startsWith("tour.")).length, 0, "no tour step was shown");
console.log("PASS the app tour never starts by itself, nor after a reload");

await type(composer, "FIRST_MESSAGE_AFTER_ONBOARDING_7J");
await ui("press", "--keys", "Enter");
await poll(() => evaluate(`fetch('/api/threads/${first.threadId}/messages?limit=20').then(r => r.json()).then(data => data.messages.some(message => message.role === 'bot' && message.kind === 'text' && message.turnSucceeded === true))`), true, "first onboarding message completes");
console.log("PASS connected default selected automatically; first message succeeds without a model pick");

// The app tour still runs from Settings. Complete every live-interface step and verify its server record. A missing
// optional browser tab may skip itself, but every required anchor must work.
await openSettings();
await click("Replay");
for (const step of TOUR_STEPS) {
  if ((await config()).onboarding.hintsSeen.includes(step.id)) continue;
  await poll(() => evaluate("Boolean(document.querySelector('[data-tour-card] button'))"), true, step.id);
  await screenshot(step.id);
  await click(step.id === "tour.done" ? "Finish" : "Next");
  await poll(async () => (await config()).onboarding.hintsSeen.includes(step.id), true, `saved ${step.id}`);
}
await poll(() => evaluate("document.querySelectorAll('[data-tour-card]').length"), 0, "tour closed");
await evaluate("setTimeout(() => location.reload(), 0); true");
await textVisible(composer);
assert.equal(await evaluate("document.querySelectorAll('[data-welcome], [data-tour-card]').length"), 0);
console.log("PASS full app tour from Settings, saved progress, reload stays dismissed");

await openSettings();
await click("Replay");
await textVisible("This is where you talk to your bots");
await holdConfigWrite();
await click("Next");
await poll(() => evaluate("window.heldWrites"), 1, "Next pending");
await click("Skip tour");
await poll(() => evaluate("document.querySelectorAll('[data-tour-card]').length"), 0, "Skip closes immediately");
await evaluate("window.releaseWrite(); true");
await poll(async () => (await config()).onboarding.hintsSeen.filter((id: string) => id.startsWith("tour.")).length, TOUR_STEPS.length, "Skip survives in-flight Next");
console.log("PASS Settings replay and Skip queued behind slow Next");

// An upgraded install can have only the legacy browser gate. Replay still
// works without a new welcome completion, and failures keep Settings open.
await evaluate("fetch('/api/config', {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({onboarding:{completedAt:'', version:0}})}).then(r=>r.ok)");
await evaluate("setTimeout(() => location.reload(), 0); true");
await textVisible(composer);
await openSettings();
await evaluate(`(() => {
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (String(input) === '/api/config' && init?.method === 'PUT') {
      window.fetch = original;
      return Promise.resolve(new Response('{}', {status:503}));
    }
    return original(input, init);
  };
  return true;
})()`);
await click("Replay");
await textVisible("Couldn't save your progress");
await click("Replay");
await textVisible("This is where you talk to your bots");
await click("Skip tour");
await poll(async () => (await config()).onboarding.hintsSeen.filter((id: string) => id.startsWith("tour.")).length, TOUR_STEPS.length, "legacy replay saved");
console.log("PASS legacy-install replay and failed replay retry");
await screenshot("complete");

// The first screen's five engine states and the empty state's one sentence + two paths.
// Make the fixture's only available AI fail to start, then reload into the first-run screen.
const prepared = await evaluate(`(async () => {
  const patch = await fetch('/api/instances/claude', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cli: '/nonexistent/omb-verify-missing-claude' }) });
  if (!patch.ok) return { ok: false, step: 'patch', status: patch.status, body: await patch.text() };
  const cfg = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ onboarding: { completedAt: '', version: 0 } }) });
  return { ok: cfg.ok, step: 'config', status: cfg.status };
})()`);
assert.equal(prepared.ok, true, `preparing the empty first screen: ${JSON.stringify(prepared)}`);
await evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('omb-advanced-mode', '0'); setTimeout(() => { location.search = '?onboarding=1'; }, 0); true");
await poll(async () => Boolean(await evaluate("Boolean(document.querySelector('[data-first-option]'))")), true, "first screen options");

const fixtureEngine = (instanceId: string, driverKind: string, displayName: string, snapshot: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  instanceId, driverKind, displayName, snapshot, access: "subscription", install: { docsUrl: "https://example.test" },
  models: { default: snapshot.state === "available" ? "fixture-model" : "", options: snapshot.state === "available" ? [{ id: "fixture-model", label: "Fixture" }] : [] },
  ...extra,
});
const usable = fixtureEngine("free-usable", "opencodeGo", "OpenCode", { state: "available", authenticated: true, freeFallback: true });
const confirming = fixtureEngine("checking", "kimiAgent", "Kimi", { state: "unknown" });
const signedOut = fixtureEngine("signed", "claudeAgent", "Claude", { state: "available", authenticated: false }, { authentication: { method: "paste-code" } });
const failed = fixtureEngine("broken", "grokAgent", "Grok", { state: "unavailable", reason: "boom" });
const noEngine = (id: string, kind: string, name: string) => fixtureEngine(id, kind, name, { state: "unavailable", reason: "missing" });

await evaluate(`(() => {
  const original = window.fetch.bind(window);
  window.__fakeInstances = ${JSON.stringify([usable, confirming, signedOut, failed])};
  window.fetch = (input, init) => {
    if (String(input).split("?")[0].endsWith("/api/instances")) {
      return Promise.resolve(Response.json({ instances: window.__fakeInstances, provisional: false, claudeSignIn: "in-app" }));
    }
    return original(input, init);
  };
  window.dispatchEvent(new Event("focus"));
  return true;
})()`);
await textVisible("Checking…");
const statesA = await evaluate("[...document.querySelectorAll('[data-first-option]')].map((node) => ({ id: node.dataset.firstOption, state: node.dataset.firstState, text: node.textContent }))");
assert.deepEqual(statesA.map((row: { state: string }) => row.state), ["usable", "confirming", "signed-out"], JSON.stringify(statesA));
assert.ok(statesA[1].text.includes("Checking…"));
assert.ok(statesA[2].text.includes("Sign in required"));
await screenshot("first-states-usable-confirming-signed-out");

await evaluate(`window.__fakeInstances = ${JSON.stringify([usable, confirming, failed])}; document.querySelector('[data-sign-in="confirming"]').click(); true`);
await textVisible("Can't start");
const statesB = await evaluate("[...document.querySelectorAll('[data-first-option]')].map((node) => ({ id: node.dataset.firstOption, state: node.dataset.firstState, text: node.textContent }))");
assert.deepEqual(statesB.map((row: { state: string }) => row.state), ["usable", "confirming", "failed"], JSON.stringify(statesB));
assert.ok(statesB[2].text.includes("Can't start") && !statesB[2].text.includes("Ready"));
await screenshot("first-states-usable-confirming-failed");

await evaluate(`window.__fakeInstances = ${JSON.stringify([noEngine("a", "claudeAgent", "Claude"), noEngine("b", "codex", "ChatGPT")])}; document.querySelector('[data-sign-in="confirming"]').click(); true`);
await textVisible("We don't provide models. Use an account you already have.");
const emptyState = await evaluate(`(() => {
  const box = document.querySelector('[data-first-empty]');
  if (!box) return null;
  return {
    text: box.textContent,
    buttons: [...box.querySelectorAll('button')].map((node) => node.textContent.trim()),
    brands: document.querySelectorAll('[data-first-ais] button').length,
  };
})()`);
assert.ok(emptyState, "empty state is shown with no engine installed");
assert.ok(emptyState.text.includes("We don't provide models. Use an account you already have."));
assert.ok(emptyState.buttons.includes("Install one") && emptyState.buttons.includes("Use an access key"));
assert.equal(emptyState.buttons.join(" ").includes("free"), false, "no free offer in the empty state");
assert.equal(emptyState.brands, 0, "no three-brand sign-in pills in the empty state");
await screenshot("first-empty");
await evaluate("document.querySelector('[data-first-key]').click(); true");
await textVisible("DeepSeek");
assert.ok((await snapshot()).includes("Use an access key"), "the access-key path opens its own panel");
await delay(500);
await screenshot("first-empty-access-key");
await evaluate("document.querySelector('[data-access-key-dialog] [aria-label=Close]')?.click(); true");

// 360px: the empty state and the access-key panel fit without horizontal overflow.
const uiHandle = JSON.parse(readFileSync(handle, "utf8")) as { binary: string; home: string; session: string; chrome: string | null };
await agentBrowser(uiHandle.binary, sessionEnv(uiHandle), ["set", "viewport", "360", "800"]);
await delay(400);
const emptyOverflow = await evaluate("(() => ({ width: window.innerWidth, scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth }))()");
assert.ok(emptyOverflow.width <= 360 && emptyOverflow.scroll <= emptyOverflow.width && emptyOverflow.body <= emptyOverflow.width,
  `empty state overflows at 360px: ${JSON.stringify(emptyOverflow)}`);
await screenshot("first-empty-360");
await evaluate("document.querySelector('[data-first-key]').click(); true");
await delay(500);
const panelOverflow = await evaluate("(() => ({ width: window.innerWidth, scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth }))()");
assert.ok(panelOverflow.width <= 360 && panelOverflow.scroll <= panelOverflow.width && panelOverflow.body <= panelOverflow.width,
  `access-key panel overflows at 360px: ${JSON.stringify(panelOverflow)}`);
await screenshot("first-empty-access-key-360");
assert.equal(await evaluate("Boolean(document.querySelector('[data-access-key-panel]'))"), true);
console.log("PASS first screen five states, the empty state's one line + two paths, and 360px with no overflow");

console.log(JSON.stringify({ ok: true, evidence, config: (await config()).onboarding }));
