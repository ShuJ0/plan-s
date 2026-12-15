# #233 H5 2a 写者切换 + 注入/工具接线 + 旧文件冻结

- 日期：2026-12-16（Asia/Shanghai）
- 基线：`main@85fc47b1faa9123b392531a175d32eeb197c2486`（H1–H4 已合并；旧引擎 tag `memory-v0-file-engine` 指向 `2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`）
- 分支：`ticket/233-h5-writer-switch`
- 实现 commit：`235534da88c31fa66683e740024d3b3ebaa8a4a9`（代码/测试）；预检修复 commit：`fcc64a838922ca8f6fe15d734ffec681c3c3c482`（对齐 ci-retry-list / shard-weights / 未用 locale key 守卫）；清理旧 dream eval commit：`af46068e79b6c0a6fc12fd0c06b1c4d324f5a2f0`；最终 CI 对齐 commit：`08816b890840f1189002abbad2698ca9d5037e34`；Windows 路径守卫修复 commit：`a27f75e4c2174ddb01a79aefa2eb6bf058588b5e；macOS smoke 对齐 commit：`d39121dc64b8a36cc7a0fac5cf03a0fd77f4a1e0``；证据与 README 随后入库；PR head 以 PR 为准
- 运行环境：macOS arm64、Node v24.22.3、Hindsight `1.3.2`（H4 venv，`/version` 回读 `api_version: 1.3.2`）、pg0-embedded PostgreSQL、H4 本地 LLM gateway 接**真实 DeepSeek 账号 grant**（`deepseek-flash`）
- 数据：**全部为合成 fixture**（H3 `createMigrationFixture`；文本带 `（合成测试 #231）`/`（合成测试 #233）` 标记）；Hindsight 数据目录、HOME、runtime 状态目录均在临时目录/证据目录；**未读取、写入或迁移 live `~/.workbench` 或真实用户记忆**。
- 边界：只开 PR，未合并不改 main；未改发布包；未对外发布（H6 2b 验收前保持闸门）。

## 1. 验收矩阵（命令 + commit sha + 原始输出）

