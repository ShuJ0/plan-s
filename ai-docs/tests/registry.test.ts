import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../lib/root.ts";
import { test } from "node:test";
import { DIRECTIVES } from "../registry.ts";

const root = repoRoot();

test("every directive quote is still in its document", () => {
  for (const directive of DIRECTIVES) {
    const text = fs.readFileSync(path.join(root, directive.source), "utf8").replace(/\s+/g, " ");
    const quote = directive.quote.replace(/\s+/g, " ").trim();
    assert.ok(text.includes(quote), `${directive.id} quote left ${directive.source}`);
  }
});

test("every codified directive names an artifact that exists", () => {
  for (const directive of DIRECTIVES.filter((entry) => entry.verdict === "codify")) {
    assert.ok(directive.artifact, `${directive.id} has no artifact`);
    assert.ok(fs.existsSync(path.join(root, directive.artifact!)), `${directive.artifact} is missing`);
  }
});