import { useEffect, useState } from "react";

import {
  MAX_SKILL_REVIEW_STEPS,
  MIN_SKILL_REVIEW_STEPS,
  parseSkillReviewSteps,
  skillAuthoringEnabled,
  skillReviewEnabled,
  skillReviewSteps,
  skillReviewUnavailableEngines,
} from "@/lib/feature-flags";
import { useConfigWrite } from "@/state/config-write-store";
import { t } from "@/lib/i18n";
import { MoreText, SETTINGS_INLINE_INPUT, SettingRow, Switch } from "./SettingsPrimitives";
import { sameFields, sameItems, useStoreSelector } from "@/state/store-select";

export function SkillReviewSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const authoring = skillAuthoringEnabled(state.config);
  const enabled = skillReviewEnabled(state.config);
  const confirmedSteps = skillReviewSteps(state.config);
  const unavailable = useStoreSelector((s) => skillReviewUnavailableEngines(s.bots, s.instances), sameItems);
  const [value, setValue] = useState(String(confirmedSteps));
  const [dirty, setDirty] = useState(false);
  const [rangeError, setRangeError] = useState("");
  const { save: saveConfig, saving, error, clearError } = useConfigWrite({
    dedupe: true,
    errorText: (cause) => cause instanceof Error ? cause.message : t("settings.experimental.error"),
  });
  const shownError = rangeError || error || "";

  useEffect(() => {
    if (!dirty) setValue(String(confirmedSteps));
  }, [confirmedSteps, dirty]);

  const save = async (features: { skillReview?: boolean; skillReviewSteps?: number }) => {
    setRangeError("");
    return (await saveConfig({ method: "PATCH", patch: { features } })) !== null;
  };

  const saveSteps = async () => {
    if (!dirty) return;
    const steps = parseSkillReviewSteps(value);
    if (steps === null) {
      setRangeError(t("settings.experimental.skillReviewStepsRange", { min: MIN_SKILL_REVIEW_STEPS, max: MAX_SKILL_REVIEW_STEPS }));
      return;
    }
    if (await save({ skillReviewSteps: steps })) setDirty(false);
  };

  // Two card rows of the Early features card, in the one row design: the switch, then (while it is on) how many steps
  // come before a review, as an inline field with its unit, like Limits › Stop a group turn after.
  return (
    <div data-testid="skill-review-settings" className="contents">
      <SettingRow title={t("settings.experimental.skillReview")} tag={t("settings.early.tag")}
        subtitle={authoring ? <MoreText short={t("settings.experimental.skillReviewShort")} long={t("settings.experimental.skillReviewDetail")} /> : t("settings.experimental.skillReviewNeedsAuthoring")}
        message={unavailable.length ? <SkillReviewEngineNote engines={unavailable} /> : !enabled && shownError ? <span role="alert" className="text-danger">{shownError}</span> : undefined}>
        <Switch checked={enabled} aria-label={t("settings.experimental.skillReviewAria")} disabled={saving || !authoring}
          onClick={() => void save({ skillReview: !enabled })} />
      </SettingRow>
      {enabled ? (
        <SettingRow title={t("settings.experimental.skillReviewStepsTitle")}
          message={shownError ? <span role="alert" className="text-danger">{shownError}</span> : undefined}>
          <input
            id="skill-review-steps"
            type="number"
            aria-label={t("settings.experimental.skillReviewSteps")}
            min={MIN_SKILL_REVIEW_STEPS}
            max={MAX_SKILL_REVIEW_STEPS}
            step={1}
            inputMode="numeric"
            value={value}
            disabled={saving}
            aria-invalid={Boolean(shownError)}
            onChange={(event) => {
              setValue(event.target.value);
              setDirty(true);
              setRangeError("");
              clearError();
            }}
            onBlur={() => void saveSteps()}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className={SETTINGS_INLINE_INPUT}
          />
          <span className="text-[13px] leading-5 text-ink-secondary">{t("settings.experimental.skillReviewStepsUnit")}</span>
        </SettingRow>
      ) : null}
    </div>
  );
}

export function SkillReviewEngineNote({ engines }: { engines: readonly string[] }) {
  if (!engines.length) return null;
  return (
    <span className="block" data-testid="skill-review-engine-note">
      {t("settings.experimental.skillReviewNoEngine", { engines: engines.join(", ") })}
    </span>
  );
}