| 验收项 | 命令 / 测试 | 真实 / mock | commit | 原始输出 | 结果 |
|---|---|---|---|---|---|
| 写者切换/冻结窗口：切前备份 + 核验 + H3 最终增量导入（零逐 fact 差异、幂等）+ 旧文件前后 checksum 不变 | `HINDSIGHT_API_BIN=… node --experimental-strip-types ../ai-docs/evidence/233/run-h5-e2e.ts --out ../ai-docs/evidence/233/raw`（步骤：fixture → backup/verify → dry-run → importMigration） | **真实 Hindsight 1.3.2** + 本地 embedding/rerank；H3 import 无 LLM 重抽取；fixture 合成 | `235534d` | [switch-import.json](raw/switch-import.json)、[dry-run-report.json](raw/dry-run-report.json)、[backup-create.json](raw/backup-create.json)、[backup-verify.json](raw/backup-verify.json)、[backup-sha256.txt](raw/backup-sha256.txt)、[old-files-before.json](raw/old-files-before.json)、[old-files-after.json](raw/old-files-after.json)、[old-files-diff.json](raw/old-files-diff.json) | 通过：4/4 bank `allOk=true`、第二轮幂等 `idempotent=true`、逐 bank 校验 `totalDifferences=0`；备份 SHA-256 验证通过；旧文件 0 added/0 removed/0 changed（checksum 全一致） |
| 新 fact 写入后下一轮 recall / auto-recall 注入可见（定向 e2e） | 同上 e2e：`memory_remember` scope=everywhere → 等待真实 Hindsight 落库 → `memory_recall` + `autoRecall` 拼装 `RECALL_OPEN/CLOSE` | **真实** Hindsight retain/recall（经 DeepSeek 抽取） | `235534d` | [tools-recall-remember.json](raw/tools-recall-remember.json)、[reflect.json](raw/reflect.json) | 通过：`rememberOk=true`、新 fact 落库 tags=`scope:bot`/observation_scopes 含 `scope:bot`、`recallSeesNewFact=true`、`nextTurnAutoRecallSeesNewFact=true`（含围栏与事实文本）、`autoRecallUnder2_5s=true` |
| turn 注入读 Core memory Page + user bank `about-me`/`preferences`，不含旧 MEMORY.md/topic 索引 | 同上 e2e：`ensureCorePage(mem-scout,{refresh:true})` → `memory_remember(kind=preference)` 写 `preferences` → `runtime.memoryPrompt({botId:"scout",threadId:"t-1"})` | **真实** Hindsight pages/documents（page refresh 经真 DeepSeek） | `235534d` | [core-page.json](raw/core-page.json)、[preferences-document.json](raw/preferences-document.json)、[inject.json](raw/inject.json) | 通过：注入包含 `Core memory — mem-scout`、`About the person`（H3 迁移 about-me 原文「关于我第一行」）、`Preferences`（「回答尽量简短」）；不含 `Your topic notes` / `MEMORY.md` / `memory/travel.md`；读取耗时并行且受 2.5s 超时约束 |
| 五个新工具可调且返回正确：`memory_remember/recall/reflect/forget` + `session_search` | 同上 e2e + `cd workbench && node_modules/.bin/vitest run server/memory`；工具目录/代理单测见下 | e2e 为**真实** Hindsight（reflect 真 DeepSeek）；单测用 Fake Hindsight/本地假 HTTP 验证策略与协议 | `235534d` | [tools-recall-remember.json](raw/tools-recall-remember.json)、[reflect.json](raw/reflect.json)、[chat-retain.json](raw/chat-retain.json)、[forget.json](raw/forget.json)、[unit-tests.txt](raw/unit-tests.txt) | 通过：remember/recall/reflect/forget/session_search 均返回正确结构；`reflectOk=true`（非空真实回复）；`chatRetainIdempotentNoHttp=true` |
| Forget 最小步行通：删除/作废 + 派生刷新 + 验证 + 硬闸门阻止再学习 + 抑制词不进日志 | 同上 e2e：`memory_forget(about:"给猫喂食")` → recall/auto-recall 复查 → 再次 remember 同一事实 | **真实** Hindsight（recall 复查） | `235534d` | [forget.json](raw/forget.json)、[runtime.log](raw/runtime.log) | 通过：`forgetVerified=true`、`forgetNotRecalled=true`、`forgetHardGateBlocksRelearn=true`（blocked）、`suppressedTermNotInLogs=true`；实现修复了真实 Hindsight 下“文档已删后的 fact PATCH 404”竞态（404 视为已删除并继续） |
| Expiry 最小步行通：到期日可见 → 次日 invalidate + 派生刷新 → 不再 recall → restore 可见；非法日期带 warning 保留不失效 | 同上 e2e：`memory_remember(expires_at:"2026-12-16")` → `sweepExpiry("2026-12-17")` → `restoreExpired` → 非法 `2026-02-31` | **真实** Hindsight PATCH/consolidate/pages | `235534d` | [expiry.json](raw/expiry.json) | 通过：`expiryMetaLanded=true`、`expiryVisibleOnDay=true`、`expiryInvalidatedNextDay=true`、`expiryNotRecalledNextDay=true`、`expiryRefreshDerived=true`、`expiryRestoreVisible=true`、`invalidExpiryKeptWithWarning=true` |
| chat 文档普通 retain：确定性幂等 document id、`scope:chat,chat:<tid>`、obs scopes、metadata；`session_search` 普通 recall + messages DB 长文 | 同上 e2e：`retainChatTurn` → `getDocument("chat:t-1:m-user-233")` → `sessionSearch` → 同一 turn 重放 | **真实** Hindsight chat 文档（经 DeepSeek 抽取）；消息长文读取由 e2e 注入内存 MessageStore（单测覆盖接口） | `235534d` | [chat-retain.json](raw/chat-retain.json) | 通过：retained=2、文档 id `chat:t-1:m-user-233`、tags 含 `scope:chat`/`chat:t-1`、facts 带 obs scopes；`sessionSearchFindsChatDoc=true`、`sessionSearchReadsFullMessage=true`；重放 retained=0/skipped=2 且 **HTTP calls 不增加**（账本幂等） |
| 旧文件 checksum 不变、无写 | 同上 e2e 前后 manifest 对比（旧 MEMORY.md/memory/**/profile-learned/about.json/messages.db 等 16 文件） | **真实** 文件系统 checksum（合成 fixture） | `235534d` | [old-files-diff.json](raw/old-files-diff.json)、[old-files-before.json](raw/old-files-before.json)、[old-files-after.json](raw/old-files-after.json) | 通过：`oldFilesUnchangedAfterImport=true`、`oldFilesChecksumUnchanged=true`；0 added/removed/changed |
| 旧引擎写路径全部断、无运行期双写/双查 | 静态+单测：`vitest run server/memory/policy-performance.test.ts`（生产 server 文件扫描：旧 memory 模块 import 0、仅 2a 接线模块 import 新 adapter；旧工具名 grep 0）；`vitest run server/index.test.ts -t "freezes legacy memory|frozen memory/ topic|previews"`；e2e 旧路由断言 | 真实代码扫描 + 真实路由/单测 | `235534d` | [unit-tests.txt](raw/unit-tests.txt)、[typecheck.txt](raw/typecheck.txt)、[lint.txt](raw/lint.txt) | 通过：旧模块（memory-store/journal/upkeep/capture/dream/tidy/organize/entries/topics/forget/move/fact-checks/profile-learned/about-me/recall/recall-disclosure/thread-notes/message-db-memory-index/person-preference/memory-search-text）全部删除；旧 `/api/internal/memory`、`/log` 路由移除；`/api/bots/:id/memory/file` 等旧写路由返回 410 frozen；`ensureWorkspace` 不再创建 `memory/`/`MEMORY.md`；模板/preset/package import 不再写内存种子；`people-about` About me 写入改走 user bank hook；`lending-memory` 旧文件监控移除 |
| 工具面无 `memory_update`/`memory_log`；prompts/skills 旧工具名 grep 0 | `grep -rn "memory_update\|memory_log" server src shared evals --include='*.ts' --include='*.tsx' --include='*.json'`（排除测试负向断言与 evidence） | 静态 grep | `235534d` | [commands.txt](raw/commands.txt) | 通过：生产 server/src/shared/evals 0 命中（仅 `server/memory/tools.test.ts` 与 `http-client.test.ts` 的负向断言保留）；catalog 改为新五工具；`agents-catalog-goldens` 已用 `UPDATE_AGENTS_CATALOG_GOLDENS=1` 重生成并通过 catalog/bridge wire 预算测试 |
| `memoryEnabled=false` 零调用；决策、错误有日志指标；工具面隐藏 | 同上 e2e：关闭 botEnabled 后依次调用 remember/recall/reflect/forget/session_search/autoRecall/memoryPrompt/retainChat，前后 `metrics.httpCalls` 对比；`availableTools(memoryEnabled=0)` | **真实** runtime（未配置/Toggle false 时零 HTTP） | `235534d` | [disabled.json](raw/disabled.json)、[runtime.log](raw/runtime.log) | 通过：`callsAfterDisabled === callsBeforeDisabled`（零新增 HTTP）、所有工具返回 `disabled:true`、`autoRecall=null`、`inject=""`、至少 8 条 `decision=skipped reason=disabled` 日志；禁用时工具面不含五个记忆工具 |
| 回退点：切前快照 + H3 备份/恢复 + 切旧 tag 演练 + 回退前 export | e2e 内置 `scripts/memory-rollback-drill.ts`（停 Hindsight/pg0 后以停止 URL + 临时 pg0 目录运行）；回退前对 4 bank 调 Hindsight `POST …/transfer/export?include_data=true&include_bank_config=true` 下载 ZIP 并记 SHA-256 | **真实** H3 backup/restore/old-tag worktree probe + **真实** Hindsight export | `235534d` | [rollback-drill.json](raw/rollback-drill.json)、[export-before-rollback.json](raw/export-before-rollback.json)、[rollback-export/](raw/rollback-export/) | 通过：rollback drill 5/5 checks true（备份校验、Hindsight health failed/数据移除、恢复文件全 hash 吻合、旧 tag `2b6ce984` 读取摘要一致）、RTO **800ms**（预算 15min）；回退前 4/4 bank export ZIP 生成并记录 bytes/SHA-256 |
| 性能：auto-recall 2.5s 超时与 p95 同口径 200 次实测；helper/gateway 挂或超时不挡首字/回复 | 性能：e2e 内置 200 次 `autoRecall`（固定合成语料/同一 fixture）与基线 `main@85fc47b1` 旧 `buildRecall` 200 次同 fixture 对比；降级：`node ../ai-docs/evidence/233/run-degradation-chat.mjs …`（真实 DeepSeek，`OMB_HINDSIGHT_URL/TOKEN` 指向死端口） | 性能为**真实** Hindsight+本地 embedding；降级为**真实** DeepSeek chat turn + 死 Hindsight/gateway 探针 | `235534d` | [perf-before-autorecall.json](raw/perf-before-autorecall.json)、[perf-after-autorecall.json](raw/perf-after-autorecall.json)、[degradation-chat.json](raw/degradation-chat.json)、[timeout.json](raw/timeout.json) | 见 §4：200/200 non-empty，after p50/p95 = 100.71/103.08ms（预算 2500ms，max 119.85ms）；死 helper 时 3 轮真实 DeepSeek 回复均 `OK`，prompt→首帧 584/356/407ms、总 1418/479/533ms；确认挂起 Hindsight 时 auto-recall 约 2.5s 返回 null、注入 <3.5s 返回空并记 timeout 指标 |
| 未对外发布（H6 2b 验收前保持闸门）/未改发布包/main | `git diff --stat 85fc47b1..HEAD`、PR 仅开不合并；未生成 release/打包产物 | — | `235534d` | 本 PR | 通过：只开 PR；无 release/pak 改动 |

