import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordBridgeGolden } from "./contracts/bridge.ts";
import { bootAndCollect, buildHttpContractFromDump, checkHttpCases, recordHttpGolden, type HttpCase } from "./contracts/http.ts";
import { jsonBytes, readJson, readTextLf, sha256 } from "./contracts/shared.ts";
import { buildWireContract, recordWireGolden } from "./contracts/wire.ts";

const SCRIPT_WORKBENCH = fileURLToPath(new URL("..", import.meta.url));

type Options = {
  root: string;
  out: string;
  fixture: string;
  cases: string;
  oldDir?: string;
  newDir?: string;
  report?: string;
};

function parseArgs(argv: string[]): { command: string; options: Options } {
  const [command = "help", ...rest] = argv;
  const options: Options = {
    root: SCRIPT_WORKBENCH,
    out: join(SCRIPT_WORKBENCH, "contracts/golden"),
    fixture: join(SCRIPT_WORKBENCH, "contracts/http-fixture"),
    cases: join(SCRIPT_WORKBENCH, "contracts/http-cases.json"),
  };
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]!;
    const next = rest[++index];
    if (arg === "--root") options.root = resolve(next!);
    else if (arg === "--out") options.out = resolve(next!);
    else if (arg === "--fixture") options.fixture = resolve(next!);
    else if (arg === "--cases") options.cases = resolve(next!);
    else if (arg === "--old") options.oldDir = resolve(next!);
    else if (arg === "--new") options.newDir = resolve(next!);
    else if (arg === "--report") options.report = resolve(next!);
    else throw new Error(`unknown option: ${arg}`);
  }
  return { command, options };
}

function writeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function goldenPaths(outDir: string) {
  return {
    bridge: join(outDir, "bridge.json"),
    http: join(outDir, "http.json"),
    wire: join(outDir, "wire.json"),
  };
}

async function recordAll(options: Options): Promise<Record<string, unknown>> {
  const contractsDir = join(options.root, "contracts");
  const manifestDir = join(options.root, "server/routes");
  const wireDir = join(options.root, "shared");
  const cases = readJson<HttpCase[]>(options.cases);
  const wireContract = buildWireContract(options.root);
  const bridgeGolden = await recordBridgeGolden(options.root);
  const wireGolden = await recordWireGolden(options.root);
  const collection = await bootAndCollect(options.root, options.fixture, cases);
  const httpContract = buildHttpContractFromDump(options.root, collection.routes);
  checkHttpCases(httpContract, cases);
  const httpGolden = recordHttpGolden(collection.results);
  const paths = goldenPaths(options.out);
  writeFile(paths.bridge, jsonBytes(bridgeGolden));
  writeFile(paths.http, jsonBytes(httpGolden));
  writeFile(paths.wire, jsonBytes(wireGolden));
  writeFile(join(manifestDir, "http-contract.json"), jsonBytes(httpContract));
  writeFile(join(wireDir, "wire-contract.json"), jsonBytes(wireContract));
  const coverage = computeCoverage(options.root, options.out);
  writeFile(join(options.out, "coverage.json"), jsonBytes(coverage));
  if (!existsSync(contractsDir)) mkdirSync(contractsDir, { recursive: true });
  return coverage;
}

function computeCoverage(root: string, outDir: string): Record<string, unknown> {
  const bridgeContract = readJson<{ paths: string[] }>(join(root, "electron/bridge-contract.json"));
  const bridgeGolden = readJson<{ entries: Array<{ path: string }> }>(join(outDir, "bridge.json"));
  const coveredBridge = new Set(bridgeGolden.entries.map((entry) => entry.path));
  const bridgeCovered = bridgeContract.paths.filter((path) => coveredBridge.has(path)).length;
  const httpContract = readJson<{ top50: Array<{ method: string; endpoint: string }> }>(join(root, "server/routes/http-contract.json"));
  const httpGolden = readJson<{ cases: Array<{ method: string; endpoint: string }> }>(join(outDir, "http.json"));
  const coveredHttp = new Set(httpGolden.cases.map((item) => `${item.method} ${item.endpoint}`));
  const httpCovered = httpContract.top50.filter((item) => coveredHttp.has(`${item.method} ${item.endpoint}`)).length;
  const wireContract = readJson<{ exports: Array<{ name: string; kind: string }>; lineCount: number }>(join(root, "shared/wire-contract.json"));
  const wireGolden = readJson<{ caseCount: number; cases: unknown[] }>(join(outDir, "wire.json"));
  const total = bridgeContract.paths.length + httpContract.top50.length;
  const covered = bridgeCovered + httpCovered;
  return {
    bridge: { contractEntries: bridgeContract.paths.length, goldenEntries: bridgeGolden.entries.length, covered: bridgeCovered, ratio: bridgeCovered / bridgeContract.paths.length },
    http: { top50Entries: httpContract.top50.length, goldenCases: httpGolden.cases.length, covered: httpCovered, ratio: httpCovered / httpContract.top50.length },
    contractCoverage: { covered, total, ratio: covered / total, required: 0.9, pass: covered / total >= 0.9 },
    wire: { sourceSha256: sha256(readTextLf(join(root, "shared/wire.ts"))), frozenExports: wireContract.exports.length, runtimeCases: wireGolden.cases.length, goldenCaseCount: wireGolden.caseCount },
  };
}

