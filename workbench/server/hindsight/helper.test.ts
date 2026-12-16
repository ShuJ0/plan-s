import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHindsightHelper, resolveHindsightHelperLayout } from "./helper.ts";

const temporaryDirectories: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temporaryDirectories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function bundleFixture(): string {
  const root = tempDir("omb-hindsight-helper-bundle-");
  writeFileSync(join(root, "manifest.json"), JSON.stringify({
    schemaVersion: 1,
    helperVersion: "1.0.0",
    hindsightVersion: "1.3.2",
    pythonVersion: "3.12.16",
    arch: "darwin-arm64",
  }));
  const pythonBin = join(root, "python", "cpython-3.12.16-macos-aarch64-none", "bin");
  mkdirSync(pythonBin, { recursive: true });
  writeFileSync(join(pythonBin, "python3.12"), "#!/bin/sh\n");
  mkdirSync(join(root, "site", "pg0", "bin"), { recursive: true });
  writeFileSync(join(root, "site", "pg0", "bin", "pg0"), "#!/bin/sh\n");
  mkdirSync(join(root, "models", "hub"), { recursive: true });
  return root;
}

describe("Hindsight helper layout", () => {
  it("resolves a bundled helper without any host Python", () => {
    const root = bundleFixture();
    const layout = resolveHindsightHelperLayout({ OMB_HINDSIGHT_HELPER_DIR: root });
    expect(layout?.kind).toBe("bundle");
    expect(layout?.root).toBe(root);
    expect(layout?.manifest.hindsightVersion).toBe("1.3.2");
    expect(layout?.python?.endsWith("python3.12")).toBe(true);
    expect(layout?.pg0Bin.endsWith(join("pg0", "bin", "pg0"))).toBe(true);
    expect(layout?.modelsDir).toBe(join(root, "models"));
  });

  it("ignores a directory without a valid manifest and honours the disable switch", () => {
    const root = bundleFixture();
    writeFileSync(join(root, "manifest.json"), JSON.stringify({ schemaVersion: 2 }));
    expect(resolveHindsightHelperLayout({ OMB_HINDSIGHT_HELPER_DIR: root })).toBeNull();
    const good = bundleFixture();
    expect(resolveHindsightHelperLayout({ OMB_HINDSIGHT_HELPER_DIR: good, OMB_HINDSIGHT_HELPER_DISABLE: "1" })).toBeNull();
  });

  it("falls back to a dev hindsight-api binary and configured pg0", () => {
    const dir = tempDir("omb-hindsight-dev-");
    const bin = join(dir, "hindsight-api");
    writeFileSync(bin, "#!/bin/sh\n", { mode: 0o755 });
    const layout = resolveHindsightHelperLayout({ HINDSIGHT_API_BIN: bin, HINDSIGHT_HF_HOME: "/tmp/hf", PG0_BIN: "/tmp/pg0" });
    expect(layout?.kind).toBe("dev");
    expect(layout?.hindsightBin).toBe(bin);
    expect(layout?.pg0Bin).toBe("/tmp/pg0");
    expect(layout?.modelsDir).toBe("/tmp/hf");
  });
});

describe("Hindsight helper loopback auth proxy", () => {
  it("persists only baseUrl+token and rejects missing bearer tokens", async () => {
    const dataDir = tempDir("omb-hindsight-data-");
    let persisted: { mode: "local"; baseUrl: string; token: string } | null = null;
    const helper = createHindsightHelper({
      dataDir,
      env: { OMB_HINDSIGHT_HELPER_DISABLE: "1" },
      log: () => {},
      persistEndpoint: (endpoint) => { persisted = endpoint; },
    });
    try {
      await helper.prepare();
      expect(persisted).toEqual({ mode: "local", baseUrl: helper.baseUrl, token: helper.token });
      expect(helper.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(helper.token.length).toBeGreaterThanOrEqual(24);
      const unauthorized = await fetch(`${helper.baseUrl}/health`);
      expect(unauthorized.status).toBe(401);
      const wrong = await fetch(`${helper.baseUrl}/health`, { headers: { authorization: "Bearer wrong-token" } });
      expect(wrong.status).toBe(401);
      // Authorized but helper not running yet: the proxy drops the request so Workbench reports unavailable.
      await expect(fetch(`${helper.baseUrl}/health`, { headers: { authorization: `Bearer ${helper.token}` } })).rejects.toThrow();
      expect(helper.status().state).toBe("not-installed");
    } finally {
      await helper.close();
    }
  });
});
