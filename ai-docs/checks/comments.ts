import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { commentLines, scanComments } from "../lib/comments.ts";
import { walk } from "../lib/fsutil.ts";

const HISTORY = /\b(used to|no longer|previously|was renamed|renamed from|PR #\d{2,}|issue #\d{1,5}|slice \d|plan \d)\b/i;
const BANNER = /^[-=*#_~<>/\\]{5,}$/;
const DEAD_CODE = /^(const|let|var|return|await|import|export|function|class|if|for|while|switch|throw)\b.*(;|=|\{|\(|=>)$|^[A-Za-z_$][\w$.]*\(.*\)\s*;?$/;
const POINTER = /^(see|See|cf\.|Compare|Look at)\s+[\x60\w./-]+\.(ts|tsx|mjs|md)/;
const NARRATION = /^(Set|Sets|Increment|Increments|Return|Returns|Create|Creates|Add|Adds|Update|Updates|Remove|Removes|Handle|Handles|Check|Checks|Get|Gets|Build|Builds|Call|Calls|Run|Runs|Send|Sends|Show|Shows|Load|Loads|Save|Saves|Open|Opens|Close|Closes|Start|Starts|Stop|Stops|Make|Makes|Use|Uses|Move|Moves|Copy|Copies|Delete|Deletes|Write|Writes|Read|Reads|Fetch|Fetches|Render|Renders|Loop|Loops|Iterate|Iterates|Initialize|Initializes|Reset|Resets|Clear|Clears|Ensure|Ensures|Grab|Grabs|Compute|Computes|Parse|Parses|Normalize|Normalizes|Wire|Wires|Plumb|Plumbs|Bail|Bails|Nudge|Nudges|Collect|Collects|Gather|Gathers|Derive|Derives|Apply|Applies|Resolve|Resolves|Track|Tracks|Remember|Remembers|Ignore|Ignores|Skip|Skips|Wait|Waits)\s/;
const SUPPRESSION = /(oxlint-disable|eslint-disable)/;

export const commentsCheck: Check = {
  id: "comment-policy",
  title: "workbench/AGENTS.md comment policy as a lint",
  directives: ["WB-AGENTS-03", "WB-AGENTS-04", "WB-AGENTS-05"],
  run(ctx) {
    const findings: Finding[] = [];
    const files = [
      ...walk(ctx.root, "workbench/src", (rel) => /\.(ts|tsx|mjs)$/.test(rel)),
      ...walk(ctx.root, "workbench/server", (rel) => /\.(ts|mjs)$/.test(rel)),
      ...walk(ctx.root, "workbench/shared", (rel) => /\.(ts|mjs)$/.test(rel)),
      ...walk(ctx.root, "workbench/electron", (rel) => /\.(ts|mjs)$/.test(rel)),
    ];
    let comments = 0;
    for (const file of files) {
      const source = fs.readFileSync(path.join(ctx.root, file), "utf8");
      const lines = source.split("\n");
      for (const comment of scanComments(source)) {
        comments++;
        for (const entry of commentLines(comment)) {
          const text = entry.text;
          const report = (rule: string, message: string) => findings.push({ file, line: entry.line, rule, message });
          if (HISTORY.test(text)) report("comment/history", `Records history instead of state: "${text.slice(0, 80)}"`);
          if (comment.kind !== "jsdoc" && BANNER.test(text)) report("comment/banner", "Banner comment");
          if (comment.kind === "line" && DEAD_CODE.test(text)) report("comment/dead-code", `Commented-out code: "${text.slice(0, 80)}"`);
          if (POINTER.test(text)) report("comment/pointer", `Points at another file: "${text.slice(0, 80)}"`);
          if (comment.kind !== "jsdoc" && looksNarrated(text, lines, entry.line)) {
            report("comment/narration", `Narrates the next line: "${text.slice(0, 80)}"`);
          }
          if (SUPPRESSION.test(text)) report("comment/suppression", `Suppresses lint: "${text.slice(0, 80)}"`);
        }
      }
    }
    return result(this, findings, files.length, null, [`${comments} comments scanned in ${files.length} files`]);
  },
};

/** A narration is short, imperative, unpunctuated, and sits between two code lines. */
function looksNarrated(text: string, lines: string[], line: number): boolean {
  if (!NARRATION.test(text)) return false;
  if (text.length > 70 || /[.,:;]$/.test(text)) return false;
  if (text.split(/\s+/).length > 9) return false;
  return isCodeLine(lines[line - 2]) && isCodeLine(lines[line]);
}

function isCodeLine(line: string | undefined): boolean {
  if (!line) return false;
  const text = line.trim();
  return text !== "" && !text.startsWith("//") && !text.startsWith("/*") && !text.startsWith("*") && !text.startsWith("*/");
}
