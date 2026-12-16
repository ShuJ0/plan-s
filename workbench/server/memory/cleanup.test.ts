import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WORKBENCH = join(import.meta.dirname, "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "legacy-memory-backup") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mjs|cjs|js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((line) => line.replace(/\/\/.*$/, "")).join("\n");
}

describe("H7 legacy memory cleanup guards", () => {
  it("deletes the legacy server modules and legacy UI files", () => {
    const gone = [
      "server/memory-upkeep.ts", "server/memory-capture.ts", "server/memory-dream.ts", "server/memory-tidy.ts",
      "server/memory-organize.ts", "server/memory-store.ts", "server/memory-entries.ts", "server/memory-topics.ts",
      "server/memory-forget.ts", "server/memory-move.ts", "server/memory-journal.ts", "server/memory-fact-checks.ts",
      "server/profile-learned.ts", "server/about-me.ts", "server/recall.ts", "server/recall-disclosure.ts",
      "server/thread-notes.ts", "server/message-db-memory-index.ts",
      "src/components/bot-panel/MemoryText.tsx", "src/components/bot-panel/use-memory-doc.ts",
      "src/components/bot-panel/memory-notes.ts", "src/components/bot-settings/MemoryModelSetting.tsx",
      "src/components/bot-settings/use-memory-upkeep-status.ts", "shared/memory-model.ts",
    ];
    for (const file of gone) expect(existsSync(join(WORKBENCH, file)), file).toBe(false);
  });

  it("has no imports of deleted memory modules or legacy model settings in production sources", () => {
    const files = [...walk(join(WORKBENCH, "server")), ...walk(join(WORKBENCH, "src")), ...walk(join(WORKBENCH, "shared"))]
      .filter((file) => !/\.test\.(ts|tsx)$/.test(file))
      .filter((file) => !file.includes(`${join("server", "memory", "migration")}`))
      .filter((file) => !file.includes(`${join("server", "testing")}`));
    const violations: string[] = [];
    const modulePattern = /from\s+["'][^"']*(?:memory-upkeep|memory-capture|memory-dream|memory-tidy|memory-organize|memory-store|memory-entries|memory-topics|memory-forget|memory-move|memory-journal|memory-fact-checks|profile-learned|about-me|recall-disclosure|thread-notes|message-db-memory-index|shared\/memory-model)\.ts["']/;
    for (const file of files) {
      const source = stripComments(readFileSync(file, "utf8"));
      const rel = relative(WORKBENCH, file);
      if (modulePattern.test(source)) violations.push(`${rel}: deleted module import`);
      if (!rel.startsWith(join("server", "routes", "bot-patch.ts")) && /\b(memoryModel|memoryUpkeep)\b/.test(source)) violations.push(`${rel}: retired setting`);
    }
    expect(violations).toEqual([]);
  });

  it("runtime entry points do not read or write legacy memory files", () => {
    const runtimeFiles = [
      "server/index.ts", "server/workspace.ts", "server/digest.ts", "server/profile-versions.ts",
      "server/setup-suggestions.ts", "server/message-db.ts", "server/lending-memory.ts",
      "server/host/turn-runner.ts", "server/host/room-turn-runner.ts", "server/routes/bot-memory.ts",
      "server/host/delete-leftovers.ts", "server/host/conversation-folder-cleanup.ts", "server/people-about.ts",
    ];
    const forbidden = /MEMORY\.md|memory\/threads\/|profile-learned\.json|memory-journal|about\.json|memory-upkeep\.json|memory-capture-pending\.json/;
    const violations: string[] = [];
    for (const file of runtimeFiles) {
      const source = stripComments(readFileSync(join(WORKBENCH, file), "utf8"));
      if (forbidden.test(source)) violations.push(file);
    }
    expect(violations).toEqual([]);
  });

  it("keeps migration scripts out of the runtime import graph", () => {
    const files = [...walk(join(WORKBENCH, "server")), ...walk(join(WORKBENCH, "src")), ...walk(join(WORKBENCH, "shared"))]
      .filter((file) => !/\.test\.(ts|tsx)$/.test(file))
      .filter((file) => !file.includes(`${join("server", "memory", "migration")}`));
    const violations: string[] = [];
    for (const file of files) {
      const source = stripComments(readFileSync(file, "utf8"));
      if (/from\s+["'][^"']*memory\/migration\//.test(source) || /import\(\s*["'][^"']*memory\/migration\//.test(source)) {
        violations.push(relative(WORKBENCH, file));
      }
    }
    expect(violations).toEqual([]);
  });
});
