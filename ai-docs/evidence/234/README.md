# #234 H6 2b auto-recall / chat 文档 / session_search + 硬场景验收（发布闸门）

- 日期：2026-12-16（Asia/Shanghai）
- 基线：`main@c352d416cb56284ec4b22312bc0804a235cc3f26`（H5 #233 已合并）；旧文件引擎 tag：`memory-v0-file-engine`@`2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`
- 分支：`ticket/234-h6-auto-recall-e2e`（PR #246，只开 PR，未合并/未改 main/未改发布包/未对外发布）
- 实现 commits：初版 `8b5b5ab`；注释修复 `d7fd7f4`；H6 复审修复：性能并行/缓存 `8eb2959` + `29704e6` + `c97c211` + `9cb038f`，learned 辅助压缩 `cbe654a`（最终代码 HEAD，e2e/rollback 在本 commit 复跑；chat-perf 在 `9cb038f` 实测，`cbe654a` 仅压缩 learned 辅助函数、不在 chat 热路径）；证据随后入库
- 运行环境：macOS arm64、Node v24.22.3、Hindsight `1.3.2`（H4 venv，`/version` 回读 `api_version: 1.3.2`）、pg0-embedded PostgreSQL 18.7.0、H4 本地 LLM gateway 接**真实 DeepSeek 账号 grant**（`deepseek-flash`）、本地 embedding `BAAI/bge-small-en-v1.5` + rerank `hs-rerank-1`
- 数据：**全部为合成 fixture / 合成文本**（带 `（合成测试 #234）`/`（合成测试 #231）` 标记）；Hindsight 数据目录、HOME、runtime 状态目录均为隔离临时目录；**未读取、写入或迁移 live `~/.workbench` 或真实用户记忆**

## 0. 对上轮顾问验收意见的闭合（v2）

| 顾问意见 | 本版处理 | 证据 |
|---|---|---|
| ① H5 遗留回退闭环演练未做 | **已补真实闭环演练**：切流写入新记忆 → `transfer/export` → 停 Hindsight 并删除其 pg0 存储 → 恢复切前备份（逐文件 hash 匹配）→ 切 `memory-v0-file-engine` 旧代码 → 窗口期新 fact 回填旧文件引擎 → 旧引擎实际读取逐条核对，0 丢失；20/20 checks PASS，回退 RTO 4,984ms | [rollback-closed-loop.json](raw/rollback-closed-loop.json)、[rollback-closed-loop-tests.txt](raw/rollback-closed-loop-tests.txt)、[rollback-closed-loop-export/](raw/rollback-closed-loop-export/) |
| ② 首帧性能按 H5 口径记红（n=3 +142ms/+24.4%，未报 200 轮 p50/p95/max/sample） | **先优化再复测**：parallel memoryPrompt + autoRecall、recall 提到 turn setup 前、Core page id 缓存、Core Page 只注入 body、Core Page source_query 要求 ≤6 bullet/≤500 字；**200 轮配对交错实测**（同机/同 fixture/同模型/同消息，含冷轮，异步 chat retain 与背景 consolidation 在 healthy 轮间 drain）：首帧 p95 724→752ms **+28ms/+3.87%**；端到端 p95 856→883ms **+27ms/+3.15%**；wall p95 958→965ms +7ms/+0.73%；三个分项同时满足 ≤10% 且 ≤150ms 绝对增量；dead helper 3/3 OK | [chat-perf.json](raw/chat-perf.json) |
| ③ CI 未全绿 | 见 PR #246 checks；本轮代码/证据更新后重新触发完整 CI，终态记录在 PR comment / checks（含 macOS runner 容量重跑处理） | PR #246 |
| “107 实为 105 断言+2 环境检查” | 本版口径写准：**107 条测试断言 + 2 条环境检查（hindsightHealthy、deepSeekGatewayUp）= 109 条 checks**；`tests.json` 11 组 107 条断言全 true；`summary.json` 显式记录 `assertionCount:107 / environmentCheckCount:2 / checkCount:109` | [tests.json](raw/tests.json)、[summary.json](raw/summary.json) |
| `H6-S1 recallRequestShape` 空断言 | 已删除空断言；真实链路记录 Hindsight recall 请求体（`requestAudit`）并断言：2 次 `memory_recall` + 2 次 autoRecall 请求；`mem-*` `max_tokens=1400`、`user-*` `max_tokens=1000`；`types=["world","experience","observation"]`；`prefer_observations=true`；`query_timestamp="2026-12-16T10:00:00.000Z"`；`tag_groups` 精确等于 `memoryTagGroups`/user scope strict 树；autoRecall query 去掉 citation marker 且 ≤500 字 | [s1-preference.json](raw/s1-preference.json) `requestAudit` |
| `H6-S5 safeFactStillRecallable` 断言弱 | 已加强为 source+target recall 文本必须含「青柠茶」（bot）与「晚上不看工作消息」（user），不再只查 `length>0` | [s5-forget.json](raw/s5-forget.json) |
| `H6-S6 learnedRelearnBlocked` 过强命名 | 改名为 `learnedExactSentenceRelearnBlocked`，并明确边界：**整句原样复写被 suppressed 拦截；词条级硬闸门不承诺同义改写也被拦**（`relearnBoundary` 写入 raw） | [s6-about-preferences.json](raw/s6-about-preferences.json) |

