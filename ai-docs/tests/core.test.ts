import assert from "node:assert/strict";
import { test } from "node:test";
import { scanComments } from "../lib/comments.ts";
import { scanStrings } from "../lib/strings.ts";
import { estimateTokens } from "../lib/tokens.ts";
import { globToRegExp, expandGlob } from "../lib/check.ts";
import { applyRatchet } from "../lib/ratchet.ts";
import { repoRoot } from "../lib/root.ts";

test("token estimate: a CJK character costs more than a Latin one", () => {
  const latin = estimateTokens("the quick brown fox jumps over the lazy dog");
  const cjk = estimateTokens("把写给人工智能的非结构化文字换成可执行的检查");
  assert.ok(latin > 0);
  assert.ok(cjk / 20 > latin / 44, "CJK per character must exceed Latin per character");
});

test("comment scanner skips strings, URLs and template literals", () => {
  const source = [
    'const url = "https://example.com/a//b";',
    'const t = `no // comment here`;',
    "// real comment",
    "/* block comment */",
    "/** jsdoc */",
  ].join("\n");
  const comments = scanComments(source);
  assert.deepEqual(comments.map((comment) => comment.text.trim()), ["real comment", "block comment", "jsdoc"]);
  assert.deepEqual(comments.map((comment) => comment.line), [3, 4, 5]);
});

test("string scanner returns literals with their line and skips comments", () => {
  const source = 'const a = "x";\n// "fake"\nconst b = `y`;';
  const strings = scanStrings(source);
  assert.deepEqual(strings.map((token) => token.value), ["x", "y"]);
  assert.deepEqual(strings.map((token) => token.line), [1, 3]);
});

test("glob with a wildcard directory expands", () => {
  const root = repoRoot();
  const found = expandGlob(root, "workbench/skills/*/SKILL.md");
  assert.ok(found.length >= 8, `expected the product skills, got ${found.length}`);
  assert.ok(found.every((file) => globToRegExp("workbench/skills/*/SKILL.md").test(file)));
});

test("ratchet refuses to rise and accepts a fall", () => {
  const raise = applyRatchet({ "comment-policy": 400 }, { "comment-policy": 357 });
  assert.deepEqual(raise.raised, ["comment-policy: 357 -> 400"]);
  assert.equal(raise.next["comment-policy"], 357);
  const fall = applyRatchet({ "comment-policy": 300 }, { "comment-policy": 357 });
  assert.deepEqual(fall.raised, []);
  assert.equal(fall.next["comment-policy"], 300);
});