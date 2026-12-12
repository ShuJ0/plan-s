import fs from "node:fs";
import path from "node:path";
import { expandGlob, fences, result, stripFences } from "../lib/check.ts";
import type { Check, Finding, Tier } from "../lib/types.ts";
import { AI_DOCS } from "../config.ts";

const SKIP_TARGET = /^(https?:|mailto:|#|tel:|data:)/;
const SCRIPT_CMD = /\bpnpm\s+([a-z][\w:.-]+)/g;
const NODE_CMD = /\bnode\s+(?:--experimental-strip-types\s+)?((?:scripts|evals)\/[\w./-]+\.(?:mjs|ts))/g;

function expand(root: string, pattern: string): string[] {
  if (!pattern.includes("*")) return fs.existsSync(path.join(root, pattern)) ? [pattern] : [];
  return expandGlob(root, pattern);
}

export const linksCheck: Check = {
  id: "docs-rot",
  title: "Links and commands in AI-facing docs resolve",
  directives: ["DOCS-01", "DOCS-02"],
  run(ctx) {
    const findings: Finding[] = [];
    const docs = new Set<string>();
    for (const spec of AI_DOCS) for (const file of expand(ctx.root, spec.path)) docs.add(file);
    let scripts: Record<string, string> = {};
    try { scripts = JSON.parse(fs.readFileSync(path.join(ctx.root, "workbench/package.json"), "utf8")).scripts ?? {}; } catch { /* no package */ }

    for (const doc of docs) {
      const text = fs.readFileSync(path.join(ctx.root, doc), "utf8");

      const base = path.posix.dirname(doc);
      for (const match of stripFences(text).matchAll(/\]\(([^)\s]+)\)/g)) {
        const raw = match[1];
        if (SKIP_TARGET.test(raw)) continue;
        const target = decodeURI(raw.split("#")[0].split("?")[0]);
        if (target === "") continue;
        const resolved = path.posix.normalize(path.posix.join(base, target));
        const candidates = [resolved, path.posix.join("workbench", resolved), target, path.posix.join("workbench", target)];
        if (!candidates.some((candidate) => fs.existsSync(path.join(ctx.root, candidate)))) {
          findings.push({ file: doc, line: lineOf(text, match.index ?? 0), rule: "docs/missing-link", message: `"${raw}" does not resolve` });
        }
      }
      for (const segment of commandSegments(text)) {
        for (const match of segment.text.matchAll(SCRIPT_CMD)) {
          const name = match[1];
          if (["install", "add", "exec", "dlx", "run"].includes(name)) continue;
          if (!(name in scripts)) findings.push({ file: doc, line: segment.line, rule: "docs/missing-script", message: `pnpm ${name} is not a script in workbench/package.json` });
        }
        for (const match of segment.text.matchAll(NODE_CMD)) {
          const rel = match[1];
          if (!fs.existsSync(path.join(ctx.root, "workbench", rel))) findings.push({ file: doc, line: segment.line, rule: "docs/missing-file", message: `${rel} does not exist` });
        }
      }
    }
    return result(this, findings, docs.size, null, [`${docs.size} documents`]);
  },
};

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/** Commands count only inside code: fences, inline spans, or a line that starts with one. */
function commandSegments(text: string): Array<{ text: string; line: number }> {
  const out: Array<{ text: string; line: number }> = [];
  for (const block of fences(text)) {
    block.body.split("\n").forEach((line, index) => out.push({ text: line, line: block.line + 1 + index }));
  }
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/`([^`\n]+)`/g)) out.push({ text: match[1], line: index + 1 });
    if (/^\s*(pnpm|node)\s/.test(line)) out.push({ text: line, line: index + 1 });
  });
  return out;
}