async function runVerify(options: Options): Promise<Record<string, unknown>> {
  const temp = mkdtempSync(join(tmpdir(), "omb-contract-verify-"));
  try {
    const cases = readJson<HttpCase[]>(options.cases);
    const bridgeGolden = await recordBridgeGolden(options.root);
    const wireGolden = await recordWireGolden(options.root);
    const { routes, results } = await bootAndCollect(options.root, options.fixture, cases);
    const httpContract = buildHttpContractFromDump(options.root, routes);
    checkHttpCases(httpContract, cases);
    const httpGolden = recordHttpGolden(results);
    const wireContract = buildWireContract(options.root);
    const files: Array<[string, string]> = [
      [join(temp, "bridge.json"), jsonBytes(bridgeGolden)],
      [join(temp, "http.json"), jsonBytes(httpGolden)],
      [join(temp, "wire.json"), jsonBytes(wireGolden)],
      [join(temp, "http-contract.json"), jsonBytes(httpContract)],
      [join(temp, "wire-contract.json"), jsonBytes(wireContract)],
    ];
    const failures: string[] = [];
    const committed: Array<[string, string]> = [
      ["bridge.json", join(options.out, "bridge.json")],
      ["http.json", join(options.out, "http.json")],
      ["wire.json", join(options.out, "wire.json")],
      ["http-contract.json", join(options.root, "server/routes/http-contract.json")],
      ["wire-contract.json", join(options.root, "shared/wire-contract.json")],
    ];
    files.forEach(([, text], index) => {
      const [, target] = committed[index]!;
      if (!existsSync(target)) { failures.push(`missing ${target}`); return; }
      if (sha256(text) !== sha256(readTextLf(target))) failures.push(`differs from committed bytes: ${target}`);
    });
    if (failures.length) throw new Error(failures.join("\n"));
    const coverage = computeCoverage(options.root, options.out);
    if ((coverage.contractCoverage as { pass?: boolean }).pass !== true) throw new Error("contract coverage is below 90%");
    return coverage;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function diffDirectories(oldDir: string, newDir: string): { files: Array<Record<string, unknown>>; identical: boolean } {
  const names = ["bridge.json", "http.json", "wire.json", "http-contract.json", "wire-contract.json"];
  const files = names.map((name) => {
    const oldPath = join(oldDir, name);
    const newPath = join(newDir, name);
    if (!existsSync(oldPath) || !existsSync(newPath)) return { name, present: false };
    const oldBytes = readTextLf(oldPath);
    const newBytes = readTextLf(newPath);
    return {
      name,
      present: true,
      oldBytes: Buffer.byteLength(oldBytes),
      newBytes: Buffer.byteLength(newBytes),
      oldSha256: sha256(oldBytes),
      newSha256: sha256(newBytes),
      identical: oldBytes === newBytes,
    };
  });
  return { files, identical: files.every((file) => file.present && file.identical === true) };
}

async function main(): Promise<void> {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === "help" || command === "--help" || command === "-h") {
    console.log(`Usage:
  node --experimental-strip-types scripts/contract-golden.ts record [--root DIR] [--out DIR]
  node --experimental-strip-types scripts/contract-golden.ts verify [--root DIR] [--out DIR]
  node --experimental-strip-types scripts/contract-golden.ts diff --old DIR --new DIR [--report FILE]`);
    return;
  }
  if (command === "record") {
    const coverage = await recordAll(options);
    console.log(JSON.stringify({ recorded: true, out: options.out, coverage }, null, 2));
    return;
  }
  if (command === "verify") {
    const coverage = await runVerify(options);
    console.log(JSON.stringify({ verified: true, root: options.root, out: options.out, coverage }, null, 2));
    return;
  }
  if (command === "diff") {
    if (!options.oldDir || !options.newDir) throw new Error("diff needs --old and --new");
    const result = diffDirectories(options.oldDir, options.newDir);
    const text = jsonBytes(result);
    if (options.report) writeFile(options.report, text);
    process.stdout.write(text);
    if (!result.identical) process.exitCode = 1;
    return;
  }
  throw new Error(`unknown command: ${command}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
