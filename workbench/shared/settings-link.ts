/** A link in a chat line that opens one page of Settings: `workbench://settings/<page>`. */
export const SETTINGS_LINK_PREFIX = "workbench://settings/";
/** Settings links in messages written before the scheme changed. */
export const LEGACY_SETTINGS_LINK_PREFIXES = ["openmausbot://settings/"];

export const settingsLink = (page: string): string => `${SETTINGS_LINK_PREFIX}${page}`;

/** The page a settings link names, or null for any other address. */
export function settingsLinkPage(href: string): string | null {
  const value = href.trim();
  const lower = value.toLowerCase();
  const prefix = [SETTINGS_LINK_PREFIX, ...LEGACY_SETTINGS_LINK_PREFIXES].find((candidate) => lower.startsWith(candidate));
  if (!prefix) return null;
  const page = value.slice(prefix.length);
  return /^[a-z]{2,32}$/.test(page) ? page : null;
}
