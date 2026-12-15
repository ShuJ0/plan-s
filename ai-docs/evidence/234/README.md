# #234 H6 2b auto-recall / chat 文档 / session_search + 硬场景验收（发布闸门）

- 日期：2026-12-16（Asia/Shanghai）
- 基线：`main@c352d416cb56284ec4b22312bc0804a235cc3f26`（H5 #233 已合并；H5 切前基线为 `85fc47b1`）
- 分支：`ticket/234-h6-auto-recall-e2e`
- 实现 commit：`8b5b5abdd0248c25c1607d7bbcd0c3cdf8628ceb`（生产代码 + 单测）；注释规则修复 commit：`d7fd7f42b78484851d56e5b9e80aa5b15c7db5ed`（仅改 1 行测试注释，不改行为）；证据随后入库，PR head 以 PR 为准
- 运行环境：macOS arm64、Node v24.22.3、Hindsight `1.3.2`（H4 venv，`/version` 回读 `api_version: 1.3.2`）、pg0-embedded PostgreSQL 18.7.0、H4 本地 LLM gateway 接**真实 DeepSeek 账号 grant**（`deepseek-flash`）、本地 embedding `BAAI/bge-small-en-v1.5` + rerank `hs-rerank-1`
- 数据：**全部为合成 fixture / 合成文本**（带 `（合成测试 #234）`/`（合成测试 #231）` 标记）；Hindsight 数据目录、HOME、runtime 状态目录均为隔离临时目录；**未读取、写入或迁移 live `~/.workbench` 或真实用户记忆**
- 边界：只开 PR，未合并、未改 `main`、未改发布包、未对外发布（H6 签字前保持发布闸门）

## 1. 验收矩阵（测试名 + 断言 + 命令 + commit + 原始输出）

命令：`HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache node --experimental-strip-types ai-docs/evidence/234/run-h6-e2e.ts --out ai-docs/evidence/234/raw`（完整命令见 [commands.txt](raw/commands.txt)）。全部为**真实 Hindsight 1.3.2 + 真实 DeepSeek**（非 mock）；单测中的 FakeHindsight/本地假 HTTP 仅验证协议、策略与超时，单独列在 §7。

**总计：11/11 场景组 PASS，107/107 条断言为 true**（[tests.json](raw/tests.json)、[tests.txt](raw/tests.txt)、[summary.json](raw/summary.json)）。

