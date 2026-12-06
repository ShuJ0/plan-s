import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openStartupWindow } from "./startup-window.mjs";

const splash = { kind: "loading-screen" };

test("a cold start with only the loading screen opens the main window", () => {
  const opened = [];
  const didOpen = openStartupWindow({
    hiddenStart: false,
    windows: [splash],
    loadingWindow: splash,
    open: () => opened.push("main"),
  });
  assert.equal(didOpen, true);
  assert.deepEqual(opened, ["main"]);
});

test("a start asked to stay hidden waits for the tray or activate", () => {
  const opened = [];
  const didOpen = openStartupWindow({
    hiddenStart: true,
    windows: [],
    loadingWindow: null,
    open: () => opened.push("main"),
  });
  assert.equal(didOpen, false);
  assert.deepEqual(opened, []);
});

test("a window a deep link already opened is left alone", () => {
  const opened = [];
  const didOpen = openStartupWindow({
    hiddenStart: false,
    windows: [splash, { kind: "main" }],
    loadingWindow: splash,
    open: () => opened.push("main"),
  });
  assert.equal(didOpen, false);
  assert.deepEqual(opened, []);
});

test("an existing workspace window without a loading screen is left alone", () => {
  const opened = [];
  const didOpen = openStartupWindow({
    hiddenStart: false,
    windows: [{ kind: "main" }],
    loadingWindow: null,
    open: () => opened.push("main"),
  });
  assert.equal(didOpen, false);
  assert.deepEqual(opened, []);
});

test("main opens the startup window once links have an opener and before activate", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // Comments do not run: strip them so a commented-out call cannot pass an order check.
  const code = main
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/(^|\s)\/\/.*$/gmu, "$1");
  const opener = code.search(/openWindowForLink\s*=\s*\(\)\s*=>\s*\{/u);
  const startup = code.search(/openStartupWindow\(\{\s*hiddenStart,\s*windows:\s*appWindows\(\),\s*loadingWindow:\s*startupScreen\?\.window,\s*open:\s*openWindowForLink,?\s*\}\)/u);
  const activate = code.search(/app\.on\(\s*["']activate["']\s*,\s*\(\)\s*=>\s*\{/u);
  assert.ok(opener >= 0, "openWindowForLink is assigned");
  assert.ok(startup >= 0, "the startup window is opened");
  assert.ok(activate >= 0, "the activate handler is registered");
  assert.ok(startup > opener, "the startup window opens after links and the tray have an opener");
  assert.ok(activate > startup, "activate comes after the startup window");
});
