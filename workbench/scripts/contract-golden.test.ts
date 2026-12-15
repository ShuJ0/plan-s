import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { recordBridgeGolden } from "./contracts/bridge.ts";
import { bootAndCollect, buildHttpContractFromDump, checkHttpCases, recordHttpGolden, type HttpCase } from "./contracts/http.ts";
import { jsonBytes, readJson, sha256 } from "./contracts/shared.ts";
import { buildWireContract, recordWireGolden } from "./contracts/wire.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GOLDEN = join(ROOT, "contracts/golden");
const FIXTURE = join(ROOT, "contracts/http-fixture");
const CASES = join(ROOT, "contracts/http-cases.json");

describe("behavior contract and golden corpus", () => {
  it("replays the 158 bridge paths byte-identically", async () => {
    const contract = readJson<{ paths: string[] }>(join(ROOT, "electron/bridge-contract.json"));
    expect(contract.paths).toHaveLength(158);
    expect(new Set(contract.paths).size).toBe(158);
    const fresh = jsonBytes(await recordBridgeGolden(ROOT));
    expect(fresh).toBe(readFileSync(join(GOLDEN, "bridge.json"), "utf8"));
  });

  it("replays the wire contract snapshot and runtime cases byte-identically", async () => {
    expect(jsonBytes(buildWireContract(ROOT))).toBe(readFileSync(join(ROOT, "shared/wire-contract.json"), "utf8"));
    expect(jsonBytes(await recordWireGolden(ROOT))).toBe(readFileSync(join(GOLDEN, "wire.json"), "utf8"));
  });

  it("replays the HTTP route inventory, top 50 cases and coverage", async () => {
    const cases = readJson<HttpCase[]>(CASES);
    expect(cases).toHaveLength(50);
    const { routes, results } = await bootAndCollect(ROOT, FIXTURE, cases);
    const manifest = buildHttpContractFromDump(ROOT, routes);
    expect(jsonBytes(manifest)).toBe(readFileSync(join(ROOT, "server/routes/http-contract.json"), "utf8"));
    checkHttpCases(manifest, cases);
    const golden = recordHttpGolden(results);
    expect(jsonBytes(golden)).toBe(readFileSync(join(GOLDEN, "http.json"), "utf8"));
    const coverage = readJson<{ contractCoverage: { covered: number; total: number; ratio: number; pass: boolean } }>(join(GOLDEN, "coverage.json"));
    expect(coverage.contractCoverage).toEqual({ covered: 208, total: 208, ratio: 1, required: 0.9, pass: true });
  }, 60_000);

  it("keeps the difference whitelist empty", () => {
    const whitelist = readJson<{ entries: unknown[]; policy: string }>(join(ROOT, "contracts/whitelist.json"));
    expect(whitelist.entries).toEqual([]);
    expect(whitelist.policy).toContain("sign-off");
  });

  it("checks the frozen wire source hash", () => {
    const contract = readJson<{ sha256: string; exports: unknown[] }>(join(ROOT, "shared/wire-contract.json"));
    expect(contract.sha256).toBe(sha256(readFileSync(join(ROOT, "shared/wire.ts"))));
    expect(contract.exports).toHaveLength(109);
  });
});
