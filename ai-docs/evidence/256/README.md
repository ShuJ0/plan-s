# #256 修复 · preferences 文档历史行自动取代（H9 未闭合硬场景）

- 日期：2026-12-17（Asia/Shanghai）
- 基线：`main@e196c431`（含 #253/#254）；分支：`ticket/256-preferences-supersede`（只开 PR，未改 main、未合并、未发布、未代签）
- 环境：macOS arm64、Node `--experimental-strip-types`、真实 Hindsight `1.3.2`（打包形态 helper bundle，pg0-embedded PostgreSQL `0.18.1`，本地 embedding `BAAI/bge-small-en-v1.5` + rerank `hindsight-ai/hs-rerank-1`）、真实 DeepSeek 账号 grant 经 H4 回环 gateway（`deepseek-flash`）
- 数据：全部为**合成文本**并带 `（合成测试 #256）` 标记；HOME、pg0 实例、runtime 状态目录均为隔离临时目录，**未读取/写入 live `~/.workbench` 或真实用户记忆**；脚本结束时清理临时目录与 Hindsight 进程

## 根因

- `memory_remember kind=preference`（`workbench/server/memory/tools.ts`）固定以 `update_mode: "append"` 追加到 user bank 的 `preferences` 文档；`runtime.memoryPrompt` 读取并注入该文档全文 `original_text`，`autoRecall` 召回该 bank 由文档派生的事实/观察。
- 同一用户改口（同主题 A→B）时，旧行仍留在文档里，Hindsight 对 append 后的全文重新抽取，旧值继续出现在 `### Preferences` 与 recall/autoRecall 中；历史行自动取代未实现（H6 自报未闭合项）。

## 改动

1. 新增 `workbench/server/memory/preferences.ts`：纯函数合并 preferences 文档。
   - 一行一条有效偏好；同主题新偏好取代旧行，不同主题并存；同值（归一化后）幂等；A→B→C 最终仅 C。
   - 主题键确定性推导：显式 `主题：值` 标签 > 领域关键词（饮食、回复语言、回复风格、称呼、语气、格式、颜色、宠物、媒体、作息、旅行、技术等）> 改口提及旧词/共享框架兜底。文档保持人类可读原文，不加隐藏标记。
2. `tools.ts`：`kind=preference` 先读 `preferences`（经 suppressed 过滤），合并后以 **`update_mode: "replace"`** 写回完整有效行集合；Hindsight replace 删除旧文档派生数据并重抽，因此旧偏好事实/观察不会残留；相同值幂等时只读不写（零 retain POST）。返回值新增可选 `preference: {topic, active, superseded, idempotent}` 便于观测/测试；工具名与参数 schema 不变。
3. `runtime.ts` 无需改动：`memoryPrompt` 直接读 user bank `preferences` 文档、`autoRecall` 走 user bank recall，天然跨 bot 共享并在重启后从 Hindsight 持久化恢复。
4. `prompt.ts` / `tool-definitions.ts` **未改动**：工具名/参数合同与既有 prompt 预算、工具目录 golden 保持一致（曾试改说明文案导致 CI turn-prompt-budget / agents-catalog-wire / agents-bridge-wire 失败，已还原）。
5. 保留现有 suppressed/forget 硬闸门、`memoryEnabled=false` 零调用、空内容拒绝、secret redaction、无新增超长上限（沿用现有规则）。

## 质量门 / 真实 e2e 矩阵（真实 Hindsight 1.3.2 + 真实 DeepSeek）

命令见 [commands.txt](raw/commands.txt)。原始输出：[summary.json](raw/summary.json)、[tests.json](raw/tests.json)、[e2e-console.txt](raw/e2e-console.txt)、[health.json](raw/health.json)。

**4/4 场景组 PASS；27/27 断言 true + 2/2 环境检查（Hindsight healthy / DeepSeek gateway up）true = 29/29 checks。**

| 场景 | 断言 | 原始证据 |
|---|---|---|
| `H256-S1` 同主题改口 A→B，跨 bot 即时、重启持久 | `oldWriteOkAndInjected`, `newWriteOkAndSupersedes`, `documentOnlyNew`, `promptOnlyNewBothBots`, `autoRecallOnlyNewBothBots`, `recallPreferenceOnlyNew`, `memoriesNoStaleOld`, `reflectRealDeepSeekSaysNew`, `restartPersistsNew`（9/9） | [s1-supersede.json](raw/s1-supersede.json) |
| `H256-S2` 不同主题并存 + 同值幂等 + A→B→C | `differentTopicCoexists`, `sameTopicSupersededAcrossBots`, `changeOfMindABCCorrect`, `finalDocOnlyCurrentLines`, `bothBotsPromptCurrentOnly`, `idempotentRepeatNoWrite`, `idempotentDocUnchanged`（7/7） | [s2-matrix.json](raw/s2-matrix.json) |
| `H256-S3` suppressed/forget 硬闸门跨重启 + 空/敏感/超长现有规则 | `emptyRejected`, `secretRedacted`, `forgetDeletedDocAndVerified`, `suppressedBlocksRelearn`, `suppressedNoPromptOrRecall`, `suppressedPersistsAfterRestart`, `longPreferenceAcceptedNoNewCap`（7/7） | [s3-gates.json](raw/s3-gates.json) |
| `H256-S4` `memoryEnabled=false` 零 HTTP 调用 | `zeroHttpCalls`, `everyEntryExplicitlyDisabled`, `nothingWrittenToPreferences`, `skippedMetricsRecorded`（4/4） | [s4-disabled.json](raw/s4-disabled.json) |

