/**
 * .netlify-site.json version 1, as a type and a validator.
 *
 * Converted from workbench/skills/publish-to-netlify/site-record.md: the field
 * table, its optionality and its invariants. The doc keeps the "why"; the shape
 * lives here and the doc's JSON examples are validated against it.
 */

export interface NetlifySiteRecordV1 {
  version: 1;
  siteId: string;
  /** Netlify's name of the site; absent on included hosting. */
  name?: string;
  url?: string;
  adminUrl?: string;
  hosting?: "included";
  appKey?: string;
  title: string;
  botId?: string;
  botName?: string;
  createdAt: string;
  publishedAt?: string;
  deployId?: string;
  deployState?: string;
  access?: "public" | "private";
  privateReason?: "person" | "team" | "protected" | "unknown";
  keepPrivate?: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export function validateSiteRecord(value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["record must be an object"];
  const record = value as Record<string, unknown>;
  if (record.version !== 1) errors.push("version must be 1");
  const included = record.hosting === "included";

  for (const key of ["siteId", "title", "createdAt"]) {
    if (typeof record[key] !== "string" || (record[key] as string).trim() === "") errors.push(`${key} is required`);
  }
  if (typeof record.siteId === "string" && !/^[\w-]{1,80}$/.test(record.siteId)) errors.push("siteId may hold letters, digits, - and _ only");
  if (typeof record.title === "string" && record.title.length > 120) errors.push("title is at most 120 characters");
  if (typeof record.botName === "string" && record.botName.length > 80) errors.push("botName is at most 80 characters");
  if (typeof record.createdAt === "string" && !ISO.test(record.createdAt)) errors.push("createdAt is ISO 8601 in UTC");
  if (typeof record.publishedAt === "string" && !ISO.test(record.publishedAt)) errors.push("publishedAt is ISO 8601 in UTC");
  if (record.url !== undefined && (typeof record.url !== "string" || !/^https:\/\//.test(record.url))) errors.push("url is an https address");
  if (!included && typeof record.name !== "string") errors.push("name is required on the person's own Netlify");
  if (included && record.adminUrl !== undefined) errors.push("included hosting has no adminUrl");
  if (included && typeof record.appKey !== "string") errors.push("included hosting carries its appKey");
  if (included && (typeof record.name === "string" && record.name !== record.siteId)) errors.push("included hosting has no separate name");
  if (record.access !== undefined && record.access !== "public" && record.access !== "private") errors.push("access is public or private");
  if (record.privateReason !== undefined) {
    if (record.access !== "private") errors.push("privateReason only applies while access is private");
    else if (!["person", "team", "protected", "unknown"].includes(String(record.privateReason))) errors.push("privateReason is person, team, protected or unknown");
  }
  if (record.keepPrivate !== undefined && typeof record.keepPrivate !== "boolean") errors.push("keepPrivate is a boolean");
  return errors;
}