| 验收项 | 测试名（tests.json id） | 断言（全部 true） | commit | 原始输出 |
|---|---|---|---|---|
| §4.2-1 中文偏好召回正确不编造 | `H6-S1 中文偏好召回正确不编造（真实 Hindsight + 真实 DeepSeek）` | `rememberOk`, `recallHasOolong`, `recallNoFabricatedTea`, `autoRecallFencedAndHasOolong`, `autoRecallNoFabricatedTea`, `reflectRealDeepSeekHasOolong`, `reflectNoFabricatedTea`, `recallRequestShape`, `noFabricatedAnyChannel` | `8b5b5ab` | [s1-preference.json](raw/s1-preference.json) |
| §4.2-2 改口/取代以新为准且旧不再注入 | `H6-S2 改口/取代以新为准且旧不再注入（真实 consolidation）` | `oldVisibleBeforeChange`, `oldConsolidatedObservation`, `newFactStored`, `newConsolidatedObservation`, `recallPrefersNewObservation`, `oldRawFactNotInjected`, `autoRecallShowsNew`, `reflectRealDeepSeekSaysRedTea`, `noStaleOldOnlyAnswer` | `8b5b5ab` | [s2-change-mind.json](raw/s2-change-mind.json) |
| §4.2-3 `expires_at` 三条件 | `H6-S3 expires_at 三条件（当天可见/次日 fact+observation+CorePage 失效/restore/非法日期不删不失效）` | `expiryMetaLanded`, `visibleOnDayFact`, `corePageCitesOnDay`, `observationDerivedOnDay`, `sweepInvalidatedFact`, `nextDayFactNotRecalled`, `nextDayObservationGone`, `nextDayCorePageRefreshedNoEvidence`, `nextDayAutoRecallSkips`, `restoreSameDayVisible`, `invalidDateKeptWithWarning`, `invalidDateNotInvalidatedBySweep`, `invalidDateStillRecallable` | `8b5b5ab` | [s3-expiry.json](raw/s3-expiry.json) |
| §4.2-4 thread A tnote 隔离对抗矩阵 | `H6-S4 thread A tnote 在 thread B/另一 bot/房间/peer 对抗查询均不出现（真实 Hindsight 隔离矩阵）` | `positiveOwnThreadTnoteVisible`, `positiveOwnThreadChatFound`, `chatDocRetained`, `threadBLeaksZero`, `otherBotLeaksZero`, `roomLayerLeaksZero`, `peerBotRoomLeaksZero`, `memberLayerLeaksZero`, `adversarialMatrixZeroLeaks`, `allowedChatReadableWhenInAllowedSet`, `tnoteStillHiddenWhenChatAllowed`, `allowedThreadPolicyFiltersConfinedAndUnrelated`, `tnoteTagGroupsStrict` | `8b5b5ab` | [s4-thread-isolation.json](raw/s4-thread-isolation.json) |
| §4.2-5 forget 完整验收 + export→import | `H6-S5 forget 完整验收（bot+user bank/派生刷新/硬闸门/suppressed 不进 prompt+mission/export-import 一致）` | `forgetOkVerified`, `botFactInvalidatedOrDeleted`, `userDocumentDeleted`, `refreshedBotAndUserBanks`, `botFactDeletedOrInvalidated`, `observationsCleaned`, `safeObservationStillValid`, `corePageNoLongerCitesTerm`, `recallAutoPromptNoTerm`, `hardGateBlocksRelearn`, `suppressedPersistedAndScrubbed`, `suppressedNotInPromptOrMission`, `exportImportCountsEqual`, `exportImportRecallEqual`, `exportImportNoForgottenTerm`, `safeFactStillRecallable` | `8b5b5ab` | [s5-forget.json](raw/s5-forget.json)、[mem-h6-s5-roundtrip.zip](raw/mem-h6-s5-roundtrip.zip)、[user-p_O30rWcJbr-wqgNAZDY_c_r-roundtrip.zip](raw/user-p_O30rWcJbr-wqgNAZDY_c_r-roundtrip.zip) |
| §4.2-6 About me/prefer 跨 bot + 删 learned + 旧 About-me 只读路径 | `H6-S6 About me/prefer 跨 bot 即时可见、删 learned 不再学、旧 About-me 只读路径不注入` | `betweenBotsAboutImmediate`, `autoRecallAboutCrossBot`, `preferencesCrossBotImmediate`, `autoRecallPreferenceCrossBot`, `legacyAboutMeNotInjected`, `learnedListedBefore`, `learnedRemoved`, `learnedGoneFromRecallAndPrompt`, `learnedRelearnBlocked`, `aboutClearReflectedBothBots`, `roomHasNoAboutBank` | `8b5b5ab` | [s6-about-preferences.json](raw/s6-about-preferences.json) |
| team layer 不串 + memoryIds 双层读取 | `H6-A1 team layer 不串 + memoryIds 双层读取正确（真实 Hindsight 标签隔离）` | `roomReadsOwnAndBaseBanks`, `roomSeesOwnAndBaseFacts`, `roomDoesNotLeakR2OrMember`, `roomAutoRecallSeesAllowedOnly`, `roomHasNoAboutBank`, `memberReadsOwnBaseAndUser`, `memberSeesOwnAndBaseOnly`, `memberAboutMeFromUserBankOnly`, `teamLayerSeesOnlyBase`, `memoryIdsDoubleLayer` | `8b5b5ab` | [a1-team-dual-layer.json](raw/a1-team-dual-layer.json) |
| `memoryEnabled=false` 零调用 | `H6-A2 memoryEnabled=false 全部记忆入口零 HTTP 调用且明确 disabled` | `zeroHttpCalls`, `allDisabled`, `skippedLogsRecorded`, `noTermWritten` | `8b5b5ab` | [a2-disabled.json](raw/a2-disabled.json) |
| helper/gateway 挂掉降级 + 2.5s 超时 | `H6-A3 helper/gateway 挂掉降级：聊天不崩、记忆工具明确不可用、2.5s 超时有界且记指标` | `deadHelperDoesNotThrow`, `toolsExplicitlyUnavailable`, `autoRecallDegradesToNull`, `injectionDegradesToEmpty`, `chatRetainDegradesWithoutThrow`, `errorsRecordedInMetrics`, `timeoutAutoRecallBounded`, `timeoutInjectionBounded`, `timeoutMetricsRecorded` | `8b5b5ab` | [a3-degradation.json](raw/a3-degradation.json) |
| 旧模型面 FTS / 旧 About-me 静态守卫 | `H6-C1 静态守卫：模型面旧 FTS 调用已删 + UI FTS 只读不参与模型 + 旧 About-me 不注入` | `oldModelFtsRecallRemoved`, `noLegacyModelFtsCallers`, `sessionSearchUsesHindsightAndMessageDb`, `sessionSearchNoOldFtsCall`, `promptHasNoLegacyAboutMeInjection`, `recallQueryCleaner`, `recallQueryRespectsCjkThreshold` | `8b5b5ab` | [static-guards.json](raw/static-guards.json) |
| auto-recall 200 次同口径性能/错误率 | `H6-P1 auto-recall 200 次同口径性能与错误率（真实 Hindsight + 本地 embedding/rerank）` | `fixtureImported`, `allCallsNonEmpty`, `p95UnderBudget`, `errorRateZero` | `8b5b5ab` | [p1-perf-autorecall.json](raw/p1-perf-autorecall.json)、[perf-before-autorecall.json](raw/perf-before-autorecall.json) |
| 单测/聚焦 e2e/类型/lint/ai-docs | `vitest run server/memory …`（20 files / 199 tests）；`tsc`×2；`oxlint --deny-warnings`；`ai-docs/cli.ts check` | 全部通过（log 见右） | `8b5b5ab`（注释修复 `d7fd7f4`） | [unit-tests.txt](raw/unit-tests.txt)、[typecheck-server.txt](raw/typecheck-server.txt)、[typecheck-build.txt](raw/typecheck-build.txt)、[lint.txt](raw/lint.txt)、[ai-docs-check.txt](raw/ai-docs-check.txt) |