## 2. 本次改动摘要（接线与下线）

**新接线（`workbench/server/memory/`）**
- `runtime.ts`：Hindsight runtime（`baseUrl` + `Authorization: Bearer`；env `OMB_HINDSIGHT_URL`/`OMB_HINDSIGHT_TOKEN` 覆盖 `config.memory.hindsight`），持久化 `suppressed.json`/`ledger.json`/`expiry-index.json` 于 Hindsight 数据目录的本地适配层；`remember/recall/reflect/forget/sessionSearch`、`autoRecall`（2.5s 超时，限长围栏）、`memoryPrompt`（并行有界读取 Core page + user bank `about-me`/`preferences`）、`retainChat`（确定性幂等）、`sweepExpiry/restoreExpired`、`ensureCorePage`（轮询操作）、`writeUserDocument`；指标计数与脱敏日志 `[memory] op=… decision=…`。
- `prompt.ts`：稳定 `How memory works`（Hindsight 版，无 MEMORY.md/200 行/24KB 文案）、`session_search` 提示、recall 围栏渲染。
- `tool-definitions.ts` + `tools.ts`：五工具定义拆分为共享模块供 catalog 使用；偏好写入 user bank 的 `preferences` 文档（append）；forget 对真实 Hindsight 已删文档的 404 做幂等处理。
- `threads.ts` / `disclosure.ts`：recall 线程候选与跨会话披露助手移入 memory 模块。
- 接线：`server/index.ts` 创建 runtime，`autoRecallPrompt`/prompt preview 走 runtime；turn/room runner 注入改 `await memoryPromptFor`；chat turn 完成事件写 chat 文档；每日 expiry sweep 定时器；`routes/internal/tools.ts` 新 `/api/internal/memory-tool`；`routes/internal/checks.ts` 的 `session-search` 改走 chat 文档 recall + messages DB 长文；`routes/bot-memory.ts` 改为 Hindsight 只读/状态路由，旧写路由一律 410 frozen。
- 工具面：`agents-catalog.ts`/`agents-tool-groups.ts`/`agents-bridge.ts`/`agents-call.ts` 切到五新工具，移除 `memory_update`/`memory_log`/旧别名与提示词；catalog/round-trip goldens 重生。
- 旧路径/模块下线：删除 §3 清单的 20 个旧模块与对应旧测试；清理 `chief-of-staff.ts`、`tool-list-budget.ts`、`activity.ts`、`workspace.ts` 旧工具名/旧提示；`thread-notes.ts`/`memory-journal.ts` 调用移除；`ensureWorkspace`/模板/preset/package-import/create-configured-bot 停写旧 memory 种子；`people-about` About me 写入改 user bank；`lending-memory` 停监控冻结旧文件（仅保留工作目录/技能安全锁）。

