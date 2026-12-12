import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AI_DOCS } from "./config.ts";
import { expandGlob } from "./lib/check.ts";
import { estimateTokens } from "./lib/tokens.ts";
import type { DocEntry, Inventory } from "./lib/types.ts";
import { DOC_VERDICTS } from "./registry.ts";

const NORMATIVE = /(\bmust\b|\bnever\b|\balways\b|\bonly\b|\bdo not\b|\bdon't\b|\bavoid\b|\brequired\b|\bmust not\b|必须|禁止|不要|只能|一律|务必|绝不|永远|不得)/i;

function expand(root: string, pattern: string): string[] {
  if (!pattern.includes("*")) return fs.existsSync(path.join(root, pattern)) ? [pattern] : [];
  const found = expandGlob(root, pattern);
  return found;
}

/** Files each commit touched in the sampled window, so a doc's exposure is measured, not guessed. */
function exposure(root: string, window = 200): Map<string, number> {
  const counts = new Map<string, number>();
  let log = "";
  try {
    log = execFileSync("git", ["log", `-n${window}`, "--pretty=format:", "--name-only"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch { return counts; }
  for (const line of log.split("\n")) {
    const file = line.trim();
    if (file) counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return counts;
}

export function buildInventory(root: string): Inventory {
  const commit = (() => { try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim(); } catch { return "unknown"; } })();
  const touched = exposure(root);
  const docs: DocEntry[] = [];
  const seen = new Set<string>();
  for (const spec of AI_DOCS) {
    for (const file of expand(root, spec.path)) {
      if (seen.has(file)) continue;
      seen.add(file);
      const text = fs.readFileSync(path.join(root, file), "utf8");
      const lines = text.split("\n");
      docs.push({
        path: file,
        tier: spec.tier,
        bytes: Buffer.byteLength(text),
        lines: lines.length,
        tokens: estimateTokens(text),
        headings: lines.filter((line) => /^#{1,3} /.test(line)).length,
        directives: lines.filter((line) => NORMATIVE.test(line) && line.trim().length > 12).length,
        loadedBy: spec.loadedBy,
        commitsTouched: touched.get(file) ?? touched.get("workbench/" + file) ?? 0,
        verdict: DOC_VERDICTS[file] ?? "keep-prose",
      });
    }
  }
  docs.sort((a, b) => b.tokens - a.tokens);
  const totals = {
    files: docs.length,
    bytes: docs.reduce((sum, doc) => sum + doc.bytes, 0),
    tokens: docs.reduce((sum, doc) => sum + doc.tokens, 0),
    alwaysOnTokens: docs.filter((doc) => doc.tier === "always-on").reduce((sum, doc) => sum + doc.tokens, 0),
    onDemandTokens: docs.filter((doc) => doc.tier !== "always-on").reduce((sum, doc) => sum + doc.tokens, 0),
  };
  return { generatedAt: new Date().toISOString(), commit, tokenizer: "ai-docs/lib/tokens.ts (4-char word runs, 1 token/CJK, estimated +/-10%)", docs, totals };
}
