// A Cloud that asks to use this computer gets the app's own prompt once per ask; Turn on there acts here, Not now
// keeps that Cloud and need quiet for a while. (The Cloud side of lending went with the Cloud features; the prompt
// bookkeeping and the card still live in computer-asks.mjs and ask-prompt.mjs.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createComputerAsks, QUIET_AFTER_NOT_NOW_MS } from "./computer-asks.mjs";
import { createAskPrompt } from "./ask-prompt.mjs";

const HOME = "https://omb-u-fixture.fly.dev";

const until = async (check, what, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await check()) return; await delay(10); }
  assert.fail(`timed out waiting for ${what}`);
};

const ask = (fields = {}) => ({ id: "ask-1", need: "screen", reason: "paused", bot: "Scout", why: "Open the invoice in Excel", state: "asking", turnOn: 0, ...fields });

test("the app's own prompt: Turn on there acts at once, Not now keeps it quiet for that Cloud and need", async () => {
  const answers = [], acted = [];
  let choice = "turn-on";
  const prompts = [];
  const asks = createComputerAsks({ prompt: async (_env, entry) => { prompts.push(entry.id); return choice; }, turnOn: async (_env, entry) => { acted.push(entry.id); return { ok: true }; },
    answered: () => {}, now: () => 1_000 });
  const env = { id: "my-cloud", name: "My Cloud" };
  asks.heard(env, [ask()]);
  await until(() => acted.length === 1, "Turn on to act");
  answers.push(...asks.pending(env.id));
  assert.deepEqual(answers, [{ id: "ask-1", outcome: "turning-on" }]);
  asks.sent(env.id, answers);
  asks.heard(env, [ask({ state: "turning-on" })]);
  await delay(10);
  assert.deepEqual([prompts, acted], [["ask-1"], ["ask-1"]], "nothing comes up or runs twice");

  choice = "not-now";
  asks.heard(env, [ask({ id: "ask-2" })]);
  await until(() => asks.pending(env.id).length === 1, "Not now to go back");
  assert.deepEqual(asks.pending(env.id), [{ id: "ask-2", outcome: "declined" }]);
  asks.heard(env, [ask({ id: "ask-3" })]);
  asks.heard(env, [ask({ id: "ask-4", need: "terminal", reason: "terminal-off" })]);
  await delay(10);
  assert.deepEqual(prompts, ["ask-1", "ask-2", "ask-4"], `quiet for ${QUIET_AFTER_NOT_NOW_MS / 60_000} minutes for the same need only`);
  asks.heard(env, [ask({ id: "ask-5", reason: "starting" })]);
  await delay(10);
  assert.equal(prompts.includes("ask-5"), false, "nothing to turn on while it starts by itself");
});

test("a prompt closes when the ask was answered elsewhere, and doesn't come up while the person looks at that Cloud", async () => {
  const closed = [];
  let shownTimes = 0;
  const asks = createComputerAsks({ prompt: (_env, _entry, signal) => { shownTimes++; return new Promise(resolve => signal.addEventListener("abort", () => { closed.push(true); resolve(null); })); },
    turnOn: async () => ({ ok: true }) });
  const env = { id: "my-cloud", name: "My Cloud" };
  asks.heard(env, [ask()]);
  await delay(5);
  asks.heard(env, [ask()]);
  asks.heard(env, [ask()]);
  await delay(5);
  assert.equal(shownTimes, 1, "the same ask heard again while its prompt is up never shows another");
  asks.heard(env, [ask(), ask({ id: "ask-other", need: "folders" })]);
  await delay(5);
  assert.equal(shownTimes, 1, "one prompt at a time for a Cloud: another ask waits until it closes");
  asks.heard(env, []);
  await until(() => closed.length === 1, "the prompt to close");

  const shown = [];
  const dialog = { showMessageBox: async (...args) => { shown.push(args); return { response: 0 }; } };
  const focused = { isDestroyed: () => false, isFocused: () => true, isVisible: () => true, show: () => {}, webContents: { getURL: () => `${HOME}/chat` } };
  const prompt = createAskPrompt({ dialog, window: () => focused, platform: "win32" });
  assert.equal(await prompt({ id: "my-cloud", name: "My Cloud", origin: HOME }, ask(), new AbortController().signal), null, "the card is right there");
  assert.equal(await prompt({ id: "client", name: "Client A", origin: "https://omb-c-a.fly.dev" }, ask(), new AbortController().signal), "turn-on");
  assert.equal(shown.at(-1).length, 1, "a PC's prompt has no parent window, so it shows even with the app in the tray");
  const mac = createAskPrompt({ dialog, window: () => null, platform: "darwin" });
  assert.equal(await mac({ id: "client", name: "Client A", origin: "https://omb-c-a.fly.dev" }, ask(), new AbortController().signal), null,
    "on a Mac only a window's sheet can be closed again, so no window, no prompt");
});
