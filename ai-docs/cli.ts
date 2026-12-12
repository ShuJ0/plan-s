#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { CHECKS } from "./checks/index.ts";
import { buildInventory } from "./inventory.ts";
import { runProbes } from "./probes.ts";
import { buildReport } from "./report/build.ts";
import { applyRatchet, loadBaseline, writeBaseline } from "./lib/ratchet.ts";
import type { Baseline } from "./lib/ratchet.ts";

const flags: Record<string, string> = {};
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith("--")) continue;
  const [key, ...value] = arg.slice(2).split("=");
  flags[key] = value.join("=");
}
const start = process.cwd();
function findRoot(from: string): string {
  let dir = from;
  for (;;) {
    if (fs.existsSync(path.join(dir, "ai-docs")) && fs.existsSync(path.join(dir, "workbench"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return from;
    dir = up;
  }
}
const root = flags.root ? path.resolve(start, flags.root) : findRoot(start);
const only = flags.only ? flags.only.split(",") : null;
const activeChecks = () => (only ? CHECKS.filter((check) => only.some((prefix) => check.id.startsWith(prefix))) : CHECKS);
const outFile = flags.out ? path.resolve(start, flags.out) : path.join(root, "ai-docs/evidence/checks.json");
const [command, ...rest] = process.argv.slice(2);
const evidence = path.join(root, "ai-docs/evidence");

function ensureEvidence(): void {
  fs.mkdirSync(evidence, { recursive: true });
}

function runChecks() {
  return CHECKS.map((check) => {
    const started = performance.now();
    const outcome = check.run({ root });
    return { ...outcome, ms: Math.round((performance.now() - started) * 100) / 100 };
  });
}

function loadOrSeedBaseline(current: Baseline): Baseline {
  const baseline = loadBaseline(root);
  if (Object.keys(baseline).length === 0) {
    for (const [id, count] of Object.entries(current)) baseline[id] = count;
    writeBaseline(root, baseline);
  }
  return baseline;
}

function commandCheck(): number {
  const baseline = loadBaseline(root);
  const results = activeChecks().map((check) => {
    const started = performance.now();
    const outcome = check.run({ root });
    const previous = baseline[check.id];
    const findings = outcome.findings;
    return {
      ...outcome,
      baseline: previous ?? null,
      ok: previous === undefined ? findings.length === 0 : findings.length <= previous,
      ms: Math.round((performance.now() - started) * 100) / 100,
    };
  });
  ensureEvidence();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2) + "\n");

  const failing = results.filter((entry) => !entry.ok);
  for (const entry of results) {
    const mark = entry.ok ? "ok  " : "FAIL";
    const ratchet = entry.baseline === null ? "no baseline" : `${entry.current}/${entry.baseline}`;
    console.log(`${mark}  ${entry.id.padEnd(22)} current=${String(entry.current).padEnd(5)} baseline=${ratchet.padEnd(12)} ${entry.ms}ms  ${entry.notes.join("; ")}`);
    for (const item of entry.findings.slice(0, 4)) console.log(`        ${item.file}:${item.line}  [${item.rule}] ${item.message}`);
    if (entry.findings.length > 4) console.log(`        ... ${entry.findings.length - 4} more`);
  }
  console.log(`\n${results.length} checks, ${failing.length} failing, ${results.reduce((sum, entry) => sum + entry.ms, 0).toFixed(1)}ms`);
  return failing.length === 0 ? 0 : 1;
}

function commandBaseline(): number {
  const current: Baseline = {};
  for (const check of CHECKS) current[check.id] = check.run({ root }).findings.length;
  const previous = loadBaseline(root);
  const { raised, next } = applyRatchet(current, previous);
  if (raised.length > 0) {
    console.error(`Refusing to raise a ratchet: ${raised.join(", ")}. Fix the violation instead.`);
    return 1;
  }
  writeBaseline(root, next);
  console.log(`baseline written: ${JSON.stringify(next, null, 2)}`);
  return 0;
}

function commandInventory(): number {
  const inventory = buildInventory(root);
  fs.writeFileSync(path.join(root, "ai-docs/inventory.json"), JSON.stringify(inventory, null, 2) + "\n");
  console.log(`${inventory.totals.files} docs, ${inventory.totals.tokens} estimated tokens (${inventory.totals.alwaysOnTokens} always-on)`);
  for (const doc of inventory.docs) console.log(`  ${String(doc.tokens).padStart(6)}  ${doc.tier.padEnd(14)} ${doc.path}`);
  return 0;
}

function commandProbes(): number {
  const probes = runProbes(root);
  ensureEvidence();
  fs.writeFileSync(path.join(evidence, "probes.json"), JSON.stringify(probes, null, 2) + "\n");
  let caught = 0;
  for (const probe of probes) {
    const mark = probe.caught && probe.cleanBefore ? "ok  " : "MISS";
    if (probe.caught && probe.cleanBefore) caught++;
    console.log(`${mark}  ${probe.probe.padEnd(26)} check=${probe.check.padEnd(20)} before=${probe.before} after=${probe.after} expected=${probe.expectedRule} ${probe.ms}ms`);
  }
  console.log(`\n${caught}/${probes.length} probes caught their mutation; ${probes.length} checks exercised`);
  return caught === probes.length ? 0 : 1;
}

switch (command) {
  case "check": process.exitCode = commandCheck(); break;
  case "baseline": process.exitCode = commandBaseline(); break;
  case "inventory": process.exitCode = commandInventory(); break;
  case "probe": process.exitCode = commandProbes(); break;
  case "report": {
    const { out } = buildReport(root);
    console.log(out);
    process.exitCode = 0;
    break;
  }
  default:
    console.error("usage: cli.ts check|baseline|inventory|probe");
    process.exitCode = 2;
}