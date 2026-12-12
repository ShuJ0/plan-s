/**
 * ADR-0002's whitelist, as data.
 *
 * The ADR carried a 100-line table of "33 files / 75 lines" plus a prose list of
 * upstream domains. Both are checked here: every hit on an upstream brand or an
 * upstream domain must have an entry with a reason, and the line count must be
 * the count the entry declares. Counts only go down without a deliberate edit.
 */

export interface BrandAllowance {
  /** workbench-relative path. */
  path: string;
  /** Matching lines (git grep -c semantics: a line counts once). */
  lines: number;
  reason: string;
}

export const UPSTREAM_BRAND_ALLOWLIST: readonly BrandAllowance[] = [
  { path: "NOTICE", lines: 3, reason: "Apache-2.0 copyright and redistribution notice" },
  { path: "LICENSING.md", lines: 4, reason: "License and trademark statement: the names belong to Supamaus" },
  { path: "CLA.md", lines: 3, reason: "Upstream contributor agreement, verbatim" },
  { path: "public/novnc-NOTICE.txt", lines: 1, reason: "noVNC third-party notice" },
  { path: "build/icon.svg", lines: 1, reason: "Icon title kept unchanged by request" },
  { path: "public/app-icon.svg", lines: 1, reason: "Icon kept at 0613032 by request" },
  { path: "README.md", lines: 1, reason: "Compatibility read of the old launcher marker" },
  { path: "cloudflare/composio-broker/README.md", lines: 2, reason: "Broker history and connector names" },
  { path: "deploy/box/profiles/README.md", lines: 4, reason: "Sandbox profile provenance and license" },
  { path: "deploy/box/profiles/seccomp-omb-home.json", lines: 1, reason: "Upstream profile comment, copied verbatim" },
  { path: "scripts/linux-install-acceptance.mjs", lines: 3, reason: "Upgrade-compatibility fixture for the old launcher marker" },
  { path: "scripts/linux-install-acceptance.test.ts", lines: 2, reason: "Regression assertions for that fixture" },
  { path: "server/tool-schema-profile.ts", lines: 1, reason: "Upstream issue link: the measured source of the 64K tool budget" },
  { path: "shared/package-fixtures/legacy-botmrr.v1.md", lines: 2, reason: "Legacy package fixture: upstream author name" },
  { path: "shared/package-fixtures/legacy-team.v1.json", lines: 1, reason: "Paired v1 fixture: upstream author name" },
  { path: "electron/app-install/launchers.mjs", lines: 2, reason: "Read-only compatibility marker constants" },
  { path: "electron/app-install.node-test.mjs", lines: 5, reason: "Marker recognition regression test" },
  { path: "electron/app-link.node-test.mjs", lines: 1, reason: "Old scheme case-folding regression" },
  { path: "electron/chat-link.node-test.mjs", lines: 1, reason: "Old chat link scheme regression" },
  { path: "src/components/ChatMarkdown.renderers.test.ts", lines: 1, reason: "Old scheme still renders as a chat bubble" },
  { path: "src/lib/thread-refs.test.ts", lines: 2, reason: "Old thread/bot ref parsing regression" },
  { path: "src/locales/vocabulary.test.ts", lines: 4, reason: "Retired-word list: test data, not UI copy" },
  { path: "third_party/app-icons/README.md", lines: 1, reason: "Icon provenance" },
  { path: "third_party/browser/README.md", lines: 5, reason: "Windows vendor build, signature, provenance" },
  { path: "third_party/browser/agent-browser-windows-stdio.patch", lines: 5, reason: "Upstream patch markers, kept reproducible" },
  { path: "third_party/cloudflared/README.md", lines: 3, reason: "cloudflared version and signature record" },
  { path: "third_party/cua-driver/README.md", lines: 6, reason: "Cua Driver redistribution and license" },
  { path: "third_party/cua-driver/THIRD_PARTY_LICENSES.html", lines: 1, reason: "Third-party license compilation title" },
  { path: "third_party/cua-driver/THIRD_PARTY_NOTICES.md", lines: 2, reason: "Cua Driver third-party notices" },
  { path: "third_party/playwright-injected/README.md", lines: 1, reason: "Playwright injection layer provenance" },
  { path: "third_party/playwright-injected/secretInput.ts", lines: 1, reason: "Vendored policy comment" },
  { path: "third_party/provider-icons/README.md", lines: 1, reason: "Provider icon provenance" },
  { path: "third_party/scrcpy/README.md", lines: 3, reason: "scrcpy redistribution notice" },
];

/**
 * Upstream operating domains. Each hit must be a runtime endpoint, a test
 * vector, or provenance text: never a user-facing link.
 */
export interface DomainAllowance {
  /** workbench-relative path or glob ("**" spans folders). */
  pattern: string;
  reason: string;
}

export const UPSTREAM_DOMAINS: readonly DomainAllowance[] = [
  { pattern: "third_party/**", reason: "Third-party provenance and notices" },
  { pattern: "cloudflare/composio-broker/**", reason: "Broker of connected apps: history doc and redirect" },
  { pattern: "deploy/**", reason: "Deployment defaults, all overridable" },
  { pattern: ".well-known/**", reason: "Upstream funding manifest: provenance, not a product entry" },
  { pattern: "scripts/**", reason: "Development-time acceptance scripts and fixtures" },
  { pattern: "**/*.test.ts", reason: "Test that pins URL parsing and rejection" },
  { pattern: "**/*.test.mjs", reason: "Test that pins companion host handling" },
  { pattern: "**/*.node-test.mjs", reason: "Electron regression test for the old markers" },
  { pattern: "src/lib/e2e/**", reason: "E2E relay vectors" },
  { pattern: "shared/skill-burger/fixtures/**", reason: "Skill fixture with an example QA target" },
  { pattern: "electron/companion-account-service.mjs", reason: "Runtime default for the companion control plane, overridable" },
  { pattern: "electron/desktop-companion-client.mjs", reason: "Compatibility host list for installed companions" },
  { pattern: "electron/managed-composio.mjs", reason: "Default broker for managed MCP" },
  { pattern: "electron/launch-probes.mjs", reason: "Classifies browser pages by host; never opens them" },
  { pattern: "src/lib/launch-marks.ts", reason: "Same classification, read-only strings" },
  { pattern: "server/devs-report-send.ts", reason: "Runtime feedback endpoint when OMB_BUG_REPORT_URL is unset" },
  { pattern: "README.md", reason: "Compatibility note for the old launcher marker" },
];

export const UPSTREAM_BRAND_PATTERN = /OpenMausBot|\bMausBot\b/;
export const UPSTREAM_DOMAIN_PATTERN = /(?<![a-z0-9])(?:[a-z0-9-]+\.)*(?:openmausbot|mausbot)\.(?:com|si)\b/i;

/** ADR-0002's acceptance numbers, restated as the totals the check must see. */
export const UPSTREAM_TOTALS = { files: 33, lines: 75 } as const;