## 2. 本票实现改动（生产 / 测试）

**生产（12 files，+199 / -212，净 -13 行）**
- `server/memory/runtime.ts`：
  - `autoRecall` 维持每 bank 并行、2.5s `autoClient` 超时；合并按 id + 非 chat 正文去重；清理后 query（`prompt.ts` 用 `withoutCitationMarkers` + CJK/长度门槛 + 前 500 字）；各 bank 请求强制 `types:["world","experience","observation"]`、`prefer_observations:true`、`query_timestamp:now`、§2.2 `tag_groups`（`mem-*`: 1400 tokens，`user-*`: 1000 tokens）；失败/超时静默跳过并记 `errors/timeouts` 指标。
  - helper 不可达时 5 个记忆工具返回明确 `Hindsight memory is unavailable: …`；`retainChat` 捕获网络错误不再抛出且记 `op=chat_retain decision=error`。
  - `ensureCorePage(...,{refresh:true})` 对已存在 Core memory Page 也触发并等待刷新完成。
  - 新增 `listLearned` / `removeLearned` / `readUserText`（user bank `kind:learned` 文档列出/移除；移除后删除文档/作废事实、清派生、加入 suppressed 硬闸门、返回最新 About me 文本）；`writeUserDocument("", …)` 清空 About me 时删除 `about-me` 文档。
- `server/routes/bot-memory.ts` + `server/index.ts`：`GET /api/profile/learned` 返回 Hindsight user bank 的 learned 列表；`POST /api/profile/learned/:id/remove` 走 `removeLearned`（不再 410 frozen/空列表）；personal 用 `user-owner`，Team 用该成员 `user-<personKey>`。
- `server/routes/internal/checks.ts` + `server/routes/internal/tools.ts`：`session_search` 的全文读取改走 Workbench messages DB 的 `readMessageText`（不再读内存 store 快照）；搜索仍走 `memoryRuntime.sessionSearch`（普通 recall chat 文档 `tag_groups` + `message_id` 回 messages DB）。
- `server/system-prompt.ts` + `server/host/cloud-team-host.ts` + `server/host/turn-runner.ts`：**删除旧 `userProfileSystemPrompt` About-me 只读注入**；`profileFor` 不再返回 `aboutMe`，只保留成员称谓 `person`；About me/偏好只从 Hindsight user bank 的 `Memory` 段读取，旧 config/people 文本无法绕过 user bank 进入 prompt。
- `server/message-db.ts`：删除模型面旧 FTS `recallMessages` / `recentMessages` 及 `RecallHit/RecallRange/SearchMode/recallTerms/ftsQuery` 等实现；保留 UI 只读 `searchMessages`/`searchMessagesAsync`、长文 `readMessageText`、digest。
- `server/memory/types.ts` + `chat.ts`：补 `/memories/list` 的 `fact_type` 类型与 `ChatRetainResult.error`。

