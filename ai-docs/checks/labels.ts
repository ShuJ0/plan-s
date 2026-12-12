import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { isCanonicalLabel, TRIAGE_LABELS, TRIAGE_LABEL_IDS } from "../policy/triage.ts";
import { walk } from "../lib/fsutil.ts";

export const labelsCheck: Check = {
  id: "triage-labels",
  title: "Canonical triage labels live in code and docs match them",
  directives: ["AGENTS-02", "LABELS-01", "LABELS-02"],
  run(ctx) {
    const findings: Finding[] = [];
    const doc = path.join(ctx.root, "docs/agents/triage-labels.md");
    let text = "";
    try { text = fs.readFileSync(doc, "utf8"); } catch {
      findings.push({ file: "docs/agents/triage-labels.md", line: 1, rule: "labels/missing-doc", message: "The label doc that skills read is gone" });
    }
    const body = text;
    const hasTable = /\|\s*`?needs-triage/.test(body);
    const rowText = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lines = body.split("\n");
    const lineOfRow = (id: string) => {
      const index = lines.findIndex((line) => new RegExp("\\|\\s*`?" + rowText(id) + "`?\\s*\\|").test(line));
      return index === -1 ? 1 : index + 1;
    };
    if (hasTable) {
      for (const label of TRIAGE_LABELS) {
        const row = new RegExp("\\|\\s*`?" + rowText(label.id) + "`?\\s*\\|\\s*`?" + rowText(label.id) + "`?\\s*\\|\\s*" + rowText(label.meaning) + "\\s*\\|");
        if (!row.test(body)) {
          const line = lineOfRow(label.id);
          findings.push({ file: "docs/agents/triage-labels.md", line, rule: line === 1 ? "labels/doc-missing" : "labels/doc-drift", message: line === 1 ? `No row for "${label.id}"` : `Row for "${label.id}" does not match the code's meaning` });
        }
      }
    } else if (!body.includes("ai-docs/policy/triage.ts")) {
      findings.push({ file: "docs/agents/triage-labels.md", line: 1, rule: "labels/no-source", message: "No table and no pointer to ai-docs/policy/triage.ts: a reader cannot reach the labels" });
    }

    const used = new Map<string, number>();
    const sources = [
      ...walk(ctx.root, "workbench/skills", (rel) => rel.endsWith(".md")),
      ...walk(ctx.root, "docs/agents", (rel) => rel.endsWith(".md")),
      ...walk(ctx.root, ".github/workflows", (rel) => /\.ya?ml$/.test(rel)),
    ];
    for (const rel of sources) {
      const content = fs.readFileSync(path.join(ctx.root, rel), "utf8");
      for (const match of content.matchAll(/--(?:add-label|remove-label)\s+"?([a-z][\w:-]*)"?/g)) used.set(match[1], (used.get(match[1]) ?? 0) + 1);
      for (const match of content.matchAll(/^.*\bgh (?:issue|pr)\b.*?--label\s+"?([a-z][\w:-]*)"?.*$/gm)) used.set(match[1], (used.get(match[1]) ?? 0) + 1);
    }
    for (const [label, count] of used) {
      if (!isCanonicalLabel(label)) findings.push({ file: "docs/agents/triage-labels.md", line: 1, rule: "labels/unlisted", message: `"${label}" is applied ${count}x but is not a canonical role` });
    }
    return result(this, findings, sources.length, null, [`${used.size} label strings in use`]);
  },
};