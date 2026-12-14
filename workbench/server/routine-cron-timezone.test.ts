import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workbenchRoot = fileURLToPath(new URL("../", import.meta.url));

function createInUtcProcess() {
  const script = `
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoutineManager } from "./server/routines.ts";
import { nextCronRuns } from "./shared/routine-schedule.ts";
const dir = mkdtempSync(join(tmpdir(), "omb-172-tz-"));
const now = Date.parse("2026-12-13T00:00:00Z");
const manager = new RoutineManager({
  file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready", goalState: () => "ready",
  createTask: () => ({ threadId: "thread-1" }), createGoalTask: () => ({ threadId: "goal-1" }),
  startTurn: async () => {}, startGoal: async () => {}, interruptTurn: async () => {}, interruptGoal: async () => {},
});
const schedule = { type: "cron", expression: "0 9 * * *", timeZone: "Asia/Shanghai" };
const routine = manager.create({ name: "Shanghai 9am", prompt: "Say hi", botId: "b1", schedule });
const daily = manager.create({ name: "Legacy daily 9am", prompt: "Say hi", botId: "b1", schedule: { type: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } });
let missingZone;
try { manager.create({ name: "No zone", prompt: "Say hi", botId: "b1", schedule: { type: "cron", expression: "0 9 * * *" } }); }
catch (error) { missingZone = { status: error.status, message: error.message }; }
console.log(JSON.stringify({
  tz: process.env.TZ, localHour: new Date(now).getHours(),
  nextRunAt: new Date(routine.nextRunAt).toISOString(), runs: nextCronRuns(schedule, now, 3).map((at) => new Date(at).toISOString()),
  legacyDailyNextRunAt: new Date(daily.nextRunAt).toISOString(), missingZone,
}));
rmSync(dir, { recursive: true, force: true });
`;
  return JSON.parse(execFileSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script], {
    cwd: workbenchRoot,
    env: { ...process.env, TZ: "UTC" },
    encoding: "utf8",
  }));
}

describe("#172 timezone fix", () => {
  it("creates Asia/Shanghai 09:00 in a TZ=UTC process and schedules 01:00Z for three consecutive days", () => {
    const result = createInUtcProcess();
    expect(result.tz).toBe("UTC");
    expect(result.localHour).toBe(0);
    expect(result.nextRunAt).toBe("2026-12-13T01:00:00.000Z");
    expect(result.runs).toEqual([
      "2026-12-13T01:00:00.000Z",
      "2026-12-14T01:00:00.000Z",
      "2026-12-15T01:00:00.000Z",
    ]);
    expect(result.legacyDailyNextRunAt).toBe("2026-12-13T09:00:00.000Z");
    expect(result.missingZone).toMatchObject({ status: 400 });
    expect(result.missingZone.message).toMatch(/IANA timezone/);
  });
});