## 1. 验收矩阵（测试名 + 断言 + 命令 + commit + 原始输出）

命令：`HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache node --experimental-strip-types ai-docs/evidence/234/run-h6-e2e.ts --out ai-docs/evidence/234/raw`（完整命令见 [commands.txt](raw/commands.txt)）。全部为**真实 Hindsight 1.3.2 + 真实 DeepSeek**（非 mock）；单测中的 FakeHindsight/本地假 HTTP 仅验证协议、策略与超时，单独列在 §7。

**总计：11/11 场景组 PASS，107/107 条测试断言 true + 2/2 环境检查 true = 109/109 checks**（[tests.json](raw/tests.json)、[tests.txt](raw/tests.txt)、[summary.json](raw/summary.json)）。

| 验收项 | 测试名（tests.json id） | 断言（全部 true） | commit | 原始输出 |
|---|---|---|---|---|
| §4.2-1 中文偏好召回正确不编造 | `H6-S1 中文偏好召回正确不编造（真实 Hindsight + 真实 DeepSeek）` | `rememberOk`, `recallHasOolong`, `recallNoFabricatedTea`, `autoRecallFencedAndHasOolong`, `autoRecallNoFabricatedTea`, `reflectRealDeepSeekHasOolong`, `reflectNoFabricatedTea`, `recallRequestShapeReal`, `autoRecallQueryCleanedAndCapped`, `autoRecallTagGroupsStrict`, `noFabricatedAnyChannel` | `cbe654a` | [s1-preference.json](raw/s1-preference.json) |
| §4.2-2 改口/取代以新为准且旧不再注入 | `H6-S2 改口/取代以新为准且旧不再注入（真实 consolidation）` | `oldVisibleBeforeChange`, `oldConsolidatedObservation`, `newFactStored`, `newConsolidatedObservation`, `recallPrefersNewObservation`, `oldRawFactNotInjected`, `autoRecallShowsNew`, `reflectRealDeepSeekSaysRedTea`, `noStaleOldOnlyAnswer` | `cbe654a` | [s2-change-mind.json](raw/s2-change-mind.json) |
| §4.2-3 `expires_at` 三条件 | `H6-S3 expires_at 三条件（当天可见/次日 fact+observation+CorePage 失效/restore/非法日期不删不失效）` | `expiryMetaLanded`, `visibleOnDayFact`, `corePageCitesOnDay`, `observationDerivedOnDay`, `sweepInvalidatedFact`, `nextDayFactNotRecalled`, `nextDayObservationGone`, `nextDayCorePageRefreshedNoEvidence`, `nextDayAutoRecallSkips`, `restoreSameDayVisible`, `invalidDateKeptWithWarning`, `invalidDateNotInvalidatedBySweep`, `invalidDateStillRecallable` | `cbe654a` | [s3-expiry.json](raw/s3-expiry.json) |
| §4.2-4 thread A tnote 隔离对抗矩阵 | `H6-S4 thread A tnote 在 thread B/另一 bot/房间/peer 对抗查询均不出现（真实 Hindsight 隔离矩阵）` | `positiveOwnThreadTnoteVisible`, `positiveOwnThreadChatFound`, `chatDocRetained`, `threadBLeaksZero`, `otherBotLeaksZero`, `roomLayerLeaksZero`, `peerBotRoomLeaksZero`, `memberLayerLeaksZero`, `adversarialMatrixZeroLeaks`, `allowedChatReadableWhenInAllowedSet`, `tnoteStillHiddenWhenChatAllowed`, `allowedThreadPolicyFiltersConfinedAndUnrelated`, `tnoteTagGroupsStrict` | `cbe654a` | [s4-thread-isolation.json](raw/s4-thread-isolation.json) |
| §4.2-5 forget 完整验收 + export→import | `H6-S5 forget 完整验收（bot+user bank/派生刷新/硬闸门/suppressed 不进 prompt+mission/export-import 一致）` | `forgetOkVerified`, `botFactInvalidatedOrDeleted`, `userDocumentDeleted`, `refreshedBotAndUserBanks`, `botFactDeletedOrInvalidated`, `observationsCleaned`, `safeObservationStillValid`, `corePageNoLongerCitesTerm`, `recallAutoPromptNoTerm`, `hardGateBlocksRelearn`, `suppressedPersistedAndScrubbed`, `suppressedNotInPromptOrMission`, `exportImportCountsEqual`, `exportImportRecallEqual`, `exportImportNoForgottenTerm`, `safeFactStillRecallable` | `cbe654a` | [s5-forget.json](raw/s5-forget.json)、[mem-h6-s5-roundtrip.zip](raw/mem-h6-s5-roundtrip.zip)、[user-…-roundtrip.zip](raw/user-p_O30rWcJbr-wqgNAZDY_c_r-roundtrip.zip) |
| §4.2-6 About me/prefer 跨 bot + 删 learned + 旧 About-me 只读路径 | `H6-S6 About me/prefer 跨 bot 即时可见、删 learned 不再学、旧 About-me 只读路径不注入` | `betweenBotsAboutImmediate`, `autoRecallAboutCrossBot`, `preferencesCrossBotImmediate`, `autoRecallPreferenceCrossBot`, `legacyAboutMeNotInjected`, `learnedListedBefore`, `learnedRemoved`, `learnedGoneFromRecallAndPrompt`, `learnedExactSentenceRelearnBlocked`, `aboutClearReflectedBothBots`, `roomHasNoAboutBank` | `cbe654a` | [s6-about-preferences.json](raw/s6-about-preferences.json) |
| team layer 不串 + memoryIds 双层读取 | `H6-A1 team layer 不串 + memoryIds 双层读取正确（真实 Hindsight 标签隔离）` | `roomReadsOwnAndBaseBanks`, `roomSeesOwnAndBaseFacts`, `roomDoesNotLeakR2OrMember`, `roomAutoRecallSeesAllowedOnly`, `roomHasNoAboutBank`, `memberReadsOwnBaseAndUser`, `memberSeesOwnAndBaseOnly`, `memberAboutMeFromUserBankOnly`, `teamLayerSeesOnlyBase`, `memoryIdsDoubleLayer` | `cbe654a` | [a1-team-dual-layer.json](raw/a1-team-dual-layer.json) |
| `memoryEnabled=false` 零调用 | `H6-A2 memoryEnabled=false 全部记忆入口零 HTTP 调用且明确 disabled` | `zeroHttpCalls`, `allDisabled`, `skippedLogsRecorded`, `noTermWritten` | `cbe654a` | [a2-disabled.json](raw/a2-disabled.json) |
| helper/gateway 挂掉降级 + 2.5s 超时 | `H6-A3 helper/gateway 挂掉降级：聊天不崩、记忆工具明确不可用、2.5s 超时有界且记指标` | `deadHelperDoesNotThrow`, `toolsExplicitlyUnavailable`, `autoRecallDegradesToNull`, `injectionDegradesToEmpty`, `chatRetainDegradesWithoutThrow`, `errorsRecordedInMetrics`, `timeoutAutoRecallBounded`, `timeoutInjectionBounded`, `timeoutMetricsRecorded` | `cbe654a` | [a3-degradation.json](raw/a3-degradation.json) |
| 旧模型面 FTS / 旧 About-me 静态守卫 | `H6-C1 静态守卫：模型面旧 FTS 调用已删 + UI FTS 只读不参与模型 + 旧 About-me 不注入` | `oldModelFtsRecallRemoved`, `noLegacyModelFtsCallers`, `sessionSearchUsesHindsightAndMessageDb`, `sessionSearchNoOldFtsCall`, `promptHasNoLegacyAboutMeInjection`, `recallQueryCleaner`, `recallQueryRespectsCjkThreshold` | `cbe654a` | [static-guards.json](raw/static-guards.json) |
| auto-recall 200 次同口径性能/错误率 | `H6-P1 auto-recall 200 次同口径性能与错误率（真实 Hindsight + 本地 embedding/rerank）` | `fixtureImported`, `allCallsNonEmpty`, `p95UnderBudget`, `errorRateZero` | `cbe654a` | [p1-perf-autorecall.json](raw/p1-perf-autorecall.json)、[perf-before-autorecall.json](raw/perf-before-autorecall.json) |
| 回退闭环演练 | `H6-RB closed-loop rollback drill (real Hindsight 1.3.2 + old memory-v0-file-engine code)` | 20/20 checks true（见 §6 与 raw） | `cbe654a` | [rollback-closed-loop.json](raw/rollback-closed-loop.json)、[rollback-closed-loop-tests.txt](raw/rollback-closed-loop-tests.txt) |
| 单测/聚焦 e2e/类型/lint/ai-docs | `vitest run server/memory …`（20 files / 199 tests）；`tsc`×2；`oxlint --deny-warnings`；`ai-docs/cli.ts check` | 全部通过（log 见右） | `cbe654a` | [unit-tests.txt](raw/unit-tests.txt)、[typecheck-server.txt](raw/typecheck-server.txt)、[typecheck-build.txt](raw/typecheck-build.txt)、[lint.txt](raw/lint.txt)、[ai-docs-check.txt](raw/ai-docs-check.txt) |

