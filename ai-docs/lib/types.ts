/**
 * Wire types for the AI-context policy registry. These are the machine
 * readable form of every AI-facing prose document in this repository.
 */

export type Tier = "always-on" | "on-demand" | "architecture" | "research" | "runtime-prompt";

/** Where a directive is enforced. "prose" means nothing checks it. */
export type Enforcement = "type" | "lint" | "test" | "script" | "generated" | "prose";

export type Verdict = "codify" | "keep-prose" | "trim" | "delete" | "generated";

export interface Directive {
  /** Stable id, uppercase series + number, e.g. AGENTS-01. */
  id: string;
  /** Repository relative path of the document that holds the prose. */
  source: string;
  /** 1-based line in the source document at extraction time. */
  line: number;
  /** Short verbatim fragment that carries the rule. */
  quote: string;
  modality: "must" | "must-not" | "should" | "fact";
  /** What enforced the rule before this change. */
  before: Enforcement[];
  /** What enforces the rule after this change. */
  after: Enforcement[];
  /** Repo relative path of the enforcing artifact. */
  artifact?: string;
  /** Probe id in ai-docs/probes.ts that proves the artifact catches a violation. */
  probe?: string;
  verdict: Verdict;
  note?: string;
}

export interface DocEntry {
  path: string;
  tier: Tier;
  bytes: number;
  lines: number;
  /** Estimated tokens, see lib/tokens.ts. */
  tokens: number;
  headings: number;
  /** Sentences that read as an instruction. */
  directives: number;
  /** Resolved when a machine loads it without being asked. */
  loadedBy: "system-prompt" | "skill-runtime" | "read-on-demand" | "never";
  /** Commits touching this file in the sampled window. */
  commitsTouched: number;
  verdict: Verdict;
}

export interface Inventory {
  generatedAt: string;
  commit: string;
  tokenizer: string;
  docs: DocEntry[];
  totals: { files: number; bytes: number; tokens: number; alwaysOnTokens: number; onDemandTokens: number };
}

export interface Finding {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export interface CheckResult {
  id: string;
  title: string;
  ok: boolean;
  /** Count that the ratchet baseline holds. */
  current: number;
  baseline: number | null;
  findings: Finding[];
  scanned: number;
  notes: string[];
}

export interface Check {
  id: string;
  title: string;
  directives: string[];
  run(ctx: { root: string }): CheckResult;
}

export interface ProbeResult {
  probe: string;
  check: string;
  /** The fixture was mutated to violate exactly this rule. */
  mutation: string;
  caught: boolean;
  expectedRule: string;
  rulesSeen: string[];
  ms: number;
}
