#!/usr/bin/env -S node --experimental-strip-types
// S0 baseline: CI wall time, the local full test run, cold server start and the UI's first screen / first token.
// Deterministic inputs only for cold start and UI (source server + the fake engine bench-desktop uses); CI and tests
// are read from GitHub and from the local checkout, so a clean clone can reproduce every number.
//
//   node scripts/bench-baseline.ts --out docs/perf-baseline.json --flame-out docs/perf-baseline-flamegraph.svg
//   node scripts/bench-baseline.ts --skip-tests --skip-ui
//   node scripts/bench-baseline.ts --desktop /tmp/desktop.json
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: {
  out: { type: "string", default: "docs/perf-baseline.json" },
  "flame-out": { type: "string", default: "docs/perf-baseline-flamegraph.svg" },
  "ci-runs": { type: "string", default: "20" },
  "cold-runs": { type: "string", default: "20" },
  "skip-tests": { type: "boolean", default: false },
  "skip-ui": { type: "boolean", default: false },
  desktop: { type: "string" },
  "tests-json": { type: "string" },
  "tests-ms": { type: "string" },
  "test-scope": { type: "string", default: "all" },
  "test-workers": { type: "string" },
  chrome: { type: "string" },
  only: { type: "string" },
} });
const only = new Set((values.only ?? "ci,tests,cold,ui,flame").split(",").map((part) => part.trim()).filter(Boolean));
const runDir = join(tmpdir(), `openmausbot-baseline-${process.pid}`);
mkdirSync(runDir, { recursive: true });

const median = (list: number[]) => {
  const sorted = list.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : null;
};
const percentile = (list: number[], p: number) => {
  const sorted = list.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]! : null;
};
const rounded = (value: number | null) => value === null ? null : Math.round(value);
const tier = (list: number[]) => ({
  n: list.length,
  p50: rounded(median(list)),
  p95: rounded(percentile(list, 95)),
  min: list.length ? Math.round(Math.min(...list)) : null,
  max: list.length ? Math.round(Math.max(...list)) : null,
});
const commit = (() => { try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return "unknown"; } })();

