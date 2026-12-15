# #181 测试启动去重：同一 fixture 只启动一次

- 基线：`main@d83ed42f502f5f2787e71aa931aaf0305a465056`
- 分支：`ticket/181-test-fixture-dedup`
- PR：https://github.com/ShuJ0/plan-s/pull/227 （只开 PR，未合并，未改 main）
- 代码提交：`3a4bf95`

## 做了什么

`server/testing/verification-fixture.ts`（新）与 `scripts/control-omb-core.ts`：

- 把 fixture 准备与启动拆开：`prepareVerificationServer()` 只创建临时 home、写入初始
  `config.json`、计算密封的 child env / argv；`PreparedVerificationServer.start()` 才启动
  server，且同一对象第二次 `start()` 直接抛错；`abort()` 清理临时目录。
- `launchConfiguredVerificationServer({ env, beforeStart, ... })` 在唯一一次启动前调用
  `beforeStart`，测试可在里面改 `config.json`、写 fixture 文件、调整 env/argv（`addImport()`）。
- `launchVerificationServer()` 原签名与返回类型保持不变，内部改为 `prepare().start()`。
- 未改产品行为；`server/` 只改测试与测试夹具，`scripts/control-omb-core.ts` 是测试 CLI 的夹具启动器。

25 个原本在 setup 阶段先把默认 fixture 启动、用 `waitForExit` 停掉、改
`config.json`/环境/文件后再手动 `spawn(index.ts)` 的测试，全部改为 `beforeStart` 后只启动一次。
按测试调用点统计共消除 64 次初始重复启动（其中 `opencode-variants` 与
`opencode-copilot-efforts` 是需显式 CLI 环境才跑的可选测试，默认跳过）。测试中途为验证
重启语义而做的 restart 保留。

改动文件（25 个测试）：

`acp-context-reports.e2e.test.ts`、`acp-memory-model.e2e.test.ts`、`acp-recovery.e2e.test.ts`、
`antigravity-auth-blip.e2e.test.ts`、`automatic-recovery.e2e.test.ts`、
`chief-shared-department-bot.e2e.test.ts`、`custom-acp-models.e2e.test.ts`、`data/data.e2e.test.ts`、
`deepseek-variants.e2e.test.ts`、`engine-prestart-opened.e2e.test.ts`、
`engine-status-seed.e2e.test.ts`、`full-access-default.e2e.test.ts`、
`limit-handoff.e2e.test.ts`、`limit-reset.e2e.test.ts`、`no-omb-cards.e2e.test.ts`、
`openai-compat-reasoning.e2e.test.ts`、`opencode-copilot-efforts.e2e.test.ts`、
`opencode-variants.e2e.test.ts`、`peer-limit-resend.e2e.test.ts`、`person-stop.e2e.test.ts`、
`room-stop-id.e2e.test.ts`、`routine-recovery.e2e.test.ts`、`session-credentials.e2e.test.ts`、
`sign-in-resume-antigravity.e2e.test.ts`、`workspace-backup-workflow.test.ts`。

## 同一 fixture 单次启动证据

新增回归测试 `workbench/server/testing/verification-fixture.test.ts`（3 条）：

- `editVerificationConfig` / `beforeStart` 改完的配置在只启动一次的 server 中生效
  （`/api/instances` 的 displayName 为改后值），且 `OMB_FIXTURE_LAUNCH_LOG` 只有 1 行；
- 同一 `PreparedVerificationServer` 第二次 `start()` 拒绝；
- `beforeStart` 抛错时 `abort()` 清理 home、不创建日志、不 spawn。

本地实测（同一台 macOS arm64；原始日志见 `ai-docs/evidence/181/local-readings.txt`）：

| 测试文件 | 测试数 | 启动次数 before → after | 本地 Duration before → after | 变化 |
|---|---:|---:|---:|---:|
| `server/acp-context-reports.e2e.test.ts` | 3 | 6 → 3 | 10.33s → 7.23s | -3.10s（-30.0%） |
| `server/automatic-recovery.e2e.test.ts` | 19 | 38 → 19 | 58.55s → 42.98s | -15.57s（-26.6%） |
| `server/limit-reset.e2e.test.ts` | 14 | 消除 14 次初始重复启动 | 128.79s → 120.74s | -8.05s（-6.3%） |

before 侧用临时（未提交）`NODE_OPTIONS --import` boot-marker 统计实际
`server/index.ts` 子进程；after 侧同时用 boot-marker 与
`OMB_FIXTURE_LAUNCH_LOG` 统计。复跑：

