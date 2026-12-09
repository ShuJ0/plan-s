// The renderer may read the desktop bridge only through src/lib/desktop (the adapter). Every other read is
// migration debt: the total and the number of files may only go down, never up.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
// 414 reads in 192 files at the review baseline; the adapter's own read is the only one left.
const READ_CAP = 0;
const FILE_CAP = 0;
const ADAPTER = /^src\/lib\/desktop(?:\.ts|\/)/;

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "src"], { cwd: ROOT, encoding: "utf8" });
  return out.split("\n")
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .filter((file) => !file.includes(".test.") && !file.startsWith("src/testing/"));
}

const readsIn = (text: string): number => (text.match(/\bwindow\.ogb\b/g) ?? []).length;

describe("the renderer reads the desktop bridge through one adapter", () => {
  it("does not add direct window.ogb reads outside src/lib/desktop", () => {
    let total = 0;
    const files: string[] = [];
    for (const file of sourceFiles()) {
      if (ADAPTER.test(file)) continue;
      const reads = readsIn(readFileSync(new URL(file, ROOT), "utf8"));
      if (!reads) continue;
      total += reads;
      files.push(file);
    }
    expect(total, "window.ogb reads outside src/lib/desktop").toBeLessThanOrEqual(READ_CAP);
    expect(files.length, "files reading window.ogb outside src/lib/desktop").toBeLessThanOrEqual(FILE_CAP);
  });
});
