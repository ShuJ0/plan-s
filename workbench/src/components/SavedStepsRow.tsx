import { savedStepsEnabled, savedStepsHere } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import { useConfigWrite } from "@/state/config-write-store";
import { useStoreSelector } from "@/state/store-select";
import { SettingRow, Switch } from "./SettingsPrimitives";

export function SavedStepsRow() {
  const config = useStoreSelector((state) => state.config);
  const on = savedStepsEnabled(config);
  const { save, saving, error } = useConfigWrite({
    dedupe: true,
    errorText: (cause) => cause instanceof Error ? cause.message : t("settings.savedSteps.error"),
  });

  if (!savedStepsHere(config)) return null;
  const toggle = () => {
    void save({ method: "PATCH", patch: { features: { savedSteps: !on } } });
  };

  return (
    <SettingRow title={t("settings.savedSteps.title")} subtitle={t("settings.savedSteps.subtitle")}>
      <div className="flex flex-col items-end gap-1">
        <Switch checked={on} disabled={saving} aria-label={t("settings.savedSteps.aria")} onClick={toggle} />
        {error && <span role="alert" className="text-[12px] text-danger">{error}</span>}
      </div>
    </SettingRow>
  );
}
