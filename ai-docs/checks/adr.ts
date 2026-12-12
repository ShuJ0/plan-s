import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";

const NAME = /^(\d{4})-([a-z0-9][a-z0-9-]*)\.md$/;
const REQUIRED = ["## Context", "## Decision"] as const;

export const adrCheck: Check = {
  id: "adr-structure",
  title: "ADR filenames, numbering and sections",
  directives: ["AGENTS-03", "DOMAIN-01", "DOMAIN-04"],
  run(ctx) {
    const dir = path.join(ctx.root, "docs/adr");
    const findings: Finding[] = [];
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((name) => name.endsWith(".md")).sort(); } catch {
      return result(this, [{ file: "docs/adr", line: 1, rule: "adr/missing", message: "docs/adr does not exist" }], 0, null);
    }
    const numbers = new Map<string, string[]>();
    for (const name of files) {
      const match = NAME.exec(name);
      if (!match) { findings.push({ file: `docs/adr/${name}`, line: 1, rule: "adr/filename", message: "Expected NNNN-kebab-title.md" }); continue; }
      const number = match[1];
      numbers.set(number, [...(numbers.get(number) ?? []), name]);
      const text = fs.readFileSync(path.join(dir, name), "utf8");
      const numbered = numbers.get(number) ?? [];
      if (numbered.length > 1) findings.push({ file: `docs/adr/${name}`, line: 1, rule: "adr/duplicate-number", message: `ADR-${number} is also used by ${numbered.filter((n) => n !== name).join(", ")}` });
      for (const section of REQUIRED) {
        if (!text.includes(`\n${section}`)) findings.push({ file: `docs/adr/${name}`, line: 1, rule: "adr/missing-section", message: `Missing "${section}"` });
      }
      if (!text.includes("## Consequences") && !text.includes("## Verification")) findings.push({ file: `docs/adr/${name}`, line: 1, rule: "adr/missing-outcome", message: "Needs ## Consequences or ## Verification: what a reader checks" });
      const title = text.split("\n").find((line) => line.startsWith("# "));
      if (!title || !title.includes(`ADR-${number}`)) findings.push({ file: `docs/adr/${name}`, line: 1, rule: "adr/title-number", message: `Title must name ADR-${number}` });
    }
    return result(this, findings, files.length, null, [`${files.length} ADRs, ${numbers.size} distinct numbers`]);
  },
};