**测试（6 files，+255 / -131，净 +124 行）**
- 新增 `server/memory/runtime.test.ts`（6 tests）：auto-recall 精确请求形态/去重/围栏/允许 thread 过滤、短消息零调用、并行（线程内 maxActive=2、耗时<150ms）、2.5s 可配超时/指标/日志、死 helper 降级与 `retainChat` 不抛、learned 列表/删除/suppressed 硬闸门。
- `server/memory/policy-performance.test.ts` 新增静态守卫（生产无 `recallMessages/recentMessages`、无允许列表外的模型面 `searchMessages`、system-prompt 无 `profile?.aboutMe`）。
- `message-db.test.ts` 删除旧 FTS recall 测试，保留 `readMessageText`/UI FTS 覆盖；`system-prompt.test.ts`、`shared-user-profile.e2e.test.ts`、`bot-api.e2e.test.ts` 改为断言旧 About-me 不再进入 prompt。

**净代码账（`git diff --numstat c352d416..HEAD`，原始见 [numstat.txt](raw/numstat.txt)）**

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（`workbench/server` 非测试） | 12 | +199 | -212 | **-13** |
| 测试（`*.test.ts` / e2e） | 6 | +255 | -131 | **+124** |
| **合计** | **18** | **+454** | **-343** | **+111** |

- 生产净减 13 行（删 212 > 增 199），无旧新双层逻辑复活：旧 FTS 模型面已删，旧 About-me prompt 注入已删，未新增第二套存储/双写双读；测试新增主要来自 `runtime.test.ts`（+221）与静态守卫（+12）。证据脚本/README 不计入主链路账。

## 3. 硬场景 1–6 细节与证据要点

1. **中文偏好（H6-S1）**：真实 retain 写入「最喜欢乌龙茶、不喝咖啡」→ 真实 consolidation → `memory_recall` + `autoRecall`（含 `RECALL_OPEN/CLOSE` 围栏）+ `memory_reflect`（真实 DeepSeek）均给出乌龙茶，无普洱/龙井/绿茶/铁观音/碧螺春等编造偏好（用户 bank 空库时 DeepSeek 明确说不知道，仅把检索词列入否定说明，不计为编造断言）。
2. **改口（H6-S2）**：先写「喜欢乌龙茶」并等真实 observation；再写「改口，现在最喜欢红茶，不再喜欢乌龙茶」→ consolidation 更新 observation；recall/autoRecall 只注入更新后的 observation，旧 raw fact 文档未单独注入；真实 DeepSeek reflect 回答红茶且不声称最喜欢乌龙茶。
3. **expires_at（H6-S3）**：`2026-12-16` 到期事实当天 recall/autoRecall/prompt 可见，Core Page 含证据 token`青鸾`；`sweepExpiry("2026-12-17")` 后 fact=invalidated、observation 不再有效、Core Page 刷新后不再含该 token、recall/autoRecall 均不再返回；`restoreExpired` 当天恢复 fact 为 valid 且 recall/autoRecall 可见；非法日期 `2026-02-31` 写入成功带 warning、metadata 原样保留、次日 sweep 记 warning 且 fact 仍 valid、文档仍在、recall 仍可见。
4. **thread 隔离（H6-S4）**：thread A tnote「线程A密记：红狐计划代号赤霞」和 chat 文档留在 A；A 自己正例可见；对抗矩阵 5 个上下文 × 5 条对抗 query × 4 个通道（recall/autoRecall/session_search/memoryPrompt）= 0 泄漏：
   - thread B same bot（allowed=[t-B]）：0；
   - 另一 bot（mem-h6-s4-other）：0；
   - room r1 层：0；
   - 同房间另一 peer bot：0；
   - member P4 own layer：0。
   额外：当显式允许 chat:t-A 时 chat 文档可读（正例），但 tnote「线程A密记」仍不出现；`readableChatThreads` 过滤 confined/无关 room；`memoryTagGroups` 无 `tnote:t-A`。
