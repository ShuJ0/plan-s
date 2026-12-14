/** The Method shelf wire shape: one read-only view over the five existing stores (skills, saved Skill Burgers,
 * saved steps, automations and published apps). A handle is the stable id used by the shelf UI and the invoke route. */

export const COLD_AFTER_MS = 60 * 24 * 60 * 60 * 1000;

export type MethodKind = "skill" | "burger" | "saved-step" | "routine" | "published-app";
export type MethodSource = "made" | "imported" | "learned";

export interface MethodCard {
  /** Stable across reads: `<kind>:<key>` (for example `skill:weekly-report`). */
  handle: string;
  kind: MethodKind;
  /** What the person says or picks. */
  name: string;
  description: string;
  /** 你做的 / 导入的 / 电脑学的 */
  source: MethodSource;
  /** Epoch milliseconds, or null when the store has no use recorded yet. */
  lastUsedAt: number | null;
  cold: boolean;
  /** A short detail line (request text, schedule, URL) for the card. */
  detail?: string;
}

export interface MethodShelfSnapshot {
  methods: MethodCard[];
  coldCount: number;
  coldAfterMs: number;
  now: number;
}

export type MethodInvocation =
  | { action: "chat"; text: string }
  | { action: "routine"; runId: string }
  | { action: "page"; url: string };

export const methodHandle = (kind: MethodKind, key: string): string => `${kind}:${key}`;

export function parseMethodHandle(handle: string): { kind: MethodKind; key: string } | null {
  const at = handle.indexOf(":");
  if (at <= 0) return null;
  const kind = handle.slice(0, at) as MethodKind;
  const key = handle.slice(at + 1);
  if (!key || !["skill", "burger", "saved-step", "routine", "published-app"].includes(kind)) return null;
  return { kind, key };
}

export const methodIsCold = (lastUsedAt: number | null, now: number): boolean =>
  lastUsedAt === null || now - lastUsedAt >= COLD_AFTER_MS;
