import { FIELD_EDGE } from "./SettingsPrimitives";
import { useEffect, useRef, useState } from "react";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { fetchAboutMe, fetchLearnedFacts, removeLearnedFact, saveAboutMe, type LearnedFact } from "@/lib/memory";
import { sameFields, useStoreSelector } from "@/state/store-select";

export function AboutMeSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const team = Boolean(state.config?.team);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "saving" | "saved" | "error">("loading");
  const [learned, setLearned] = useState<LearnedFact[]>([]);
  const [learnedBusy, setLearnedBusy] = useState<string | null>(null);
  const [learnedError, setLearnedError] = useState(false);
  const loadedTeam = useRef<boolean | null>(null);

  useEffect(() => {
    let live = true;
    setStatus("loading");
    const load = team
      ? api<{ aboutMe?: string }>("/api/me").then((result) => typeof result.aboutMe === "string" ? result.aboutMe : "")
      : fetchAboutMe();
    load.then((text) => {
      if (!live) return;
      loadedTeam.current = team;
      setValue(text);
      setSaved(text);
      setStatus("idle");
    }, () => { if (live) setStatus("error"); });
    fetchLearnedFacts().then((facts) => { if (live) setLearned(facts); }, () => undefined);
    return () => { live = false; };
  }, [team]);

  const save = async (next: string) => {
    if (loadedTeam.current === null || next === saved) return;
    setStatus("saving");
    try {
      let stored: string;
      if (team) {
        const result = await api<{ aboutMe?: string }>("/api/me", { method: "PUT", body: JSON.stringify({ aboutMe: next }) });
        stored = typeof result.aboutMe === "string" ? result.aboutMe : next;
      } else {
        stored = await saveAboutMe(next);
      }
      setSaved(stored);
      setValue(stored);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  };

  const removeLearned = async (id: string) => {
    setLearnedBusy(id);
    setLearnedError(false);
    try {
      const result = await removeLearnedFact(id);
      setLearned(result.learned);
      if (typeof result.aboutMe === "string") {
        setValue(result.aboutMe);
        setSaved(result.aboutMe);
      }
    } catch {
      setLearnedError(true);
    } finally {
      setLearnedBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="profile-about-me" title={t("settings.profile.aboutMeHelp")} className="text-[13px] font-medium leading-[18px] text-ink">{t("settings.profile.aboutMe")}</label>
      <textarea id="profile-about-me" value={value} rows={5} maxLength={team ? 4_000 : 24_000}
        onChange={(event) => { setValue(event.target.value); setStatus("idle"); }}
        onBlur={() => void save(value)}
        placeholder={t("settings.profile.aboutMeHelp")}
        className={`min-h-[96px] w-full resize-none rounded-lg ${FIELD_EDGE} bg-app px-2 py-1.5 text-[13px] leading-5 text-ink placeholder:text-ink-tertiary focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus`}
      />
      {learned.length > 0 && (
        <div className="mt-1 rounded-lg border border-hairline/40 bg-inset p-3">
          <div className="text-[13px] font-medium text-ink">{t("settings.profile.learned.title")}</div>
          <p className="mt-0.5 text-[12px] text-ink-secondary">{t("settings.profile.learned.hint")}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {learned.map((fact) => (
              <li key={fact.id} className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                <span className="min-w-0 flex-1">
                  {fact.text}{" "}
                  <span className="text-[12px] text-ink-secondary">{t("settings.profile.learned.from", { name: fact.botName })}</span>
                </span>
                <button type="button" disabled={learnedBusy === fact.id} onClick={() => void removeLearned(fact.id)}
                  className="rounded-md px-2 py-1 text-[13px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-50">
                  {t("settings.profile.learned.remove")}
                </button>
              </li>
            ))}
          </ul>
          {learnedError && <div className="mt-2 text-[12px] text-danger">{t("settings.profile.learned.error")}</div>}
        </div>
      )}
      <div className="text-[12px] leading-4 empty:hidden" role="status">
        {status === "saving" && <span className="text-ink-secondary">{t("settings.profile.saving")}</span>}
        {status === "saved" && <span className="text-success">{t("settings.profile.saved")}</span>}
        {status === "error" && <span className="text-danger">{t("settings.profile.saveError")} {" "}
          <button type="button" onClick={() => void save(value)} className="underline">{t("settings.profile.retry")}</button>
        </span>}
      </div>
    </div>
  );
}