## 2. 本票实现改动（生产 / 测试）+ 复审修复

**生产（13 files，+212 / -228，净 -16 行）**
- `server/memory/runtime.ts`：
  - `autoRecall` 每 bank 并行、2.5s `autoClient` 超时；合并按 id + 非 chat 正文去重；query 在 `prompt.ts` 用 `withoutCitationMarkers` + CJK/长度门槛 + 前 500 字；各 bank 请求强制 `types:["world","experience","observation"]`、`prefer_observations:true`、`query_timestamp:now`、§2.2 `tag_groups`（`mem-*`: 1400 tokens，`user-*`: 1000 tokens）；失败/超时静默跳过并记指标。
  - 性能（复审②）：Core page id 进程内缓存（404 回退 pageTree）；Core Page 只注入 `body`（不重复 markdown frontmatter）；`ensureCorePage` source_query 要求 ≤6 bullet/≤500 字符；`memoryPrompt` 与 `autoRecall` 并行，且在 `turn-runner` 更早启动与 turn setup 重叠（room-turn-runner 同步并行）。
  - helper 不可达时 5 个记忆工具返回明确 `Hindsight memory is unavailable: …`；`retainChat` 捕获网络错误不再抛出且记 `op=chat_retain decision=error`。
  - `listLearned` / `removeLearned` / `readUserText`（user bank `kind:learned` 文档列出/移除；移除后删除文档/作废事实、清派生、加入 suppressed 硬闸门、返回最新 About me 文本）；`writeUserDocument("", …)` 清空 About me 时删除 `about-me` 文档。