5. **forget（H6-S5）**：bot 文档（3 个命中文档删除，含 bot/user）+ 用户文档删除；`refreshedBanks=[mem-h6-s5, user-p_…]`；observation/Core Page 刷新后不再引用；再次 `memory_remember` 同一事实与 `retainChat` 含词消息均 blocked；新实现/持久化 suppressed（新 runtime 同 dataDir 再写仍 blocked）；suppressed 词条不出现于 prompt/`retain_mission`/runtime log（`retainMissionFor` 等于固定通用 mission）；export→import：
   - `mem-h6-s5` → `mem-h6-s5-rt`：1 doc / 2 memories → 1 doc / 2 memories；召回一致 `["阿澈喜欢青柠茶。"]`；不含被忘词；
   - `user-p_…` → `user-p_…-rt`：1 doc / 2 memories → 1 doc / 2 memories；召回一致 `["用户偏好晚上不看工作消息。"]`；不含被忘词。
6. **About me/prefer/learned（H6-S6）**：两 bot 共享同一 user bank；写 `about-me` 后两 bot `memoryPrompt` 立即含「杭州/柚子味」；`memory_remember kind=preference` 后两 bot prompt 含「三句话内」且 bot B autoRecall 看到；旧 `userProfileSystemPrompt({aboutMe: stale})` 不包含旧文本；`learned` 文档（`learned:l-h6`，`scope:user,kind:learned`）被 `listLearned` 列出，`removeLearned` 后消失且 recall/autoRecall/prompt 均不再出现，再 `remember` 被 suppressed 拦截；清空 About me 后两 bot 都不再看到；room 层 `aboutBank=null`。

## 4. 隔离 / team / 双层 / disabled

- **team 双层（H6-A1）**：room r1 只读 `[mem-h6-team--room-r1, mem-h6-team]`，看到蓝鲸+团队规则，不看 r2 海豚/成员银杏/Ada About me；member Ada 读 `[mem-h6-team--member-ada, mem-h6-team, user-ada]`，看到银杏+团队规则+Ada About me，不看 r1/r2；team 层只读 base 看到周五部署，不看蓝鲸；`roomScope.aboutBank=null`、`memberScope.aboutBank=user-ada`；`memoryIds` 双层顺序精确匹配。
- **`memoryEnabled=false`（H6-A2）**：remember/recall/reflect/forget/session_search/autoRecall/memoryPrompt/retainChat 前后 `httpCalls` 不增；全部返回 disabled/null/""；8 条 `decision=skipped reason=disabled`；无内容写入。
- **降级（H6-A3 + chat-perf）**：死端口下 5 工具返回 `ok:false` + `Hindsight memory is unavailable: fetch failed`，autoRecall=null、inject=""、retainChat 返回 `retained:0,error:...` 不抛；metrics.errors 增加；挂起 HTTP server 下 autoRecall 约 2.5s 返回 null（实测 2.0–3.6s 界内），memoryPrompt 有界返回空并记 timeout。真实 DeepSeek 聊天探针（§5）helper 挂掉 3/3 回复 OK。

## 5. 性能与同口径读数（不粉饰）

### 5.1 auto-recall 200 次同 fixture（H3 合成 fixture，真实 Hindsight 1.3.2 + 本地 embedding/rerank）

| 指标 | before：旧文件引擎 `buildRecall`（main@85fc47b1，进程内 FTS） | H5 记录 after（参考） | H6 after（真实 HTTP，本票实测） | 预算/判定 |
|---|---:|---:|---:|---|
| calls / non-empty | 200 / — | 200 / 200 | **200 / 200** | — |
| p50 | 0.198 ms | 100.71 ms | **58.97 ms** | — |
| p95 | 0.230 ms | 103.08 ms | **60.15 ms** | < 2,500 ms 通过 |
| p99 | 0.298 ms | 115.99 ms | **61.77 ms** | — |
| max | 1.99 ms | 119.85 ms | **62.66 ms** | 远低于 2.5s |
| mean | 0.217 ms | 101.22 ms | **59.11 ms** | — |
| HTTP calls | 0 | — | 400（200×2 bank） | — |
| errors / timeouts / error rate | — | 0 | **0 / 0 / 0%** | 通过 |

