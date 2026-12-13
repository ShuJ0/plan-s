// Workbench's privacy switches, as config.json keeps them and GET /api/config reports them (docs/analytics.md): Off the
// grid over the two detailed ones.

/** The server's environment variable that turned a switch off for the server and every page of it. */
export type UsageDataForcedBy = "OMB_TELEMETRY" | "DO_NOT_TRACK";
export type DailyCheckinForcedBy = "OMB_DAILY_CHECKIN";
export type OffTheGridForcedBy = "OMB_OFF_THE_GRID";

/**
 * GET /api/config `privacy`. `usageData`: anonymous usage data: page events, the desktop's launch events, @devs feedback
 * and the engines' own telemetry. `favicon`: website icons: an app's remote logo and its site's favicon. `dailyCheckin`:
 * the one anonymous check-in a day. Each is the value in force, after `…ForcedBy`, which is present only while the
 * server's environment holds it off. `offTheGrid`: Workbench sends nothing about the person; every detailed switch is
 * then in force as off, while their own kept choices (`usageDataChoice`, `faviconChoice`, `dailyCheckinChoice`) stay as
 * they were, to come back when it is turned off again. The three are absent from servers older than Off the grid.
 */
export interface PrivacyStatus {
  offTheGrid?: boolean;
  offTheGridForcedBy?: OffTheGridForcedBy;
  usageDataChoice?: boolean;
  faviconChoice?: boolean;
  dailyCheckinChoice?: boolean;
  usageData: boolean;
  usageDataForcedBy?: UsageDataForcedBy;
  /** Absent from servers older than the split; those fetched icons by `usageData`. */
  favicon?: boolean;
  dailyCheckin: boolean;
  dailyCheckinForcedBy?: DailyCheckinForcedBy;
}

/** config.json `privacy`: absent means the install's own default (usage data off for a new install, icons on), and Off
 * the grid absent means off. `favicon` absent migrates from `usageData`, the switch it was split from. */
export interface PrivacyConfig {
  offTheGrid?: boolean;
  usageData?: boolean;
  favicon?: boolean;
  dailyCheckin?: boolean;
}

type Env = Record<string, string | undefined>;

const OFF = new Set(["0", "false", "off", "no"]);
const ON = new Set(["1", "true", "on", "yes"]);
const offValue = (value: string | undefined) => value !== undefined && OFF.has(value.trim().toLowerCase());
const onValue = (value: string | undefined) => value !== undefined && ON.has(value.trim().toLowerCase());
/** DO_NOT_TRACK (consoledonottrack.com): set to anything but empty, "0" or "false". */
const doNotTrack = (value: string | undefined) => value !== undefined && value.trim() !== "" && !offValue(value);

export function usageDataForcedBy(env: Env): UsageDataForcedBy | undefined {
  if (offValue(env.OMB_TELEMETRY)) return "OMB_TELEMETRY";
  if (doNotTrack(env.DO_NOT_TRACK)) return "DO_NOT_TRACK";
  return undefined;
}

/** DO_NOT_TRACK does not turn the check-in off: only OMB_DAILY_CHECKIN=0 does. */
export function dailyCheckinForcedBy(env: Env): DailyCheckinForcedBy | undefined {
  return offValue(env.OMB_DAILY_CHECKIN) ? "OMB_DAILY_CHECKIN" : undefined;
}

/** OMB_OFF_THE_GRID=1 holds Off the grid on for the server and every page of it. */
export function offTheGridForcedBy(env: Env): OffTheGridForcedBy | undefined {
  return onValue(env.OMB_OFF_THE_GRID) ? "OMB_OFF_THE_GRID" : undefined;
}

export function privacyStatus(config: PrivacyConfig | undefined, env: Env): PrivacyStatus {
  const usageForced = usageDataForcedBy(env), checkinForced = dailyCheckinForcedBy(env), gridForced = offTheGridForcedBy(env);
  const offTheGrid = Boolean(gridForced) || config?.offTheGrid === true;
  const usageDataChoice = config?.usageData !== false, dailyCheckinChoice = config?.dailyCheckin !== false;
  // Website icons were split from usage data: a config written before the split keeps that one choice for both.
  const faviconChoice = config?.favicon !== undefined ? config.favicon !== false : usageDataChoice;
  return {
    offTheGrid,
    ...(gridForced ? { offTheGridForcedBy: gridForced } : {}),
    usageDataChoice,
    faviconChoice,
    dailyCheckinChoice,
    usageData: !offTheGrid && !usageForced && usageDataChoice,
    ...(usageForced ? { usageDataForcedBy: usageForced } : {}),
    favicon: !offTheGrid && faviconChoice,
    dailyCheckin: !offTheGrid && !checkinForced && dailyCheckinChoice,
    ...(checkinForced ? { dailyCheckinForcedBy: checkinForced } : {}),
  };
}

/**
 * The one-time migration that splits the old combined switch: `usageData` was "share usage data and fetch website
 * icons", so an existing config keeps that choice for both. A new install (no finished onboarding yet) starts with
 * usage data off and icons on. Returns the config.json patch to save, or null when the split is already there.
 */
export function splitPrivacyChoice(config: { privacy?: PrivacyConfig; onboarding?: { completedAt?: string } }): { privacy: PrivacyConfig } | null {
  const privacy = config.privacy;
  if (privacy?.favicon !== undefined) return null;
  const chosen = privacy?.usageData;
  return { privacy: { ...privacy, usageData: chosen ?? Boolean(config.onboarding?.completedAt), favicon: chosen ?? true } };
}