**范围边界（如实记录）**
- H3 的迁移/导入/备份/回滚工具、H4 的 gateway/冒烟工具是既有基线（`85fc47b1` 已合入），本票**未把它们计入**“替代主链路旧逻辑”的新增行数；本票 diff 也不包含它们。
- `config.ts` 仍保留 `memory.captureQuietMs/tidyHour` 字段仅为旧配置兼容（不再有旧文件维护任务读取）；新增 `memory.hindsight.{baseUrl,token,autoRecallTimeoutMs,requestTimeoutMs}` 可选配置。
- 前端 `MemorySection`/`MemoryPage` 旧文件编辑 UI 尚未重写（属 2b/2c）；其写请求现在全部收到 410 frozen；`NewBotDialog` 模板 memory 编辑器已替换为 Hindsight 说明；`create-configured-bot` 不再发旧 memory 文件写请求。`userProfileSystemPrompt` 的“About the user”段仍以只读方式读取旧 `config.profile.aboutMe`/people About me（写路径已改 Hindsight user bank）；完整 profile 注入迁移列入 2b/2c 未验项。

## 3. 净代码账（`git diff --numstat 85fc47b1..d39121dc64b8a36cc7a0fac5cf03a0fd77f4a1e0；macOS smoke 对齐 commit：`d39121dc64b8a36cc7a0fac5cf03a0fd77f4a1e0``，含全部实现与 CI 对齐 commit）

