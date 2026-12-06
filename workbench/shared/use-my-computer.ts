/** The Use my Mac link older bot messages hold; it shows as plain text. */
export const USE_MY_COMPUTER_URL = "workbench://use-my-computer";
/** The same link in messages written before the scheme changed. */
export const LEGACY_USE_MY_COMPUTER_URL = "openmausbot://use-my-computer";

export function isUseMyComputerUrl(value: string): boolean {
  const link = value.trim().toLowerCase();
  return link === USE_MY_COMPUTER_URL || link === LEGACY_USE_MY_COMPUTER_URL;
}