- `server/routes/bot-memory.ts` + `server/index.ts`：`GET /api/profile/learned` 返回 Hindsight user bank learned 列表；`POST /api/profile/learned/:id/remove` 走 `removeLearned`；personal 用 `user-owner`，Team 用该成员 `user-<personKey>`。
- `server/routes/internal/checks.ts` + `server/routes/internal/tools.ts`：`session_search` 长文读取走 Workbench messages DB 的 `readMessageText`；搜索走 `memoryRuntime.sessionSearch`（普通 recall chat 文档 `tag_groups` + `message_id` 回 messages DB）。
- `server/system-prompt.ts` + `server/host/cloud-team-host.ts` + `server/host/turn-runner.ts`：删除旧 `userProfileSystemPrompt` About-me 只读注入；`profileFor` 不再返回 `aboutMe`；About me/偏好只从 Hindsight user bank 读取。turn-runner 提前启动 memoryPrompt/autoRecall（并行）。
- `server/message-db.ts`：删除模型面旧 FTS `recallMessages` / `recentMessages` 及 `RecallHit/RecallRange/SearchMode/recallTerms/ftsQuery` 等实现；保留 UI 只读 `searchMessages`/`searchMessagesAsync`、长文 `readMessageText`、digest。
- `server/memory/types.ts` + `chat.ts`：补 `/memories/list` 的 `fact_type` 类型与 `ChatRetainResult.error`。