### 脱敏原始读数（合成数据）

- S1 改口前 A：`（合成测试 #256）饮食偏好：我最喜欢喝乌龙茶，不喝咖啡。` → 两个 bot 的 `memoryPrompt` 与 autoRecall 均注入该值。
- S1 改口后 B（由另一个 bot 写）：`（合成测试 #256）饮食偏好：我改口了，现在最喜欢喝红茶。`
  - `preferences` 文档 `original_text` 精确等于 B，不含 `乌龙茶`；
  - 两个 bot 的 `memoryPrompt`（`### Preferences`）只含 B，`autoRecall` 只出现 `256-user 现在最喜欢喝红茶。` observation，不含旧值；
  - user bank `document_id=preferences` 的有效 memories 与全 bank `乌龙茶` 匹配数均为 0；
  - 真实 DeepSeek `memory_reflect` 的 user bank 回答「你现在最喜欢喝**红茶**」，无旧值；
  - **重启 Hindsight 进程（同 pg0 数据库）+ 新建 runtime** 后文档/`memoryPrompt`/`autoRecall` 仍只有 B。
- S2 不同主题并存后最终文档（3 行）：`饮食偏好：我改口了，现在最喜欢喝红茶。` / `回复语言：英文。` / `回复风格：只列要点清单。`；不含 `回复语言：中文。`、`三句话内`、`详细展开`；两 bot prompt 均含三条现行值。重复写 `回复语言：英文。` 返回 `idempotent:true`、`superseded:[]`、audited POST `/memories` = 0、文档逐字节不变。
- S3：空内容 `ok:false "content is required"`；含 `sk-test-...` 偏好写入后文档仅含 `«redacted`（原始 token 0 命中，且脚本对整个证据做 secret 替换）；`memory_forget about=青柠` 后文档 404、`verified:true`、再写同词 `blocked:true`，新 runtime 复用同 dataDir 仍 blocked；超长偏好（约 1k 字）按现有规则接受、无新增上限。
- S4：`remember(kind=preference)/recall/reflect/forget/sessionSearch/memoryPrompt/autoRecall/retainChat` 全部 disabled，`httpCalls` 增量 0，`preferences` 文档 404。

## 自动化测试 / 静态检查 / 类型

| 检查 | 结果 | 原始输出 |
|---|---|---|
| 聚焦 vitest（memory + message-db + system-prompt + 相关 e2e/route inventory + prompt 预算/agents golden） | **28 files passed / 1 skipped；339 tests passed / 1 skipped**（skip 为既有 `memory-health.ui.e2e`） | [unit-tests.txt](raw/unit-tests.txt) |
| 新增/扩展矩阵 | `preferences.test.ts` 11 条（合并/标签/关键词/兜底/幂等/去重）；`tools.test.ts` +2 条（replace/多主题/幂等/硬闸门）；`runtime.test.ts` +1 条（跨 bot prompt+autoRecall、runtime 重启、disabled 零调用） | 同上 |
| `tsc -p tsconfig.server.json --noEmit` | exit 0 | [typecheck-server.txt](raw/typecheck-server.txt) |
| `tsc -b --pretty false` | exit 0 | [typecheck-build.txt](raw/typecheck-build.txt) |
| `oxlint --deny-warnings .` | exit 0，0 warnings / 0 errors | [lint.txt](raw/lint.txt) |
| `node ai-docs/cli.ts check` | 10 checks, 0 failing | [ai-docs-check.txt](raw/ai-docs-check.txt) |

## 净代码账（不含 evidence 脚本/README）

`git diff --numstat e196c431..HEAD -- workbench/server`：

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（`workbench/server` 非测试） | 2（含新 `preferences.ts`） | +293 | -3 | **+290** |
| 测试（`*.test.ts`） | 3（含新 `preferences.test.ts`） | +236 | -0 | **+236** |
| **合计（主链路代码）** | **5** | **+529** | **-3** | **+526** |

## 失效条件 / 未验项（可控失效点）

1. **主题识别是确定性的，不是语义大模型**：显式 `主题：值` 或领域关键词/共享改口词时可靠；若两条同主题偏好既无共同标签/领域词、又无旧词复述或足够框架重叠（例如完全换词的开放式主题），会被视为不同主题而并存。需要时由调用方在内容中使用 `主题：值` 格式。
2. **并发写**：`preferences` 是读-合并-replace 的读改写，没有跨进程乐观锁；同一用户同时并发改两个偏好理论上可能后写覆盖先写（现有工具调用通常串行；本票未加锁，也未在真实并发下测）。
3. **forget 粒度**：沿用既有行为，`memory_forget` 命中 `preferences` 文档时整篇删除（不会保留其它主题行）；suppressed 词条写入仍被硬拦。
- 未在 live `~/.workbench` / 真实用户数据上执行（按票面用合成隔离数据）。
- 未跑打包 Electron 全 turn UI；e2e 走真实 runtime HTTP + 真实 Hindsight/DeepSeek。
- 未验跨版本升级/迁移旧 `preferences` 文档的多行内容（解析器会把非空行视为条目，按同主题规则合并）。

## 清理行

- e2e 临时目录 `omb-256-e2e-*` 由脚本 `finally` 删除；pg0 进程已停止；Hindsight/gateway 进程已退出。
- `ai-docs/evidence/256/raw/` 仅保留脱敏证据（无 key/token、无真实记忆正文）。
- 工作树保留待 PR 审阅/合并；构建产物 `workbench/dist-native`（2.4G，ignored）与依赖链接在提交后清理，不进入 git。
