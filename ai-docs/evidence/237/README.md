# #237 H9 真实数据验收草稿（隐私 / 费用 / 延迟 / 回退；待天一复核与顾问签认）

- 日期：2026-12-16（Asia/Shanghai）
- 分支：`ticket/237-h9-real-data-acceptance`（基于 `main@64271699`，H8 #236 已合并关票）；**本票只做验收与文档，未改实现代码、未改 main、未合并、未对外发布**
- PR：https://github.com/ShuJ0/plan-s/pull/249
- 状态：**草稿，待复核 / 待顾问正式签认；本报告不代签，也不构成发布批准。** 顾问签字栏：待签。
- 数据边界：从 live `~/.workbench` **只读**快照 legacy 记忆输入（`workspaces/*/MEMORY.md`、`memory/**`、`memory-journal/*`、`memory-upkeep.json`、`profile-learned.json`、`config.json#profile`、`messages.db` sqlite 备份）到隔离目录 `/tmp/omb-237-real-copy`；全程未写 live 数据目录；源文件只读对比见 `raw/prod-readonly-check.json`。证据已脱敏：**不提交真实记忆正文、凭据、真实 bot id 映射**（bot id 在 raw 中以 `mem-bot-a/b/c` 伪名出现；完整未脱敏 manifest/日志/备份归档只留在本地临时工作目录，未入库）。
- 运行环境：macOS 27.2.1 arm64、Node v24.22.3、Python 3.12.16、`hindsight-api==1.3.2` + `hindsight-embed==1.3.2`、`pg0-embedded 0.18.1`（PostgreSQL 18.7）、本地 `BAAI/bge-small-en-v1.5` + `hindsight-ai/hs-rerank-1`（经 `https://hf-mirror.com` 预下载到隔离缓存；因本机代理不可达，Hindsight 子进程内移除 `*_PROXY`；模型与产品一致）、真实 DeepSeek 账号 grant（`deepseek-flash`，经本机 loopback gateway）。

## 0. 结论摘要（草稿）

| 验收域 | 本轮结果 | 关键读数 / 说明 | 原始证据 |
|---|---|---|---|
| 真实数据 H3 备份 / 迁移 / 导入 | **实测通过** | 备份 17,862,062 B、SHA-256 `7586cb3d…` 校验通过（44 文件，16 s 内）；dry-run 4 banks / 43 docs / 380 facts（9 MEMORY 行、21 topics、12 logs、1 thread note、6 learned；5 excluded、1 skipped），源树不变；真实 Hindsight transfer/import 幂等成功，4/4 bank fact 级 0 差异 | [real-backup.json](raw/real-backup.json)、[real-migration-dry-run.json](raw/real-migration-dry-run.json)、[real-migration-import.json](raw/real-migration-import.json) |
| export→import 往返 | **实测通过** | 4 个真实 bank 全部往返：docs/raw facts 计数一致（10/172、6/64、21/138、6/6），fact 级 metadata/tags/observation_scopes/日期 0 差异，召回集合一致 | [real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json) |
| §4.2 硬场景 1–6（真实副本） | **实测通过** | 6/6 场景组在真实迁移数据副本（每场景以**真实迁移文档子集**为背景 + 带标记探针）上全部断言 true；真实 DeepSeek/Hindsight 1.3.2 实测 | [real-s1-preference.json](raw/real-s1-preference.json)、[real-s2-change-mind.json](raw/real-s2-change-mind.json)、[real-s3-expiry.json](raw/real-s3-expiry.json)、[real-s4-thread-isolation.json](raw/real-s4-thread-isolation.json)、[real-s5-forget.json](raw/real-s5-forget.json)、[real-s6-about-preferences.json](raw/real-s6-about-preferences.json) |
| 回退演练 2a / 2b / 2c + H3 恢复 | **实测通过（16/16 checks）** | RTO：2a **1,850 ms** / 2b **915 ms** / 2c **24,709 ms**（均 ≤15min）；H3 恢复 44 文件逐 hash 一致，restore 202 ms；2a/2b 窗口期 2 bot + 1 user fact + About me 0 丢失 | [real-rollback-drills.json](raw/real-rollback-drills.json) |
| 隐私 / 安全清单 | **实测通过** | 3 个进程内 sentinel（DeepSeek grant、gateway token、Hindsight bearer）扫描日志/prompt/隔离配置 0 命中；suppressed 词条不出现在 prompt/mission/log；`memoryEnabled=false` 8 入口 0 HTTP 调用；监听仅 `127.0.0.1` | [real-privacy-audit.json](raw/real-privacy-audit.json)、[real-a2-disabled.json](raw/real-a2-disabled.json)、[loopback-listeners.txt](raw/loopback-listeners.txt) |
| auto-recall 200 / 本地 embedding+rerank | **实测通过（2.5s 预算）** | 200/200 非空、0 错误/0 超时；p50 **214.46 ms** / p95 **220.75 ms** / p99 222.96 ms / max 224.18 ms；真实 `/metrics`：query embedding 均 9.32 ms（403 次），本地 rerank 均 117.01 ms（403 次）；旧文件引擎同副本 p50 0.46 ms / p95 0.697 ms | [real-perf-autorecall.json](raw/real-perf-autorecall.json)、[real-perf-metrics-delta.json](raw/real-perf-metrics-delta.json)、[autorecall-before.json](raw/autorecall-before.json) |
| 聊天首字 / 端到端 与 helper/gateway 挂起/超时 | **部分通过 / 发现退化**：首字与 engine total 通过；**client wall p95 +302ms/+17.62% 超 H6 门槛（≤10% 且 ≤150ms）**；降级全回复 OK，但 hanging helper 首字/可见时延 +~2.5s | 配对 100 轮（含冷轮）全 250 轮聊天（含 4 个降级模式）回复 OK、errors 0；healthy first-frame p95 +28ms (+1.83%)、total +43ms (+2.56%) 通过；client wall p95 +302ms (+17.62%) 未过门槛；dead helper / dead gateway / hang gateway 回复 OK；hang helper 5/5 OK 但 wall p95 4,214ms（超时 2.5s 预算外显） | [chat-perf.json](raw/chat-perf.json) |
| 用户 21:52 净代码 / LOC / 100x | **未达标（如实）** | 自有源码 64271699 实测 **500,150 行 / 3,155 文件**，相对规格基线 498,336 **+1,814 行（+0.36%）**，距 ≤249,168 目标缺口 **250,982 行**；H1–H8 统一口径净代码账生产 +3,559 / 测试 -6,176；100x 未达 | [loc-current-64271699.json](raw/loc-current-64271699.json)、[net-code-ledger.json](raw/net-code-ledger.json) |

