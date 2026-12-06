import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { LEGACY_USER_DATA_NAMES, USER_DATA_NAME, resolveUserDataDir } from "./user-data-dir.mjs";

const appData = "/Users/person/Library/Application Support";
const next = join(appData, USER_DATA_NAME);
const legacy = join(appData, LEGACY_USER_DATA_NAMES[0]);

function fakeFs(files, { renameFails = false, copyFails = false, partialCopy = false } = {}) {
  const present = new Set(files);
  const calls = [];
  return {
    calls,
    present,
    existsSync: (path) => present.has(path),
    renameSync: (from, to) => {
      calls.push(["rename", from, to]);
      if (renameFails && !from.includes(".migrating-")) throw new Error("EXDEV");
      present.delete(from);
      present.add(to);
    },
    cpSync: (from, to, options) => {
      calls.push(["copy", from, to, options]);
      if (partialCopy) present.add(to);
      if (copyFails) throw new Error("EACCES");
      present.add(to);
    },
    rmSync: (path) => {
      calls.push(["rm", path]);
      for (const key of [...present]) if (key === path || key.startsWith(path + "/")) present.delete(key);
    },
  };
}

test("moves the legacy folder once when the new one does not exist", () => {
  const fs = fakeFs([legacy]);
  assert.equal(resolveUserDataDir(appData, { fs }), next);
  assert.deepEqual([...fs.present], [next]);
  assert.deepEqual(fs.calls, [["rename", legacy, next]]);
});

test("keeps both folders when the new one already exists, and reads the new one", () => {
  const fs = fakeFs([legacy, next]);
  assert.equal(resolveUserDataDir(appData, { fs }), next);
  assert.deepEqual(fs.calls, []);
  assert.deepEqual([...fs.present].sort(), [next, legacy].sort());
});

test("starts in the new folder when neither exists", () => {
  const fs = fakeFs([]);
  assert.equal(resolveUserDataDir(appData, { fs }), next);
  assert.deepEqual(fs.calls, []);
});

test("copies rather than starts empty when a rename is impossible, and keeps the old folder", () => {
  const lines = [];
  const fs = fakeFs([legacy], { renameFails: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), next);
  assert.ok(fs.present.has(legacy));
  assert.ok(fs.present.has(next));
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  assert.match(lines.join("\n"), /copied/);
});

test("keeps using the old folder, with a reason, when neither moving nor copying works", () => {
  const lines = [];
  const fs = fakeFs([legacy], { renameFails: true, copyFails: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.ok(fs.present.has(legacy));
  assert.equal(fs.present.has(next), false);
  assert.match(lines.join("\n"), /could not move/);
});

test("removes a partial copy, so the next launch still reads the old folder", () => {
  const lines = [];
  const fs = fakeFs([legacy], { renameFails: true, copyFails: true, partialCopy: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.equal(fs.present.has(next), false);
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  assert.match(lines.join("\n"), /could not move/);
  // The next launch sees no new folder and no staging folder, and keeps using the complete legacy one.
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.equal(fs.present.has(next), false);
});
