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
  const opener = main.indexOf("openWindowForLink = () => {");
  const startup = main.indexOf("openStartupWindow({ hiddenStart, windows: appWindows(), loadingWindow: startupScreen?.window, open: openWindowForLink });");
  const activate = main.indexOf('app.on("activate", () => {');
  assert.ok(opener >= 0, "openWindowForLink is assigned");
  assert.ok(startup > opener, "the startup window opens after links and the tray have an opener");
  assert.ok(activate > startup, "activate comes after the startup window");
});
