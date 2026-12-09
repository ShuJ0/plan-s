import { shareLearnedSkillsMode, skillAuthoringEnabled, skillsLibraryEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import { useConfigWrite } from "@/state/config-write-store";
import { SkillReviewSettings } from "./SkillReviewSettings";
import { MoreText, Segmented, SettingRow } from "./SettingsPrimitives";
import { sameFields, useStoreSelector } from "@/state/store-select";

const MODES = [
  { value: "off", label: "settings.experimental.shareSkillsOff" },
  { value: "ask", label: "settings.experimental.shareSkillsAsk" },
  { value: "auto", label: "settings.experimental.shareSkillsAuto" },
] as const;

export function ShareLearnedSkillsSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const { save, saving, error } = useConfigWrite({
    dedupe: true,
    errorText: (cause) => cause instanceof Error ? cause.message : t("settings.experimental.error"),
  });
  if (!skillsLibraryEnabled(state.config)) return null;
  const authoring = skillAuthoringEnabled(state.config);
  const mode = shareLearnedSkillsMode(state.config);

  const choose = (next: (typeof MODES)[number]["value"]) => {
    if (next === mode) return;
    void save({ method: "PATCH", patch: { features: { shareLearnedSkills: next } } });
  };

  return (
    <div data-testid="share-learned-skills-settings" className="contents">
      <SettingRow title={t("settings.experimental.shareSkills")} tag={t("settings.early.tag")}
        subtitle={authoring ? <MoreText short={t("settings.experimental.shareSkillsShort")} long={t("settings.experimental.shareSkillsDetail")} /> : t("settings.experimental.shareSkillsNeedsAuthoring")}
        message={error ? <span role="alert" className="text-danger">{error}</span> : undefined}>
        <Segmented value={mode} label={t("settings.experimental.shareSkillsAria")} disabled={saving || !authoring} onChange={(next) => void choose(next)}
          options={MODES.map((option) => ({ value: option.value, label: t(option.label) }))} />
      </SettingRow>
    </div>
  );
}

export function LearnedSkillsSettings() {
  return (
    <>
      <SkillReviewSettings />
      <ShareLearnedSkillsSettings />
    </>
  );
}
