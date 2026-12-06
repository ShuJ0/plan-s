import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { LEGACY_USER_DATA_NAMES, USER_DATA_NAME, resolveUserDataDir } from "./user-data-dir.mjs";

const appData = "/Users/person/Library/Application Support";
const next = join(appData, USER_DATA_NAME);
const legacy = join(appData, LEGACY_USER_DATA_NAMES[0]);

function fakeFs(files, { copyFails = false, partialCopy = false, placeFails = false } = {}) {
  const present = new Set(files);
  const calls = [];
  return {
    calls,
    present,
    existsSync: (path) => present.has(path),
    renameSync: (from, to) => {
      calls.push(["rename", from, to]);
      if (placeFails) throw new Error("EACCES");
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
      calls.push(["remove", path]);
      for (const key of [...present]) if (key === path || key.startsWith(path + "/")) present.delete(key);
    },
  };
}

test("copies the legacy folder once when the new one does not exist, keeping the old folder", () => {
  const fs = fakeFs([legacy]);
  assert.equal(resolveUserDataDir(appData, { fs }), next);
  assert.ok(fs.present.has(legacy));
  assert.ok(fs.present.has(next));
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  const renames = fs.calls.filter(([kind]) => kind === "rename");
  assert.equal(renames.length, 1);
  assert.equal(String(renames[0][1]).startsWith(`${next}.migrating-`), true);
  assert.equal(renames[0][2], next);
  assert.equal(fs.calls.some(([kind, from]) => kind === "rename" && from === legacy), false);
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

test("keeps using the old folder, with a reason, when copying fails", () => {
  const lines = [];
  const fs = fakeFs([legacy], { copyFails: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.ok(fs.present.has(legacy));
  assert.equal(fs.present.has(next), false);
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  assert.match(lines.join("\n"), /could not copy/);
});

test("keeps using the old folder when the completed copy cannot be placed there", () => {
  const lines = [];
  const fs = fakeFs([legacy], { placeFails: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.ok(fs.present.has(legacy));
  assert.equal(fs.present.has(next), false);
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  assert.match(lines.join("\n"), /could not copy/);
});

test("removes a partial copy, so the next launch still reads the old folder", () => {
  const lines = [];
  const fs = fakeFs([legacy], { copyFails: true, partialCopy: true });
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.equal(fs.present.has(next), false);
  assert.equal([...fs.present].some((path) => path.includes(".migrating-")), false);
  assert.match(lines.join("\n"), /could not copy/);
  // The next launch sees no new folder and no staging folder, and keeps using the complete legacy one.
  assert.equal(resolveUserDataDir(appData, { fs, log: (line) => lines.push(line) }), legacy);
  assert.equal(fs.present.has(next), false);
});
