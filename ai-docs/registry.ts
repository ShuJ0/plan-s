import type { Directive, Verdict } from "./lib/types.ts";

const p = (...ids: string[]) => ids;

/** Every AI-facing rule this repository carries, with what enforced it before and after. */
export const DIRECTIVES: readonly Directive[] = [
  { id: "AGENTS-01", source: "AGENTS.md", line: 0, quote: "Issues 与 specs 存放在 GitHub Issues", modality: "fact", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "Where the tracker is, not how to use it: one line, always-on." },
  { id: "AGENTS-02", source: "AGENTS.md", line: 0, quote: "Canonical labels 的唯一来源", modality: "must", before: ["prose"], after: ["type", "test"], artifact: "ai-docs/policy/triage.ts", probe: "labels-doc-drift", verdict: "codify" },
  { id: "AGENTS-03", source: "AGENTS.md", line: 0, quote: "ADR 在 `docs/adr/`", modality: "fact", before: ["prose"], after: ["test"], artifact: "ai-docs/checks/adr.ts", probe: "adr-duplicate-number", verdict: "codify", note: "GLOSSARY.md does not exist; the check now proves the ADR half." },

  { id: "WB-01", source: "workbench/AGENTS.md", line: 0, quote: "Never verify a mutation against the live app", modality: "must-not", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "A judgement about what a run may touch; no test can see intent." },
  { id: "WB-02", source: "workbench/AGENTS.md", line: 0, quote: "UI changes follow [`DESIGN.md`](DESIGN.md).", modality: "must", before: ["prose"], after: ["lint"], artifact: "ai-docs/checks/design.ts", probe: "design-palette-class", verdict: "codify" },
  { id: "WB-03", source: "workbench/AGENTS.md", line: 0, quote: "belongs in a type, a test or a lint rule", modality: "must", before: ["prose"], after: ["type", "test", "lint"], artifact: "ai-docs/checks/index.ts", verdict: "codify", note: "The rule that produced this directory." },
  { id: "WB-04", source: "workbench/AGENTS.md", line: 0, quote: "do not narrate the next line", modality: "must-not", before: ["prose", "test"], after: ["lint", "test"], artifact: "ai-docs/checks/comments.ts", probe: "comment-narration", verdict: "codify", note: "scripts/testing/comment-history.test.ts already banned PR/issue numbers; the lint adds narration, banners, dead code and suppressions." },
  { id: "WB-05", source: "workbench/AGENTS.md", line: 0, quote: "suppress a lint rule that guards correctness", modality: "must-not", before: ["prose"], after: ["lint"], artifact: "ai-docs/checks/comments.ts", probe: "comment-history", verdict: "codify", note: "Counted, not banned: 48 suppressions exist and the ratchet holds them." },

  { id: "LABELS-01", source: "docs/agents/triage-labels.md", line: 0, quote: "Canonical labels 的唯一来源", modality: "must", before: ["prose"], after: ["type", "test"], artifact: "ai-docs/policy/triage.ts", probe: "labels-doc-drift", verdict: "codify" },
  { id: "LABELS-02", source: "docs/agents/triage-labels.md", line: 0, quote: "表格不再手写", modality: "must", before: ["prose"], after: ["script"], artifact: "ai-docs/checks/labels.ts", probe: "labels-doc-drift", verdict: "codify" },

  { id: "ISSUE-01", source: "docs/agents/issue-tracker.md", line: 0, quote: "只向本 repo 提交 issue", modality: "must", before: ["prose"], after: ["test"], artifact: "ai-docs/checks/issue-target.ts", probe: "issue-upstream-guard", verdict: "codify" },
  { id: "ISSUE-02", source: "docs/agents/issue-tracker.md", line: 0, quote: "所有操作走 `gh` CLI", modality: "must", before: ["prose"], after: ["script"], artifact: "ai-docs/checks/issue-target.ts", verdict: "codify", note: "The origin remote and the policy must agree, checked on every run." },
  { id: "ISSUE-03", source: "docs/agents/issue-tracker.md", line: 0, quote: "gh issue close --comment", modality: "fact", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "A trap in a vendor CLI: no local test can run gh." },
  { id: "ISSUE-04", source: "docs/agents/issue-tracker.md", line: 0, quote: "Blocked by:", modality: "should", before: ["prose"], after: ["prose"], verdict: "trim", note: "Keep the fallback sentence; the gh 2.94 recipes are the vendor's help text." },
  { id: "ISSUE-05", source: "docs/agents/issue-tracker.md", line: 0, quote: "Number space", modality: "fact", before: ["prose"], after: ["prose"], verdict: "keep-prose" },
  { id: "ISSUE-06", source: "docs/agents/issue-tracker.md", line: 0, quote: "PRs as a request surface: **no**", modality: "fact", before: ["prose"], after: ["type"], artifact: "ai-docs/policy/triage.ts", verdict: "codify" },

  { id: "DOMAIN-01", source: "docs/agents/domain.md", line: 0, quote: "读 `docs/adr/`", modality: "must", before: ["prose"], after: ["test"], artifact: "ai-docs/checks/adr.ts", probe: "adr-duplicate-number", verdict: "codify" },
  { id: "DOMAIN-02", source: "docs/agents/domain.md", line: 0, quote: "不要假设它存在，也不要提前创建", modality: "must", before: ["prose"], after: ["prose"], verdict: "trim", note: "One sentence is enough; the current file spends a page on it." },
  { id: "DOMAIN-03", source: "docs/agents/domain.md", line: 0, quote: "没有 `GLOSSARY.md`", modality: "must", before: ["prose"], after: ["prose"], verdict: "delete", note: "GLOSSARY.md does not exist in this repo; the rule is vacuous." },
  { id: "DOMAIN-04", source: "docs/agents/domain.md", line: 0, quote: "如果你的输出与现有 ADR 矛盾", modality: "should", before: ["prose"], after: ["prose"], verdict: "keep-prose" },

  { id: "DESIGN-01", source: "workbench/DESIGN.md", line: 0, quote: "**No raw colours.**", modality: "must-not", before: ["prose"], after: ["lint"], artifact: "ai-docs/checks/design.ts", probe: "design-palette-class", verdict: "codify", note: "411 violations today: the rule was prose only, so nothing followed it." },
  { id: "DESIGN-02", source: "workbench/DESIGN.md", line: 0, quote: "src/lib/skins.test.ts", modality: "fact", before: ["test"], after: ["test"], verdict: "trim", note: "Already enforced by a test the doc names: the sentence adds nothing." },
  { id: "DESIGN-03", source: "workbench/DESIGN.md", line: 0, quote: "No 16px or 18px body text", modality: "must-not", before: ["prose"], after: ["lint"], artifact: "ai-docs/checks/design.ts", probe: "design-inbetween-radius", verdict: "codify" },
  { id: "DESIGN-04", source: "workbench/DESIGN.md", line: 0, quote: "**Three weights:**", modality: "must", before: ["prose"], after: ["lint"], artifact: "ai-docs/policy/design.ts", verdict: "codify" },
  { id: "DESIGN-05", source: "workbench/DESIGN.md", line: 0, quote: "**No in-between values**", modality: "must-not", before: ["prose"], after: ["lint"], artifact: "ai-docs/checks/design.ts", probe: "design-inbetween-radius", verdict: "codify" },
  { id: "DESIGN-06", source: "workbench/DESIGN.md", line: 0, quote: "**Use the 4px grid.**", modality: "must", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "A judgement about when an arbitrary value is deliberate; 4075 arbitrary values exist, so a blunt lint would be noise." },
  { id: "DESIGN-07", source: "workbench/DESIGN.md", line: 0, quote: "pnpm check:contrast", modality: "must", before: ["script", "test"], after: ["script", "test"], verdict: "trim", note: "Already a script and a test." },
  { id: "DESIGN-08", source: "workbench/DESIGN.md", line: 0, quote: "**Sentence case everywhere.**", modality: "must", before: ["prose"], after: ["prose"], verdict: "keep-prose" },

  { id: "CONTRIB-01", source: "workbench/CONTRIBUTING.md", line: 0, quote: "pnpm typecheck", modality: "fact", before: ["script"], after: ["script", "test"], artifact: "ai-docs/checks/links.ts", probe: "docs-missing-script", verdict: "codify" },
  { id: "CONTRIB-02", source: "workbench/CONTRIBUTING.md", line: 0, quote: "Run `pnpm i18n:check`", modality: "must", before: ["script"], after: ["script"], verdict: "trim" },
  { id: "CONTRIB-03", source: "workbench/CONTRIBUTING.md", line: 0, quote: "Add `server/drivers/<name>.ts` implementing `ProviderDriver`", modality: "must", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "Structural advice, checked by the type system once the file exists." },
  { id: "CONTRIB-04", source: "workbench/CONTRIBUTING.md", line: 0, quote: "Every PR runs locale validation", modality: "fact", before: ["script"], after: ["script"], verdict: "trim", note: "ci.yml is the truth; the sentence is a summary that will drift." },

  { id: "README-01", source: "workbench/README.md", line: 0, quote: "pnpm package:mac", modality: "fact", before: ["script"], after: ["script", "test"], artifact: "ai-docs/checks/links.ts", probe: "docs-missing-script", verdict: "codify" },

  { id: "ADR2-01", source: "docs/adr/0002-upstream-references.md", line: 0, quote: "33 个文件 / 75 行", modality: "fact", before: ["prose"], after: ["test"], artifact: "ai-docs/policy/upstream.ts", probe: "upstream-brand-count-drift", verdict: "codify" },
  { id: "ADR2-02", source: "docs/adr/0002-upstream-references.md", line: 0, quote: "上游运营域名（小写）白名单", modality: "fact", before: ["prose"], after: ["test"], artifact: "ai-docs/checks/upstream.ts", probe: "upstream-unlisted-domain", verdict: "codify", note: "37 files hold a domain today; each needs a typed reason." },

  { id: "ADR3-01", source: "docs/adr/0003-linux-package-acceptance.md", line: 0, quote: "可直接运行的脚本", modality: "must", before: ["script"], after: ["script"], verdict: "trim" },

  { id: "ADR6-01", source: "docs/adr/0006-deepening-campaign.md", line: 0, quote: "Ratchet 只降不升", modality: "must", before: ["script", "test"], after: ["script", "test"], artifact: "ai-docs/lib/ratchet.ts", verdict: "codify", note: "scripts/tighten-ratchets.mjs already tightens size and route ratchets; ai-docs applies the same rule to doc rules and refuses a raise." },

  { id: "SKILL-01", source: "workbench/skills/create-verification-skill/SKILL.md", line: 0, quote: "must contain YAML frontmatter and these sections", modality: "must", before: ["prose"], after: ["test"], artifact: "ai-docs/checks/skills.ts", probe: "skill-name-dir", verdict: "codify" },
  { id: "SKILL-02", source: "workbench/skills/publish-to-netlify/site-record.md", line: 0, quote: "the shape below is version 1 and stays stable", modality: "must", before: ["prose"], after: ["type", "test"], artifact: "ai-docs/types/site-record.ts", probe: "site-record-version", verdict: "codify" },
  { id: "SKILL-03", source: "workbench/skills/video-studio/SKILL.md", line: 0, quote: "Replace only the JSON in its `storyboard-data` block", modality: "must", before: ["prose"], after: ["prose"], verdict: "keep-prose" },
  { id: "SKILL-04", source: "workbench/skills/data-dashboards/SKILL.md", line: 0, quote: "Before you hand it over", modality: "must", before: ["prose"], after: ["prose"], verdict: "keep-prose", note: "A checklist for taste; the mechanical parts are in the tool schema." },
  { id: "SKILL-05", source: "workbench/skills/video-studio/SKILL.md", line: 0, quote: "Settings cap clips per reply and dollars per day", modality: "fact", before: ["script"], after: ["script"], verdict: "trim", note: "The cap lives in the server; the doc restates it." },
];

