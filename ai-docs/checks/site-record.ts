import fs from "node:fs";
import path from "node:path";
import { fences, result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { validateSiteRecord } from "../types/site-record.ts";

/** The record's shape is documented in the skill and in the ADR; its examples must be valid records. */
export const siteRecordCheck: Check = {
  id: "site-record-schema",
  title: "Documented .netlify-site.json records validate against the type",
  directives: ["SKILL-NETLIFY-01"],
  run(ctx) {
    const file = "workbench/skills/publish-to-netlify/site-record.md";
    const findings: Finding[] = [];
    let text = "";
    try { text = fs.readFileSync(path.join(ctx.root, file), "utf8"); } catch {
      return result(this, [{ file, line: 1, rule: "site-record/missing", message: "The schema doc is gone" }], 0, null);
    }
    const blocks = fences(text).filter((block) => block.lang === "json");
    let valid = 0;
    for (const block of blocks) {
      let value: unknown;
      try { value = JSON.parse(block.body); } catch (error) {
        findings.push({ file, line: block.line, rule: "site-record/invalid-json", message: String(error) });
        continue;
      }
      const errors = validateSiteRecord(value);
      if (errors.length === 0) valid++;
      for (const message of errors) findings.push({ file, line: block.line, rule: "site-record/contract", message });
    }
    return result(this, findings, blocks.length, null, [`${valid}/${blocks.length} example records valid`]);
  },
};
