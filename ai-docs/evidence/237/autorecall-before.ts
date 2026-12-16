// Pre-H5 old file-engine buildRecall baseline on the same isolated real-data copy and query as H9-P1.
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workbench = resolve(process.argv[2] ?? "");
const outPath = resolve(process.argv[3] ?? "autorecall-before.json");
const botId = process.argv[4] ?? "";
const query = process.argv[5] ?? "plan-s 的目标用户和验收标准是什么？";
const calls = Number(process.argv[6] ?? "200");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const { buildRecall } = await import(pathToFileURL(join(workbench, "server/recall.ts")).href);
const input = { botId, message: query, threadIds: [], label: () => "this conversation", author: () => "user" };
let sampleText = "";
for (let i = 0; i < 5; i += 1) { const r = buildRecall(input); if (r?.text) sampleText = r.text; }
const durations: number[] = [];
let nonEmpty = 0;
for (let i = 0; i < calls; i += 1) {
  const started = performance.now();
  const r = buildRecall(input);
  durations.push(performance.now() - started);
  if (r?.text) nonEmpty += 1;
}
durations.sort((a, b) => a - b);
const pct = (p: number) => durations[Math.min(durations.length - 1, Math.ceil(p * durations.length) - 1)]!;
const round = (n: number) => Math.round(n * 1000) / 1000;
const result = {
  baseline: "memory-v0-file-engine@2b6ce984 old file engine buildRecall (same code as pre-H5 85fc47b1)",
  calls, nonEmpty, querySha256: sha256(query), botIdSha256: sha256(botId),
  firstResponseSha256: sampleText ? sha256(sampleText) : null,
  p50Ms: round(pct(0.5)), p95Ms: round(pct(0.95)), p99Ms: round(pct(0.99)),
  maxMs: round(durations[durations.length - 1]!), meanMs: round(durations.reduce((a, b) => a + b, 0) / durations.length),
  fixture: "same isolated real-data copy as H9-P1 (read-only), old file engine",
};
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
