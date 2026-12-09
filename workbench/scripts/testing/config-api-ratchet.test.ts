// Settings rows may call /api/config only through the config-write module. Every direct call is migration
// debt: the total and the number of files may only go down, never up. Reads (GET) are counted too, so the cap
// is conservative while the write lifecycle moves.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
// 65 calls in 46 files at the review baseline.
const CALL_CAP = 65;
const FILE_CAP = 46;
const MODULE = "src/state/config-write.ts";

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "src"], { cwd: ROOT, encoding: "utf8" });
  return out.split("\n")
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .filter((file) => !file.includes(".test.") && !file.startsWith("src/testing/"));
}

const callsIn = (text: string): number => (text.match(/\bapi(?:<[^>]*>)?\("\/api\/config"/g) ?? []).length;

describe("config calls go through the config-write module", () => {
  it("does not add direct /api/config calls outside the module", () => {
    let total = 0;
    const files: string[] = [];
    for (const file of sourceFiles()) {
      if (file === MODULE) continue;
      const calls = callsIn(readFileSync(new URL(file, ROOT), "utf8"));
      if (!calls) continue;
      total += calls;
      files.push(file);
    }
    expect(total, "direct /api/config calls outside " + MODULE).toBeLessThanOrEqual(CALL_CAP);
    expect(files.length, "files calling /api/config directly").toBeLessThanOrEqual(FILE_CAP);
  });
});
