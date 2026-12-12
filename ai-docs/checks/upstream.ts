import fs from "node:fs";
import path from "node:path";
import { matchesAny, result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";
import {
  UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_BRAND_PATTERN, UPSTREAM_DOMAINS,
  UPSTREAM_DOMAIN_PATTERN, UPSTREAM_TOTALS, type BrandAllowance, type DomainAllowance,
} from "../policy/upstream.ts";

const SKIP_DIRS = new Set(["node_modules", "dist", "dist-native", "dist-server", "dist-electron", "release", "coverage", ".git"]);
const TEXT = /\.(ts|tsx|mts|cts|mjs|cjs|js|jsx|json|md|txt|yml|yaml|svg|html|css|sh|ps1|toml|plist|patch|sql|example|gitignore|dockerignore|apparmor)$/;

export interface UpstreamScan {
  /** workbench-relative path -> matching lines. */
  brand: Map<string, number>;
  domains: Map<string, number>;
}

export function listFiles(root: string, dir = "workbench", out: string[] = []): string[] {
  const base = path.join(root, dir);
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) listFiles(root, rel, out); }
    else if (entry.isFile() && (TEXT.test(entry.name) || /^(NOTICE|LICENSE|LICENSING\.md|LICENSE\.md|README|CONTRIBUTING)/.test(entry.name))) out.push(rel);
  }
  return out;
}

export function scanUpstream(root: string): UpstreamScan {
  const brand = new Map<string, number>();
  const domains = new Map<string, number>();
  for (const abs of listFiles(root)) {
    const rel = abs.slice("workbench/".length);
    let text: string;
    try { text = fs.readFileSync(path.join(root, abs), "utf8"); } catch { continue; }
    if (text.includes("\u0000")) continue;
    let brandLines = 0;
    let domainLines = 0;
    for (const line of text.split("\n")) {
      if (UPSTREAM_BRAND_PATTERN.test(line)) brandLines++;
      if (UPSTREAM_DOMAIN_PATTERN.test(line)) domainLines++;
    }
    if (brandLines > 0) brand.set(rel, brandLines);
    if (domainLines > 0) domains.set(rel, domainLines);
  }
  return { brand, domains };
}

export function evaluateUpstream(
  scan: UpstreamScan,
  allowlist: readonly BrandAllowance[] = UPSTREAM_BRAND_ALLOWLIST,
  domains: readonly DomainAllowance[] = UPSTREAM_DOMAINS,
  totals = UPSTREAM_TOTALS,
): Finding[] {
  const findings: Finding[] = [];
  const allowed = new Map(allowlist.map((entry) => [entry.path, entry]));
  for (const [file, lines] of scan.brand) {
    const entry = allowed.get(file);
    if (!entry) findings.push({ file, line: 1, rule: "upstream/unlisted-brand", message: `${lines} line(s) mention an upstream brand with no ADR-0002 allowance` });
    else if (entry.lines !== lines) findings.push({ file, line: 1, rule: "upstream/brand-count-drift", message: `The ADR says ${entry.lines} line(s); the tree has ${lines}` });
  }
  for (const entry of allowlist) {
    if (!scan.brand.has(entry.path)) findings.push({ file: entry.path, line: 1, rule: "upstream/stale-allowance", message: "Allowance no longer matches any line: drop it" });
  }
  const patterns = domains.map((entry) => entry.pattern);
  for (const file of scan.domains.keys()) {
    if (!matchesAny(file, patterns)) findings.push({ file, line: 1, rule: "upstream/unlisted-domain", message: "Mentions an upstream operating domain with no ADR-0002 allowance" });
  }
  let totalLines = 0;
  for (const lines of scan.brand.values()) totalLines += lines;
  if (scan.brand.size !== totals.files || totalLines !== totals.lines) {
    findings.push({ file: "docs/adr/0002-upstream-references.md", line: 1, rule: "upstream/total-drift", message: `The ADR says ${totals.files} files / ${totals.lines} lines; the tree has ${scan.brand.size} files / ${totalLines} lines` });
  }
  return findings;
}

export const upstreamCheck: Check = {
  id: "upstream-allowlist",
  title: "ADR-0002 upstream brand and domain allowlist",
  directives: ["ADR2-01", "ADR2-02"],
  run(ctx) {
    const scan = scanUpstream(ctx.root);
    const findings = evaluateUpstream(scan, UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_DOMAINS, UPSTREAM_TOTALS);
    const totalLines = [...scan.brand.values()].reduce((sum, lines) => sum + lines, 0);
    return result(this, findings, scan.brand.size + scan.domains.size, null, [
      `brand: ${scan.brand.size} files / ${totalLines} lines (ADR expects ${UPSTREAM_TOTALS.files}/${UPSTREAM_TOTALS.lines})`,
      `domains: ${scan.domains.size} files`,
    ]);
  },
};