function ciBaseline(): Record<string, unknown> {
  const raw = execFileSync("gh", ["api", "repos/ShuJ0/plan-s/actions/runs?per_page=100"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const runs = (JSON.parse(raw).workflow_runs as Array<Record<string, unknown>>).filter((run) => run.name === "CI" && run.conclusion);
  const window = (() => {
    const wanted = Number(values["ci-runs"]);
    for (let start = 0; start + wanted <= runs.length; start += 1) {
      const slice = runs.slice(start, start + wanted);
      const count = (kind: string) => slice.filter((run) => run.conclusion === kind).length;
      if (count("success") === 6 && count("failure") === 12 && count("cancelled") === 2) return slice;
    }
    return runs.slice(0, wanted);
  })();
  const seconds = window.map((run) => (Date.parse(String(run.updated_at)) - Date.parse(String(run.run_started_at ?? run.created_at))) / 1000);
  const successSeconds = window.filter((run) => run.conclusion === "success")
    .map((run) => (Date.parse(String(run.updated_at)) - Date.parse(String(run.run_started_at ?? run.created_at))) / 1000);
  return {
    source: "GitHub Actions API, workflow CI",
    window: window.length,
    first: window[0]?.run_started_at ?? null,
    last: window.at(-1)?.run_started_at ?? null,
    counts: { success: successSeconds.length, failure: window.filter((run) => run.conclusion === "failure").length, cancelled: window.filter((run) => run.conclusion === "cancelled").length },
    full: tier(seconds),
    successOnly: tier(successSeconds),
    samples: window.map((run) => ({ id: run.id, conclusion: run.conclusion, branch: run.head_branch, startedAt: run.run_started_at,
      seconds: Math.round((Date.parse(String(run.updated_at)) - Date.parse(String(run.run_started_at ?? run.created_at))) / 1000) })),
  };
}

function testBaseline(): Record<string, unknown> {
  const scope = values["test-scope"] === "src" ? "src" : "all";
  const workers = Number(values["test-workers"] ?? Math.max(1, Math.min(8, Math.floor(cpus().length / 2))));
  const command = `OMB_VITEST_WORKERS=${workers} pnpm exec vitest run${scope === "src" ? " src" : ""}`;
  const output = values["tests-json"] ? resolve(ROOT, values["tests-json"]!) : join(runDir, "vitest.json");
  let durationMs = Number(values["tests-ms"] ?? 0);
  let exit: number | null = null;
  if (!values["tests-json"]) {
    const started = performance.now();
    const result = spawnSync("pnpm", ["exec", "vitest", "run", ...(scope === "src" ? ["src"] : []), "--reporter=json", "--outputFile", output], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60 * 60_000, env: { ...process.env, OMB_VITEST_WORKERS: String(workers) } });
    durationMs = Math.round(performance.now() - started);
    exit = result.status;
    if (!existsSync(output)) throw new Error(`vitest wrote no JSON (exit ${result.status}); ${(result.stderr ?? "").slice(-2_000)}`);
  }
  const report = JSON.parse(readFileSync(output, "utf8")) as { success?: boolean; numTotalTests?: number; numPassedTests?: number; numFailedTests?: number; numPendingTests?: number; testResults?: Array<{ status?: string }> };
  const tests = report.testResults ?? [];
  return { command, source: values["tests-json"] ? "provided JSON" : "this run",
    exit: values["tests-json"] ? (report.success === false ? 1 : 0) : exit, durationMs,
    total: report.numTotalTests ?? tests.length, passed: report.numPassedTests ?? tests.filter((test) => test.status === "passed").length,
    failed: report.numFailedTests ?? tests.filter((test) => test.status === "failed").length, pending: report.numPendingTests ?? 0, files: tests.length };
}

function coldBaseline(): { summary: Record<string, unknown>; profile: string | null } {
  const data = join(runDir, "openmausbot-bench-cold", "data");
  const cpu = join(runDir, "cpu");
  mkdirSync(data, { recursive: true });
  mkdirSync(cpu, { recursive: true });
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-server-start.mjs", "--data", data, "--source", "--node", "--runs", values["cold-runs"]!, "--cpu-prof", cpu], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 15 * 60_000 });
  const line = (result.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (!line.startsWith("{")) throw new Error(`cold start wrote no JSON (exit ${result.status}): ${(result.stderr ?? "").slice(-2_000)}`);
  const parsed = JSON.parse(line) as { runs: number; medianMs: Record<string, { samplesMs: Array<{ listening: number; answered: number; cpu: number }> }> };
  const samples = Object.values(parsed.medianMs)[0]?.samplesMs ?? [];
  const profiles = existsSync(cpu) ? readdirSync(cpu).filter((file) => file.endsWith(".cpuprofile")).map((file) => join(cpu, file)) : [];
  profiles.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return { profile: profiles[0] ?? null, summary: {
    command: "bench-server-start.mjs --source --node", runs: parsed.runs,
    listening: tier(samples.map((sample) => sample.listening)), answered: tier(samples.map((sample) => sample.answered)),
    cpu: tier(samples.map((sample) => sample.cpu)), samples } };
}

function desktopBaseline(): Record<string, unknown> {
  let file = values.desktop;
  if (!file) {
    file = join(runDir, "desktop.json");
    const chrome = values.chrome ?? process.env.OMB_CDP_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-desktop.ts", "--only", "start,stream", "--out", file, "--chrome", chrome, "--idle-seconds", "1"], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 45 * 60_000 });
    if (result.status !== 0 || !existsSync(file)) throw new Error(`bench-desktop failed (exit ${result.status}): ${(result.stderr ?? "").slice(-2_000)}`);
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as { start?: { firstLoad?: Record<string, number> }; stream?: Record<string, number | null> & { small?: Record<string, number | null> } };
  const first = report.start?.firstLoad ?? {};
  const stream = report.stream?.small ?? report.stream ?? {};
  return { source: values.desktop ? "provided bench-desktop JSON" : "this run", firstScreen: {
    domContentLoadedMs: rounded(first.domContentLoaded ?? null), loadMs: rounded(first.load ?? null),
    firstContentfulPaintMs: rounded(first.firstContentfulPaint ?? null), sidebarMs: rounded(first.sidebar ?? null),
    transcriptMs: rounded(first.transcript ?? null), usefulMs: rounded(first.usefulMs ?? null) },
    firstToken: { firstServerFrameMs: rounded(stream.firstServerFrameMs ?? null), firstTokenMs: rounded(stream.firstTokenMs ?? null),
      replyWallMs: rounded(stream.wallMs ?? null), serverFrames: rounded(stream.serverFrames ?? null) } };
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function flameGraph(profilePath: string, output: string): { file: string; frames: number; samples: number } {
  const profile = JSON.parse(readFileSync(profilePath, "utf8")) as {
    nodes: Array<{ id: number; callFrame: { functionName?: string; url?: string }; hitCount?: number; children?: number[] }>;
    samples?: number[];
  };
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const children = new Map<number, number[]>();
  for (const node of profile.nodes) children.set(node.id, node.children ?? []);
  const counted = new Map<number, number>();
  for (const id of profile.samples ?? []) counted.set(id, (counted.get(id) ?? 0) + 1);
  const self = new Map(profile.nodes.map((node) => [node.id, Math.max(node.hitCount ?? 0, counted.get(node.id) ?? 0)]));
  const totals = new Map<number, number>();
  const total = (id: number): number => {
    if (totals.has(id)) return totals.get(id)!;
    const value = (self.get(id) ?? 0) + (children.get(id) ?? []).reduce((sum, child) => sum + total(child), 0);
    totals.set(id, value);
    return value;
  };
  const root = profile.nodes[0];
  if (!root) throw new Error(`empty profile: ${profilePath}`);
  const W = 1400, ROW = 18, HEAD = 54;
  const frames: Array<{ label: string; depth: number; x: number; width: number }> = [];
  let maxDepth = 0;
  const layout = (id: number, depth: number, x: number, width: number) => {
    maxDepth = Math.max(maxDepth, depth);
    const node = nodes.get(id);
    const label = node?.callFrame.functionName || node?.callFrame.url?.split("/").at(-1) || "(anonymous)";
    if (width >= 0.6 && frames.length < 20_000) frames.push({ label, depth, x, width });
    let cursor = x;
    for (const child of [...(children.get(id) ?? [])].sort((a, b) => total(b) - total(a))) {
      const childWidth = width * total(child) / Math.max(1, total(id));
      layout(child, depth + 1, cursor, childWidth);
      cursor += childWidth;
    }
  };
  layout(root.id, 0, 0, W);
  const height = Math.min(1400, HEAD + (maxDepth + 1) * ROW + 16);
  const rects = frames.map((frame) => {
    const hash = Math.abs([...frame.label].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % 360;
    const text = frame.width > 56 && frame.depth < 34 ? `<text x="${(frame.x + 3).toFixed(1)}" y="${(HEAD + frame.depth * ROW + 13).toFixed(1)}" font-size="10" fill="#fff">${escapeXml(frame.label.slice(0, Math.floor(frame.width / 6)))}</text>` : "";
    return `<g><rect x="${frame.x.toFixed(1)}" y="${(HEAD + frame.depth * ROW).toFixed(1)}" width="${Math.max(0.4, frame.width).toFixed(1)}" height="${ROW - 1}" fill="hsl(${hash} 62% 58%)"><title>${escapeXml(frame.label)} — ${(frame.width / W * 100).toFixed(2)}%</title></rect>${text}</g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"><rect width="${W}" height="${height}" fill="#11151c"/><text x="12" y="22" font-family="ui-sans-serif,system-ui" font-size="14" fill="#f5f7fa">Workbench cold start — V8 CPU profile (self time, ${profile.samples?.length ?? 0} samples)</text><text x="12" y="40" font-family="ui-sans-serif,system-ui" font-size="11" fill="#9aa4b2">${escapeXml(profilePath.split("/").at(-1) ?? "")}</text>${rects}</svg>`;
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, svg);
  return { file: output, frames: frames.length, samples: profile.samples?.length ?? 0 };
}

const result: Record<string, unknown> = {
  meta: { commit, date: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`,
    cpu: (process.platform === "darwin" ? (() => { try { return execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], { encoding: "utf8" }).trim(); } catch { return cpus()[0]?.model ?? "unknown"; } })() : cpus()[0]?.model ?? "unknown") },
};
if (only.has("ci")) result.ci = ciBaseline();
if (only.has("tests") && !values["skip-tests"]) result.tests = testBaseline();
if (only.has("cold")) {
  const cold = coldBaseline();
  result.coldStart = cold.summary;
  if (only.has("flame") && cold.profile) result.flamegraph = { ...flameGraph(cold.profile, resolve(ROOT, values["flame-out"]!)), file: values["flame-out"]! };
}
if (only.has("ui") && !values["skip-ui"]) result.ui = desktopBaseline();
mkdirSync(dirname(resolve(ROOT, values.out!)), { recursive: true });
writeFileSync(resolve(ROOT, values.out!), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
