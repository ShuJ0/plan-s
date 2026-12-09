import { SETTINGS_INLINE_INPUT, SettingRow } from "./SettingsPrimitives";
import { cn } from "@/lib/cn";
import { useEffect, useState } from "react";

import {
  MAX_MCP_CALL_TIMEOUT_MINUTES,
  MIN_MCP_CALL_TIMEOUT_MINUTES,
  mcpCallTimeoutMinutes,
  parseMcpCallTimeoutMinutes,
} from "@/lib/mcp-call-timeout";
import { useConfigWrite } from "@/state/config-write-store";
import { t } from "@/lib/i18n";
import { sameFields, useStoreSelector } from "@/state/store-select";

export function McpCallTimeoutSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const confirmedMinutes = mcpCallTimeoutMinutes(state.config);
  const [value, setValue] = useState(String(confirmedMinutes));
  const [dirty, setDirty] = useState(false);
  const [rangeError, setRangeError] = useState("");
  const { save, saving, error, clearError } = useConfigWrite({
    dedupe: true,
    clearErrorOnStart: false,
    errorText: (cause) => cause instanceof Error ? cause.message : t("settings.mcpCalls.error"),
  });
  const shownError = rangeError || error || "";

  useEffect(() => {
    if (!dirty) setValue(String(confirmedMinutes));
  }, [confirmedMinutes, dirty]);

  const saveTimeout = async () => {
    if (!dirty) return;
    const parsed = parseMcpCallTimeoutMinutes(value);
    if (!parsed.ok) {
      setRangeError(t("settings.mcpCalls.range"));
      return;
    }
    const config = await save({ patch: { mcp: { callTimeoutMinutes: parsed.minutes } } });
    if (!config) return;
    setValue(String(mcpCallTimeoutMinutes(config)));
    setDirty(false);
    setRangeError("");
  };

  return (
    <SettingRow title={t("settings.limits.toolTime")} subtitle={t("settings.limits.toolTimeLine")}
      message={shownError ? <span id="mcp-call-timeout-error" role="alert" className="text-danger">{shownError}</span> : undefined}>
      {/* The field and its unit fill the card's 160 px control column, so the field starts where the selects do. */}
      <span className="flex w-[160px] items-center gap-2 text-[13px] leading-5 text-ink-secondary">
        <input
          id="mcp-call-timeout"
          type="number"
          min={MIN_MCP_CALL_TIMEOUT_MINUTES}
          max={MAX_MCP_CALL_TIMEOUT_MINUTES}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={saving}
          aria-label={t("settings.limits.toolTime")}
          aria-invalid={Boolean(shownError)}
          aria-describedby={shownError ? "mcp-call-timeout-error" : undefined}
          title={t("settings.mcpCalls.help")}
          onChange={(event) => {
            setValue(event.target.value);
            setDirty(true);
            setRangeError("");
            clearError();
          }}
          onBlur={() => void saveTimeout()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className={cn(SETTINGS_INLINE_INPUT, "w-auto min-w-0 flex-1", shownError && "border-danger/60")}
        />
        {t("settings.mcpCalls.minutes")}
      </span>
    </SettingRow>
  );
}
