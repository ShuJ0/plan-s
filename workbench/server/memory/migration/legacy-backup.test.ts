import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { moveLegacyMemoryToBackup } from "./legacy-backup.ts";

describe("H7 legacy memory backup move", () => {
  let dataDir: string | null = null;
  afterEach(() => {
    if (!dataDir) return;
    // Restore write bits so the temp tree can be removed.
    try { chmodSync(join(dataDir, "legacy-memory-backup"), 0o755); } catch { /* ignore */ }
    const unlock = (dir: string) => {
      let entries: string[] = [];
      try { entries = require("node:fs").readdirSync(dir); } catch { return; }
      try { chmodSync(dir, 0o755); } catch { /* ignore */ }
      for (const name of entries) {
        const full = join(dir, name);
        try { if (statSync(full).isDirectory()) unlock(full); } catch { /* ignore */ }
      }
    };
    const backup = join(dataDir, "legacy-memory-backup");
    if (existsSync(backup)) unlock(backup);
    rmSync(dataDir, { recursive: true, force: true });
    dataDir = null;
  });

  it("moves legacy memory files into a read-only backup tree and leaves workspace files alone", () => {
    dataDir = mkdtempSync(join(tmpdir(), "legacy-backup-"));
    const write = (rel: string, text: string) => {
      const file = join(dataDir!, rel);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
    };
    write("workspaces/scout/MEMORY.md", "- legacy fact\n");
    write("workspaces/scout/memory/topics/tea.md", "---\ntitle: tea\n---\n");
    write("workspaces/scout/memory/log/2026-12-15.md", "- log\n");
    write("workspaces/scout/notes.md", "live workspace file\n");
    write("profile-learned.json", "{}\n");
    write("memory-journal/scout.ndjson", "{}\n");
    write("memory-upkeep.json", "{}\n");
    write("people/p_aaaaaaaaaaaaaaaaaaaaaa/about.json", "{\"version\":1,\"aboutMe\":\"old\"}\n");
    write("people/p_aaaaaaaaaaaaaaaaaaaaaa/profile.json", "{\"version\":1,\"name\":\"Ada\"}\n");

    const result = moveLegacyMemoryToBackup(dataDir);
    expect(result.moved.sort()).toEqual([
      "memory-journal/scout.ndjson",
      "memory-upkeep.json",
      "people/p_aaaaaaaaaaaaaaaaaaaaaa/about.json",
      "profile-learned.json",
      "workspaces/scout/MEMORY.md",
      "workspaces/scout/memory/log/2026-12-15.md",
      "workspaces/scout/memory/topics/tea.md",
    ].sort());
    expect(existsSync(join(dataDir, "workspaces/scout/MEMORY.md"))).toBe(false);
    expect(existsSync(join(dataDir, "workspaces/scout/notes.md"))).toBe(true);
    expect(existsSync(join(dataDir, "people/p_aaaaaaaaaaaaaaaaaaaaaa/profile.json"))).toBe(true);
    const backupFile = join(dataDir, "legacy-memory-backup/workspaces/scout/MEMORY.md");
    expect(readFileSync(backupFile, "utf8")).toBe("- legacy fact\n");
    if (process.platform !== "win32") {
      expect(statSync(backupFile).mode & 0o777).toBe(0o444);
      expect(statSync(join(dataDir, "legacy-memory-backup")).mode & 0o777).toBe(0o555);
    }
  });
});
