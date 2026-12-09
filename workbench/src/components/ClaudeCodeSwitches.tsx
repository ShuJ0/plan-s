import { claudeUserMcpEnabled, claudeUserSkillsEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useConfigWrite } from "@/state/config-write-store";
import { useStoreSelector } from "@/state/store-select";
import { Switch } from "./SettingsPrimitives";

type Feature = "claudeUserMcp" | "claudeUserSkills";

function ClaudeConfigSwitch({ feature, enabled, prefix }: { feature: Feature; enabled: boolean; prefix: "mcp.claude" | "mcp.claudeSkills" }) {
  const { save, saving, error } = useConfigWrite({ dedupe: true });
  const failed = error !== null;

  const toggle = () => {
    void save({ method: "PATCH", patch: { features: { [feature]: !enabled } } });
  };

  return (
    <div className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-hairline/50 bg-card px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-ink">{t(`${prefix}.title` as LocaleKey)}</div>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">{t(`${prefix}.desc` as LocaleKey)}</p>
        {failed && <p role="alert" className="mt-1 text-[12px] text-danger">{t("mcp.claude.error")}</p>}
      </div>
      <Switch
        checked={enabled}
        aria-label={t(`${prefix}.aria` as LocaleKey)}
        disabled={saving}
        onClick={() => void toggle()}
        className="mt-0.5 shrink-0 disabled:cursor-wait disabled:opacity-50"
      />
    </div>
  );
}

/** What Claude bots take from this machine's own Claude Code setup: its MCP servers, and its skills. */
export function ClaudeCodeSwitches() {
  const config = useStoreSelector((s) => s.config);
  return (
    <>
      <ClaudeConfigSwitch feature="claudeUserMcp" enabled={claudeUserMcpEnabled(config)} prefix="mcp.claude" />
      <ClaudeConfigSwitch feature="claudeUserSkills" enabled={claudeUserSkillsEnabled(config)} prefix="mcp.claudeSkills" />
    </>
  );
}
