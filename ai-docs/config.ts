import type { Tier } from "./lib/types.ts";

export interface DocSpec {
  /** Repo relative path or glob. */
  path: string;
  tier: Tier;
  loadedBy: "system-prompt" | "skill-runtime" | "read-on-demand" | "never";
  /** Directories or files this document's rules govern; used for exposure. */
  scope?: readonly string[];
}

export const AI_DOCS: readonly DocSpec[] = [
  { path: "AGENTS.md", tier: "always-on", loadedBy: "system-prompt", scope: ["docs", ".github"] },
  { path: "workbench/AGENTS.md", tier: "always-on", loadedBy: "system-prompt", scope: ["workbench/src", "workbench/server", "workbench/shared", "workbench/electron"] },
  { path: "docs/agents/triage-labels.md", tier: "always-on", loadedBy: "read-on-demand", scope: [".github"] },
  { path: "docs/agents/issue-tracker.md", tier: "always-on", loadedBy: "read-on-demand", scope: [".github"] },
  { path: "docs/agents/domain.md", tier: "always-on", loadedBy: "read-on-demand", scope: ["docs/adr"] },
  { path: "workbench/skills/*/SKILL.md", tier: "on-demand", loadedBy: "skill-runtime", scope: ["workbench/skills"] },
  { path: "workbench/skills/*/*.md", tier: "on-demand", loadedBy: "skill-runtime", scope: ["workbench/skills"] },
  { path: "workbench/.claude/skills/*/SKILL.md", tier: "on-demand", loadedBy: "skill-runtime", scope: ["workbench/.claude"] },
  { path: "workbench/DESIGN.md", tier: "on-demand", loadedBy: "read-on-demand", scope: ["workbench/src"] },
  { path: "workbench/CONTRIBUTING.md", tier: "on-demand", loadedBy: "read-on-demand", scope: ["workbench"] },
  { path: "workbench/README.md", tier: "on-demand", loadedBy: "read-on-demand", scope: ["workbench/scripts"] },
  { path: "workbench/SECURITY.md", tier: "on-demand", loadedBy: "read-on-demand", scope: ["workbench/.oss-scanner"] },
  { path: "workbench/.oss-scanner/threat_model.md", tier: "architecture", loadedBy: "read-on-demand", scope: ["workbench/server"] },
  { path: "docs/adr/*.md", tier: "architecture", loadedBy: "read-on-demand", scope: ["workbench"] },
  { path: "docs/ci-acceptance.md", tier: "architecture", loadedBy: "read-on-demand", scope: [".github/workflows"] },
  { path: "docs/release.md", tier: "architecture", loadedBy: "read-on-demand", scope: [".github/workflows"] },
  { path: "docs/deploy-vps.md", tier: "architecture", loadedBy: "read-on-demand", scope: ["workbench/deploy"] },
  { path: "research/*.md", tier: "research", loadedBy: "read-on-demand", scope: [] },
  { path: "workbench/evals/live/judge/prompts/*.md", tier: "runtime-prompt", loadedBy: "never", scope: ["workbench/evals"] },
];

export const PROBE_ROOT = "ai-docs/fixtures";
