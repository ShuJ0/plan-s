import assert from "node:assert/strict";
import path from "node:path";
import { repoRoot } from "../lib/root.ts";
import { test } from "node:test";
import { CHECKS } from "../checks/index.ts";
import { evaluateUpstream, scanUpstream } from "../checks/upstream.ts";
import { evaluateIssueGuard } from "../checks/issue-target.ts";
import { UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS } from "../policy/upstream.ts";
import { DIRECTIVES, DOC_VERDICTS } from "../registry.ts";
import { runProbes } from "../probes.ts";

const root = repoRoot();
const fixture = path.join(root, "ai-docs/fixtures/clean");

test("every document-scoped check passes on the clean fixture", () => {
  const repoScoped = new Set(["upstream-allowlist", "issue-target", "directive-registry"]);
  for (const check of CHECKS.filter((entry) => !repoScoped.has(entry.id))) {
    const result = check.run({ root: fixture });
    assert.deepEqual(result.findings, [], `${check.id} found ${result.findings.map((f) => f.rule).join(", ")}`);
  }
});

test("the registry's artifacts exist and its verdicts cover the docs", () => {
  for (const directive of DIRECTIVES) {
    assert.ok(DOC_VERDICTS[directive.source] !== undefined, `no verdict for ${directive.source}`);
  }
  assert.ok(DIRECTIVES.length >= 40);
});

test("the upstream evaluator catches an unlisted file, a count drift and a stray domain", () => {
  const clean = { brand: new Map(UPSTREAM_BRAND_ALLOWLIST.map((entry) => [entry.path, entry.lines])), domains: new Map<string, number>() };
  assert.deepEqual(evaluateUpstream(clean, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS), []);
  const extra = { brand: new Map(clean.brand), domains: new Map<string, number>() };
  extra.brand.set("src/new.ts", 1);
  assert.ok(evaluateUpstream(extra, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS).some((f) => f.rule === "upstream/unlisted-brand"));
  const drift = { brand: new Map(clean.brand), domains: new Map<string, number>() };
  drift.brand.set("NOTICE", 4);
  assert.ok(evaluateUpstream(drift, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS).some((f) => f.rule === "upstream/brand-count-drift"));
  const domains = { brand: new Map(clean.brand), domains: new Map([["src/Footer.tsx", 1]]) };
  assert.ok(evaluateUpstream(domains, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS).some((f) => f.rule === "upstream/unlisted-domain"));
});

test("the issue guard refuses a fork and an unguarded upstream mention", () => {
  assert.deepEqual(evaluateIssueGuard("https://github.com/ShuJ0/plan-s.git", new Map()), []);
  assert.ok(evaluateIssueGuard("https://github.com/someone/fork.git", new Map()).some((f) => f.rule === "issues/remote-drift"));
  assert.ok(evaluateIssueGuard("https://github.com/ShuJ0/plan-s.git", new Map([["a.md", "file it on mattpocock/skills"]])).some((f) => f.rule === "issues/upstream-unguarded"));
  assert.deepEqual(evaluateIssueGuard("https://github.com/ShuJ0/plan-s.git", new Map([["a.md", "never file on mattpocock/skills"]])), []);
});

test("the real tree is clean on the upstream scan", () => {
  const scan = scanUpstream(root);
  assert.equal(scan.brand.size, UPSTREAM_TOTALS.files);
  assert.deepEqual(evaluateUpstream(scan), []);
});

test("all 18 probes catch their mutation", () => {
  const probes = runProbes(root);
  const missed = probes.filter((probe) => !probe.caught || !probe.cleanBefore);
  assert.deepEqual(missed.map((probe) => probe.probe), []);
});