**本轮发现 / 需天一复核与顾问裁定的事项（不代签）：**
1. **helper 挂起超时对首字的影响 + chat wall p95 失败**：dead helper、dead/hang gateway 下聊天回复全部 OK；但 **helper 端口挂起不应答（timeout 路径）** 时，`autoRecall`/`memoryPrompt` 共用 2.5s 超时预算，用户可见 client wall p50 3,466ms / p95 4,214ms（比 baseline wall p95 1,714ms 多约 2.5s），**超时影响首字/可见时延**（详见 §4.3）。另外 healthy 相对 baseline 的 client wall p95 为 **+302ms / +17.62%**，超过 H6 延续门槛（≤10% 且 ≤150ms）；engine first-frame/total p95 分别 +28ms(+1.83%)/+43ms(+2.56%) 通过。是否接受/修复请顾问裁定 / 对应票处理（本票不改实现）。
2. **发布结论**：本报告仅为草稿；**不批准对外发布**。需天一复核、顾问正式签认；H8 的 Developer ID 签名/公证外部阻塞仍存在（仅 ad-hoc，见 #236 证据）。
3. **删一半 / 快 100 倍方向未达**：LOC 较基线未减反增 +1,814 行；auto-recall 相对旧进程内 FTS 仍慢约 300 倍（绝对 p95 仍 < 2.5s 预算）；聊天首字/端到端只有小幅 p95 退化（详见 §6/§4）。

## 1. 真实数据迁移演练与 export→import 往返（真实数据，只读副本）

**命令**：`node ai-docs/evidence/237/stage-real-data.mjs "$HOME/.workbench" /tmp/omb-237-real-copy /tmp/omb-237-source-before.json` 然后 `HINDSIGHT_API_BIN=<H4>/.../hindsight-api HINDSIGHT_HF_HOME=<H4>/hf-cache node --experimental-strip-types ai-docs/evidence/237/run-h9-real-e2e.ts --out ai-docs/evidence/237/raw --real-copy /tmp/omb-237-real-copy --perf-calls 200`。

**结果（真实）**：
- H3 备份：44 文件（3 bots/3 layers、3 MEMORY、34 memory files、3 journals、1 upkeep、profile-learned、config profile、messages.db）+ `config-profile.json`；archive 17,862,062 B；SHA-256 `7586cb3d…` 与 `verifyBackup` 一致；耗时 stage 66ms / tar 21ms / compress 172ms / sha256 9ms / total 463ms。归档含真实数据，**未入库**（只保存报告/SHA 在 raw）。
- H3 dry-run：4 banks、43 docs、380 facts；`selfCheck.ok=true`、`differences=[]`、`sourceUnchanged=true`；5 excluded、1 skipped（真实 `config.profile.aboutMe` 仅含 learned 行，按规则 skipped 为 about-me-empty；learned 6 条进入 user-owner bank）；manifest SHA 见 [real-migration-dry-run.json](raw/real-migration-dry-run.json)。
- 真实 Hindsight transfer/import：4/4 bank 首次导入 completed、expected=actual（10/172、6/64、21/138、6/6，合计 43 docs/380 facts）；第二轮幂等 `documentsSkipped` 338、0 差异；所有 fact 级校验（documents/originalTextHash/factsCount/tags/observationScopes/metadata/dates/factType/factState/documentTags/documentMetadata/documentCreatedAt）mismatches 0；耗时 dryRun 127ms / import 11,091ms / total 11,222ms。
- export→import 往返（Hindsight `transfer/export` → `transfer/import`，同实例 4 bank → 4 新 bank）：docs 10/10、6/6、21/21、6/6；raw facts 172/172、64/64、138/138、6/6；逐 fact 比对 document_id/text hash/fact_type/state/tags/observation_scopes/metadata/mentioned_at/occurred_start/occurred_end/context + document original_text/tags/created_at：**mismatches=0，documentMismatches=0**；raw-fact recall 结果 hash 集合 source=target（8/8、1/1、9/9、6/6）；归档 bytes/sha256 见 raw。说明：Hindsight 1.3.2 默认 `transfer/export` 不导出派生 observation（`include_observations=false`），往返比较按原始 world/experience facts 与 documents；目标侧重巩固派生新 observation，不作逐字等同要求。
- 只读证明：隔离副本文件树 SHA 全程不变（`H9-RO`）；live 源文件前后只读比对见 [prod-readonly-check.json](raw/prod-readonly-check.json)（未写 live）。备份归档/完整 manifest 含真实正文，留在本地临时目录，未提交公共仓库。

## 2. §4.2 硬场景 1–6（真实迁移数据副本，真实 Hindsight 1.3.2 + 真实 DeepSeek）

所有场景脚本与原始输出在 [run-h9-real-e2e.ts](run-h9-real-e2e.ts) / `raw/real-s*.json`；**真实**调用：Hindsight 1.3.2 + pg0 PostgreSQL + 本地 embedding/rerank + 真实 DeepSeek grant。为保证每条场景可控且不把 380 条真实事实反复做 LLM 共识，每个场景在**从真实 H3 归档导出的真实文档子集**（保留真实 metadata/tags/obs scopes/日期）上叠加带唯一标记的探针文本；完整 380 facts 的真实迁移/往返已在上节单独验证。探针文本为合成文本（已标注「H9真实副本探针」）。测试环境关闭了全局后台自动巩固（`HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION=false`），由场景显式调用 `consolidate` / Core Page refresh，避免无关真实事实的后台队列干扰与费用；这是测试控制，不是产品默认配置。