原始输出见 [raw/numstat.txt](raw/numstat.txt)；按生产/测试/夹具分列（`git diff --numstat`）：

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产代码（`workbench/server|shared|src|electron` 非测试，**不含 golden JSON**；含 `http-contract.json` 路由清单重生） | 83 | +1,954 | -6,651 | **-4,697** |
| 契约 golden 夹具（`agents-catalog-goldens/*.json`） | 5 | +524 | -422 | +102 |
| 生产合计（含 golden） | 88 | +2,478 | -7,073 | **-4,595** |
| 测试（`*.test.ts`/`*.test.tsx`） | 86 | +312 | -9,293 | **-8,981** |
| scripts/testing 守卫与权重（预检修复 + smoke 工具） | 5 | +7 | -27 | -20 |
| evals（工具名同步 + 旧 dream eval 8 文件退役） | 10 | +8 | -657 | -649 |
| **合计（主链路 + 全部 CI 对齐）** | **189** | **+2,805** | **-17,050** | **-14,245** |

- 本票新增的 memory runtime 接线本身：8 个非迁移文件 **+815 / -82**（`runtime.ts 597`、`prompt.ts 83`、`tool-definitions.ts 79`、`threads.ts 27`、`runtime-guard.ts 4`、`index.ts +2`、`policy.ts +4/-1`、`tools.ts +19/-81`）；同票删除旧模块 **20 个文件共 3,367 行**（含 `memory-upkeep 989`、`memory-journal 543`、`memory-store 343`、`memory-capture 362`、`memory-dream 224`、`memory-entries 126`、`memory-topics 188`、`memory-forget 124`、`memory-move 70`、`memory-organize 90`、`memory-tidy 140`、`memory-fact-checks 20`、`profile-learned 170`、`about-me 73`、`recall 207`、`recall-disclosure 37`、`thread-notes 263`、`message-db-memory-index 17`、`person-preference 40`、`memory-search-text 71`）；无旧新双层逻辑并存（静态守卫 + 单测）；删除行数远大于新增，净 -14,245 行（实现 commit 时 -13,290 行；`raw/numstat.txt` 为最新）。
- 证据脚本/README（`ai-docs/evidence/233/`）在随后证据 commit 单列，属测试证据工具，不计入主链路替代新增。

