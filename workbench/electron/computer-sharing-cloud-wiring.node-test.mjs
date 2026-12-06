// The Cloud half of computer-sharing.mjs: the grants of a person's own Clouds and the verdict that decides whether
// one of them may be lent this computer. main.mjs hands createComputerSharing no `cloud` reader, so it keeps its
// default `() => null`: a stored Cloud grant is never verified here, and a grant that is not verified is never
// allowed — it pauses. A host that ships a Cloud sign-in can pass its own reader at the seam.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { cloudLendingVerdict } from "./computer-sharing.mjs";

const MAIN = readFileSync(new URL("./main.mjs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
// Source text is checked below, so drop comments first: a commented-out wiring line must not pass this test.
const stripComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//gu, "")
  .replace(/(^|\s)\/\/.*$/gmu, "$1");

test("main wires no Cloud into computer sharing: the Cloud half is off in this build", () => {
  const start = MAIN.indexOf("computerSharing ??= createComputerSharing({");
  const end = MAIN.indexOf("return computerSharing;", start);
  assert.ok(start >= 0 && end > start, "main.mjs still makes the computer-sharing controller");
  const wiring = stripComments(MAIN.slice(start, end));
  assert.match(wiring, /hostControl:/u, "the block read is the createComputerSharing call");
  assert.doesNotMatch(wiring, /\bcloud\s*:/u, "main.mjs passes no cloud() reader");
  assert.doesNotMatch(wiring, /\bownClouds:/u, "and none of the reader's own wiring");
});

test("a stored Cloud grant with no sign-in to verify it is never allowed, only paused", () => {
  const binding = { accountId: "own:account-1", origin: "https://cloud.example.test" };
  const env = { origin: "https://cloud.example.test" };
  const verdict = cloudLendingVerdict(binding, null, env);
  assert.deepEqual(verdict, { pause: "unverified" });
  assert.equal("allow" in verdict, false);
});

test("the same grant is allowed only once a Cloud sign-in says this account, machine and session agree", () => {
  const binding = { accountId: "own:account-1", origin: "https://cloud.example.test" };
  const env = { origin: "https://cloud.example.test" };
  assert.deepEqual(cloudLendingVerdict(binding, { status: "connected", accountId: "own:account-1", origin: env.origin }, env), { allow: true });
  assert.deepEqual(cloudLendingVerdict(binding, { status: "connected", accountId: "own:other", origin: env.origin }, env), { stop: "account-changed" });
  assert.deepEqual(cloudLendingVerdict(binding, { status: "connected", accountId: "own:account-1", origin: "https://moved.example.test" }, env), { stop: "machine-changed" });
  assert.deepEqual(cloudLendingVerdict(binding, { status: "signed-out", accountId: "own:account-1", origin: env.origin }, env), { stop: "signed-out" });
});