| 场景 | 命令 / 断言 | 结果 | 真实/模拟标注 | 原始输出 |
|---|---|---|---|---|
| §4.2-1 中文偏好召回不编造 | 真实子集（bot-a 真实文档）+ 乌龙茶探针；`memory_remember/recall/autoRecall/reflect` + 真实子集 raw fact 召回 hash 校验；11 条断言全 true | PASS（`recallHasOolong`、`autoRecallFencedAndHasOolong`、`reflectRealDeepSeekHasOolong`、`realFactRecallableOnRealCopy` 等） | 真实（DeepSeek reflect/retain + Hindsight） | [real-s1-preference.json](raw/real-s1-preference.json) |
| §4.2-2 改口/取代 | 旧乌龙茶 → 新红茶，真实 consolidation observations；recall/autoRecall/reflect 只认新；10 条断言全 true | PASS | 真实（真实 consolidation + DeepSeek reflect） | [real-s2-change-mind.json](raw/real-s2-change-mind.json) |
| §4.2-3 `expires_at` 三条件 | 当天可见（fact/recall/autoRecall/prompt/Core Page 引用）；次日 sweep 后 fact invalidated、observation 不再有效、Core Page 刷新不再含证据、recall/autoRecall skip；restore 当天恢复；非法 `2026-02-31` 保留 warning、不自动失效、仍可召回；13 条断言全 true | PASS（Core Page 证据 token `青鸾H9S3`，pageAttempts=1；invalid `ok=true, valid=false, state=valid`） | 真实（Hindsight PATCH/consolidate/pages + 本地 LLM 摘要） | [real-s3-expiry.json](raw/real-s3-expiry.json) |
| §4.2-4 thread A tnote 隔离对抗矩阵 | 用真实迁移的 thread note（bot-b，真实 `tnote:be8b…`）+ 5 对抗上下文（同 bot thread B / 另一 bot / room 层 / member 层 / peer bot room）× 4 通道（recall/autoRecall/sessionSearch/memoryPrompt）+ 显式允许 chat 仍隐藏；0 泄漏；tag_groups 不含 tnote；5 条断言全 true | PASS（positive recall/autoRecall 可见，matrix 5×4 全 false） | 真实（真实 thread note 数据 + 真实 Hindsight 隔离） | [real-s4-thread-isolation.json](raw/real-s4-thread-isolation.json) |
| §4.2-5 forget 完整验收 + 往返 | 真实子集 bot+user；3 个含 `琥珀鲸H9S5` 探针文档删除/作废，派生 observation/Core Page/recall/autoRecall/prompt 清除；硬闸门阻止再记（含新 runtime）；suppressed 不进 prompt/mission/日志；bot+user export→import counts/recall/fact 级一致、无被忘词；真实背景 fact 仍可召回；16 条断言全 true | PASS（forget deletedDocuments=3, refreshedBanks=2；roundtrip 2 docs/2 facts + 7/7, mismatches=0, recallEqual=true） | 真实（Hindsight delete/PATCH/派生刷新 + 真实 LLM） | [real-s5-forget.json](raw/real-s5-forget.json) |
| §4.2-6 About me/prefer/learned | 真实 user-owner 6 条 learned 克隆（删 1 条后剩 5），两 bot 共享 user bank；About me/prefer 跨 bot prompt+autoRecall 即时可见；删 learned 后 recall/autoRecall/prompt 消失 + 原句再记 blocked；清空 About me 双 bot 同步；room `aboutBank=null`；11 条断言全 true | PASS（learnedBefore=6 → after=5，removedOk=true，relearnBlocked=true） | 真实（真实迁移 learned 数据 + 真实 DeepSeek/Hindsight） | [real-s6-about-preferences.json](raw/real-s6-about-preferences.json) |

## 3. 隐私 / 安全复核清单

| 检查 | 方法 / 断言 | 结果 | 证据 |
|---|---|---|---|
| 无 key/token 进日志 / 配置 / prompt | 脚本内注入 3 个独立 sentinel（真实 DeepSeek grant、gateway token、Hindsight bearer）；扫描 raw gateway/Hindsight/runtime 日志（485 行）、隔离 HOME 中小配置文件（跳过 pg 数据）、并扫描 scenario prompt 文本（2,528 chars）：0 命中；`secretFileHits=[]`、`promptHasSecret=false` | **通过** | [real-privacy-audit.json](raw/real-privacy-audit.json)；gateway 日志 [gateway.log](raw/gateway.log)（仅 method/path/status/ms/model/format，无 body） |
| suppressed 词不进任何 prompt/mission/日志 | S5 探针词在 prompt/mission/runtime log 0 命中；真实 H3 suppressed 词条数 0；`retain_mission` 与 `suppressed` 通用规则不含词条；静态检查 gateway 永不记录 body | **通过** | [real-s5-forget.json](raw/real-s5-forget.json)、[real-privacy-audit.json](raw/real-privacy-audit.json) |
| `memoryEnabled=false` 零调用 | 8 个入口（remember/recall/reflect/forget/sessionSearch/autoRecall/memoryPrompt/retainChat）在现有真实 Hindsight 地址下调用：`httpCalls` 0→0，audited fetch 0；全部 `disabled`/null/空串；至少 8 条 skipped 日志 | **通过** | [real-a2-disabled.json](raw/real-a2-disabled.json) |
| 仅 `127.0.0.1` | 本轮 H9 栈 `lsof -nP -iTCP -sTCP:LISTEN` 过滤 server/gateway/Hindsight/pg0 端口：全部 `127.0.0.1:*`；另沿用 #236 clean-mac 6 条监听全 127.0.0.1（无 `::1`/`0.0.0.0`） | **通过** | [loopback-listeners.txt](raw/loopback-listeners.txt)、[#236 证据](../236/README.md) |
| 配置只存 baseUrl+token（无 LLM key） | 本轮 dev 路径以 env 注入 gateway token/grant（不落盘）；扫描隔离配置无 gateway token/grant；#236 clean-mac 实测 `config.json.memory.hindsight` keys 仅 `baseUrl/mode/token`、helper.json/导出无 token | **通过** | [real-privacy-audit.json](raw/real-privacy-audit.json)、[#236 证据](../236/README.md) |
| 只读真实数据 | 隔离副本全程 tree hash 不变（脚本内 H9-RO）；live 43 个跟踪静态文件中 **39 个 hash 不变**，4 个（2 个活跃线程 `memory/log/2026-12-16.md` + 对应 `memory-journal/*.ndjson`，mtime 21:30/22:00）在会话期间被**正在运行的 live Workbench app** 追加；H9 所有命令只写 `/tmp/omb-237-real-copy`/临时 HOME，未向 live 路径写入任何字节 | **通过（H9 测试未写 live；live app 并行写入已说明）** | [prod-readonly-check.json](raw/prod-readonly-check.json)、[summary.json](raw/summary.json) |

