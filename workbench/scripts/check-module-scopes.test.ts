// The release lane always passes the Resources directory, but a mistyped invocation used to fall back to
// the working directory and report a missing server/package.json, which names the wrong problem.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./check-module-scopes.mjs", import.meta.url));
const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The Resources tree the pruned app ships outside app.asar: the server, and nothing else. */
function resources(): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-module-scope-"));
  made.push(dir);
  mkdirSync(join(dir, "server"));
  writeFileSync(join(dir, "server", "package.json"), '{"type":"module"}\n');
  writeFileSync(join(dir, "server", "index.js"), "export {};\n");
  return dir;
}

describe("check-module-scopes", () => {
  it("asks for the Resources directory instead of checking the working directory", () => {
    const run = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/usage/i);
    expect(run.stderr).not.toMatch(/server\/package\.json/);
  });

  it("passes the server-only Resources tree the pruned app ships", () => {
    const run = spawnSync(process.execPath, [SCRIPT, resources()], { encoding: "utf8" });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("ok: server");
  });

  it("still fails a packaged tree that does not declare its ES module scope", () => {
    const dir = resources();
    writeFileSync(join(dir, "server", "package.json"), "{}\n");
    const run = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/must say "type": "module"/);
  });
});
