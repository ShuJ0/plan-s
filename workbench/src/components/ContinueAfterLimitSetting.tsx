import { useConfigWrite } from "@/state/config-write-store";
import { t } from "@/lib/i18n";
import { continueAfterLimitEnabled } from "@/lib/feature-flags";
import { SettingRow, SettingsRows, Switch } from "./SettingsPrimitives";
import { useStoreSelector } from "@/state/store-select";

/** One switch: a turn that stops on a usage limit with a known reset sets up its own "continue when the limit resets". */
export function ContinueAfterLimitSetting() {
  const config = useStoreSelector((s) => s.config);
  const { save, saving, error } = useConfigWrite({ dedupe: true });
  const enabled = continueAfterLimitEnabled(config);
  const failed = error !== null;

  const toggle = () => {
    void save({ method: "PATCH", patch: { features: { continueAfterLimit: !enabled } } });
  };

  return (
    <SettingsRows>
      <SettingRow title={t("settings.continueAfterLimit.title")} subtitle={t("settings.continueAfterLimit.desc")}
        message={failed ? <span role="alert" className="text-danger">{t("settings.continueAfterLimit.error")}</span> : undefined}>
        <Switch checked={enabled} disabled={saving || !config} aria-label={t("settings.continueAfterLimit.title")} onClick={() => void toggle()} />
      </SettingRow>
    </SettingsRows>
  );
}