## 4. 延迟 / 费用 / 降级实测

### 4.1 auto-recall 200 次（真实副本，同口径前后对比）

- 命令：新链路 `run-h9-real-e2e.ts --perf-calls 200`（query「plan-s 的目标用户和验收标准是什么？」；真实副本 bot+user 两 bank，每次 2 bank 并行 recall + 渲染）；旧基线 `autorecall-before.ts` 在 `main@85fc47b1`（旧文件引擎 `buildRecall`）同一真实副本、同一 query、200 次。
- 结果（真实）：| 指标 | 旧文件引擎基线（85fc47b1，in-process FTS） | Hindsight 1.3.2 真实链路 | 判定 |
|---|---:|---:|---|
| calls / non-empty / fenced | 200 / 200 / — | **200 / 200 / 200** | — |
| p50 | 0.46 ms | **214.46 ms** | — |
| p95 | **0.697 ms** | **220.75 ms** | 远低于 2,500 ms 超时预算 |
| p99 | 0.872 ms | 222.96 ms | — |
| max | 1.008 ms | 224.18 ms | — |
| mean | 0.489 ms | 215.12 ms | — |
| 错误 / 超时 / error rate | — | **0 / 0 / 0%**（runtime httpCalls 400） | 通过 |

诚实结论：相对旧进程内 FTS，Hindsight HTTP + 本地 embedding/rerank 慢约 **317 倍**（p95 220.75 / 0.697），未达「快 100 倍」；绝对 p95 220.75ms 远低于 2.5s 预算、200/200 非空、0 错误/超时。
- 本地 embedding / rerank 读数（Hindsight `/metrics` 增量，见 [real-perf-metrics-delta.json](raw/real-perf-metrics-delta.json)、[metrics-perf-before.txt](raw/metrics-perf-before.txt) / [metrics-perf-after.txt](raw/metrics-perf-after.txt)）：`generate_query_embedding` 均值 **9.32 ms**（403 次，sum 3.7569s）；`reranking`（本地 hs-rerank-1）均值 **117.01 ms**（403 次，sum 47.156s）— rerank 占 recall 主耗时；`parallel_retrieval` 4.39ms、`entity_build` 2.67ms、`post_engine` 1.09ms、HTTP 到 handler 0.72ms。计数 403 = 200 次应用 autoRecall × 2 banks（400）+ 3 次窗口内其他 recall；`http_to_handler` 400。
- 费用：本地 embedding/rerank/PostgreSQL/pg0/模型推理=**$0 外部 API 费用**；本轮 e2e 真实 DeepSeek gateway 请求 **84** 次全部 HTTP 200（含 retain 抽取、consolidation、Core page refresh、reflect 等重试）；LLM token 累计读数（`metrics-initial → metrics-perf-after` 差）：Hindsight LLM 指标差：`hindsight_llm_calls_total`=**83**；input tokens **380,769**（262,053 + 118,716）、cached input **322,304**、output **8,315**、thoughts **12,019**（均含真实重试/场景调用）。未做美元计价（仓库无价格表；DeepSeek 用量记在用户自己的账户）；这些是真实调用计数，不是估算。

### 4.2 聊天 turn 首字/端到端（真实 DeepSeek dsh，真实数据副本）

- 命令：`run-h9-chat-perf.ts --out raw/chat-perf.json --real-copy /tmp/omb-237-real-copy --rounds 100 --dead-helper-rounds 20 --hang-helper-rounds 5 --dead-gateway-rounds 20 --hang-gateway-rounds 5`。
- 口径：同一机器/模型/消息「请只回复 OK 两个字」；baseline（未配置 Hindsight）与 healthy（真实 Hindsight + 真实副本导入 + Core Page）**配对交错**，每轮 healthy 后 drain chat retain 并等 Hindsight idle；包含第 1 轮冷轮；首字=服务端 `[perf] engine turn prompt to first update`（与 H6 同口径），另报 total/wall。
- 结果（真实）：| 模式（n） | 首帧 prompt→first update p50/p95/mean (ms) | engine total p50/p95 (ms) | client wall p50/p95 (ms) | 回复 OK / errors | 备注 |
|---|---:|---:|---:|---:|---|
| baseline（100） | 833 / **1,528** / 891 | 958 / **1,677** | 1,067 / **1,714** | 100/100 / 0 | 配对奇数先 baseline |
| healthy（100） | 825 / **1,556** / 915 | 946 / **1,720** | 1,268 / **2,016** | 100/100 / 0 | 真实副本 172 facts + Core Page（1.55s 生成）；drain failure 0 / idle failure 0 |
| Δ healthy−baseline p95 | **+28 ms / +1.83% PASS** | **+43 ms / +2.56% PASS** | **+302 ms / +17.62% FAIL** | — | H6 门槛：≤10% 且 ≤150ms；wall 超线 |

说明：首帧 p95 是服务端 engine `prompt to first update` 阶段（与 H6 同口径）；engine total 是该阶段总耗时；client wall 是从 `POST messages` 到客户端轮询看到新 bot 文本消息（真实用户可见时延）。healthy wall p95 比 baseline 多 ~300ms、p50 多 ~200ms，而 engine firstFrame/total p95 只差 28/43ms；推断与真实数据下后台 `chat_retain`（真实 DeepSeek 抽取 + Hindsight 写入）与客户端轮询/消息持久化竞争有关，需后续票定位（本轮不改实现）。
- 读取：① 首字/engine total 通过 H6 同口径门槛；② client wall p95 超线，列为未通过项（§0 发现 / §7 签字表标黄）；③ 100 轮配对各 100 samples、0 null，已修复前次脚本消息 API limit 不一致造成的误判；④ 真实副本导入 + Core Page 生成（1,548ms）在测试开始前完成，不计入 turn 延迟。

### 4.3 helper / gateway 挂掉或超时对聊天首字与回复的影响（真实聊天）

