import { brandStatus } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { useStore } from "@/state/store";
import { localDesktopPage } from "./onboarding/WelcomeGate";
import { desktop } from "@/lib/desktop";

export type SchedulePlace = { kind: "cloud" } | { kind: "server" } | { kind: "local"; next: "add-cloud" | "open-cloud" | null };

/** The Cloud plan as this note only needs it: enough to say Free, Paid or signed out. This build has no Cloud plan bridge, so
 * the page itself always passes null; the pure function keeps the shape its callers' tests use. */
type CloudPlanView =
  | { kind: "unknown" } | { kind: "signed-out" } | { kind: "removed" } | { kind: "connecting" }
  | { kind: "free"; invited?: true }
  | { kind: "paid"; label: string; checking?: boolean }
  | { kind: "attention"; label: string | null }
  | { kind: "purchase"; label: string | null }
  | { kind: "unverified"; label: string | null }
  | { kind: "reauth"; label: string | null; reason: string };

/** Whether a free or signed-out page may be offered buying a Cloud. */
const buyOfferAllowed = (view: CloudPlanView): boolean => view.kind === "signed-out" || (view.kind === "free" && !view.invited);

export function schedulePlace({ cloudHome, local, plan, ready, offersAllowed }: {
  cloudHome: boolean; local: boolean; plan: CloudPlanView | null; ready: boolean; offersAllowed: boolean;
}): SchedulePlace {
  if (cloudHome) return { kind: "cloud" };
  if (!local) return { kind: "server" };
  if (plan?.kind === "paid") return { kind: "local", next: ready ? "open-cloud" : null };
  return { kind: "local", next: plan && offersAllowed && buyOfferAllowed(plan) ? "add-cloud" : null };
}

export function RoutineScheduleNote() {
  const { state, dispatch } = useStore();
  const local = localDesktopPage() && desktop()?.remoteClient?.active !== true;
  const place = schedulePlace({ cloudHome: state.config?.cloudHome === true, local, plan: null, ready: false,
    offersAllowed: brandStatus().source !== "file" });
  const link = "text-left underline underline-offset-2 hover:text-ink";
  return <p data-routine-schedule-note={place.kind === "local" ? place.next ?? "local" : place.kind} className="text-[11px] leading-relaxed text-ink-secondary">
    {place.kind === "cloud" ? t("routines.scheduleNote.cloud") : place.kind === "server" ? t("routines.scheduleNote.server") : <>
      {t("routines.scheduleNote.local")}
      {place.next === "add-cloud" && <> <button type="button" className={link} onClick={() => dispatch({ type: "openCloudAdd", source: "app_routines" })}>{t("routines.scheduleNote.addCloud")}</button></>}
    </>}
  </p>;
}