## 4. 性能与降级读数

**auto-recall 200 次同 fixture 对比**（固定合成语料「乌龙茶 偏好 本地记忆 会议 安排」，`H3 fixture`；before = `main@85fc47b1` 旧文件引擎 `buildRecall` 在 fixture 副本上；after = 本 commit `runtime.autoRecall` 对真实 Hindsight 1.3.2 + 本地 embedding/rerank）：

| 指标 | before（旧文件引擎，in-process） | after（真实 Hindsight HTTP） | 预算/判定 |
|---|---:|---:|---|
| calls | 200 | 200 | 200 |
| non-empty | 200 | 200 | — |
| p50 | 0.201 ms | **100.71 ms** | — |
| p95 | 0.233 ms | **103.08 ms** | < 2,500 ms 超时预算（通过）；相对旧 in-process FTS 数值上升（架构 HTTP 跳变，见下） |
| p99 | 0.357 ms | 115.99 ms | — |
| max | 2.014 ms | 119.85 ms | 远低于 2.5s |

- **口径说明（不粉饰）**：H4 记录“auto-recall 无已记录基线”；本票补了同 fixture 200 次对比。旧文件引擎是进程内 SQLite FTS，p95 0.233ms；新链路每次经本地 HTTP 调 Hindsight + 本地 embedding/rerank，p95 103.08ms（含 2 bank 并行 recall + 渲染），**相对旧文件引擎是变慢的**（约两个数量级，但绝对仍 <0.11s，且 200/200 非空、远低于 2.5s 超时）。未声称“相对旧本地 FTS 零退化”；如把“不退化”解释为相对旧 FTS p95，则本票未达，需要 H6 进一步优化或用户裁定口径。
- **挂起/超时降级**：本地挂起 HTTP server 测试：`autoRecall` 约 2.5s 返回 null（`timeoutAutoRecallBounded=true`），`memoryPrompt` <3.5s 返回空（`timeoutInjectionBounded=true`），指标 `timeouts>0` 且日志含 timeout（见 [timeout.json](raw/timeout.json)）。
- **helper/gateway 死时真实聊天**：`degradation-chat.json` 记录 3 轮真实 DeepSeek 对话（`OMB_HINDSIGHT_URL/TOKEN` 指向关闭端口，`/health` 与 gateway URL 均 `fetch failed`）：回复均 `OK`，prompt→首帧 584 / 356 / 407 ms，wall 1667 / 830 / 828 ms；同一脚本 H4 基线（未配置 Hindsight）：首帧 1440 / 411 / 490 ms，wall 3733 / 834 / 834 ms。memory 降级日志显示每次 auto_recall/inject/chat retain 都 `fetch failed` 并记录指标，未阻断首字或回复。
- 测试耗时：`server/memory` 12 files 57 tests + focused batch 54 files 1,493 tests 通过；CI preflight source guards 29 files / 107 passed + 3 todo（[preflight-source-guards.txt](raw/preflight-source-guards.txt)）；typecheck/lint/ai-docs check 全绿（[typecheck.txt](raw/typecheck.txt)、[lint.txt](raw/lint.txt)、[ai-docs-check.txt](raw/ai-docs-check.txt)）。

## 5. 真实 vs 模拟清单