- dead helper（端口关闭）：dead helper（n=20）：回复 **20/20 OK**、errors 0；首帧 p95 **1,636ms**（p50 739），engine total p95 1,912ms，client wall p95 **2,048ms**（p50 958）；服务端记录 `[memory] decision=error` 100 条、auto-recall 走降级但未阻断引擎，首字/回复可用。
- hanging helper（TCP 监听但不响应，触发 runtime 2.5s 超时）：hanging helper（n=5）：回复 **5/5 OK**、errors 0；首帧 engine p95 886ms（p50 703），但 client wall **p50 3,466ms / p95 4,214ms**（比 baseline wall p95 1,714ms 多 ~2.5s，正好对应 2.5s timeout 预算）；服务端 `[memory]` 记录 timeouts=5、errors=15。**用户可见首字/回复被超时窗口推迟 ~2.5s**；这是 §7.2「helper … 超时不得影响首字」的未通过/待裁定项。
- dead LLM gateway（Hindsight 读正常，LLM 上游端口关闭）：dead LLM gateway（n=20，Hindsight 读正常、LLM base 端口关闭）：回复 **20/20 OK**、errors 0；首帧 p95 1,974ms（p50 822）、engine total p95 2,585ms、wall p95 2,842ms（p50 1,261）；服务端 `[memory] chat_retain` error=20 次（Hindsight 保留失败重试），但聊天首字/回复未被阻断（小样本 p95 尾受单次 DeepSeek 波动影响；p50 与 healthy 接近）。
- hanging LLM gateway（LLM 上游挂起）：hanging LLM gateway（n=5）：回复 **5/5 OK**、errors 0；首帧 p95 1,104ms（p50 610）、engine total p95 2,218ms、wall p95 2,560ms（p50 1,058）；Hindsight LLM 队列挂起期间聊天读取/回复未被阻断（小样本；未把服务端挂起队列超时后的最终错误纳入 5 轮窗口）。
- 结论：**结论（不粉饰）**：① dead helper、dead gateway、hang gateway 下聊天均可回复（250/250 总回复 OK 中覆盖）；② helper **挂起（timeout 路径）**时用户可见 wall 增加约 2.5s（p50 3,466ms vs baseline 1,067ms），因 turn 构建 prompt 前 await `memoryPrompt`/`autoRecall` 的 2.5s 超时预算；引擎 first-update 本身正常（engine p95 886ms）；这属于「超时影响首字」实测未过，需顾问裁定或后续票将 memory 读取移出首字关键路径/进一步缩短超时。③ dead gateway 下 20 轮均回复 OK，但后台 chat_retain 记录 20 次错误（预期降级），未见首字被阻断。

### 4.4 测试耗时（接入前 `85fc47b1` vs 当前 `64271699`，同机同命令）

| 口径 | 接入前（85fc47b1） | 当前（64271699） | 变化 | 原始输出 |
|---|---:|---:|---:|---|
| `vitest run server/memory` | 36 files / 320 tests，Duration 56.39s（real 56.62s） | 16 files / 74 tests，Duration 3.86s（real 4.08s） | **-52.53s / -93.2%**（用例数也因旧测试删除而变化） | [tests-before-memory.txt](raw/tests-before-memory.txt)、[tests-after-memory.txt](raw/tests-after-memory.txt) |
| 聚焦 batch（memory+message-db+message-search×2+system-prompt+shared-user-profile e2e+bot-api e2e+table inventory） | 43 files / 461 tests，Duration 86.42s（real 87.78s） | 23 files / 209 tests，Duration 32.70s（real 32.94s） | **-53.72s / -62.2%**（real -54.84s） | [tests-before-focused.txt](raw/tests-before-focused.txt)、[tests-after-focused.txt](raw/tests-after-focused.txt) |

- 说明：规格 S0 基线记录的全量 `vitest run src` 446s（main@0fbac97，12,204 passed）未在本轮重跑；本轮给出的是同命令、同范围的前后实测 + PR CI 终态。

## 5. 回退演练 2a / 2b / 2c + H3 备份恢复（真实副本）

命令：`run-h9-rollback.ts ai-docs/evidence/237/raw --real-copy /tmp/omb-237-real-copy`；原始输出 [real-rollback-drills.json](raw/real-rollback-drills.json)、[real-rollback-tests.txt](raw/real-rollback-tests.txt)（全部真实 Hindsight 1.3.2 + 真实 DeepSeek + 真实副本；旧 `memory-v0-file-engine` tag `2b6ce984` 真实代码 checkout 读回）。

| 回退点 | 演练链 | 结果 / RTO | 原始证据 |
|---|---|---|---|
| 切前 H3 备份 + 恢复 | 真实副本创建 tar.zst + SHA-256 + verify；2a 回退时恢复并逐文件 hash 比对（含 messages.db、config-profile 合并） | 备份 SHA 通过；恢复 44/44 文件 hash 一致（restore 202ms），config profile 合并 ok；H3 恢复 RTO 实测 202ms | [real-rollback-drills.json](raw/real-rollback-drills.json) |
| **2a 回退点**：停新版 → 恢复备份 → 切旧 tag | 真实导入 380 facts → 窗口期写入 2 bot facts + 1 user fact + About me（经真实 retain）→ `transfer/export`（含窗口事实）→ 停 Hindsight 并删 pg0 实例存储 → 恢复切前备份（逐文件 hash 一致）→ checkout `memory-v0-file-engine@2b6ce984` 读回真实数据 → 从真实 export 回填窗口事实到旧文件 → 旧引擎逐条读回 0 丢失 | **通过（0 丢失）**；RTO 1,850ms（restore 202ms + stop 600ms + 旧 tag 切换/读回）；2 bot facts + 1 user fact + About me 逐条 0 丢失；既有 topics/logs/threads/learned/other bots 全保留 | `details.rollback2a` in [real-rollback-drills.json](raw/real-rollback-drills.json) |
| **2b 回退点**：代码回 2a 前快照 + 停用 Hindsight 读 | 旧文件冻结/恢复为切前真实数据 + Hindsight 读禁用（旧 `server/index.ts` 无 `createMemoryRuntime/OMB_HINDSIGHT_URL`）→ 窗口写入仅存在 Hindsight，从 export 回填旧文件（快照/恢复）→ 旧引擎读回真实数据 + 窗口事实，0 丢失 | **通过（0 丢失）**；RTO 915ms；2 bot facts + 1 user fact + About me 0 丢失；旧文件保留 3 workspaces/9 MEMORY lines/21 topics/12 logs/1 thread/6 learned | `details.rollback2b` in [real-rollback-drills.json](raw/real-rollback-drills.json) |
| **2c 回退点**：仅代码 revert，数据保留 | Hindsight 真实数据不删不回滚；checkout `pre-2c` commit `a1e222c6` → 旧（H6）runner 直接读同一 Hindsight 数据，召回真实 fact hash 一致，raw facts 172/10 docs 前后一致 | **通过**；RTO 24,709ms（含启动真实 Hindsight+导入 380 facts 13s 后读回）；真实 fact 召回 hash 匹配，memoryPrompt 0 chars（无 Core page 期望） | `details.rollback2c` in [real-rollback-drills.json](raw/real-rollback-drills.json) |

