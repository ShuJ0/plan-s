import { t } from "@/lib/i18n";
import { useWindowPlace, windowPlaceName } from "../WindowPlaceTitle";
import { desktop } from "@/lib/desktop";

export type PlaceKind = "computer" | "cloud" | "team" | "server";

export interface SettingsPlace {
  name: string;
  kind: PlaceKind;
  color: string | null;
  /** a renamed workspace of this computer's own draws its initials */
  named: boolean;
}

/** The desktop app's own page for this computer: not a browser, a server's page, or client mode. */
export function pageIsThisComputer(): boolean {
  return typeof window !== "undefined" && desktop()?.app?.ownPage === true && desktop()?.remoteClient?.active !== true;
}

/** The place on screen as Settings names it: the same name as the rail and the title bar, This computer by default. */
export function useSettingsPlace(): SettingsPlace {
  const place = useWindowPlace();
  if (pageIsThisComputer()) {
    const name = place ? windowPlaceName(place, undefined) : t("rail.thisComputer");
    return { name, kind: "computer", color: place?.color ?? null, named: Boolean(place?.profileName) };
  }
  const name = place?.name || (typeof location === "undefined" ? "" : location.host) || t("rail.thisComputer");
  return { name, kind: "server", color: place?.color ?? null, named: true };
}