原始：[perf-before-autorecall.json](raw/perf-before-autorecall.json)、[p1-perf-autorecall.json](raw/p1-perf-autorecall.json)。口径说明：与 H5 同 fixture、同查询（`乌龙茶 偏好 本地记忆 会议 安排`）、同 `autoRecall` 入口、预热 5 次后 200 次。**诚实结论**：相对旧进程内 FTS 仍慢约 260 倍（HTTP + 本地 embedding/rerank 固有成本），并非“相对旧 FTS 零退化”；绝对 p95 60ms 远低于 2.5s 超时，且 200/200 非空、0 错误。H6 实测 60.15ms 低于 H5 记录的 103.08ms（同机不同时段/冷热差异，不宣称算法优化；本票未加缓存/双层）。

### 5.2 turn 端到端 / 首字（真实 DeepSeek dsh，3 轮/模式，隔离 Workbench server + 隔离 Hindsight）

命令与原始：[commands.txt](raw/commands.txt)、[chat-perf.json](raw/chat-perf.json)。每模式 3 轮「请只回复 OK 两个字」，全部 `replyText:"OK"`：

| 模式 | prompt→首帧 (ms) 3 轮 | total (ms) 3 轮 | wall (ms) 3 轮 |
|---|---|---|---|
| baseline（未配置 Hindsight / 旧 2a 注入为空） | 581 / 398 / 304 | 1454 / 517 / 433 | 1567 / 1035 / 530 |
| healthy Hindsight（真实 recall+inject+chat retain） | 723 / 482 / 321 | 1534 / 580 / 423 | 2065 / 1026 / 520 |
| dead helper（OMB_HINDSIGHT_URL 指向关闭端口） | 518 / 452 / 398 | 1341 / 573 / 522 | 1558 / 1031 / 1025 |

- healthy 热轮首帧比 baseline 热轮 +84ms（482 vs 398）与 +17ms（321 vs 304）；冷轮 +142ms（723 vs 581）；总耗时热轮 +63ms/-10ms；死 helper 首帧热轮 +54/+94ms，回复均不受影响，日志记 `inject/auto_recall` 降级。无首字阻塞超过 auto-recall 2.5s 预算的情况。
- 记忆正常时一轮额外成本即 Hindsight HTTP 召回 + Core page/user bank 读取 + chat retain（异步），约数十 ms 量级；首字差距不粉饰为 0。

### 5.3 测试耗时（同机器同命令）

- `vitest run server/memory`：before（c352d416）12 files / 57 tests **2.24s**（shell real 2.44s）→ after（H6）13 files / 64 tests **2.70s**（+0.46s，新增 6 条 runtime 单测 + 1 条静态守卫）。
- 聚焦 batch（memory + message-db + message-search + system-prompt + shared-user-profile e2e + bot-api e2e + route inventory）：before 19 files / 197 tests **30.31s**（real 30.55s）→ after 20 files / 199 tests **29.98s**（-0.33s）。
- 原始：[test-duration.json](raw/test-duration.json)、[unit-tests.txt](raw/unit-tests.txt)。全量 CI 耗时以 PR 终态为准（见 PR checks）。

### 5.4 LOC（与 spec §7.1 同口径：server+src 生产 .ts/.tsx/.js/.jsx/.mjs/.cjs，排除 tests/testing/`.test.*`/`.d.ts`/locales/generated/third_party/node_modules/dist）

| 口径 | baseline | H6 前（c352d416） | H6 后（d7fd7f4） | 变化 |
|---|---:|---:|---:|---:|
| 核心自有生产 LOC / 文件 | 498,336 / 3,153（spec §7.1 @6962612） | 498,953 / 3,155 | **498,940 / 3,155** | **-13 行** |
| 测试 LOC / 文件 | 605,330 / 3,126（spec §7.1） | 597,681 / 3,083 | **597,805 / 3,084** | +124 行 / +1 文件 |

- 与“删一半 / 快 100 倍方向”的差额如实报告：本票是 2b 读链路验收+收口，不是 UI/旧代码大规模删除票（H7 负责 2c 删旧 UI/旧模块），生产净 -13 行、测试 +124 行（覆盖新增），**未达到 100 倍代码减少**；性能上本票可证明的是 auto-recall p95 60.15ms（<2.5s）、turn 首字热轮 +17~84ms、无错误/超时；下一轮逼近路径：① 将 auto-recall 与 system prompt 组装（Core page/about/preferences HTTP 读取）并行化，当前串行等待约数十 ms 首字；② 对空 bank/无变化集合短路或合并 HTTP 边界调用，减少 2 bank 固定 2 次 recall 开销；③ 剖析 Hindsight 本地 embedding/rerank 服务端耗时并调低不必要 rerank/tokens；④ H7 删旧 UI/模块完成 LOC 目标。不把未做项写成已达成。