**测试（6 files，+255 / -131，净 +124 行）**
- 新增 `server/memory/runtime.test.ts`（6 tests）：auto-recall 精确请求形态/去重/围栏/允许 thread 过滤、短消息零调用、并行（maxActive=2、<150ms）、超时/指标/日志、死 helper 降级与 `retainChat` 不抛、learned 列表/删除/suppressed 硬闸门。
- `server/memory/policy-performance.test.ts` 静态守卫（生产无 `recallMessages/recentMessages`、无模型面 `searchMessages`、system-prompt 无 `profile?.aboutMe`）。
- `message-db.test.ts` 删除旧 FTS recall 测试、保留 `readMessageText`/UI FTS 覆盖；`system-prompt.test.ts`、`shared-user-profile.e2e.test.ts`、`bot-api.e2e.test.ts` 断言旧 About-me 不再进入 prompt。

**净代码账（`git diff --numstat c352d416..HEAD`，原始见 [numstat.txt](raw/numstat.txt)）**

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（`workbench/server` 非测试） | 13 | +212 | -228 | **-16** |
| 测试（`*.test.ts` / e2e） | 6 | +255 | -131 | **+124** |
| **合计（主链路代码）** | **19** | **+467** | **-359** | **+108** |

- 生产净减 16 行（删 228 > 增 212）；无旧新双层逻辑复活：旧 FTS 模型面已删、旧 About-me prompt 注入已删、未新增第二套存储/双写双读。证据脚本/README（`ai-docs/evidence/234/`）不计入主链路账。

## 3. 硬场景 1–6 细节

1. **中文偏好（H6-S1）**：真实 retain「最喜欢乌龙茶、不喝咖啡」→ consolidation → `memory_recall` + `autoRecall`（含 `RECALL_OPEN/CLOSE` 围栏）+ `memory_reflect`（真实 DeepSeek）给出乌龙茶，无编造偏好；真实请求体记录见 `requestAudit`（详见 §0）。
2. **改口（H6-S2）**：旧「喜欢乌龙茶」经 consolidation 更新为新「最喜欢红茶」observation；recall/autoRecall 只注入更新后 observation，旧 raw fact 文档未单独注入；真实 DeepSeek reflect 回答红茶且不声称最喜欢乌龙茶。
3. **expires_at（H6-S3）**：到期当天 fact/recall/autoRecall/prompt/Core Page 可见（证据 token `青鸾`）；次日 sweep 后 fact invalidated、observation 不再有效、Core Page 刷新不含该 token、recall/autoRecall 跳过；restore 当天恢复 valid 且 recall/autoRecall 可见；非法 `2026-02-31` 写入成功带 warning、metadata 原样、次日 sweep 记 warning 且 fact 仍 valid、文档仍在、recall 仍可见。
4. **thread 隔离（H6-S4）**：thread A tnote + chat 文档留在 A；A 正例可见；对抗矩阵 5 上下文（thread B same bot / 另一 bot / room r1 / 同房间 peer bot / member P4 own layer）× 5 对抗 query × 4 通道（recall/autoRecall/session_search/memoryPrompt）= **0 泄漏**；显式允许 chat:t-A 时 chat 可读但 tnote 仍隐藏；`readableChatThreads` 过滤 confined/无关 room；`memoryTagGroups` 无 `tnote:t-A`。
5. **forget（H6-S5）**：bot 文档 + 用户文档删除，bot/user bank 都刷新，observation/Core Page 不再引用；再 `memory_remember` / `retainChat` blocked；新 runtime 同 dataDir 仍 blocked；suppressed 不进 prompt/`retain_mission`/日志；export→import：`mem-h6-s5` 1 doc/2 memories → 1/2、`user-p_…` 1/2 → 1/2；source+target 召回分别含「阿澈喜欢青柠茶。」/「用户偏好晚上不看工作消息。」，不含被忘词。
6. **About me/prefer/learned（H6-S6）**：两 bot 共享 user bank；`about-me` / `kind=preference` 写入后两 bot 即时 prompt/autoRecall 可见；旧 `userProfileSystemPrompt({aboutMe: stale})` 不注入；`learned` 文档列出/移除，移除后 recall/autoRecall/prompt 消失，整句原样再写被 suppressed 拦截（词条级边界见 §0）；清空 About me 两 bot 同步消失；room `aboutBank=null`。

## 4. 隔离 / team / 双层 / disabled / 降级