export const DOC_VERDICTS: Record<string, Verdict> = {
  "AGENTS.md": "trim",
  "workbench/AGENTS.md": "trim",
  "docs/agents/triage-labels.md": "generated",
  "docs/agents/issue-tracker.md": "trim",
  "docs/agents/domain.md": "trim",
  "workbench/DESIGN.md": "codify",
  "workbench/CONTRIBUTING.md": "trim",
  "workbench/README.md": "keep-prose",
  "workbench/SECURITY.md": "keep-prose",
  "workbench/.oss-scanner/threat_model.md": "keep-prose",
  "docs/adr/0001-cloud-seam-and-compat-stubs.md": "keep-prose",
  "docs/adr/0002-upstream-references.md": "codify",
  "docs/adr/0003-linux-package-acceptance.md": "keep-prose",
  "docs/adr/0004-cloud-home-image-retired.md": "keep-prose",
  "docs/adr/0005-no-paid-apple-release.md": "keep-prose",
  "docs/adr/0006-deepening-campaign.md": "keep-prose",
  "docs/ci-acceptance.md": "keep-prose",
  "docs/release.md": "keep-prose",
  "docs/deploy-vps.md": "keep-prose",
  "research/comfyui-parameterization.md": "trim",
  "research/comfyui-node-model.md": "trim",
  "research/openmausbot-architecture.md": "trim",
  "research/architecture-diagnosis.md": "trim",
  "workbench/skills/create-verification-skill/SKILL.md": "codify",
  "workbench/skills/video-studio/SKILL.md": "keep-prose",
  "workbench/skills/data-dashboards/SKILL.md": "keep-prose",
  "workbench/skills/animated-avatar/SKILL.md": "keep-prose",
  "workbench/skills/connected-app-pages/SKILL.md": "keep-prose",
  "workbench/skills/openmausbot-docs/SKILL.md": "keep-prose",
  "workbench/skills/publish-to-netlify/SKILL.md": "keep-prose",
  "workbench/skills/social-posts/SKILL.md": "keep-prose",
  "workbench/skills/video-studio/assembly.md": "keep-prose",
  "workbench/skills/publish-to-netlify/site-record.md": "codify",
  "workbench/.claude/skills/verify-omb/SKILL.md": "keep-prose",
  "workbench/.claude/skills/windows-release/SKILL.md": "keep-prose",
  "workbench/evals/live/judge/prompts/open-ended-v1.md": "keep-prose",
  "workbench/evals/live/judge/prompts/reply-habits-v1.md": "keep-prose",
};

/** Docs whose every rule is now executable keep only the pointer. */
export const ENFORCEMENT_INDEX = {
  labels: "ai-docs/policy/triage.ts",
  upstream: "ai-docs/policy/upstream.ts",
  design: "ai-docs/policy/design.ts",
  comments: "ai-docs/checks/comments.ts",
  adr: "ai-docs/checks/adr.ts",
  skills: "ai-docs/checks/skills.ts",
  "site record": "ai-docs/types/site-record.ts",
  ratchet: "ai-docs/lib/ratchet.ts",
} as const;

export { p as directiveIds };