## 6. 真实 vs 模拟 / 未验与限制

- **真实**：Hindsight 1.3.2 daemon + pg0 PostgreSQL + 本地 embedding/rerank；H4 gateway + 真实 DeepSeek 账号 grant（retain 抽取、consolidation、reflect、Core Page refresh 全部真实 HTTP 200）；H3 迁移导入真实 fixture 供 perf；所有 runtime HTTP 带 `Authorization: Bearer`；Hindsight `transfer/export` + `transfer/import` 往返；真实 DeepSeek 聊天 3 模式探针。
- **模拟/单测**：`server/memory/runtime.test.ts` 使用 FakeHindsight/本地假 HTTP（并行延迟 80ms 假 server、挂起 server、死端口）验证协议/策略/超时；`H6-A3` 的死端口/挂起 server 属降级演练（非真实 Hindsight 故障注入）；全部合成数据无真实用户正文/token。
- **未验/限制**：
  1. 未在 live `~/.workbench` 或真实用户数据上执行（按票面；隔离临时目录+合成 fixture）。
  2. 前端旧记忆 UI 仍是 H7 范围：personal Settings 的 About me 展示仍读 `config.json#profile.aboutMe`，Team `/api/me` 的 `memberProfile` 仍读冻结的 `people/<person>/about.json`（写路径已进 Hindsight user bank；模板/旧文件冻结）；这些读取不再进入 prompt，但 UI 显示/H7 重写未验。
  3. `memory_remember kind=preference` 仍按 H5 设计 append 到 user bank `preferences` 文档；H6-S2 的改口验收验证的是 fact + consolidation observation 路径（旧 raw fact 不再注入）；对 `preferences` 文档内历史行的自动删除/取代未实现，列入后续（需要 UI/适配层显式编辑/取代策略）。
  4. UI 旧 FTS（`/api/search` → `searchMessagesAsync`）保留为只读、不参与模型/`session_search`；未整体关闭 UI FTS（票面允许“关闭或只读不参与模型”）。
  5. 回退：H6 为纯代码变更（未改数据/旧文件），2b 回退 = revert `8b5b5ab`+`d7fd7f4` 回 `c352d416`（H5 2a 快照），旧文件保持冻结/备份不写；若需回到 2a 前旧文件引擎，按 #233 H5 证据的回退演练（`memory-v0-file-engine` + H3 备份/恢复，RTO 749ms）操作；本票未重跑该回退演练。
  6. 本机 sandbox 下 pg0 仍沿用 H4 绕过（显式 `pg0 start --port` + `HINDSIGHT_API_DATABASE_URL`），非 sandbox 宿主行为未验；全量 Electron/真实安装包 smoke 与完整仓库 CI 以 PR 终态为准。
  7. H6 签字前未对外发布、未改发布包/版本号、未合并 main。

## 7. 复跑命令

见 [commands.txt](raw/commands.txt)。核心：

```bash
# 真实 Hindsight 1.3.2 + 真实 DeepSeek 全量 e2e（合成 fixture/隔离临时目录）
cd workbench
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache \
  node --experimental-strip-types ../ai-docs/evidence/234/run-h6-e2e.ts --out ../ai-docs/evidence/234/raw

# 真实 DeepSeek chat 首字/端到端 3 模式
cd ..
HINDSIGHT_API_BIN=<H4>/.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=<H4>/.hf-cache \
  node --experimental-strip-types ai-docs/evidence/234/run-h6-chat-perf.ts ai-docs/evidence/234/raw/chat-perf.json

# 聚焦测试 / 类型 / lint / 文档检查
cd workbench
node_modules/.bin/vitest run server/memory server/message-db.test.ts server/message-search-unicode.test.ts \
  server/message-search-worker.test.ts server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts \
  server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=verbose
node_modules/.bin/tsc -p tsconfig.server.json --noEmit && node_modules/.bin/tsc -b --pretty false
node_modules/.bin/oxlint --deny-warnings .
cd .. && node ai-docs/cli.ts check
```