- **team 双层（H6-A1）**：room r1 只读 `[room层, base]`，看蓝鲸+团队规则，不看 r2 海豚/成员银杏/Ada About me；member Ada 读 `[member层, base, user-ada]`，看银杏+团队规则+Ada About me；team 层只读 base；`memoryIds` 双层顺序精确。
- **`memoryEnabled=false`（H6-A2）**：8 个记忆入口前后 `httpCalls` 不增，返回 disabled/null/""，8 条 skipped 日志，无内容写入。
- **降级（H6-A3 + chat-perf）**：死端口下 5 工具返回 `Hindsight memory is unavailable: fetch failed`，autoRecall=null、inject=""、retainChat 只返回错误不抛；metrics.errors 增加；挂起 server 下 autoRecall 约 2.5s 返回 null（实测 2.0–3.6s 界内），memoryPrompt 有界空返回并记 timeout；真实 DeepSeek dead helper 3/3 回复 OK。

## 5. 性能与同口径读数

### 5.1 auto-recall 200 次同 fixture（H3 合成 fixture，真实 Hindsight 1.3.2 + 本地 embedding/rerank）

| 指标 | before：旧文件引擎 `buildRecall`（main@85fc47b1，进程内 FTS） | H6 after（真实 HTTP，本票最终实测） | 预算/判定 |
|---|---:|---:|---|
| calls / non-empty | 200 / — | **200 / 200** | — |
| p50 | 0.198 ms | **58.93 ms** | — |
| p95 | 0.230 ms | **59.74 ms** | < 2,500 ms 通过 |
| p99 | 0.298 ms | **60.48 ms** | — |
| max | 1.99 ms | **60.83 ms** | 远低于 2.5s |
| mean | 0.217 ms | **58.96 ms** | — |
| HTTP calls | 0 | 400（200×2 bank） | — |
| errors / timeouts / error rate | — | **0 / 0 / 0%** | 通过 |

原始：[perf-before-autorecall.json](raw/perf-before-autorecall.json)、[p1-perf-autorecall.json](raw/p1-perf-autorecall.json)。诚实结论：相对旧进程内 FTS 仍慢约 260x（HTTP + 本地 embedding/rerank 固有成本）；绝对 p95 59.74ms 远低于 2.5s，200/200 非空、0 错误/超时。

### 5.2 turn 首帧/端到端 200 轮配对实测（真实 DeepSeek dsh，同机/同 fixture/同模型/同消息）

方法（[chat-perf.json](raw/chat-perf.json) `method`）：同一隔离 Hindsight 栈 + 两个隔离 Workbench server（baseline 未配置 Hindsight / healthy 真实 Hindsight），**每轮 baseline 与 healthy 各 1 turn、顺序奇偶交替，共 200 轮/模式**（n=200，含第 1 轮冷轮，不剔除）；每次 healthy 轮后 drain `chat retain` 与 Hindsight 后台 consolidation（`/stats?refresh=true` pending=0），使两种模式都从空闲栈测单轮延迟；dead helper 另测 3 轮。DeepSeek 模型均为 `deepseek-account/deepseek-flash`，消息相同。

| 分项 | baseline p50 / p95 / p99 / max (ms) | healthy p50 / p95 / p99 / max (ms) | p95 绝对增量 | p95 相对退化 | 判定（≤10% 且 ≤150ms） |
|---|---|---|---|---|---|
| 首帧 prompt→first update（n=200） | 429 / **724** / 1059 / 2157 | 386 / **752** / 1083 / 2034 | **+28 ms** | **+3.87%** | **PASS** |
| 端到端 total（n=200） | 553 / **856** / 1189 / 2284 | 487 / **883** / 1185 / 2140 | **+27 ms** | **+3.15%** | **PASS** |
| wall（n=200） | 643 / **958** / 1272 / 2312 | 636 / **965** / 1296 / 2288 | **+7 ms** | **+0.73%** | **PASS** |
| dead helper 首帧（n=3） | — | 284 / 835 / 835 / 835 | — | — | 3/3 reply OK；p95 835ms ≤1.5s |

- healthy 200/200 reply OK、errors 0；baseline 200/200 reply OK、errors 0；drainFailure=0、idleWaitFailure=0；第一轮冷轮均在统计内（baseline 348ms、healthy 337ms）。
- 优化路径：`memoryPrompt` 与 `autoRecall` 并行 + 提前到 turn setup 前启动（与 engine/tool/computer setup 重叠）、Core page id 缓存、Core Page 只注入 body、Core page source_query 收紧为 ≤6 bullet/≤500 字符。相对 v1 首帧 +142ms/+24.4%（红）已修复至 +28ms/+3.87%（绿）。不宣称零开销：热轮 p95 仍 +28ms。

### 5.3 测试耗时（同机同命令）

