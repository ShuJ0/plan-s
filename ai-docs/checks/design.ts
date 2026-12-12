import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { walk } from "../lib/fsutil.ts";
import { scanStrings } from "../lib/strings.ts";
import { ARBITRARY_RADIUS, BANNED_PALETTE_CLASSES } from "../policy/design.ts";

const BANNED_WEIGHT = /\bfont-(?:bold|black|extrabold)\b/;
const BANNED_SIZE = /\btext-\[(?:16|18)px\]/;
const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

export const designCheck: Check = {
  id: "design-tokens",
  title: "DESIGN.md colour, type, radius and weight rules as a lint",
  directives: ["DESIGN-01", "DESIGN-03", "DESIGN-04", "DESIGN-05", "DESIGN-07"],
  run(ctx) {
    const findings: Finding[] = [];
    const files = walk(ctx.root, "workbench/src", (rel) => rel.endsWith(".tsx") && !/\.test\.tsx$/.test(rel));
    for (const file of files) {
      const source = fs.readFileSync(path.join(ctx.root, file), "utf8");
      for (const token of scanStrings(source)) {
        const value = token.value;
        if (value.length < 2 || value.includes("svg+xml")) continue;
        const report = (rule: string, message: string) => findings.push({ file, line: token.line, rule, message });
        if (RAW_COLOR.test(value)) report("design/raw-color", `Raw colour in a component: "${value.slice(0, 60)}"`);
        if (BANNED_PALETTE_CLASSES.test(value)) report("design/palette-class", `Tailwind palette class: "${value.slice(0, 60)}"`);
        if (ARBITRARY_RADIUS.test(value)) report("design/arbitrary-radius", `In-between radius: "${value.slice(0, 60)}"`);
        if (BANNED_SIZE.test(value)) report("design/type-size", `16/18px body text is off the scale: "${value.slice(0, 60)}"`);
        if (BANNED_WEIGHT.test(value)) report("design/weight", `A weight above 600: "${value.slice(0, 60)}"`);
      }
    }
    return result(this, findings, files.length, null);
  },
};
