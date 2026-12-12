import fs from "node:fs";
import path from "node:path";
import { CHECKS } from "./checks/index.ts";
import { evaluateUpstream } from "./checks/upstream.ts";
import { evaluateIssueGuard } from "./checks/issue-target.ts";
import { UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS } from "./policy/upstream.ts";
import type { ProbeResult } from "./lib/types.ts";

interface Probe {
  id: string;
  checkId: string;
  /** What is broken, in words, for the evidence table. */
  mutation: string;
  expectedRule: string;
  mutate(work: string): void;
}

const CLEAN = "ai-docs/fixtures/clean";

const PROBES: readonly Probe[] = [
  {
    id: "adr-duplicate-number", checkId: "adr-structure", expectedRule: "adr/duplicate-number",
    mutation: "copy 0001 to 0001-second.md",
    mutate: (work) => fs.copyFileSync(path.join(work, "docs/adr/0001-first-decision.md"), path.join(work, "docs/adr/0001-second.md")),
  },
  {
    id: "labels-doc-drift", checkId: "triage-labels", expectedRule: "labels/doc-drift",
    mutation: "reword the needs-triage row",
    mutate: (work) => {
      const file = path.join(work, "docs/agents/triage-labels.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Maintainer needs to evaluate this issue", "Someone looks at it"));
    },
  },
  {
    id: "comment-history", checkId: "comment-policy", expectedRule: "comment/history",
    mutation: "add // used to be 2",
    mutate: (work) => {
      const file = path.join(work, "workbench/server/good.ts");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("  return true;", "  // used to be 2\n  return true;"));
    },
  },
  {
    id: "comment-narration", checkId: "comment-policy", expectedRule: "comment/narration",
    mutation: "add // Set the width after a const",
    mutate: (work) => {
      const file = path.join(work, "workbench/server/good.ts");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("  return true;", "  const width = 2;\n  // Set the width\n  return width > 0;"));
    },
  },
  {
    id: "design-inbetween-radius", checkId: "design-tokens", expectedRule: "design/arbitrary-radius",
    mutation: "rounded-[10px] in a component",
    mutate: (work) => {
      const file = path.join(work, "workbench/src/components/Button.tsx");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("rounded-lg", "rounded-[10px]"));
    },
  },
  {
    id: "design-palette-class", checkId: "design-tokens", expectedRule: "design/palette-class",
    mutation: "bg-gray-500 in a component",
    mutate: (work) => {
      const file = path.join(work, "workbench/src/components/Button.tsx");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("bg-panel", "bg-gray-500"));
    },
  },
  {
    id: "skill-name-dir", checkId: "skill-contract", expectedRule: "skill/name-dir",
    mutation: "rename demo to demo-two in the frontmatter",
    mutate: (work) => {
      const file = path.join(work, "workbench/skills/demo/SKILL.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("name: demo", "name: demo-two"));
    },
  },
  {
    id: "skill-description-period", checkId: "skill-contract", expectedRule: "skill/description",
    mutation: "drop the period from the description",
    mutate: (work) => {
      const file = path.join(work, "workbench/skills/demo/SKILL.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("frontmatter contract.\"", "frontmatter contract\""));
    },
  },
  {
    id: "site-record-version", checkId: "site-record-schema", expectedRule: "site-record/contract",
    mutation: "drop the version key",
    mutate: (work) => {
      const file = path.join(work, "workbench/skills/publish-to-netlify/site-record.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('  "version": 1,\n', ""));
    },
  },
  {
    id: "docs-missing-link", checkId: "docs-rot", expectedRule: "docs/missing-link",
    mutation: "link to a file that is gone",
    mutate: (work) => {
      const file = path.join(work, "AGENTS.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("docs/agents/domain.md", "docs/agents/domain-gone.md"));
    },
  },
  {
    id: "docs-missing-script", checkId: "docs-rot", expectedRule: "docs/missing-script",
    mutation: "call pnpm check:nope",
    mutate: (work) => {
      const file = path.join(work, "AGENTS.md");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("pnpm check:contrast", "pnpm check:nope"));
    },
  },
];

function runCheck(checkId: string, root: string) {
  const check = CHECKS.find((entry) => entry.id === checkId);
  if (!check) throw new Error(`no check ${checkId}`);
  return check.run({ root });
}

function copyClean(root: string, work: string): void {
  const source = path.join(root, CLEAN);
  fs.rmSync(work, { recursive: true, force: true });
  fs.cpSync(source, work, { recursive: true });
}

