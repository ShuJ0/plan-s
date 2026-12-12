import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { DIRECTIVES } from "../registry.ts";

/** A directive whose quote left the document is a directive nobody enforces. */
export const registryCheck: Check = {
  id: "directive-registry",
  title: "Every registered directive still has its quote and artifact",
  directives: [],
  run(ctx) {
    const findings: Finding[] = [];
    const cache = new Map<string, string>();
    for (const directive of DIRECTIVES) {
      const file = path.join(ctx.root, directive.source);
      if (!cache.has(directive.source)) {
        try { cache.set(directive.source, fs.readFileSync(file, "utf8")); } catch { cache.set(directive.source, ""); }
      }
      const text = cache.get(directive.source) ?? "";
      if (text === "") { findings.push({ file: directive.source, line: 1, rule: "registry/missing-source", message: directive.id + ": source document is gone" }); continue; }
      const needle = directive.quote.replace(/\s+/g, " ").trim();
      const flat = text.replace(/\s+/g, " ");
      if (!flat.includes(needle)) findings.push({ file: directive.source, line: 1, rule: "registry/stale-quote", message: directive.id + ": quote no longer appears: " + needle.slice(0, 70) });
      if (directive.artifact && !fs.existsSync(path.join(ctx.root, directive.artifact))) {
        findings.push({ file: directive.source, line: 1, rule: "registry/missing-artifact", message: directive.id + ": " + directive.artifact + " does not exist" });
      }
    }
    return result(this, findings, DIRECTIVES.length, null, [DIRECTIVES.length + " directives registered"]);
  },
};
