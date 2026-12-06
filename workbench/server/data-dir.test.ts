import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { copyLegacyDataDir, defaultDataDir, migrateDefaultDataDir, testRunSignal } from "./data-dir.ts";

const REAL = join("/fake-account", "person");
const ELSEWHERE = join("/fake-temp", "omb-test-home-1");
const resolved = (env: Record<string, string | undefined>, home: string) => defaultDataDir(env, () => home, () => REAL);

describe("the default data folder", () => {
  it("is .workbench under the home in a normal run, whatever the home is", () => {
    expect(resolved({}, REAL)).toBe(join(REAL, ".workbench"));
    expect(resolved({ NODE_ENV: "production" }, REAL)).toBe(join(REAL, ".workbench"));
    expect(resolved({ OMB_BENCH: "0" }, REAL)).toBe(join(REAL, ".workbench"));
  });

  it("never asks for the account's home in a normal run", () => {
    expect(defaultDataDir({}, () => REAL, () => { throw new Error("read the account's home"); })).toBe(join(REAL, ".workbench"));
  });

  it.each([{ VITEST: "true" }, { NODE_ENV: "test" }, { OMB_BENCH: "1" }])("refuses the real home's folder in a test or benchmark run: %o", (env) => {
    expect(() => resolved(env, REAL)).toThrow(/OMB_DATA_DIR is not set.*before the process starts/);
    expect(() => resolved(env, join(REAL, "."))).toThrow(/refusing to use the real data folder/);
  });

  it("names what marked the run", () => {
    expect(() => resolved({ OMB_BENCH: "1" }, REAL)).toThrow(/^OMB_BENCH=1 marks/);
    expect(testRunSignal({ NODE_ENV: "test" })).toBe("NODE_ENV=test");
    expect(testRunSignal({ NODE_ENV: "development", OMB_BENCH: "" })).toBeNull();
  });

  it("accepts a redirected home in a test run, and one inside the real home", () => {
    expect(resolved({ VITEST: "true" }, ELSEWHERE)).toBe(join(ELSEWHERE, ".workbench"));
    expect(resolved({ NODE_ENV: "test" }, join(REAL, "AppData", "Local", "Temp", "omb-test-home-1"))).toBe(join(REAL, "AppData", "Local", "Temp", "omb-test-home-1", ".workbench"));
  });

  it("takes OMB_DATA_DIR as given in every kind of run, and treats an empty one as unset", () => {
    expect(resolved({ OMB_BENCH: "1", OMB_DATA_DIR: join(REAL, "bench-data") }, REAL)).toBe(join(REAL, "bench-data"));
    expect(resolved({ OMB_DATA_DIR: "" }, ELSEWHERE)).toBe(join(ELSEWHERE, ".workbench"));
    expect(() => resolved({ OMB_BENCH: "1", OMB_DATA_DIR: "" }, REAL)).toThrow(/OMB_DATA_DIR is not set/);
  });

  it("does not refuse where the account has no home entry", () => {
    expect(defaultDataDir({ NODE_ENV: "test" }, () => REAL, () => null)).toBe(join(REAL, ".workbench"));
  });
});

describe("copying a legacy data folder", () => {
  const temporary = () => {
    const root = mkdtempSync(join(tmpdir(), "omb-data-dir-"));
    const dataDir = join(root, ".workbench");
    const current = join(root, ".openmausbot");
    const oldest = join(root, ".opengrokbot");
    return { root, dataDir, current, oldest };
  };

  it("copies ~/.openmausbot once, with its contents, and keeps the old folder for a rollback", () => {
    const { root, dataDir, current, oldest } = temporary();
    mkdirSync(current);
    writeFileSync(join(current, "config.json"), "{}");
    expect(copyLegacyDataDir(dataDir, [current, oldest])).toBe(current);
    expect(readFileSync(join(current, "config.json"), "utf8")).toBe("{}");
    expect(readFileSync(join(dataDir, "config.json"), "utf8")).toBe("{}");
    expect(readdirSync(root).filter((name) => name.includes(".migrating-"))).toEqual([]);
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps both folders when ~/.workbench already exists, and never deletes the old one", () => {
    const { root, dataDir, current, oldest } = temporary();
    mkdirSync(dataDir);
    mkdirSync(current);
    writeFileSync(join(current, "keep.json"), "old");
    expect(copyLegacyDataDir(dataDir, [current, oldest])).toBeNull();
    expect(readFileSync(join(current, "keep.json"), "utf8")).toBe("old");
    rmSync(root, { recursive: true, force: true });
  });

  it("falls back to ~/.opengrokbot when the newer legacy name is absent", () => {
    const { root, dataDir, current, oldest } = temporary();
    mkdirSync(oldest);
    writeFileSync(join(oldest, "config.json"), "{}");
    expect(copyLegacyDataDir(dataDir, [current, oldest])).toBe(oldest);
    expect(existsSync(oldest)).toBe(true);
    expect(existsSync(join(dataDir, "config.json"))).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  it("does nothing when there is no legacy folder", () => {
    const { root, dataDir, current, oldest } = temporary();
    expect(copyLegacyDataDir(dataDir, [current, oldest])).toBeNull();
    expect(existsSync(dataDir)).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  it("never touches a legacy folder when OMB_DATA_DIR is explicit", () => {
    const { root, dataDir, current } = temporary();
    mkdirSync(current);
    writeFileSync(join(current, "keep.json"), "old");
    const explicit = { OMB_DATA_DIR: dataDir };
    expect(migrateDefaultDataDir(explicit, dataDir, [current])).toBeNull();
    expect(readFileSync(join(current, "keep.json"), "utf8")).toBe("old");
    expect(existsSync(dataDir)).toBe(false);
    // An empty OMB_DATA_DIR is unset, so the default folder copies the legacy one and keeps it.
    expect(migrateDefaultDataDir({ OMB_DATA_DIR: "" }, dataDir, [current])).toBe(current);
    expect(readFileSync(join(current, "keep.json"), "utf8")).toBe("old");
    expect(readFileSync(join(dataDir, "keep.json"), "utf8")).toBe("old");
    rmSync(root, { recursive: true, force: true });
  });

  it("throws instead of leaving an empty data folder when the copy fails", () => {
    const { root, dataDir, current } = temporary();
    mkdirSync(current);
    writeFileSync(join(current, "keep.json"), "old");
    const failing = {
      copy: (_from: string, to: string) => {
        mkdirSync(to);
        writeFileSync(join(to, "partial"), "x");
        throw new Error("ENOSPC");
      },
    };
    expect(() => copyLegacyDataDir(dataDir, [current], failing)).toThrow(/refusing to start with an empty data folder/);
    expect(existsSync(dataDir)).toBe(false);
    expect(readdirSync(root).filter((name) => name.includes(".migrating-"))).toEqual([]);
    expect(readFileSync(join(current, "keep.json"), "utf8")).toBe("old");
    rmSync(root, { recursive: true, force: true });
  });

  it("cleans the staged copy when the completed copy cannot be placed", () => {
    const { root, dataDir, current } = temporary();
    mkdirSync(current);
    writeFileSync(join(current, "keep.json"), "old");
    const failing = { rename: () => { throw new Error("EACCES"); } };
    expect(() => copyLegacyDataDir(dataDir, [current], failing)).toThrow(/refusing to start with an empty data folder/);
    expect(existsSync(dataDir)).toBe(false);
    expect(readdirSync(root).filter((name) => name.includes(".migrating-"))).toEqual([]);
    expect(readFileSync(join(current, "keep.json"), "utf8")).toBe("old");
    rmSync(root, { recursive: true, force: true });
  });
});
