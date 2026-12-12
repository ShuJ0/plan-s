import type { Enforcement } from "../lib/types.ts";

/** The five canonical triage roles, as code. docs/agents/triage-labels.md is checked against this. */
export const TRIAGE_LABELS = [
  { id: "needs-triage", meaning: "Maintainer needs to evaluate this issue" },
  { id: "needs-info", meaning: "Waiting on reporter for more information" },
  { id: "ready-for-agent", meaning: "Fully specified, ready for an AFK agent" },
  { id: "ready-for-human", meaning: "Requires human implementation" },
  { id: "wontfix", meaning: "Will not be actioned" },
] as const;

export type TriageLabel = (typeof TRIAGE_LABELS)[number]["id"];

export const TRIAGE_LABEL_IDS: readonly string[] = TRIAGE_LABELS.map((label) => label.id);

/** Wayfinding tickets carry one of these instead of a triage role. */
export const WAYFINDER_LABEL = /^wayfinder:(map|research|prototype|grilling|task)$/;

/** Issue tracker location and the guard against filing on the upstream skills repo. */
export const ISSUE_TRACKER = {
  owner: "ShuJ0",
  repo: "plan-s",
  upstreamSkillSource: "mattpocock/skills",
} as const;

export const ISSUE_TRACKER_ENFORCEMENT: Enforcement[] = ["script", "test"];

export function isCanonicalLabel(label: string): boolean {
  return TRIAGE_LABEL_IDS.includes(label) || WAYFINDER_LABEL.test(label);
}
