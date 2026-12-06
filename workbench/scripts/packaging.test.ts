// #24: the pruned repository must still package. `package:prepare` chains the
// build steps and electron-builder copies what they stage, so neither
// package.json nor electron-builder.yml may name a tree the prune deleted, and
// every chained pnpm step must resolve to a script that exists.
//
// This is the packaging configuration's public seam: package.json's scripts,
// electron-builder.yml, the tsconfigs the chain typechecks, and the checked-in
// `build/` resources electron-builder reads. A behavioural package test would
// need the network plus a full build, so the end-to-end evidence (electron-builder
// output, artifact contents) lives in this ticket's report and README instead.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

const readText = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const rootFile = (file: string) => fileURLToPath(new URL(`../${file}`, import.meta.url));

const packageJson = JSON.parse(readText("package.json")) as { scripts: Record<string, string> };
const builder = parse(readText("electron-builder.yml")) as {
  afterPack?: string;
  directories?: { buildResources?: string };
  files?: string[];
  extraResources?: { from?: string; to?: string }[];
  mac?: {
    icon?: string;
    entitlements?: string;
    entitlementsInherit?: string;
    extraResources?: { from?: string; to?: string }[];
  };
  dmg?: Record<string, unknown>;
  win?: { icon?: string; extraResources?: { from?: string; to?: string }[] };
  linux?: { icon?: string; extraResources?: { from?: string; to?: string }[] };
};

/** pnpm's own verbs, which are not package.json scripts. */
const PNPM_VERBS = new Set(["exec", "install", "add", "remove", "run", "dlx", "why", "list", "outdated", "update"]);

/** Every `pnpm <name>` a script chains with `&&`/`||` (a filter target is not a script). */
function chainedScripts(command: string): string[] {
  return [...command.matchAll(/(?:^|&&|\|\|)\s*pnpm\s+([a-z][\w:.-]*)/g)]
    .map((match) => match[1]!)
    .filter((name) => !PNPM_VERBS.has(name));
}

function extraResources(): { from?: string; to?: string }[] {
  return [
    ...(builder.extraResources ?? []),
    ...(builder.mac?.extraResources ?? []),
    ...(builder.win?.extraResources ?? []),
    ...(builder.linux?.extraResources ?? []),
  ];
}

describe("packaging configuration", () => {
  it("chains only pnpm steps that resolve to a package.json script", () => {
    const missing = Object.entries(packageJson.scripts).flatMap(([name, command]) =>
      chainedScripts(command)
        .filter((chained) => !(chained in packageJson.scripts))
        .map((chained) => `${name} -> pnpm ${chained}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps package:prepare on the build steps the retained features still need", () => {
    expect(packageJson.scripts["package:prepare"]?.split(" && ")).toEqual([
      "pnpm build",
      "pnpm build:server",
      "pnpm build:updater",
      "pnpm build:android-tools",
      "pnpm build:cloudflared",
      "pnpm build:browser",
      "pnpm build:duckdb",
    ]);
  });

  it("drops the companion entry points whose source tree the prune deleted", () => {
    expect(packageJson.scripts).not.toHaveProperty("companion");
    expect(packageJson.scripts).not.toHaveProperty("build:companion");
    expect(existsSync(rootFile("companion"))).toBe(false);
    expect(existsSync(rootFile("tsconfig.companion.build.json"))).toBe(false);
    for (const [name, command] of Object.entries(packageJson.scripts)) {
      expect(command, name).not.toMatch(/companion|dist-companion/);
    }
  });

  it("copies only resource trees the pruned build still produces", () => {
    const deleted = /^(?:companion|dist-companion|connector|relay|cloudflare|enterprise|apps|announcements|packages\/phone-protocol|server\/phone)/;
    const resources = extraResources();
    expect(resources.length).toBeGreaterThan(0);
    expect(resources.filter((entry) => entry.from && deleted.test(entry.from))).toEqual([]);
    expect(resources.filter((entry) => entry.to === "companion")).toEqual([]);
  });

  it("checks in the build resources electron-builder reads", () => {
    expect(builder.directories?.buildResources).toBe("build");
    expect(builder.mac?.icon).toBe("build/icon.icns");
    expect(existsSync(rootFile("build/icon.icns"))).toBe(true);
    expect(existsSync(rootFile(builder.mac!.entitlements!))).toBe(true);
    expect(existsSync(rootFile(builder.mac!.entitlementsInherit!))).toBe(true);
    // `dmg.window` is ignored whenever a background is set; electron-builder
    // takes build/background.png from buildResources.
    expect(existsSync(rootFile("build/background.png"))).toBe(true);
    expect(existsSync(rootFile(builder.win!.icon!))).toBe(true);
    expect(existsSync(rootFile(builder.linux!.icon!))).toBe(true);
    expect(existsSync(rootFile(builder.afterPack!))).toBe(true);
  });

  it("offers an unsigned arm64 dir lane for machines without a signing identity", () => {
    const command = packageJson.scripts["package:mac:dir"];
    expect(command).toBeDefined();
    expect(command).toContain("pnpm package:prepare");
    expect(command).toContain("pnpm build:speech");
    expect(command).toContain("pnpm build:cua");
    expect(command).toContain("electron-builder --mac dir --arm64 --publish never");
  });

  it("typechecks only trees that exist", () => {
    for (const file of ["tsconfig.json", "tsconfig.server.json", "tsconfig.server.build.json"]) {
      // tsconfig files are JSONC; these only carry whole-line // comments.
      const tsconfig = JSON.parse(readText(file).replace(/^\s*\/\/.*$/gm, "")) as { include?: string[] };
      for (const include of tsconfig.include ?? []) {
        expect(existsSync(rootFile(include)), `${file} includes ${include}`).toBe(true);
      }
    }
  });
});
