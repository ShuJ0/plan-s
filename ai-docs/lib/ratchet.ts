import fs from "node:fs";
import path from "node:path";

/**
 * A ratchet: a check may only get quieter. The baseline records today's count
 * per check; a change that adds a violation fails, and lowering the baseline is
 * the only way to move it. Same rule ADR-0005 lays down for the deepening work.
 */

export type Baseline = Record<string, number>;

export function loadBaseline(root: string, file = "ai-docs/baseline.json"): Baseline {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return {};
  return JSON.parse(fs.readFileSync(full, "utf8")) as Baseline;
}

export function writeBaseline(root: string, baseline: Baseline, file = "ai-docs/baseline.json"): void {
  const sorted: Baseline = {};
  for (const key of Object.keys(baseline).sort()) sorted[key] = baseline[key];
  fs.writeFileSync(path.join(root, file), JSON.stringify(sorted, null, 2) + "\n");
}

export function applyRatchet(current: Baseline, previous: Baseline): { raised: string[]; next: Baseline } {
  const raised: string[] = [];
  const next: Baseline = { ...previous };
  for (const [id, count] of Object.entries(current)) {
    const before = previous[id];
    if (before === undefined || count < before) next[id] = count;
    else if (count > before) raised.push(`${id}: ${before} -> ${count}`);
  }
  return { raised, next };
}