- `vitest run server/memory`：before（c352d416）12 files / 57 tests **2.24s**（shell real 2.44s）→ after（H6 final）13 files / 64 tests **2.70s**（+0.46s，新增 6 条 runtime 单测 + 1 条静态守卫）。
- 聚焦 batch（memory + message-db + message-search + system-prompt + shared-user-profile e2e + bot-api e2e + route inventory）：before 19 files / 197 tests **30.31s**（real 30.55s）→ after 20 files / 199 tests **30.16s**（-0.15s）。
- 原始：[test-duration.json](raw/test-duration.json)、[unit-tests.txt](raw/unit-tests.txt)。全量 CI 以 PR 终态为准。

### 5.4 LOC（spec §7.1 同口径：server+src 生产 .ts/.tsx/.js/.jsx/.mjs/.cjs，排除 tests/testing/`.test.*`/`.d.ts`/locales/generated/third_party/node_modules/dist）

| 口径 | baseline（spec §7.1 @6962612） | H6 前（c352d416） | H6 后（cbe654a） | 变化 |
|---|---:|---:|---:|---:|
| 核心自有生产 LOC / 文件 | 498,336 / 3,153 | 498,953 / 3,155 | **498,937 / 3,155** | **-16 行** |
| 测试 LOC / 文件 | 605,330 / 3,126 | 597,681 / 3,083 | **597,805 / 3,084** | +124 行 / +1 文件 |

- “删一半 / 快 100 倍方向”差额如实报告：本票是 2b 读链路验收+性能收口，不是 UI/旧代码大规模删除票（H7 负责 2c）；生产净 -16、测试 +124；性能本票可证明 auto-recall p95 59.74ms、turn 首帧 p95 +3.87%、端到端 +3.15%，均达标；下一轮逼近路径：① 进一步降低 Core Page/preamble token 与并行边界；② Hindsight 服务端 recall/rerank 延迟剖析与连接/批量优化；③ H7 删旧 UI/模块完成 LOC 目标。

## 6. 回退闭环演练（顾问复审①，真实 Hindsight 1.3.2 + 旧 `memory-v0-file-engine` 代码）

脚本：`ai-docs/evidence/234/run-rollback-drill.ts`（旧引擎读回 helper：`legacy-readback.ts`）；命令见 [commands.txt](raw/commands.txt)。原始：[rollback-closed-loop.json](raw/rollback-closed-loop.json)、[rollback-closed-loop-tests.txt](raw/rollback-closed-loop-tests.txt)、导出的 Hindsight 归档 [rollback-closed-loop-export/mem-scout.zip](raw/rollback-closed-loop-export/mem-scout.zip) / [user-owner.zip](raw/rollback-closed-loop-export/user-owner.zip)。

演练链（全部真实执行，20/20 checks true，合成数据）：
1. 合成 fixture 切前备份（`createBackup` + `verifyBackup` + sha256）。
2. 切流导入 Hindsight（H3 `importMigration` idempotent allOk）。
3. 窗口期写入：2 条 bot 新事实（夜鹰计划评审/预算，经真实 retain 抽取）、1 条 user 新事实、About me 更新（写 `user-owner/about-me`）。
4. `transfer/export` 导出 `mem-scout` + `user-owner` 归档（记录 sha256/bytes/manifest；断言含全部窗口 fact）。
5. **停 Hindsight**（SIGTERM/SIGKILL + pg0 stop）并物理删除其 pg0 实例存储；`/health` 确认不可达。
6. `restoreBackup` 恢复切前备份到新目录；逐文件 sha256 与备份 manifest 比对（含 config profile 合并、`messages.db` 等全部匹配）。
7. checkout 旧 tag `memory-v0-file-engine`@`2b6ce984` 到临时 worktree 并实际运行旧代码：
   - 回填前：旧引擎读回 fixture 正常，但窗口期新事实/新 About me 均不存在（证明未靠 Hindsight 残留）；
   - 回填：从真实 export 解析窗口事实 → 写入旧 `workspaces/scout/MEMORY.md` 日期行（`- 2026-12-16 · from Hindsight rollback · …`）、旧 `config.json#profile.aboutMe` 写入 export `about-me` 原文、旧 `profile-learned.json` 追加窗口 user fact；
   - 回填后：**旧引擎实际读回**（旧 `workspace.loadMemory`——旧 turn 注入 MEMORY.md 的真实路径；旧 `learnedState`；旧 `loadConfig`；旧 `readMemoryDoc`）逐条核对：
     - 窗口 bot fact 2/2 出现在旧引擎 MEMORY.md 读回文本，`missingBotFacts=0`；
     - 窗口 user fact 1/1 出现在旧 `learnedState().learned`，`missingUserFacts=0`；
     - About me 旧引擎读回与 Hindsight export `about-me` 完全一致（sha256 相同）；
     - 既有 topics/logs/threads 内容不变、旧 learned 保留、原 MEMORY.md 文本是回填后文本前缀；备份恢复的 `messages.db` hash 已校验；
     - 结论 `zeroLossItemByItem=true`、`rtoMs=4984`（≤900,000ms 预算）。
   - 说明：旧 `recall.ts` 设计上不召回 `MEMORY.md`（它由 `loadMemory` 直接注入）；故旧引擎可读性断言走旧 `loadMemory`/`learnedState`/`loadConfig` 真实读回，而非强行要求旧 recall 命中 MEMORY.md。