## 6. 用户 21:52 硬指标：净代码账 / LOC / 快 100 倍方向

### 6.1 各阶段净代码账（`git diff --numstat`，按 PR merge^1..merge 汇总，统一分类）

脚本 [net-code-ledger.mjs](net-code-ledger.mjs)，完整逐文件账本 [net-code-ledger.json](raw/net-code-ledger.json)，摘要 [net-code-ledger-summary.txt](raw/net-code-ledger-summary.txt)。分类规则：生产=`workbench/{server,src,shared,electron,scripts}` 非测试代码 + `package.json`/`electron-builder.yml`；测试=测试文件/tests/testing；fixtures_goldens=`workbench/{evals,contracts}`、golden/contract JSON；evidence_docs=`ai-docs/**`、`docs/**`、`*.md`、memory evidence；config_locale=其他配置/locale。**所有数字为 `git diff --numstat` 实数**。

| 阶段（issue/PR） | 生产 文件 / +增 / -删 / 净 | 测试 文件 / +增 / -删 / 净 | fixtures/goldens 净 | evidence/docs 净 | 票面自报核对 |
|---|---:|---:|---:|---:|---|
| H1 #229（#239/#240/#241） | 12 / +52 / -71 / **-19** | 21 / +271 / -51 / **+220** | 0 | +5,021 | — |
| H2 #230（#238） | 9 / +1,941 / -0 / **+1,941** | 9 / +1,990 / -0 / **+1,990** | 0 | +212 | — |
| H4 #232（#242） | 2 / +1,267 / -0 / **+1,267** | 1 / +289 / -0 / **+289** | 0 | +7,429 | — |
| H3 #231（#244） | 11 / +3,298 / -0 / **+3,298** | 4 / +797 / -0 / **+797** | 0 | +3,543 | — |
| H5 #233（#245） | 71 / +1,311 / -5,672 / **-4,361** | 93 / +321 / -9,864 / **-9,543** | -318 | +15,467 | 票面生产 -4,697（不含 golden）/测试 -8,981/合计 -14,245；差异来自本次把 evals/goldens 单列 + scripts/electron 归类口径 |
| H6 #234（#246） | 13 / +212 / -228 / **-16** | 6 / +255 / -131 / **+124** | 0 | +12,154 | 与票面生产 -16 / 测试 +124 完全一致 |
| H7 #235（#247） | 41 / +1,582 / -1,717 / **-135** | 37 / +908 / -1,055 / **-147** | -30 | +1,568 | 票面生产 -142 / 测试 -149（本次把 4 个 golden/契约文件单列，差 7/2 行） |
| H8 #236（#248） | 9 / +1,587 / -3 / **+1,584** | 2 / +95 / -1 / **+94** | +84 | +8,619 | 票面生产 +1,672（含 http-contract golden +84）、测试 +94；统一分类差异 4 行（config 归类） |
| **H1–H8 合计** | **168 / +11,250 / -7,691 / 净 +3,559** | **173 / +4,926 / -11,102 / 净 -6,176** | **-264** | **+54,013**（另 config_locale +38） | — |

- 读法：**测试代码净减 6,176 行，但生产代码净增 3,559 行**（H5 一次性删旧 -4,361 后，H8 helper 纯新增 +1,584 把生产拉回净增）；未达「删一半」；无隐藏双层逻辑复活（H5/H6/H7 静态守卫与真实数据单写结果佐证）。

### 6.2 自有源码 LOC 相对 498,336 基线（规格 §7.1 口径，脚本 [loc-ledger.mjs](loc-ledger.mjs)）

| 合并点 | 文件数 | LOC（`wc -l` 换行计数） | 原始输出 |
|---|---:|---:|---|
| 规格基线 main@6962612 引用值 | 3,153 | 498,336 | Spec #228 §7.1 |
| 同口径本机复算 6962612 | 3,153 | **498,318** | [loc-baseline-6962612.json](raw/loc-baseline-6962612.json) |
| H6 合并点 a1e222c6 | 3,155 | 498,920 | [loc-h6-a1e222c6.json](raw/loc-h6-a1e222c6.json) |
| H7 合并点 3abdb512（H7 票面报 498,803） | 3,152 | 498,809 | [loc-h7-3abdb512.json](raw/loc-h7-3abdb512.json) |
| **当前 main 64271699（H8 合并后）** | **3,155** | **500,150** | [loc-current-64271699.json](raw/loc-current-64271699.json) |

- 相对规格基线 498,336：**+1,814 行（+0.364%）**；相对本机复算基线 498,318：**+1,832 行（+0.367%）**；**未净减 ≥50%**。
- 目标 ≤249,168 行（498,336 × 50%）；按当前 500,150 行，**缺口 250,982 行**（还需再减少 50.18%）。H7 时 -117 行、H8 新增（helper/UI/打包接线 + server/src 1,341 行 + scripts/config 471 行）使自有源码反增；下一步需专门删减票，不能以估算/证据文档冒充。

### 6.3 快 100 倍方向：基线 / 本轮可证数字 / 下一轮逼近路径