- **真实调用**：Hindsight 1.3.2 daemon（pg0 PostgreSQL、本地 bge-small-en-v1.5 embedding、hs-rerank-1 rerank）；H4 gateway + 真实 DeepSeek 账号 grant（Hindsight retain 抽取、consolidation、reflect、Core page refresh）；H3 `transfer/import` 真实导入与回读校验；`runtime` 所有 HTTP 调用（`Authorization: Bearer` 头随请求发送；本地 1.3.2 daemon 默认未启用服务端 auth 中间件，H4 冒烟亦同）；H3 backup/restore + `memory-v0-file-engine` worktree 旧代码 probe 演练；Hindsight `transfer/export` 真实下载 ZIP；真实 DeepSeek `dsh` 聊天降级探针。
- **模拟/合成**：H3/H5 合成 fixture 文件与文本（全部带标记；无真实用户记忆）；挂起 HTTP server 仅用于超时降级测试；单元测试的 `FakeHindsight`/注入 fetch（验证策略/协议/负向，不替代上述真实 e2e）；旧 tag probe 使用当前仓库 worktree + node_modules 链接。
- **未验/条件**：
  1. 未在 live `~/.workbench` 或真实用户数据上执行切流（按票面只做隔离合成演练）；生产切流需按同一脚本在真实备份副本上复核。
  2. 回退前已真实 export 4 bank ZIP 并记录哈希，但**未验证把该 ZIP 反向导入回旧文件引擎**（Hindsight 归档格式 → 旧文件为人工/脚本回填；窗口期新记忆按 v4 §4.3 视为需回填/可能损失；旧引擎无反向导入脚本）。
  3. `auto-recall` p95 相对旧文件引擎数值上升（见 §4 口径说明），仅保证 2.5s 超时预算与降级不阻断；如要求相对旧 FTS 零退化需另行优化/裁定。
  4. 前端旧 MemorySection/MemoryPage 及 `userProfileSystemPrompt` 旧 About me 只读路径仍待 2b/2c 重写；旧路由写请求 410、旧注入索引已不再进入 Memory 段。
  5. 未跑完整 `vitest run` 全仓（ACP/browser 等无关长测在本地超时/挂起风险，本票跑了 54 个聚焦测试文件 1,493 条 + 多个真实 e2e + 全量 server typecheck + build tsc + oxlint + ai-docs check；全量 CI 以 PR 终态为准）。
  6. `people-about.ts` 的 about.json/profile.json 仍保留 name/email/avatar 读写与 about.json 只读兼容；写入 About me 时会调用 Hindsight user bank hook（未配置 Hindsight 时 hook 为空操作，不写旧文件）。

## 6. 复跑命令

```bash
# 1) 真实 Hindsight 1.3.2 + DeepSeek 网关 + H3 切换/注入/工具/forget/expiry/chat/disabled/timeout/perf/export/rollback 全量 e2e（隔离临时目录）
cd workbench
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api \
HINDSIGHT_HF_HOME=<H4>/.hf-cache \
node --experimental-strip-types ../ai-docs/evidence/233/run-h5-e2e.ts --out ../ai-docs/evidence/233/raw

# 2) 真实 DeepSeek chat + 死 Hindsight/gateway 降级探针
DEAD_PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')
DEAD_PORTS=$DEAD_PORT OMB_HINDSIGHT_URL=http://127.0.0.1:$DEAD_PORT OMB_HINDSIGHT_TOKEN=dead-probe-token \
node ai-docs/evidence/233/run-degradation-chat.mjs ai-docs/evidence/233/raw/degradation-chat.json

# 3) 聚焦单测 / 类型 / lint / 文档检查
cd workbench
node_modules/.bin/vitest run server/memory server/drivers/agents-proxy.test.ts ... # 见 raw/unit-tests.txt（54 files / 1,493 tests）
node_modules/.bin/tsc -p tsconfig.server.json --noEmit && node_modules/.bin/tsc -b --pretty false
node_modules/.bin/oxlint --deny-warnings .
cd .. && node ai-docs/cli.ts check

# 4) 同 fixture 旧基线 auto-recall 200 次（before）
git worktree add --detach /tmp/omb-233-base 85fc47b1
ln -s "$PWD/workbench/node_modules" /tmp/omb-233-base/workbench/node_modules
cp -R ai-docs/evidence/233/raw/fixture /tmp/omb-233-fixture
OMB_DATA_DIR=/tmp/omb-233-fixture node --experimental-strip-types ai-docs/evidence/233/perf-baseline.ts /tmp/omb-233-base/workbench /tmp/perf-before.json 200
git worktree remove --force /tmp/omb-233-base

# 5) 净代码账
git diff --numstat 85fc47b1..d39121dc64b8a36cc7a0fac5cf03a0fd77f4a1e0；macOS smoke 对齐 commit：`d39121dc64b8a36cc7a0fac5cf03a0fd77f4a1e0`
```
