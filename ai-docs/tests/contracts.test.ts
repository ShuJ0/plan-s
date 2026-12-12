import assert from "node:assert/strict";
import { test } from "node:test";
import { validateSiteRecord } from "../types/site-record.ts";
import { TRIAGE_LABELS, TRIAGE_LABEL_IDS, isCanonicalLabel } from "../policy/triage.ts";
import { UPSTREAM_BRAND_ALLOWLIST, UPSTREAM_TOTALS } from "../policy/upstream.ts";
import { BANNED_PALETTE_CLASSES, ARBITRARY_RADIUS } from "../policy/design.ts";

const RECORD = {
  version: 1,
  siteId: "3f2a6c1e-8a55-4b0c-9a50-1c2f6c1d9e11",
  name: "bright-bakery-4f2a1c",
  url: "https://bright-bakery-4f2a1c.netlify.app",
  adminUrl: "https://app.netlify.com/projects/bright-bakery-4f2a1c",
  title: "Bakery order page",
  createdAt: "2026-11-11T20:41:07.512Z",
  access: "public",
};

test("a version 1 record validates", () => {
  assert.deepEqual(validateSiteRecord(RECORD), []);
});

test("missing version, bad access and a privateReason without private access are refused", () => {
  const noVersion = { ...RECORD } as Record<string, unknown>;
  delete noVersion.version;
  assert.match(validateSiteRecord(noVersion).join(";"), /version must be 1/);
  assert.match(validateSiteRecord({ ...RECORD, access: "secret" }).join(";"), /access is public or private/);
  assert.match(validateSiteRecord({ ...RECORD, privateReason: "person" }).join(";"), /privateReason only applies/);
});

test("included hosting has no adminUrl and carries its appKey", () => {
  const included = {
    version: 1, hosting: "included", appKey: "app-1", siteId: "app-1",
    url: "https://mb-3f9c2a17d04e8b65.netlify.app/", title: "Bakery",
    createdAt: "2026-11-11T20:41:07.512Z", deployState: "ready",
  };
  assert.deepEqual(validateSiteRecord(included), []);
  assert.match(validateSiteRecord({ ...included, adminUrl: "https://app.netlify.com/x" }).join(";"), /no adminUrl/);
  const withoutKey = { ...included } as Record<string, unknown>;
  delete withoutKey.appKey;
  assert.match(validateSiteRecord(withoutKey).join(";"), /carries its appKey/);
});

test("the five canonical labels are the only triage roles, plus wayfinder", () => {
  assert.equal(TRIAGE_LABEL_IDS.length, 5);
  assert.deepEqual(TRIAGE_LABELS.map((label) => label.id), ["needs-triage", "needs-info", "ready-for-agent", "ready-for-human", "wontfix"]);
  assert.ok(isCanonicalLabel("ready-for-agent"));
  assert.ok(isCanonicalLabel("wayfinder:research"));
  assert.ok(!isCanonicalLabel("bug"));
  assert.ok(!isCanonicalLabel("wayfinder:other"));
});

test("ADR-0002's allowlist totals are the documented 33 files / 75 lines", () => {
  assert.equal(UPSTREAM_BRAND_ALLOWLIST.length, UPSTREAM_TOTALS.files);
  assert.equal(UPSTREAM_BRAND_ALLOWLIST.reduce((sum, entry) => sum + entry.lines, 0), UPSTREAM_TOTALS.lines);
});

test("the design policy holds the values DESIGN.md states", () => {
  assert.ok(BANNED_PALETTE_CLASSES.test("bg-gray-500"));
  assert.ok(BANNED_PALETTE_CLASSES.test("text-white"));
  assert.ok(!BANNED_PALETTE_CLASSES.test("bg-panel"));
  assert.ok(ARBITRARY_RADIUS.test("rounded-[10px]"));
  assert.ok(!ARBITRARY_RADIUS.test("rounded-lg"));
});