- **基线**：旧文件引擎（in-process SQLite FTS，main@85fc47b1）真实副本 auto-recall 200 次 p50 **0.46ms** / p95 **0.697ms** / max 1.008ms；H6 合成 fixture 旧引擎 p95 0.230ms（同量级）。S0 记录假引擎首 token 117ms / 首帧 116ms（非 Hindsight 接入后）。
- **本轮可证数字**：真实副本 Hindsight auto-recall p50 214.46 ms / p95 220.75 ms（相对旧文件引擎慢约 317 倍，但远低于 2.5s 超时预算，200/200 非空、0 错误/超时）；解析出耗时主项 **rerank 本地交叉编码器平均 117.01ms/次、query embedding 平均 9.32ms/次**（真实 `/metrics`，见 §4.1）。聊天 turn 首字/端到端 p95 相对 baseline first-frame **+28ms / +1.83% PASS**、engine total **+43ms / +2.56% PASS**、client wall **+302ms / +17.62% FAIL**（阈值 ≤10% 且 ≤150ms）。
- **结论**：**快 100 倍方向未达**；本轮把基线、瓶颈与退化/收益都量化到可复跑。**下一轮逼近路径（不改本轮范围）**：① 优先压缩 recall 主耗时 rerank（本地 hs-rerank-1 候选截断/批量/缓存、rerank 超时降级策略与双 bank 并行）；② 降低 query embedding 重复计算/跨 turn 缓存与连接复用；③ 聊天热路径与 memoryPrompt 早启动/无等待边界（含挂起 helper 的超时降级不影响首字）；④ 删代码目标单独立票（500,150 → ≤249,168 需要 250,982 行真实删除）。

## 7. v4 §6 验收线逐条签字表（草稿，待顾问签认）

| 验收线 | 已有实测证据 | 状态 | 顾问签认 |
|---|---|---|---|
| 第 1 步人设三条硬要求 + 真实 soul 守卫/负例/Chief 条款保留 | #229 证据（`ai-docs/evidence/229/`）、CI 已合并 | 沿用已合并验收 | 待签 |
| 记忆适配层 `server/memory/*` policy/tag 矩阵/工具/迁移单测 | #230/#231 证据 + 本轮聚焦测试 23 files/209 tests 通过 | 沿用 + 本轮回归通过 | 待签 |
| Hindsight 1.3.2 + 最短 gateway + 契约冒烟 | #232 证据；本轮真实 1.3.2 + 真实 DeepSeek 重测 | 沿用 + 本轮真实重测 | 待签 |
| 2a 写者切换/旧文件冻结/回退点 | #233 证据；本轮真实数据迁移 + 2a 回退演练 | 本轮真实副本通过 | 待签 |
| 2b 硬场景 1–6 / thread 隔离 / team 双层 / disabled / 延迟与错误率 | #234 证据（合成 fixture）；本轮真实副本 6/6 + 200 次性能 + 禁用 0 调用 | 本轮真实副本通过 | 待签 |
| 2c UI 重写 / 旧模块路由测试删净 / 只读备份 | #235 证据（DOM/路由 mock + 干净关闭） | 沿用（本票未改实现/UI） | 待签 |
| H8 本地 helper 最小成品 / clean-mac 72/72 / loopback / 隐私 / 卸载 | #236 证据；**签名/公证外部阻塞未闭** | 沿用；签名未达成 | 待签 |
| H9 真实数据迁移 + export→import 0 差异 | 本报告 §1（43 docs/380 facts/4 banks；0 差异/召回一致） | 实测通过 | 待签 |
| H9 §4.2 硬场景 1–6 真实副本 | 本报告 §2（real-s1…s6 全断言 true） | 实测通过 | 待签 |
| H9 回退演练 2a/2b/2c + H3 恢复 RTO ≤15 分钟 | 本报告 §5（2a 1,850ms / 2b 915ms / 2c 24,709ms，全部 ≤15min） | 实测通过 | 待签 |
| H9 隐私/安全清单 0 泄露 | 本报告 §3（0 secret hits、0 suppressed 泄漏、0 disabled 调用、仅 127.0.0.1） | 实测通过 | 待签 |
| H9 延迟/错误率/费用/本地 embedding+rerank 读数 | 本报告 §4.1（p95 220.75 ms ms、0 错误、$0 本地 API、真实 LLM 计数） | 实测通过（2.5s 预算内；100x 未达） | 待签 |
| H9 helper/网关挂掉或超时不影响首字与回复 | 本报告 §4.2/§4.3：dead helper/gateway/hang gateway 回复 OK；**hanging helper client wall +2.5s**；engine firstFrame/total 通过但 client wall p95 +17.62% 超门槛 | **部分通过 / 有发现，待顾问裁定** | 待签 |
| H9 用户 21:52 净代码账/LOC/测试耗时/100x 方向 | 本报告 §4.4/§6：LOC 500,150（+1,814，未达 -50%）；净账生产 +3,559 / 测试 -6,176；测试耗时实测；100x 未达 | **如实未达（缺删减票）** | 待签 |
| 2b 后对外发布闸门 | 本票只开 PR、不合并、不对外发布；H9 尚未签认；H8 签名阻塞 | 不发布 | 待签 |

**顾问签署区**：本报告由暗水起草，不代签。顾问正式签认（通过 / 有条件通过 / 否决）请在天一复核后于 #237 票面评论给出；当前结论：**草稿，待签认，未批准发布**。

## 8. 未验证项 / 限制（如实）