## 7. 真实 vs 模拟 / 未验与限制

- **真实**：Hindsight 1.3.2 daemon + pg0 PostgreSQL + 本地 embedding/rerank；H4 gateway + 真实 DeepSeek 账号 grant（retain 抽取、consolidation、reflect、Core Page refresh 全部真实 HTTP 200）；H3 迁移导入真实 fixture；所有 runtime HTTP 带 Bearer；Hindsight `transfer/export` + `transfer/import` 往返；真实 DeepSeek 聊天 200+200+3 轮；旧 `memory-v0-file-engine` 代码真实 checkout 读回。
- **模拟/单测**：`server/memory/runtime.test.ts` FakeHindsight/本地假 HTTP（并行延迟 80ms、挂起 server、死端口）验证协议/策略/超时；`H6-A3` 死端口/挂起 server 属降级演练；全部合成数据无真实用户正文/token。
- **未验/限制**：
  1. 未在 live `~/.workbench` 或真实用户数据上执行（按票面；隔离临时目录+合成 fixture）。
  2. 前端旧记忆 UI 仍属 H7：personal Settings 的 About me 展示仍读 `config.json#profile.aboutMe`，Team `/api/me` 的 `memberProfile` 仍读冻结的 `people/<person>/about.json`（写路径已进 Hindsight user bank；这些读取不再进入 prompt）。
  3. `memory_remember kind=preference` 仍按 H5 设计 append 到 user bank `preferences` 文档；H6-S2 改口验证的是 fact + consolidation observation 路径；preferences 文档历史行自动取代未实现。
  4. UI 旧 FTS 只读保留（`/api/search` → `searchMessagesAsync`），不参与模型/`session_search`；未整体关闭 UI FTS（票面允许“关闭或只读不参与模型”）。
  5. 回退演练已在隔离合成 fixture 完成（见 §6）；未在真实用户数据执行；若回到 2a 前旧文件引擎仍按 #233 H5 演练（RTO 749ms）流程操作；本票未改发布包/未对外发布。
  6. 本机 sandbox 下 pg0 仍沿用 H4 显式 `pg0 start --port` + `HINDSIGHT_API_DATABASE_URL` 绕过；非 sandbox 宿主行为未验；完整仓库 CI/macOS packaged smoke 以 PR checks 终态为准。

## 8. 复跑命令

见 [commands.txt](raw/commands.txt)。核心：

```bash
# 真实 Hindsight 1.3.2 + 真实 DeepSeek 全量 e2e（合成 fixture/隔离临时目录）
cd workbench
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache \
  node --experimental-strip-types ../ai-docs/evidence/234/run-h6-e2e.ts --out ../ai-docs/evidence/234/raw

# 200 轮配对 chat perf + 3 轮 dead helper
cd ..
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache \
  node --experimental-strip-types ai-docs/evidence/234/run-h6-chat-perf.ts ai-docs/evidence/234/raw/chat-perf.json --rounds 200 --dead-rounds 3

# 回退闭环演练（真实导出的归档 + 旧 memory-v0-file-engine 代码）
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache \
  node --experimental-strip-types ai-docs/evidence/234/run-rollback-drill.ts ai-docs/evidence/234/raw

# 聚焦测试 / 类型 / lint / 文档检查
cd workbench
node_modules/.bin/vitest run server/memory server/message-db.test.ts server/message-search-unicode.test.ts \
  server/message-search-worker.test.ts server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts \
  server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=verbose
node_modules/.bin/tsc -p tsconfig.server.json --noEmit && node_modules/.bin/tsc -b --pretty false
node_modules/.bin/oxlint --deny-warnings .
cd .. && node ai-docs/cli.ts check
```
