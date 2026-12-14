// Last-used bookkeeping for the Method shelf, kept out of skills.ts (which is at its file-size ratchet).
import { isSkillName } from "../shared/skill-md.ts";
import { readManifest, writeManifest } from "./skills.ts";

/** Records that the skill was called. Does not create or delete anything. */
export function recordSkillLastUsed(botId: string, name: string, at = Date.now()): boolean {
  if (!isSkillName(name)) return false;
  const manifest = readManifest(botId);
  const entry = manifest[name];
  if (!entry) return false;
  entry.lastUsedAt = at;
  writeManifest(botId, manifest);
  return true;
}
