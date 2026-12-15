// Legacy MEMORY.md/memory/** snapshots are retired; the lent-computer safety lock now watches working folders/skills only.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedFiles, fingerprintOf, memoryFiles } from "./lending-memory.ts";

let dir = "";
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

const workspace = () => {
  dir = mkdtempSync(join(tmpdir(), "omb-lending-memory-"));
  const ws = join(dir, "workspaces", "bot1");
  mkdirSync(join(ws, "memory", "log"), { recursive: true });
  writeFileSync(join(ws, "MEMORY.md"), "# frozen legacy memory\n");
  writeFileSync(join(ws, "memory", "notes.md"), "- frozen topic\n");
  return ws;
};

describe("a lent Mac and the retired legacy memory files", () => {
  it("does not include frozen MEMORY.md or memory/** in snapshots", () => {
    const ws = workspace();
    const files = memoryFiles(ws);
    expect(Object.keys(files).filter((name) => name.endsWith("MEMORY.md") || name.includes("/memory/") || name.endsWith("/memory"))).toEqual([]);
    const before = fingerprintOf(files);
    appendFileSync(join(ws, "MEMORY.md"), "- ignored\n");
    appendFileSync(join(ws, "memory", "notes.md"), "- ignored\n");
    expect(fingerprintOf(memoryFiles(ws))).toBe(before);
  });

  it("still watches working-folder files and reports changes for review", () => {
    const ws = workspace();
    const before = fingerprintOf(memoryFiles(ws));
    writeFileSync(join(ws, "AGENTS.md"), "# Working folder notes\n");
    const afterFiles = memoryFiles(ws);
    expect(Object.keys(afterFiles).some((name) => name.endsWith("AGENTS.md"))).toBe(true);
    expect(fingerprintOf(afterFiles)).not.toBe(before);
    expect(changedFiles({}, afterFiles).some((name) => name.endsWith("AGENTS.md"))).toBe(true);
  });
});
