import fs from "node:fs";
import path from "node:path";

/**
 * The repository root, found by walking up for the two directories that define
 * this tree. The checks may be started from the root or from workbench/, which
 * is where the repository's CI runs every step.
 */
export function repoRoot(from = process.cwd()): string {
  let dir = path.resolve(from);
  for (;;) {
    if (fs.existsSync(path.join(dir, "ai-docs")) && fs.existsSync(path.join(dir, "workbench"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(from);
    dir = up;
  }
}