export function runProbes(root: string, keep = false): Array<ProbeResult & { before: number; after: number; cleanBefore: boolean }> {
  const base = path.join(root, "ai-docs/.probe-work");
  fs.mkdirSync(base, { recursive: true });
  const results: Array<ProbeResult & { before: number; after: number; cleanBefore: boolean }> = [];

  for (const probe of PROBES) {
    const work = path.join(base, probe.id);
    copyClean(root, work);
    const started = performance.now();
    const clean = runCheck(probe.checkId, work);
    probe.mutate(work);
    const dirty = runCheck(probe.checkId, work);
    const before = clean.findings.filter((item) => item.rule === probe.expectedRule).length;
    const after = dirty.findings.filter((item) => item.rule === probe.expectedRule).length;
    results.push({
      probe: probe.id, check: probe.checkId, mutation: probe.mutation,
      caught: after > before, expectedRule: probe.expectedRule,
      rulesSeen: [...new Set(dirty.findings.map((item) => item.rule))].sort(),
      before, after, cleanBefore: before === 0 && clean.findings.length === 0,
      ms: Math.round((performance.now() - started) * 100) / 100,
    });
    if (!keep) fs.rmSync(work, { recursive: true, force: true });
  }

  // The upstream check compares against ADR-0002's absolute counts, so its
  // evaluator is probed with synthetic scans instead of a fixture tree.
  const cleanScan = { brand: new Map(UPSTREAM_BRAND_ALLOWLIST.map((entry) => [entry.path, entry.lines])), domains: new Map<string, number>() };
  const extra = { brand: new Map(cleanScan.brand), domains: new Map(cleanScan.domains) };
  extra.brand.set("src/new-file.ts", 2);
  const drift = { brand: new Map(cleanScan.brand), domains: new Map(cleanScan.domains) };
  drift.brand.set("NOTICE", 4);
  const domainExtra = { brand: new Map(cleanScan.brand), domains: new Map([["src/components/Footer.tsx", 1]]) };
  const cases: Array<[string, string, Map<string, number>[], { expected: string; from: number; to: number }]> = [];
  for (const [label, scan, expected] of [
    ["upstream-clean-scan", cleanScan, null],
    ["upstream-unlisted-brand", extra, "upstream/unlisted-brand"],
    ["upstream-brand-count-drift", drift, "upstream/brand-count-drift"],
    ["upstream-unlisted-domain", domainExtra, "upstream/unlisted-domain"],
  ] as const) {
    const started = performance.now();
    const baseResult = evaluateUpstream(cleanScan, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS);
    const result = evaluateUpstream(scan as typeof cleanScan, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS);
    const rules = result.map((item) => item.rule);
    results.push({
      probe: label, check: "upstream-allowlist",
      mutation: label === "upstream-clean-scan" ? "none: the scan matches ADR-0002" : label.replace("upstream-", "add "),
      caught: expected === null ? result.length === 0 : rules.includes(expected),
      expectedRule: expected ?? "none",
      rulesSeen: [...new Set([...baseResult.map((item) => item.rule), ...rules])].sort(),
      before: baseResult.length, after: result.length, cleanBefore: baseResult.length === 0,
      ms: Math.round((performance.now() - started) * 100) / 100,
    });
  }
  const guarded = "Never file an issue on mattpocock/skills; this repository files its own.";
  const unguarded = "Submit the issue to mattpocock/skills so upstream sees it.";
  const issueCases: Array<[string, string, Map<string, string>, string | null]> = [
    ["issue-clean-guard", "https://github.com/ShuJ0/plan-s.git", new Map([["docs/agents/issue-tracker.md", guarded]]), null],
    ["issue-remote-drift", "https://github.com/someone/fork.git", new Map([["docs/agents/issue-tracker.md", guarded]]), "issues/remote-drift"],
    ["issue-upstream-guard", "https://github.com/ShuJ0/plan-s.git", new Map([["docs/agents/issue-tracker.md", unguarded]]), "issues/upstream-unguarded"],
  ];
  const cleanDocs = new Map([["docs/agents/issue-tracker.md", guarded]]);
  const cleanFindings = evaluateIssueGuard("https://github.com/ShuJ0/plan-s.git", cleanDocs);
  for (const [id, remote, docs, expected] of issueCases) {
    const started = performance.now();
    const findings = evaluateIssueGuard(remote, docs);
    const rules = [...new Set(findings.map((item) => item.rule))];
    results.push({
      probe: id, check: "issue-target",
      mutation: expected === null ? "none: remote and guard match the policy" : id === "issue-remote-drift" ? "origin points at a fork" : "dropped the do-not-file guard",
      caught: expected === null ? findings.length === 0 : rules.includes(expected),
      expectedRule: expected ?? "none",
      rulesSeen: rules.sort(),
      before: cleanFindings.length, after: findings.length,
      cleanBefore: cleanFindings.length === 0,
      ms: Math.round((performance.now() - started) * 100) / 100,
    });
  }
  return results;
}