```sh
cd workbench
OMB_FIXTURE_LAUNCH_LOG=/tmp/launches.log pnpm exec vitest run server/acp-context-reports.e2e.test.ts
wc -l /tmp/launches.log            # 3
pnpm exec vitest run server/testing/verification-fixture.test.ts
```

## 不改断言语义

对既有测试（排除新回归测试）做 diff 审计：

```sh
git diff d83ed42f..HEAD -- 'workbench/server/*.test.ts' \
  ':(exclude)workbench/server/testing/verification-fixture.test.ts' \
  | grep -E '^[+-].*expect\(' | grep -v 'expect\.poll'
# 输出 0 行
```

移除以 `expect.poll` 写的启动健康等待 15 处，均属于启动方式（启动器已等待
health / engines settled / starter rename）；业务/语义断言未改。

## CI 前后实测

基线（main push，`d83ed42f`）：run
[49535068613](https://github.com/ShuJ0/plan-s/actions/runs/49535068613)，
`2026-12-15T12:00:34Z → 12:18:19Z`，墙钟 **1,065s（17m45s）**；
`preflight` 76s；Linux shard 最长 job 900s（vitest 866.93s），Windows 最长 job 969s。
（#177 20 次采样口径：main success-only p50 1,527s。）

本 PR 代码 head `3a4bf95`：run
[49551339654](https://github.com/ShuJ0/plan-s/actions/runs/49551339654)，
`2026-12-15T13:29:20Z → 13:49:00Z`，墙钟 **1,180s（19m40s）**；31 个 job 全
success、失败项 0，`CI` gate success。`preflight` 69s；最长 job 为
`vitest (windows-latest, shard 1/8)` 947s（它在 13:33:07 才被 runner 调度，比
created 晚 223s）；Linux 最长 job `vitest (ubuntu-latest, shard 2/8)` 843s。
同口径 job 计算时长对比：最长 job 969s → 947s（-22s），最长 Linux job 900s → 843s
（-57s）；主 run 墙钟 1,065s → 1,180s 的 +115s 主要来自 Windows runner 排队
（本次晚 223s，基线晚 83s），不是测试变慢。

**目标 ≤10 分钟（600s）未达成**：墙钟差 **580s**（即使按最长单个 job 947s 计，也差
347s）。原因：#181 删掉的初始重复启动共 64 次，按本地 ~1.3s/次约 80–100s 串行
worker 时间；而整套 CI 的串行 worker 时间约 16,000s，剩余瓶颈是 3,397 个测试文件
各自的 setup/import、其余 ~700 次 fixture 启动及大量 e2e 主体，以及跨 runner 的
分片/排队不均衡。后续项按 #183（进程内 seam、top 50 source-text 替换、分片与
preflight 优化）及共享 per-test fixture 的状态隔离方案处理；不把本票写成达标。

## 未做 / 例外 / 未验

- 其余仍出现 `waitForExit(fixture.child)` 的 23 个文件是**有意保留的多段启动**：
  它们要么先用 API 建 bot/routine/room/webhook，再停服改磁盘上的持久化状态后重启
  （如 `check-work-restart`、`room-recovery`、`routines-startup`、`webhook-restart`、
  `app-settings`、`email-draft-card`、`themes.tool`、`trust-controls`、
  `headless-export-filenames`、`model-variant-return`），要么在测试中段验证重启/崩溃/
  环境切换语义（`routine-recovery`、`full-access-workflows`、`command-allowlist`、
  `safety-floor`、`chat-followups-restart`、`memory-capture-restart`、`grok-handoff`、
  `room-question-tasks`、`routine-unanswered-wait`），或只在 finally 清理
  （`bots-save-crash`、`server-writes`、`skills-for-all-bots`、`teammate-skills`）。
  强改成一次启动会改断言语义或需要合成持久化 ID/状态，按票面要求停下该处并记录。
- `server/session-credentials.e2e.test.ts` 在本机基线 commit 与改动后都因本机
  fake browser/`agent-browser` fixture 环境同样失败（2 failed / 1 passed，基线与改动
  后一致）；不是本次启动方式引入的差异，CI Linux 上由真实运行覆盖。
- 未操作可见桌面/GUI；未跑真实模型/真实引擎长回合；本地未跑 Windows，CI 覆盖 Windows shard。
- 本地测量是单机 apple arm64，不等同 CI 4 vCPU 并发；CI 墙钟以 GitHub Actions 结果为准。
