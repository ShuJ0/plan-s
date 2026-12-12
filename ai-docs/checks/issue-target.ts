import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import { ISSUE_TRACKER } from "../policy/triage.ts";

const UPSTREAM_TEXT = ISSUE_TRACKER.upstreamSkillSource;

/** The origin remote and the policy must agree; the upstream repo is named only with a guard. */
export function evaluateIssueGuard(remoteUrl: string, docs: Map<string, string>): Finding[] {
  const findings: Finding[] = [];
  const match = /github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/.exec(remoteUrl.trim());
  const owner = match ? match[1] : undefined;
  const repo = match ? match[2] : undefined;
  if (owner !== ISSUE_TRACKER.owner || repo !== ISSUE_TRACKER.repo) {
    findings.push({ file: "docs/agents/issue-tracker.md", line: 1, rule: "issues/remote-drift", message: "origin is " + (owner || "?") + "/" + (repo || "?") + "; the policy files issues on " + ISSUE_TRACKER.owner + "/" + ISSUE_TRACKER.repo });
  }
  for (const entry of docs) {
    const file = entry[0];
    for (const line of entry[1].split("\n")) {
      if (!line.includes(UPSTREAM_TEXT)) continue;
      if (/(绝不|不要|不得|never|do not|don.t|unless the user owns it)/i.test(line)) continue;
      findings.push({ file, line: 1, rule: "issues/upstream-unguarded", message: "Names the upstream skills repo without the do-not-file guard" });
    }
  }
  return findings;
}

export const issueTargetCheck: Check = {
  id: "issue-target",
  title: "Issues go to this repository, and the guard is stated",
  directives: ["ISSUE-01", "ISSUE-02"],
  run(ctx) {
    let remote = "";
    try { remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: ctx.root, encoding: "utf8" }).trim(); } catch { remote = ""; }
    const docs = new Map<string, string>();
    for (const rel of ["docs/agents/issue-tracker.md", "AGENTS.md"]) {
      try { docs.set(rel, fs.readFileSync(path.join(ctx.root, rel), "utf8")); } catch { /* absent in fixtures */ }
    }
    const findings = evaluateIssueGuard(remote, docs);
    return result(this, findings, docs.size, null, [remote || "no origin remote"]);
  },
};
