import { SETTINGS_INLINE_INPUT, SettingRow } from "./SettingsPrimitives";
import { cn } from "@/lib/cn";
import { useEffect, useState } from "react";

import {
  MAX_ROOM_TURN_TIMEOUT_MINUTES,
  MIN_ROOM_TURN_TIMEOUT_MINUTES,
  parseRoomTurnTimeoutMinutes,
} from "@/lib/room-turn-timeout";
import { useConfigWrite } from "@/state/config-write-store";
import { t } from "@/lib/i18n";
import { sameFields, useStoreSelector } from "@/state/store-select";

export function RoomTurnTimeoutSettings() {
  const state = useStoreSelector((s) => ({ config: s.config }), sameFields);
  const confirmedMinutes = state.config?.rooms.turnTimeoutMinutes ?? 5;
  const [value, setValue] = useState(String(confirmedMinutes));
  const [dirty, setDirty] = useState(false);
  const [rangeError, setRangeError] = useState("");
  const { save, saving, error, clearError } = useConfigWrite({
    dedupe: true,
    clearErrorOnStart: false,
    errorText: (cause) => cause instanceof Error ? cause.message : t("settings.roomTurns.error"),
  });
  const shownError = rangeError || error || "";

  useEffect(() => {
    if (!dirty) setValue(String(confirmedMinutes));
  }, [confirmedMinutes, dirty]);

  const saveTimeout = async () => {
    if (!dirty) return;
    const parsed = parseRoomTurnTimeoutMinutes(value);
    if (!parsed.ok) {
      setRangeError(t("settings.roomTurns.range"));
      return;
    }
    const config = await save({ patch: { rooms: { turnTimeoutMinutes: parsed.minutes } } });
    if (!config) return;
    setValue(String(config.rooms.turnTimeoutMinutes));
    setDirty(false);
    setRangeError("");
  };

  return (
    <SettingRow title={t("settings.limits.groupTurn")} subtitle={t("settings.limits.groupTurnLine")}
      message={shownError ? <span id="room-turn-timeout-error" role="alert" className="text-danger">{shownError}</span> : undefined}>
      {/* The field and its unit fill the card's 160 px control column, so the field starts where the selects do. */}
      <span className="flex w-[160px] items-center gap-2 text-[13px] leading-5 text-ink-secondary">
        <input
          id="room-turn-timeout"
          type="number"
          min={MIN_ROOM_TURN_TIMEOUT_MINUTES}
          max={MAX_ROOM_TURN_TIMEOUT_MINUTES}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={saving}
          aria-label={t("settings.limits.groupTurn")}
          aria-invalid={Boolean(shownError)}
          title={t("settings.roomTurns.help")}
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
        {t("settings.roomTurns.minutes")}
      </span>
    </SettingRow>
  );
}
