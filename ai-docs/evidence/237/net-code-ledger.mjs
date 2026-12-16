// Per-stage net code ledger from git diff --numstat for each merged PR commit (merge^1..merge).
// Uniform classification: production / tests / fixtures_goldens / evidence_docs / config_locale / other.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const repo = resolve(process.argv[2] ?? ".");
const outPath = process.argv[3] ? resolve(process.argv[3]) : null;
const stages = [
  { stage: "H1", issue: 229, prs: [239, 240, 241], commits: ["67d0ccdd", "374cb57b", "77a4c298"] },
  { stage: "H2", issue: 230, prs: [238], commits: ["29ce16e3"] },
  { stage: "H4", issue: 232, prs: [242], commits: ["2b6ce984"] },
  { stage: "H3", issue: 231, prs: [244], commits: ["85fc47b1"] },
  { stage: "H5", issue: 233, prs: [245], commits: ["c352d416"] },
  { stage: "H6", issue: 234, prs: [246], commits: ["a1e222c6"] },
  { stage: "H7", issue: 235, prs: [247], commits: ["3abdb512"] },
  { stage: "H8", issue: 236, prs: [248], commits: ["64271699"] },
];
const testRe = /(^|\/)(__tests__|tests?|testing)\/|\.(test|spec|node-test)\.[^/]+$/i;
const codeExt = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
function classify(path) {
  if (path.startsWith("ai-docs/evidence/") || path.includes("/memory/evidence/")) return "evidence_docs";
  if (path.startsWith("ai-docs/") || path.startsWith("docs/") || path.endsWith(".md")) return "evidence_docs";
  if (testRe.test(path)) return "tests";
  if (path.startsWith("workbench/evals/") || path.startsWith("workbench/contracts/") || path.includes("golden") || path.endsWith("http-contract.json") || path.endsWith("wire-contract.json") || path.endsWith("bridge-contract.json")) return "fixtures_goldens";
  if (path.includes("locales/") || /\.(json|ya?ml|lock|toml)$/.test(path) && !codeExt.test(path) && !path.endsWith(".json")) return "config_locale";
  if (path.startsWith("workbench/")) {
    if (codeExt.test(path)) return "production";
    if (path === "workbench/package.json" || path === "workbench/electron-builder.yml") return "production";
    return "config_locale";
  }
  return "other";
}
const stagesOut = [];
const grand = { production: { files: 0, add: 0, del: 0 }, tests: { files: 0, add: 0, del: 0 }, fixtures_goldens: { files: 0, add: 0, del: 0 }, evidence_docs: { files: 0, add: 0, del: 0 }, config_locale: { files: 0, add: 0, del: 0 }, other: { files: 0, add: 0, del: 0 } };
const fullFiles = {};
for (const st of stages) {
  const totals = {};
  const files = {};
  for (const commit of st.commits) {
    const parent = execFileSync("git", ["-C", repo, "rev-parse", `${commit}^1`], { encoding: "utf8" }).trim();
    const out = execFileSync("git", ["-C", repo, "diff", "--numstat", `${parent}..${commit}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    for (const line of out.split("\n")) {
      if (!line.trim()) continue;
      const [a, d, ...rest] = line.split("\t");
      const path = rest.join("\t");
      if (a === "-" || d === "-") { files[path] = { add: null, del: null, category: classify(path), binary: true }; continue; }
      const add = Number(a), del = Number(d);
      const cat = classify(path);
      totals[cat] ??= { files: 0, add: 0, del: 0 };
      totals[cat].files += 1; totals[cat].add += add; totals[cat].del += del;
      files[path] = { add, del, category: cat };
    }
  }
  for (const [cat, t] of Object.entries(totals)) {
    grand[cat].files += t.files; grand[cat].add += t.add; grand[cat].del += t.del;
    t.net = t.add - t.del;
  }
  for (const t of Object.values(totals)) t.net = t.add - t.del;
  stagesOut.push({ stage: st.stage, issue: st.issue, prs: st.prs, commits: st.commits, categories: totals, productionNet: (totals.production?.net ?? 0), testsNet: (totals.tests?.net ?? 0), allCodeNet: (totals.production?.net ?? 0) + (totals.tests?.net ?? 0) + (totals.fixtures_goldens?.net ?? 0) });
  fullFiles[st.stage] = Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).map(([path, v]) => ({ path, ...v }));
}
for (const g of Object.values(grand)) g.net = g.add - g.del;
const followupStages = [
  { stage: "followup-250", issue: 250, prs: [251], commits: ["35fd0953"], note: "120ms turn memory budget + ONNX/64 rerank" },
  { stage: "followup-253", issue: 253, prs: [254], commits: ["e196c431"], note: "clear Hindsight unavailable state + refresh" },
  { stage: "followup-252", issue: 252, prs: [255], commits: ["402099d8"], note: "recall injection budget/dedupe + ONNX rerank concurrency" },
  { stage: "followup-256", issue: 256, prs: [257], commits: ["053cc018"], note: "same-topic preferences document supersede" },
];
const followupsOut = [];
const followupGrand = { production: { files: 0, add: 0, del: 0 }, tests: { files: 0, add: 0, del: 0 }, fixtures_goldens: { files: 0, add: 0, del: 0 }, evidence_docs: { files: 0, add: 0, del: 0 }, config_locale: { files: 0, add: 0, del: 0 }, other: { files: 0, add: 0, del: 0 } };
const followupFiles = {};
for (const st of followupStages) {
  const totals = {};
  const files = {};
  for (const commit of st.commits) {
    const parent = execFileSync("git", ["-C", repo, "rev-parse", `${commit}^1`], { encoding: "utf8" }).trim();
    const out = execFileSync("git", ["-C", repo, "diff", "--numstat", `${parent}..${commit}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    for (const line of out.split("\n")) {
      if (!line.trim()) continue;
      const [a, d, ...rest] = line.split("\t");
      const path = rest.join("\t");
      if (a === "-" || d === "-") { files[path] = { add: null, del: null, category: classify(path), binary: true }; continue; }
      const add = Number(a), del = Number(d);
      const cat = classify(path);
      totals[cat] ??= { files: 0, add: 0, del: 0 };
      totals[cat].files += 1; totals[cat].add += add; totals[cat].del += del;
      files[path] = { add, del, category: cat };
    }
  }
  for (const [cat, t] of Object.entries(totals)) {
    followupGrand[cat].files += t.files; followupGrand[cat].add += t.add; followupGrand[cat].del += t.del;
    t.net = t.add - t.del;
  }
  followupsOut.push({ ...st, categories: totals, productionNet: (totals.production?.net ?? 0), testsNet: (totals.tests?.net ?? 0), allCodeNet: (totals.production?.net ?? 0) + (totals.tests?.net ?? 0) + (totals.fixtures_goldens?.net ?? 0) });
  followupFiles[st.stage] = Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).map(([path, v]) => ({ path, ...v }));
}
for (const g of Object.values(followupGrand)) g.net = g.add - g.del;
const combined = {...followupGrand};
for (const cat of Object.keys(combined)) {
  combined[cat] = { files: grand[cat].files + followupGrand[cat].files, add: grand[cat].add + followupGrand[cat].add, del: grand[cat].del + followupGrand[cat].del };
  combined[cat].net = combined[cat].add - combined[cat].del;
}
const result = { generatedAt: new Date().toISOString(), base: "6962612 (spec v4 baseline main)", head: execFileSync("git", ["-C", repo, "rev-parse", "origin/main"], { encoding: "utf8" }).trim(), classification: { production: "workbench/{server,src,shared,electron,scripts} non-test code + workbench/package.json + electron-builder.yml", tests: "test/spec/node-test files and tests/testing dirs", fixtures_goldens: "workbench/evals, workbench/contracts, golden/contract JSON", evidence_docs: "ai-docs/**, docs/**, *.md, server/memory/evidence", config_locale: "locales and other config/lock files", other: "outside workbench" }, stages: stagesOut, grandTotal: grand, followups: followupsOut, followupGrandTotal: followupGrand, h1h8PlusFollowups: combined, files: fullFiles, followupFiles };
if (outPath) { mkdirSync(dirname(outPath), { recursive: true }); writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`); }
console.log(JSON.stringify({ stages: stagesOut.map((s) => ({ stage: s.stage, issue: s.issue, production: s.categories.production, tests: s.categories.tests, fixtures: s.categories.fixtures_goldens, evidence: s.categories.evidence_docs, productionNet: s.productionNet, testsNet: s.testsNet })), grandTotal: grand, followups: followupsOut, followupGrandTotal: followupGrand, h1h8PlusFollowups: combined }, null, 2));
