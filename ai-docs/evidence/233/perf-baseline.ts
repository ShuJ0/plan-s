// Same-fixture auto-recall latency measurement against the pre-H5 baseline (main@85fc47b1 / old file engine).
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const workbench = resolve(process.argv[2] ?? "");
const outPath = resolve(process.argv[3] ?? "perf-before-autorecall.json");
const calls = Number(process.argv[4] ?? "200");
const { buildRecall } = await import(pathToFileURL(join(workbench, "server/recall.ts")).href);
const input = {
  botId: "scout",
  message: "乌龙茶 偏好 本地记忆 会议 安排",
  threadIds: ["t-1"],
  label: () => "this conversation",
  author: () => "user",
};
for (let i = 0; i < 5; i += 1) buildRecall(input);
const durations: number[] = [];
for (let i = 0; i < calls; i += 1) {
  const started = performance.now();
  buildRecall(input);
  durations.push(performance.now() - started);
}
durations.sort((a, b) => a - b);
const pct = (p: number) => durations[Math.min(durations.length - 1, Math.ceil(p * durations.length) - 1)]!;
const round = (n: number) => Math.round(n * 1000) / 1000;
const result = {
  baseline: "main@85fc47b1 old file engine buildRecall (before H5)",
  calls,
  fixture: "synthetic H3 fixture copy",
  p50Ms: round(pct(0.5)),
  p95Ms: round(pct(0.95)),
  p99Ms: round(pct(0.99)),
  maxMs: round(durations[durations.length - 1]!),
  meanMs: round(durations.reduce((a, b) => a + b, 0) / durations.length),
};
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
