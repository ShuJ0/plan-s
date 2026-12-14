import { describe, expect, it } from "vitest";

import { cronFromPreset, cronPreset, type CronPreset } from "./cron-label.ts";

const preset = (value: CronPreset) => value;

describe("familiar cron presets both ways", () => {
  it.each([
    [preset({ kind: "everyDay", time: "09:00" }), "0 9 * * *"],
    [preset({ kind: "weekdays", time: "09:30" }), "30 9 * * 1-5"],
    [preset({ kind: "weekly", weekday: 5, time: "17:30" }), "30 17 * * 5"],
    [preset({ kind: "weekly", weekday: 0, time: "08:05" }), "5 8 * * 0"],
    [preset({ kind: "monthlyDay", day: 15, time: "14:45" }), "45 14 15 * *"],
    [preset({ kind: "monthlyLastDay", time: "18:00" }), "0 18 L * *"],
    [preset({ kind: "yearly", month: 11, day: 25, time: "07:15" }), "15 7 25 12 *"],
    [preset({ kind: "monthlyNth", nth: "last", weekday: 6, time: "10:00" }), "0 10 * * 6#L"],
  ] as const)("turns %o into %s and reads the same preset back", (value, expression) => {
    expect(cronFromPreset(value)).toBe(expression);
    expect(cronPreset(expression)).toEqual(value);
  });
});
