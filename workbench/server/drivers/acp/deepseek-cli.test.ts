import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../../testing/cleanup.ts";
import {
  DEEPSEEK_MIN_CLI_VERSION,
  deepseekDesktopCliCandidates,
  resolveDeepSeekDefaultCli,
} from "./deepseek-cli.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeTempDir(dir);
});

const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "omb-dsh-cli-"));
  dirs.push(dir);
  return dir;
};

function fakeCli(dir: string, name: string, version: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}\nconsole.log(${JSON.stringify(version)});\n`, { mode: 0o755 });
  if (process.platform === "win32") writeFileSync(join(dir, `${name}.cmd`), `@"${process.execPath}" "%~dp0\\${name}" %*\r\n`);
  return process.platform === "win32" ? join(dir, `${name}.cmd`) : file;
}

function testEnv(home: string, pathDir: string): Record<string, string | undefined> {
  const path = [
    pathDir,
    ...(process.platform === "win32" && process.env.SystemRoot ? [join(process.env.SystemRoot, "System32")] : []),
  ].join(delimiter);
  return { ...process.env, HOME: home, USERPROFILE: home, PATH: path, Path: path };
}

describe("DeepSeek desktop CLI candidates", () => {
  it("lists the macOS app bundle in /Applications and the user's Applications folder", () => {
    const home = "/Users/tester";
    expect(deepseekDesktopCliCandidates({ HOME: home }, "darwin", home)).toEqual([
      "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
      "/Users/tester/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
    ]);
  });

  it("lists the Windows per-user installer and Program Files paths", () => {
    const home = "C:\\Users\\tester";
    const env = { LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local", APPDATA: "C:\\Users\\tester\\AppData\\Roaming", ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)" };
    const candidates = deepseekDesktopCliCandidates(env, "win32", home);
    expect(candidates).toContain(win32.join(env.LOCALAPPDATA, "Programs", "DeepSeek Harness", "resources", "runtime", "cli", "bin", "dsh.cmd"));
    expect(candidates).toContain(win32.join(env.ProgramFiles, "DeepSeek Harness", "resources", "runtime", "cli", "bin", "dsh.cmd"));
  });

  it("has no desktop bundle path on Linux", () => {
    expect(deepseekDesktopCliCandidates({ HOME: "/home/tester" }, "linux", "/home/tester")).toEqual([]);
  });
});

const samePath = (left: string, right: string) =>
  process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;

describe("DeepSeek default CLI discovery", () => {
  it("prefers the desktop app's bundled runtime over an older dsh on PATH", async () => {
    const home = scratch();
    const pathDir = join(home, "bin");
    const desktop = fakeCli(join(home, "Applications", "DeepSeek Harness.app", "Contents", "Resources", "runtime", "cli", "bin"), "dsh", "0.3.0-rc.2");
    fakeCli(pathDir, "dsh", "0.2.2-rc.1");
    const resolution = await resolveDeepSeekDefaultCli(testEnv(home, pathDir), { desktopCandidates: [desktop] });
    expect(resolution).toMatchObject({ ok: true, source: "desktop", version: "0.3.0-rc.2" });
    expect(samePath(resolution.command, desktop)).toBe(true);
  });

  it("falls back to a current dsh on PATH when no desktop runtime is installed", async () => {
    const home = scratch();
    const pathDir = join(home, "bin");
    const pathCli = fakeCli(pathDir, "dsh", "0.3.0-rc.2");
    const resolution = await resolveDeepSeekDefaultCli(testEnv(home, pathDir), { desktopCandidates: [] });
    expect(resolution).toMatchObject({ ok: true, source: "path", version: "0.3.0-rc.2" });
    expect(samePath(resolution.command, pathCli)).toBe(true);
  });

  it("uses a current PATH copy when the desktop app's runtime is too old", async () => {
    const home = scratch();
    const pathDir = join(home, "bin");
    const desktop = fakeCli(join(home, "old-app"), "dsh", "0.2.2-rc.1");
    const pathCli = fakeCli(pathDir, "dsh", "0.3.0-rc.2");
    const resolution = await resolveDeepSeekDefaultCli(testEnv(home, pathDir), { desktopCandidates: [desktop] });
    expect(resolution).toMatchObject({ ok: true, source: "path", version: "0.3.0-rc.2" });
    expect(samePath(resolution.command, pathCli)).toBe(true);
  });

  it("reports an old PATH dsh instead of silently using it", async () => {
    const home = scratch();
    const pathDir = join(home, "bin");
    fakeCli(pathDir, "dsh", "0.2.2-rc.1");
    const resolution = await resolveDeepSeekDefaultCli(testEnv(home, pathDir), { desktopCandidates: [] });
    expect(resolution).toMatchObject({ ok: false, source: "path", version: "0.2.2-rc.1" });
    expect(resolution.reason).toContain(DEEPSEEK_MIN_CLI_VERSION);
    expect(resolution.reason).toContain("0.2.2-rc.1");
    expect(resolution.reason).toContain(resolution.command);
    expect(resolution.reason).toContain("DeepSeek Harness desktop app");
  });

  it("names the missing desktop app and npm remedy when no dsh exists at all", async () => {
    const home = scratch();
    const resolution = await resolveDeepSeekDefaultCli(testEnv(home, join(home, "empty")), { desktopCandidates: [] });
    expect(resolution).toMatchObject({ ok: false, source: "missing" });
    expect(resolution.reason).toContain(DEEPSEEK_MIN_CLI_VERSION);
    expect(resolution.reason).toContain("DeepSeek Harness desktop app");
    expect(resolution.reason).toContain("npm install -g @deepseek-ai/dsh@0.3.0-rc.2");
  });
});
