# #172 时区修正：编辑器写 cron + IANA

- 基线：`main@2adbcba`
- 分支：`ticket/172-cron-timezone`
- 结论：票面验收全部有代码与实测证据；只开 PR，不合并、不改 main。
- 实测环境：Node v24.22.3，pnpm 10.33.0；本地进程 `TZ` 非 UTC，`TZ=UTC` 场景由子进程强制 `TZ=UTC` 实测。

## 验收对照

| 验收项 | 实测证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 编辑器建出的 schedule 是 `type: "cron"` 且带 IANA | `src/components/routines/cron-editor.ts` 的 `browserTimeZone()` + `calendarScheduleForEditor()` / `cronScheduleForSimpleChoice()`：daily / weekdays / weekly / custom 都写 `{ type: "cron", expression, timeZone }`。`RoutineCalendarPage.tsx` 的 routine 与 calendar call 都走该路径；旧 `daily` 仅保留读取。测试断言保存的 POST/PATCH body 与浏览器 IANA。 | `pnpm exec vitest run src/components/routines/cron-editor.test.ts src/components/RoutineCalendarPage.simple.test.ts` |
| `TZ=UTC` 进程建 `Asia/Shanghai 09:00` → 下次运行 `01:00Z` | `server/routine-cron-timezone.test.ts` 用 `TZ=UTC` 子进程经真实 `RoutineManager.create()` 创建 `{type:"cron",expression:"0 9 * * *",timeZone:"Asia/Shanghai"}`，`nextRunAt = 2026-12-13T01:00:00.000Z`；旧 daily 对照 `09:00Z`（上海 17:00）。实测见 `tz-utc.json`。 | `pnpm exec vitest run server/routine-cron-timezone.test.ts` |
| 连续三天断言都是 `01:00Z` | 同上，`nextCronRuns(schedule, 2026-12-13T00:00Z, 3)` = `2026-12-13T01:00Z` / `2026-12-14T01:00Z` / `2026-12-15T01:00Z`。 | 同上 |
| `cronPreset` 反向补 `preset → cron`，覆盖每天 / 工作日 / 每周 | `shared/cron-label.ts` 新增 `cronFromPreset()`，覆盖每天、工作日、每周（及月度/年度/第 N 个星期等既有 preset）；`shared/cron-label.test.ts` 做往返断言。 | `pnpm exec vitest run shared/cron-label.test.ts` |
| 旧 `daily` 数据仍可读，并提示「按本机时区」 | 服务端 `RoutineManager` 与 `CalendarCallManager` 继续解析旧 `daily`（旧日历调用测试通过）；前端旧 `daily` 在编辑器和详情抽屉显示 `This older daily schedule follows the local time zone of this device…` / 中文「此旧版每日时间安排按本机时区运行；保存后会写入明确的时区。」，`scheduleLabel` 追加 `local time` /「按本机时区」。 | `pnpm exec vitest run src/components/RoutineCalendarPage.simple.test.ts src/lib/schedule-label.test.ts server/calendar-calls.test.ts server/time-zone.test.ts` |
| 不写时区的 cron 被拒绝 | `normalizeCronSchedule` 要求显式有效 IANA `timeZone`；`shared/routine-schedule.test.ts` 断言缺失 `timeZone` 抛错；`RoutineManager.create` 返回 400；真实 API e2e 对 POST/PATCH 无时区 cron 返回 400 且不落盘；`CalendarCallManager` 同样拒绝；编辑器空时区显示错误且禁用保存。 | `pnpm exec vitest run shared/routine-schedule.test.ts server/routine-cron-timezone.test.ts server/routine-cron.e2e.test.ts server/calendar-calls.test.ts src/components/routines/cron-editor.test.ts` |
| T1 v3 修正：第一个任务为 `once`、不创建 routine；第一个结果前无 routine 创建界面 | 首屏落地直进聊天：`WelcomeFlow.test.ts` 断言无 routine 创建文案、无 `/routines` 请求；现有首任务排程入口 QuickComposer 默认写 `{ type: "once", at }`（`RoutineCalendarPage.ime.test.ts` 断言 POST body）。基线没有 #171 默认任务 UI，本票未新增或改动首任务路径。 | `pnpm exec vitest run src/components/onboarding/WelcomeFlow.test.ts src/components/RoutineCalendarPage.ime.test.ts` |

## 汇总实测结果

- 验收交集 17 个测试文件：**238 passed / 0 failed**（`shared/cron-label`、`shared/routine-schedule`、`server/routine-cron-timezone`、`server/routine-cron.e2e`、`server/calendar-calls` + routes、`cron-editor`、日历编辑器三组、`schedule-label`、`cron-text`、`routine-calendar`、`CalendarEventCard`、`automations`、`WelcomeFlow`）。
- `pnpm typecheck`：通过；`pnpm lint`：0 warnings / 0 errors；`pnpm i18n:check`：19 languages valid；`pnpm check:layers`：OK；`pnpm check:contrast`：OK。
- CI 源守卫测试（file-size ratchet、index-route、store-read、comment-history、locale guards 等）：全部通过。
- `TZ=UTC` 证据原始 JSON：`ai-docs/evidence/172/tz-utc.json`。

## 未合并/未做

- 未合并、未改 main；PR 只开不合并。
- 未跑真机/图形桌面；本票验收是服务端 + 组件/路由测试与子进程实测。
- #171 默认任务尚未在基线实现，v3 的 T1「第一个任务 once」已锁定现有首屏/QuickComposer 行为，后续 #171 落地时需继续保持。
