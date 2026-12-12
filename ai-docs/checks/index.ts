import type { Check } from "../lib/types.ts";
import { upstreamCheck } from "./upstream.ts";
import { adrCheck } from "./adr.ts";
import { labelsCheck } from "./labels.ts";
import { siteRecordCheck } from "./site-record.ts";
import { commentsCheck } from "./comments.ts";
import { designCheck } from "./design.ts";
import { skillsCheck } from "./skills.ts";
import { linksCheck } from "./links.ts";
import { issueTargetCheck } from "./issue-target.ts";
import { registryCheck } from "./registry.ts";

export const CHECKS: readonly Check[] = [
  upstreamCheck, adrCheck, labelsCheck, siteRecordCheck, commentsCheck, designCheck, skillsCheck, linksCheck, issueTargetCheck, registryCheck,
];
