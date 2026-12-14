import { cronFromPreset, cronPreset } from "../../../shared/cron-label";
import { normalizeCronSchedule, nextCronRuns, type RoutineCronSchedule } from "../../../shared/routine-schedule";
import { t } from "@/lib/i18n";
import { toLocalDateInput, toLocalTimeInput } from "@/lib/routine-calendar";

export type CronChoice = "monthly" | "yearly" | "cron";
export type CronDraft = { expression: string; timeZone: string; day: string; month: string; time: string };
export const isCronChoice = (choice: string): choice is CronChoice => ["monthly", "yearly", "cron"].includes(choice);

export type SimpleCronChoice = "daily" | "weekdays" | "weekly" | "custom";
export type CalendarRecurrenceChoice = "none" | SimpleCronChoice;

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A saved browser-zone cron that the simple repeat controls can show and edit without losing its wall clock. */
export function simpleCronFor(
  schedule: RoutineCronSchedule,
  timeZone = browserTimeZone(),
): { choice: SimpleCronChoice; time: string; weekdays: number[] } | null {
  if (schedule.timeZone !== timeZone) return null;
  const preset = cronPreset(schedule.expression);
  if (preset?.kind === "everyDay") return { choice: "daily", time: preset.time, weekdays: [0, 1, 2, 3, 4, 5, 6] };
  if (preset?.kind === "weekdays") return { choice: "weekdays", time: preset.time, weekdays: [1, 2, 3, 4, 5] };
  if (preset?.kind === "weekly") return { choice: "weekly", time: preset.time, weekdays: [preset.weekday] };
  const [minute, hour, day, month, weekday, extra] = schedule.expression.trim().split(/\s+/);
  if (extra !== undefined || day !== "*" || month !== "*" || !/^\d+$/.test(minute ?? "") || !/^\d+$/.test(hour ?? "")) return null;
  const hours = Number(hour), minutes = Number(minute);
  const days = weekday?.split(",").map(Number) ?? [];
  if (hours > 23 || minutes > 59 || !days.length || days.some((value) => !Number.isInteger(value) || value < 0 || value > 6)) return null;
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.join(",") !== weekday) return null;
  return { choice: "custom", time: `${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")}`, weekdays: sorted };
}

export function cronScheduleForSimpleChoice(
  choice: SimpleCronChoice,
  time: string,
  weekdays: number[],
  timeZone = browserTimeZone(),
): RoutineCronSchedule {
  const [hour, minute] = time.split(":").map(Number);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error(t("routines.cron.chooseTime"));
  }
  const expression = choice === "daily"
    ? cronFromPreset({ kind: "everyDay", time })
    : choice === "weekdays"
      ? cronFromPreset({ kind: "weekdays", time })
      : choice === "weekly"
        ? cronFromPreset({ kind: "weekly", weekday: weekdays[0] ?? 0, time })
        : `${minute} ${hour} * * ${[...new Set(weekdays)].sort((a, b) => a - b).join(",")}`;
  return normalizeCronSchedule({ type: "cron", expression, timeZone });
}

export function calendarScheduleForEditor(
  choice: CalendarRecurrenceChoice,
  at: number,
  weekdays: number[],
): { type: "once"; at: number } | RoutineCronSchedule {
  if (choice === "none") return { type: "once", at };
  const selected = choice === "daily"
    ? [0, 1, 2, 3, 4, 5, 6]
    : choice === "weekdays"
      ? [1, 2, 3, 4, 5]
      : choice === "weekly"
        ? [new Date(at).getDay()]
        : weekdays;
  return cronScheduleForSimpleChoice(choice, toLocalTimeInput(at), [...selected].sort());
}

export function localDateForWeekday(at: number, weekday: number): string {
  const date = new Date(at);
  date.setDate(date.getDate() + weekday - date.getDay());
  return toLocalDateInput(date.getTime());
}

function presetParts(expression: string) {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [minute, hour, day, month, weekday] = parts;
  if (!/^\d+$/.test(minute) || Number(minute) > 59 || !/^\d+$/.test(hour) || Number(hour) > 23
    || !(day === "L" || /^\d+$/.test(day) && Number(day) >= 1 && Number(day) <= 31)
    || !(month === "*" || /^\d+$/.test(month) && Number(month) >= 1 && Number(month) <= 12)
    || weekday !== "*") return null;
  return { day: day === "L" ? day : String(Number(day)), month, time: `${String(Number(hour)).padStart(2, "0")}:${String(Number(minute)).padStart(2, "0")}` };
}

export function cronChoiceFor(schedule: RoutineCronSchedule): CronChoice {
  const preset = presetParts(schedule.expression);
  return !preset ? "cron" : preset.month === "*" ? "monthly" : "yearly";
}

export function cronDraftFor(schedule: RoutineCronSchedule | undefined, at: number): CronDraft {
  const timeZone = schedule?.timeZone ?? browserTimeZone();
  const preset = schedule && presetParts(schedule.expression);
  // An existing schedule's wall clock belongs to its zone, not this browser's.
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  }
  const part = (name: string) => parts.find((value) => value.type === name)!.value;
  const time = preset?.time ?? `${part("hour")}:${part("minute")}`;
  const day = preset?.day ?? part("day");
  return {
    expression: schedule?.expression ?? `${Number(time.slice(3))} ${Number(time.slice(0, 2))} ${day} * *`,
    timeZone, day, month: preset && preset.month !== "*" ? String(Number(preset.month)) : part("month"), time,
  };
}

export function cronEditorValue(choice: CronChoice, draft: CronDraft, after: number, unchanged?: RoutineCronSchedule) {
  try {
    if (choice !== "cron" && !/^\d{2}:\d{2}$/.test(draft.time)) throw new Error(t("routines.cron.chooseTime"));
    const [hour, minute] = draft.time.split(":");
    const proposed: RoutineCronSchedule = unchanged ?? {
      type: "cron", timeZone: draft.timeZone,
      expression: choice === "cron" ? draft.expression : `${Number(minute)} ${Number(hour)} ${draft.day} ${choice === "yearly" ? draft.month : "*"} *`,
    };
    const normalized = normalizeCronSchedule(proposed, after);
    // Unrelated edits must preserve arbitrary expressions and their zone exactly.
    return { schedule: unchanged ?? normalized, runs: nextCronRuns(normalized, after, 3), error: "" };
  } catch (error) {
    return { schedule: null, runs: [], error: error instanceof Error ? error.message : String(error) };
  }
}