1. **真实数据仅隔离副本**：未在 live `~/.workbench` 上执行切流/写操作；真实数据验收使用只读快照副本；live 数据未被本票修改。
2. **硬场景真实数据背景为「真实迁移文档子集 + 合成探针」**：完整 380 facts 已做真实迁移/往返 0 差异；为避免 380 facts 多副本重复 LLM 共识，场景 1–6 使用从真实归档导出的真实文档子集（保留真实 metadata/tags/scopes/日期）+ 带标记探针；每场景的探针文本为合成，真实背景 fact 召回用 raw fact hash 校验。不是「在 live 生产库直接跑写场景」。
3. **helper 挂起超时首字**：实测首字被 2.5s 超时预算推迟（§4.3）；dead helper / gateway dead/hang 回复正常。是否满足"超时不影响首字"需顾问裁定/后续票修复；本票不改实现。
4. **H8 签名/公证**：无 Developer ID Application/notary 凭据，打包产物仍 ad-hoc（见 #236 README §6）；不属于本票能修复范围，发布前必须解决。
5. **DeepSeek 真实 JSON-schema 成功率**：本轮真实 DeepSeek 调用中日志观测到少量事实抽取/reflect 的 JSON parse / tool-call schema 警告（Hindsight 内置重试后多数成功），出现时测试脚本对探针做了重试（重试次数记入 raw）；未取得严格「首次成功率」统计，未验证所有 Hindsight schema 路径的 100% 成功率。
6. **未测环境**：未在 clean-mac VM / 新机器上重跑 H9（H8 clean-mac 已验 helper 打包/启动，但 H9 真实数据验收在开发机隔离栈完成）；Windows/Linux/x64 未验；`mode=remote` 真实远端未验。
7. **UI 真实浏览器 e2e**：沿用 #235 DOM/路由测试；本票未做真实浏览器点击；设置界面的真实 helper 交互未在 H9 重测。
8. **全量单测**：本地只跑了受影响聚焦套件（§4.4）；全量 CI 以 PR checks 终态为准；未在本地重跑 446s 全量基线。
9. **费用**：本地 embedding/rerank 确认 $0 外部 API；DeepSeek 以用户自己的账号计费，仓库无价格表，未折算美元；只记录真实 gateway 请求次数/延迟与 Hindsight token 计数（含本轮脚本重试/场景 LLM 调用）。
10. **观测到 Hindsight 背景行为**：`PUT bank config` 传 `enable_auto_consolidation` 在 1.3.2 被忽略（unknown param warning）；测试用全局 `HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION=false` + 显式 consolidate 控制场景，与产品默认后台自动巩固不同；真实产品默认开启时后台 LLM 队列/费用需在后续运行观测（本轮 e2e 早期全量导入时曾观察到后台巩固占用 CPU/LLM，故改为受控）。
11. **H9 清理项**：见 §9（本轮临时数据/运行时/缓存清理；未合并分支工作树保留施工）。
12. **Hindsight 原始 `entities` 残留（发现，不代签）**：一次中间复跑中，forget 后 raw Hindsight recall 响应的 `results[].entities` / `trace.entities` 仍带被忘词 `琥珀鲸H9S5` 的 canonical_name（文本/context/metadata 已无该词；最终提交的证据 run 中该残留为 0）。当前 adapter `mapRecallItem` 丢弃 `entities` 字段，且 tool 输出/autoRecall/prompt/mission/log 该词 0 命中；因此不影响本轮隐私清单通过，但建议给 Hindsight 上游/后续票记录：删除文档后实体表残留可能出现在 raw API，adapter 不要透传 entities（需保持）。

## 9. 清理汇报（长期规则：合并/关票后由暗水自行清理）

- **H8 #236 已清理**：
  - 已删除路径：`/Users/shu/.workbench/workspaces/74543e6c-16b8-47a5-817a-44c5df31c538/t-236`（已合并的 H8 worktree，含 `workbench/release` 8.3G、`workbench/dist-native` 3.0G 等构建产物）；
  - 实测释放：`12,096,692 KB`（约 **11.54 GiB / 12.10 GB**）；另清理 H8 dev fallback 残留临时目录 `/var/folders/jk/_s_vpjs129g19x_lz_55nrxr0000gn/T/h8-dev-X51NNB` **154,760 KB**（~151 MB）并停掉其孤儿 postgres 进程 94369（`-D .../h8-dev-X51NNB/...`）；合计释放 **12,251,452 KB（约 11.69 GiB / 12.55 GB）**；
  - 同时删除本地已合并分支 `ticket/236-h8-local-runtime-helper`（`ce047047`，已确认是 `origin/main` 祖先；本地 main 引用滞后才需 `-D`）；
  - 保留项：已合入 `origin/main` 的 H8 证据 `ai-docs/evidence/236/`（28 文件，含 clean-mac 72/72 读数）、H8 合并记录 `origin/main@64271699`、H8 证据引用的必要原始输出；未清理项：无。
- **H9 临时占用清理**：已清理以下临时占用，合计释放 **6,257,916 KB（约 5.97 GiB / 6.41 GB）**：`/tmp/omb-237-real-copy`（110,620 KB）、`/tmp/omb-237-preh5` 旧基线 worktree（173,092 KB，已 `git worktree remove`）、隔离 Hindsight 运行时+模型+uv缓存 `h9-h4`（5,549,540 KB）、4 个 LOC 提取目录 `/tmp/omb-loc-*`（423,880 KB）、`/tmp/omb-237-dryrun` + `/tmp/h9-e2e-out` + 临时日志/脚本缓存等（约 784 KB）、空 `/var/folders/.../T/h8-dev-jyUl98`；保留项：H9 未合并工作树 `/Users/shu/.workbench/workspaces/74543e6c-16b8-47a5-817a-44c5df31c538/t-237`（1.8G，含依赖供复审/CI 修复）及已入库证据 `ai-docs/evidence/237/`；未清理项：无（未动在途/他人工作区）。
- 未动在途/他人工作区（保留 t-170 / t-176 / t-205 / t-234 / plan-s 等他人/未合并工作区；只在 H9 自己工作树产证据/PR）。

## 10. 复跑命令与原始证据索引

见 [raw/commands.txt](raw/commands.txt)（完整命令、环境、端口与 caveat）。核心脚本：
- [stage-real-data.mjs](stage-real-data.mjs)：只读真实数据快照（不写 live；仅配置 profile；sqlite `.backup` messages.db）。
- [run-h9-real-e2e.ts](run-h9-real-e2e.ts)：真实 Hindsight/DeepSeek 迁移 + 往返 + 硬场景 1–6 + 200 次 auto-recall + metrics + disabled + privacy。
- [run-h9-rollback.ts](run-h9-rollback.ts) + [legacy-readback.ts](legacy-readback.ts)：2a/2b/2c 回退 + H3 恢复 + 旧 tag 读回。
- [autorecall-before.ts](autorecall-before.ts)：旧文件引擎基线。
- [run-h9-chat-perf.ts](run-h9-chat-perf.ts)：聊天首字/端到端 + helper/gateway dead/hang。
- [net-code-ledger.mjs](net-code-ledger.mjs)、[loc-ledger.mjs](loc-ledger.mjs)：净代码账/LOC 可复跑脚本。
- 本报告所有 raw 文件均在 [raw/](raw/)；真实数据正文、完整未脱敏 manifest、H3 备份归档、凭据不在公共仓库中（保留在本地临时目录，已按清理规则删除）。
