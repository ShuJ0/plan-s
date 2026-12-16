# #237 H9 真实数据验收最终报告（真实副本 / 隐私 / 费用 / 延迟 / 回退 / UI；待天一复核与顾问签认）

- 日期：2026-12-17（Asia/Shanghai）
- 分支 / 基线：`ticket/237-h9-real-data-acceptance`，已并入最新 `main@35fd0953`（含 #250 修复：120ms turn memory 预算 + ONNX/64 rerank）；**本票只改 `ai-docs/evidence/237/` 文档/证据，不改实现代码、不合并、不改 main、不对外发布**
- PR：https://github.com/ShuJ0/plan-s/pull/249
- 状态：**最终验收证据稿，待天一复核、交顾问按 #237 票面 10 条正式签认；本报告不代签。10 条均有实测证据；存在未闭合/红项（见 §0）：旧 tag 文件引擎对比首字 p95 超门、hang-gateway 严格 OK 49/50、preferences 文档历史行自动取代未实现、UI helper 不可用仅显示 `fetch failed` 且健康徽标停留加载中。**
- 数据副本边界：从 live `~/.workbench` 只读调用 H3 备份命令 `createBackup/verifyBackup/restoreBackup` 生成隔离副本。仓库只保存计数、hash、脱敏片段；真实记忆正文、真实 bot id、key/token 不入库（见 §2 扫描）。原始归档/副本仅保留本地隔离路径（见 §1/§15 删除时间）。

## 0. 结论摘要（最终口径）

| 顾问 10 条前置条件 | 状态 | 关键结果 / 证据 |
|---|---|---|
| 1. 真实数据副本（H3 新备份、元数据对齐、隔离、源目录 hash） | **闭合** | live H3 备份：48 文件 / 18,830,570 B / SHA-256 `0f4878cbc370156664b502fef992691d68f568b8372936e4aedb9a05d24b2edf`；3 bots / 3 layers：MEMORY 3、topics 22、logs 14、journals 3、upkeep 1、profile-learned 1（6 条）、config-profile 1、aboutMe 0、messages.db 3（db+wal+shm）；前后 48 跟踪文件 hash 均为 `53a5cbd2…`、`liveUnchanged=true`、changed=0；全程 `OMB_DATA_DIR`/HOME/端口/pg0 隔离；[final-real-backup.json](raw/final-real-backup.json) |
| 2. 隐私与证据边界 | **闭合（报告定稿后重扫 0 命中）** | 本地副本 `/tmp/omb-237-final-copy` 权限 700，备份归档权限 600；证据目录扫描 3 个真实 bot id / 905 条真实记忆片段 / 凭据 0 命中；本地日志/prompt/配置/9 个导出归档凭据 0 命中；真实记忆只在本地导出归档/副本（功能所需，不入库）；[final-privacy-scan.json](raw/final-privacy-scan.json) |
| 3. 硬场景 1–6 按真实/合成计数 | **闭合（逐场景标注，不拿合成充数）** | 真实迁移 4 banks / 45 docs / 387 facts：`11/176、7/67、21/138、6/6`；S4 为真实 thread note 实测通过；S1/S2/S3/S5 为「真实背景 + 合成补位探针」，明确不计为真实数据通过；S6 真实 learned 6→5 部分通过 + synthetic About/prefer 补位，且 preferences 历史自动取代未实现=未闭合；H6 107 条未复用；见 §4 |
| 4. `expires_at` 三条件 + 每日调度真实触发（含关停跨午夜重启补救） | **闭合** | 三条件真实副本全部通过（当天可见/次日 fact+observation+CorePage 失效/restore/非法日期保留告警）；另通过真实 Workbench server 进程的 `setInterval → memoryRuntime.sweepExpiry(day)` 触发：跨午夜 `invalidated=1`，关停跨午夜重启后第一批 hourly tick 补救失效；测试时钟/1h 定时器压缩并明示（真实生产为重启后首个 1h tick 内补救，不立即执行）；[final-expiry-scheduler.json](raw/final-expiry-scheduler.json) |
| 5. §4.2-5/6 漏口 | **部分闭合；preferences 历史取代未闭合** | suppressed 词条扫描 prompt/mission/运行时日志/记忆日志/observations/Core Page/export 归档均 0 命中；export→import document 级 `tags/created_at/chunks/retain_params/original_text` 与 fact 级全部 0 差异；**preferences 文档历史行自动取代未实现，单列未闭合，不把场景 6 的 prefer 算真实数据通过**；[real-s5-forget.json](raw/real-s5-forget.json)、[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)、[real-s6-about-preferences.json](raw/real-s6-about-preferences.json) |
| 6. 首字/降级全量实测（打包应用、旧 tag vs 新 main、n≥200/各故障≥50） | **实测完成；有红项/条件（如实列未闭合）** | baseline/healthy 各 n=200 配对，4 个故障态各 n=50；回复成功：baseline 200/200、healthy 200/200、dead-helper 50/50、hang-helper 50/50、gateway-off 50/50、hang-gateway **收到回复 50/50、严格 OK 49/50（1 次模型输出“好的”）**；记忆工具 dead/hang helper 各 5/5 明确 `Hindsight memory is unavailable`；故障态对 healthy 的 firstFrame/total/client wall p95 增量全部过门（hang-helper wall p95 1,144ms vs healthy 1,378ms，无 2.5s 拖尾）；**但 healthy 对旧 tag 文件引擎 baseline 的 p95 增量：firstFrame +255ms/+27.90%、total +200ms/+18.67%、client wall +193ms/+16.29%，三项均超 H6 门（≤10% 且 ≤150ms）=红**；[final-chat-perf.json](raw/final-chat-perf.json) |
| 7. auto-recall 200 + DeepSeek 费用/JSON-schema | **闭合（含 3 次 JSON 解析失败如实记录）** | 新链路 ONNX/64：200/200 非空，p50 55.10ms / p95 56.07ms / p99 57.21ms / max 58.65ms，0 错/0 超时；旧文件引擎同口径 旧文件引擎同副本同 query 200 次 p50 0.593ms / p95 0.668ms / p99 0.708ms / max 0.852ms、non-empty 200/200；DeepSeek 83 次调用全部 HTTP 200、0 重试/0 失败，prompt 376,440（cached 320,256）/completion 20,795；JSON-schema 严格解析 53/56（94.64%，3 次失败）/json_object 26/26；官方价目折算 **$0.021865**（非高峰；本地 embedding/rerank 外部 API $0）；[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[final-deepseek-usage.json](raw/final-deepseek-usage.json)、[final-deepseek-pricing.json](raw/final-deepseek-pricing.json) |
| 8. 真实规模回滚 RTO + 48h 观察期 | **闭合** | 真实规模 H3 备份（48 文件/18,830,570 B/SHA 校验）恢复 + 三个打包应用：**2a 2,331ms / 2b 2,339ms / 2c 605ms**（均 ≤15min）；2a/2b 窗口写入 2 bot+1 user+About me 逐条 0 丢失，2c Hindsight 数据 176 raw facts 前后一致保留；§4.3 48h 观察期单列（谁监控/触发回滚指标/备份保留 7 天），签字仅「预发布验收签认」，不称 48h 已走完；[final-rollback-packaged.json](raw/final-rollback-packaged.json) |
| 9. 真实无头浏览器 UI e2e | **闭合（含 UX 发现）** | 打包 server（字节一致的 bundle 副本以 `.ts` 入口 + 本地 owner 信任环境供无桌面无头浏览器使用，见 §10）+ 打包自带 helper Hindsight 1.3.2 ONNX/64 + 真实数据副本；18/18 UI 断言通过：核心记忆页/健康 ok/刷新 Core Page/事实搜索编辑作废恢复删除/文档新建编辑删除搜索/导出下载+导入/About me 持久化/helper 不可用可见报错；无头 `--headless=new`，可见桌面操作 0；截图脱敏（真实正文与 bank 名掩码）不提交正文；**发现：helper 不可用时页面显示 `fetch failed` alert，但健康徽标停留“检测中…”而非明确 Hindsight 不可用（记录为 UX 未闭合项）**；[final-ui-e2e.json](raw/final-ui-e2e.json)、[final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png) |
| 10. 发布结论 / 净代码账 / 测试耗时 | **如实分层，不标达标** | 内部可用/预发布验收：**待顾问签认（非对外发布批准）**；对外可分发：**未通过（缺 Developer ID + 公证及 clean-mac 签名包重验）**；新 main LOC 500,201 行/3,156 文件，距 ≤249,168 缺口 251,033 行；H1–H8 统一口径生产 +3,559 / 测试 -6,176；全量测试 446s/12,204 passed 基线本轮**未重跑**（CI 分 shard 终态见 PR） |

> **未闭合 / 不通过项（不粉饰）**
> 1. **preferences 文档历史行自动取代未实现**（H6 自报，沿用；场景 6 的 prefer 只验证即时可见，不计真实数据通过）。
> 2. **首字/降级门（对旧 tag 文件引擎 baseline）红**：healthy 比旧文件引擎 p95 firstFrame +255ms/+27.90%、engine total +200ms/+18.67%、client wall +193ms/+16.29%，均超 ≤10% 且 ≤150ms；故障态 vs healthy 全部过门且回复可用，但 H6 门按 baseline/healthy 同口径未过。另 hang-gateway 一轮模型回复“好的”导致严格 OK 49/50（收到回复 50/50，非基础设施错误）。
> 3. **UI helper 不可用提示不完整**：可见 `role=alert` 文本 `fetch failed`，但健康徽标停留 loading（overview API 500），未显示明确 Hindsight 不可用文案。
> 4. 对外可分发未通过：缺 Developer ID + 公证 + clean-mac 签名包重验；H8 未验项：ad-hoc 签名、无 LaunchAgent 父子监督、仅 macOS arm64、remote 未真连、跨版本升级未测、server SIGKILL 残留未测。
> 5. 快 100 倍方向未达；删一半未达（LOC 实增）。
> 6. H9 签字最多为「预发布验收签认」；§4.3 48h 观察期未走完。

## 1. 真实数据副本（H3 新备份 + 隔离恢复 + 只读实证）

命令：`node --experimental-strip-types ai-docs/evidence/237/stage-h9-backup.ts "$HOME/.workbench" /tmp/omb-237-final-backup /tmp/omb-237-final-copy /tmp/omb-237-final-backup-summary.json h9-real-final`（脚本使用 `workbench/server/memory/migration/backup.ts` 的 `createBackup/verifyBackup/restoreBackup`，非旧合成 fixture）。

- **最终归档（唯一口径，正文/raw 全部对齐）**：`18,830,570 B`；SHA-256 `0f4878cbc370156664b502fef992691d68f568b8372936e4aedb9a05d24b2edf`；`report.archiveSha256`、`verifyBackup`、`sha256sum` 三处一致；归档文件数 **48**；`verifyBackup` 校验 48/48；`restoreBackup` 恢复 48/48 文件；原始本地路径 `/tmp/omb-237-final-backup/memory-backup-20261216T173954Z.tar.zst`（目录 700 / 归档 600），隔离副本 `/tmp/omb-237-final-copy`（700）。
- **每层条数（48 文件）**：3 bots / 3 layers；`MEMORY.md` 3；memory topics 22；memory logs 14（memory 文件合计 36）；memory-journal 3；memory-upkeep 1；`profile-learned.json` 1（6 条 learned）；`config-profile.json` 1（仅 `config.json#profile`，不含任何 key/token）；about-me 0（live `people/` 无 about 文件，profile.aboutMe 为空）；`messages.db` 3（db+wal+shm）。
- **源目录前后 hash 不变（实测，不称近似）**：H9 仅读 live，未停止用户 app；在 `createBackup` 窗口紧邻前后对 48 个跟踪源文件计算树 hash：before=`53a5cbd293f00f84db772156434f69f2f34473873d7adf03d5edc28db16854c9`，after 同值；`changedFilesCount=0`，`liveUnchanged=true`。全程 `OMB_DATA_DIR`/HOME/端口/pg0 均隔离在临时目录，H9 命令向 live 写入 0 字节。
- 计时：stage 71ms / tar 22ms / compress 169ms / sha256 7ms / backup total 270ms（含 IO 274ms）/ verify 160ms / restore 188ms（verify 153 + copy 32）。
- 恢复后的隔离副本全程只读测试（stagedCopyUnchanged=true，`H9-RO`），dry-run/import/场景/200 次 auto-recall 后树 hash 不变。
- 删除：原始归档/副本/临时工作目录在全部测试与扫描完成后删除，删除时间：2026-12-17 03:05:05 CST（Asia/Shanghai）；删除后路径不存在校验见 §15。

## 2. 隐私 / 证据边界（扫描 0 命中）

扫描器：[privacy-scan.mjs](privacy-scan.mjs)，原始结果 [final-privacy-scan.json](raw/final-privacy-scan.json)。
- 跟踪对象：3 个真实 bot id、905 条真实记忆片段（来自副本的 MEMORY/topics/logs/learned/profile）、live 凭据（DeepSeek grant token；配置中无其他 key 字段）。
- **仓库证据目录**（`ai-docs/evidence/237/` 全量文件）：真实 bot id **0** 命中、真实记忆片段 **0** 命中、凭据/模式 **0** 命中。
- **本地临时日志 / prompt / 配置 / 导出归档**（e2e workRoot，pg0 数据除外）：日志正文真实记忆片段 0 命中；凭据 **0** 命中（含 9 个导出 zip 解压后逐条扫描）；prompt 文件不落盘；隔离 config 仅 `configProfile` 白名单字段。
- **本地导出归档/副本**包含真实记忆（功能所需），仅留在 `/tmp`（700/600），不入库；已列入删除范围并记录删除时间。
- suppressed 词条：见 §6，prompt / mission / 运行时日志 / 记忆日志 / observations / Core Page / export 归档 0 命中；`suppressed.json` 按设计保存词条本身（仅本地运行时台账，非日志/非注入，且未入库）。
- `memoryEnabled=false`：8 个记忆入口 0 HTTP 调用（400/400 对比真实栈），记录 8 条 skipped 日志；[real-a2-disabled.json](raw/real-a2-disabled.json)。
- 仅 `127.0.0.1`：本轮 H9 栈监听全部 `127.0.0.1:*`（[loopback-listeners.txt](raw/loopback-listeners.txt)）；打包 helper 监听同样 loopback。

## 3. 真实数据迁移与 export→import 往返

- H3 dry-run：4 banks / 45 docs / 387 facts；`selfCheck.ok=true`、`differences=[]`、`sourceUnchanged=true`；9 MEMORY 行、21 topics、14 logs、1 thread note、6 learned、5 excluded、1 skipped（about-me-empty）；bank 分布 11/176、7/67、21/138、6/6；manifest SHA `92ea5d82…`；[real-migration-dry-run.json](raw/real-migration-dry-run.json)。
- 真实 Hindsight transfer/import：4/4 banks 首次 completed、幂等二轮 0 差异；allOk=true；dryRun 134ms + import 10,610ms；[real-migration-import.json](raw/real-migration-import.json)。
- **export→import 往返（真实 4 banks，全部 45 docs/387 raw facts）**：计数一致、raw-fact recall 结果集合一致；**document 级** `tags` / `created_at` / `chunks` / `retain_params` / `original_text` 逐字段 **0 差异**；**fact 级** `document_id/text/fact_type/state/tags/observation_scopes/metadata/mentioned_at/occurred_start/occurred_end/context` **0 差异**；未发现遗漏/多余文档；[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)。
- 说明：Hindsight 1.3.2 `transfer/export` 默认 `include_observations=false`，派生 observation 由目标侧重巩固；比较针对 raw facts 与 documents（本报告明确口径）。

## 4. §4.2 硬场景 1–6（真实/合成逐项计数，不充数）

脚本：[run-h9-real-e2e.ts](run-h9-real-e2e.ts)；真实 Hindsight 1.3.2 + 真实 DeepSeek + ONNX/64 rerank（与 #250 打包 helper 配置一致）；场景原始输出 `raw/real-s*.json`；测试关闭全局后台自动巩固（由场景显式 consolidate/Core Page refresh 控制）。**H6 的 107 条 fixture 未复用**。

| 场景 | 真实数据来源与条数 | 合成补位（单列，不计真实通过） | 结果 | 原始证据 |
|---|---|---|---|---|
| 1 中文偏好召回不编造 | bot-a 1 真实文档/1 真实 fact + user-owner 6 真实文档/6 facts 作背景；真实背景 fact hash 召回复现 | 1 条合成偏好探针（乌龙茶） | **真实背景召回通过；偏好探针=合成补位通过（不计真实数据通过）** | [real-s1-preference.json](raw/real-s1-preference.json) |
| 2 改口/取代 | bot-b 1 文档/1 fact + user 6 文档/6 facts | 2 条合成探针（旧乌龙茶→新红茶） | **合成补位通过**（真实 consolidation 链路） | [real-s2-change-mind.json](raw/real-s2-change-mind.json) |
| 3 `expires_at` 三条件（手动路径） | bot-c 1 文档/1 fact + user 6 文档/6 facts | 2 条合成探针（到期事实+非法日期事实） | **合成补位通过**；真实 live 无 expires_at 事实（manifest 中无）；另见 §5 调度实测 | [real-s3-expiry.json](raw/real-s3-expiry.json) |
| 4 thread note 隔离对抗矩阵 | **真实迁移 thread note 1 文档/1 fact**（真实 `tnote` tag）+ 5 上下文×4 通道矩阵 | 0 | **真实数据通过**（5×4 全 0 泄漏，显式允许 chat 仍隐藏，tag_groups 不含 tnote） | [real-s4-thread-isolation.json](raw/real-s4-thread-isolation.json) |
| 5 forget 完整验收 + 往返 | bot-a 1 文档/1 fact + user 6 文档/6 facts 为真实背景 | 5 条合成探针（bot 3 + user 2，含 `琥珀鲸H9S5`） | **合成补位通过**；真实背景保留且 recalled | [real-s5-forget.json](raw/real-s5-forget.json) |
| 6 About me / prefer / learned | **真实 user-owner 6 条 learned**（删 1 剩 5）+ 2 个 bot 各 1 真实文档/1 fact | 2 条合成探针（About me 文档、prefer 文档）；真实 about-me 为空 | **部分通过；未闭合**：learned 删除/不再学/About me 跨 bot 即时可见均过；**preferences 历史行自动取代未实现，prefer 不计真实数据通过** | [real-s6-about-preferences.json](raw/real-s6-about-preferences.json) |

来源账本：[final-source-ledger.json](raw/final-source-ledger.json)（记录每个场景来源 bank 别名与真实 docs/facts 数，无真实 id）。`real-s6-about-preferences.json` 显式含 `unclosed: ["preferences 文档历史行自动取代未实现（H6 自报），prefer 场景不计为真实数据通过"]` 且以 `preferencesHistoryAutoSupersedeImplemented=false` 标出未闭合。

## 5. `expires_at`：三条件 + 每日调度真实触发（含跨午夜关停重启补救）

### 5.1 三条件（真实副本，手动/显式调用路径）
[real-s3-expiry.json](raw/real-s3-expiry.json) 13/13 断言通过：
- 当天可见：metadata `expires_at=2026-12-16`，fact/recall/autoRecall/prompt/Core Page 引用探针；observation 已派生。
- 跨午夜：fact state=`invalidated`、派生 observation 不再有效、Core Page 刷新后不再含探针、recall/autoRecall skip。
- restore：恢复 `valid` 后同实例 recall/autoRecall 可见。
- 非法日期 `2026-02-31`：ok=true、valid=false、warning 保留；state 前后均 `valid`、document 保留、sweep 告警且永不自动失效、仍可召回（带 30s 索引等待重试，前一次冷索引首次未召回已复跑通过）。

### 5.2 每日调度真实触发 + 应用关闭跨午夜重启补救
脚本：[run-h9-final-expiry-scheduler.ts](run-h9-final-expiry-scheduler.ts)；原始：[final-expiry-scheduler.json](raw/final-expiry-scheduler.json)。
- 运行环境：打包新应用 `Resources/server/index.js`（Electron 43.8.13 / Node v24.22.3，`--server-kind packaged-app`）+ 真实 Hindsight 1.3.2（ONNX/64）+ 真实 DeepSeek；10/10 检查 PASS。
- 真实产品调度路径：`server/index.ts` 的 `setInterval(..., 60*60*1000)` 每小时检查日号变化 → 调用 `memoryRuntime.sweepExpiry(day)`（不是手动 PATCH/sweep）。
- 受控时钟/定时器压缩（明示）：测试预加载只把 `Date.now` 指向测试时钟文件并把 1 小时 `setInterval` 映射为 1,500ms；产品 server 代码未改。进程日志：day 2026-12-16 首次 tick `op=expiry decision=ok ms=0 banks=2 invalidated=0 warnings=1`；时钟推至 2026-12-17 00:00:05 后自动 tick `invalidated=1 warnings=1`（事实 `invalidated`、recall/autoRecall/prompt 均不含词条、observation 不活跃、Core Page 重建不含词条），跨午夜观测耗时 1,511ms（压缩时钟）；非法日期事实全程 `valid` 且日志 `expiry_warning raw=2026-02-31`；restore 后同实例 recall 再次可见。
- 应用关闭跨午夜重启补救：先停 server（停止 103ms），时钟推到 2026-12-18 00:00:05，重新启动打包 server（boot 410ms），首个压缩 hourly tick 自动 `invalidated=1` 清理过期事实（重启到 tick 观测 1,918ms）；未做任何手工 sweep/PATCH。
- **真实时间条件/失效条件（如实）**：生产定时器为 1 小时 `setInterval`，重启后 `expiryDay=""` 且首个 tick 要等下一个整点周期，因此「关闭跨午夜后重启补救」实际最多约 1 小时内发生，不是启动瞬间立即执行；本测试用受控时钟把 1h 压缩为 1.5s，证明的是真实 server 调度回调与 Hindsight invalidation 路径，而非真实等待 24h。该压缩口径在 raw `clockCompression` 中明示。

## 6. §4.2-5/6 漏口闭合证据

- **suppressed 全范围扫描**（[real-s5-forget.json](raw/real-s5-forget.json) `suppressedAudit`）：
  - prompt 不含词条；retain/observations/reflect mission 不含词条（真实 live suppressed 词条数 0；场景用合成词条 `琥珀鲸H9S5` 补测）。
  - 运行时日志/Hindsight 日志/gateway 日志/记忆日志正文：0 命中（`allLogsTextHits=0`、`logBodyHasTerm=false`）；S5 隔离运行时目录无 memory log 文件正文写入。
  - observations 19 条全扫 0 命中；Core Page 刷新后不含词条；export 归档（bot/user 源与目标、往返后）解压扫描 0 命中；recall JSON/autoRecall/prompt 0 命中。
  - 按设计 `suppressed.json` 保存 suppressed 词条以持久阻断（本地运行时台账，非日志/非 prompt，未入库）。
- **export→import 逐项字段核对**：见 §3；document 级 `tags/created_at/chunks/retain_params/original_text` 全 0 差异，fact 级全 0 差异；S5 forget 后 bot+user 往返（2/2、7/7 docs/facts）0 差异且无被忘词、无实体残留。
- **未闭合项**：preferences 文档历史行自动取代未实现；本轮只验证 prefer 即时跨 bot 可见，不将其算作真实数据通过；已在 §0/§4/§13 单列。

## 7. 首字 / 降级全量实测（同机、真实数据只读副本、真实模型、打包应用）

- **环境/口径**：同机 macOS arm64，真实数据只读副本（H3 备份 SHA `0f4878cb…`）；真实 DeepSeek `deepseek-account/deepseek-flash` 经 dsh；同消息「请只回复 OK 两个字」；**打包应用**：旧 tag `memory-v0-file-engine@2b6ce984` 打包 app（其自身 Electron 运行时，旧文件引擎读取注入的 1 个真实 bot 工作区 21 个真实文件）vs 新 main `35fd0953` 打包 app（其自身运行时 + 真实 Hindsight 1.3.2 外部栈 ONNX max_tokens=64，导入真实 bot 11 docs/176 facts + user-owner 6 docs/6 facts，Core Page 生成 1,037ms）；两版均 `ELECTRON_RUN_AS_NODE=1` 运行打包 `Resources/server/index.js`。
- baseline/healthy 配对交错 n=200（含首轮冷轮；healthy 每轮后 drain `chat_retain` 并等 Hindsight `pending_operations=0`，drain 失败 0 / idle 超时 0）；故障态各 n=50（真实打包新 app + 真实 Hindsight 或挂起/死亡端点；gateway 禁用=Hindsight 读正常但 LLM gateway 基址指向关闭端口；gateway 挂起=LLM gateway 接受连接不应答）；全部错误未隐藏。原始 [final-chat-perf.json](raw/final-chat-perf.json)。

| 模式（n） | engine firstFrame p50/p95/p99/max (ms) | engine total p50/p95/p99/max (ms) | client wall p50/p95/p99/max (ms) | 回复成功（收到文本 / 严格 OK） | 运行期 memory errors / timeouts |
|---|---:|---:|---:|---:|---:|
| baseline：旧 tag 文件引擎（200） | 516 / **914** / 1,646 / 1,886 | 621 / **1,071** / 1,758 / 1,999 | 663 / **1,185** / 1,804 / 2,118 | 200/200 / 200/200 | 0 / 0 |
| healthy：新 main + 真实 Hindsight ONNX/64（200） | 677 / **1,169** / 1,558 / 2,721 | 775 / **1,271** / 1,650 / 2,818 | 948 / **1,378** / 1,798 / 2,951 | 200/200 / 200/200 | 0 / 0 |
| dead-helper（50） | 444 / **827** / 983 / 983 | 564 / **956** / 1,852 / 1,852 | 637 / **1,045** / 1,925 / 1,925 | 50/50 / 50/50 | 250 / 0 |
| hang-helper（50） | 465 / **805** / 1,144 / 1,144 | 604 / **942** / 1,828 / 1,828 | 839 / **1,144** / 2,013 / 2,013 | 50/50 / 50/50 | 0 / 212 |
| gateway-off（50） | 486 / **827** / 1,019 / 1,019 | 584 / **972** / 1,156 / 1,156 | 738 / **1,063** / 1,401 / 1,401 | 50/50 / 50/50 | 49 / 4 |
| hang-gateway（50） | 487 / **1,009** / 1,575 / 1,575 | 586 / **1,163** / 1,699 / 1,699 | 739 / **1,270** / 1,892 / 1,892 | **50/50 / 49/50（98%）** | 0 / 46 |

- **门槛判定（p95，`≤10%` 且 `≤150ms`）**：
  - healthy 对旧 tag baseline：firstFrame `914→1,169ms，+255ms / +27.90%` **FAIL**；engine total `1,071→1,271ms，+200ms / +18.67%` **FAIL**；client wall `1,185→1,378ms，+193ms / +16.29%` **FAIL**。这是本轮对「旧文件引擎 vs 新 main」实测出的红项，不粉饰、不改阈值。
  - dead-helper 对 healthy：firstFrame −342ms/−29.26%、total −315ms/−24.78%、wall −333ms/−24.17%，回复 100%，工具 5/5 明确不可用 → **PASS**。
  - hang-helper 对 healthy：−364ms/−31.14%、−329ms/−25.89%、−234ms/−16.98%，回复 100%，工具 5/5 明确不可用，**无 2.5s 超时拖尾** → **PASS**（#250 修复经打包应用复验）。
  - gateway-off 对 healthy：−342ms/−29.26%、−299ms/−23.52%、−315ms/−22.86%，回复 100% → **PASS**；后台 chat_retain 失败 49/50 次被降级记录，不阻断回复。
  - hang-gateway 对 healthy：−160ms/−13.69%、−108ms/−8.50%、−108ms/−7.84%，延迟门 PASS；但 **严格回复成功率 49/50=98%**（第 1 轮模型输出“好的”而非“OK”，`errors=[]`，非记忆/超时导致）→ 按「回复 100%」门记为 **FAIL/条件**。
- 记忆工具探针（500ms client timeout，5 工具 remember/recall/reflect/forget/session_search）：dead-helper 与 hang-helper 均 5/5 返回 `Hindsight memory is unavailable: ...`（hang 为 `This operation was aborted` 包装），原 raw `memoryTools`。
- 打包应用健康/权限备注：所有 packaged server 均真实启动并健康 200；测试环境继承的 `OMB_DESKTOP_PARENT=1` 已在需要浏览器信任的 UI 测试中显式清理；聊天/回滚测试的 server 运行于桌面托管环境变量（与真实桌面一致）。

## 8. auto-recall 200 次与费用（本地 embedding/rerank $0 与 DeepSeek 真实调用分列）

- 新链路（main@35fd0953 + ONNX rerank max_tokens=64，真实副本 bot+user 两 bank，200 次，同 query）：p50 **55.10ms** / p95 **56.07ms** / p99 **57.21ms** / max **58.65ms** / mean 55.17ms；200/200 非空且带 fence；0 错误/0 超时；runtime httpCalls 400；[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[real-perf-metrics-delta.json](raw/real-perf-metrics-delta.json)。
- 旧文件引擎同口径（tag `memory-v0-file-engine` 旧 `buildRecall`，同一新副本、同一 query、200 次）：p50 0.593ms / p95 0.668ms / p99 0.708ms / max 0.852ms / mean 0.603ms，200/200 非空；[final-autorecall-old.json](raw/final-autorecall-old.json)。
- 相对旧引擎诚实结论：Hindsight 链路绝对值远低于 2.5s 预算，但相对旧进程内 FTS 仍慢约 84（56.07 / 0.668 ≈ 83.9） 倍；「快 100 倍」未达。
- **费用分列**：
  - 本地 embedding（bge-small-en-v1.5）/ rerank（hs-rerank-1 ONNX）/ pg0 / 进程内推理：外部 API **$0**。
  - DeepSeek 真实调用（本轮最终 e2e 经测试捕获代理逐请求记录，请求/响应正文未落盘）：[final-deepseek-usage.json](raw/final-deepseek-usage.json) — **83 次请求，HTTP 200 83，HTTP 错误 0、网络错误 0、重试类重复请求 0（重试率 0%、失败率 0%）**；input prompt **376,440**（cached **320,256**、cache-miss 56,184），output **20,795**，reasoning 12,548，total 397,235。
  - **JSON-schema 解析成功率**：`response_format=json_schema` 56 次，严格 `JSON.parse` 成功 **53**（94.64%），失败 **3**（finish_reason 均 stop、内容长度 383/359/181、无 code fence）；成功解析后按 schema 校验 53/53 通过；`json_object` 26/26 解析成功（100%）。失败请求未被隐藏，也未导致 Hindsight 操作失败（无 HTTP 错误/重试）。
  - 按测试当天官方价目（[https://api-docs.deepseek.com/quick_start/pricing](https://api-docs.deepseek.com/quick_start/pricing)，抓取于 2026-12-17 01:55 CST；deepseek-flash；测试窗口 2026-12-16 17:45–17:50 UTC 周三为 off-peak）：cache-hit $0.003/1M、cache-miss $0.15/1M、output $0.6/1M → **$0.000960768 + $0.0084276 + $0.012477 = $0.021865368（约 $0.0219）**；若按 peak 价则约 $0.04373。价目依据 [final-deepseek-pricing.json](raw/final-deepseek-pricing.json)。

## 9. 回退演练（真实规模备份 + 打包应用）与 §4.3 48h 观察期

- 脚本：[run-h9-final-rollback-packaged.ts](run-h9-final-rollback-packaged.ts)；原始 [final-rollback-packaged.json](raw/final-rollback-packaged.json)。真实规模备份即 §1 的 `18,830,570 B` 归档（SHA 校验通过，48 文件，恢复 105,377,994 B / 48 文件，47 个普通文件 hash 复核 + config-profile 合并）。
- **2a**（停新打包 app → 导出窗口写入 → 停 Hindsight/删本地 store → 恢复 H3 备份 → 回填 → 切旧 tag 打包 app → health/记忆查询）：**总 2,331ms**（分段：停新版 103ms / export 窗口写入 949ms / 停 Hindsight+删 store 465ms / 恢复+解包+SHA 校验 211ms / 复制 bots 元数据 3ms / 回填 <1ms；旧打包 app 启动+health+查询含在总时长内）。旧打包 app `health=200`、真实 bot 找到、`GET /api/bots/<bot>/memory/file?path=MEMORY.md` 200（999 bytes）；窗口写入 2 bot facts + 1 user fact + About me，回填后逐条缺失 **0**（bot 2/2、user 1/1、about 匹配 true），lossRecords=0。
- **2b**（旧 tag 代码本无 Hindsight 读取；恢复/冻结旧文件 + export 回填 → 旧打包 app health/查询）：**总 2,339ms**（停新 102ms / export 回填 952ms / 恢复+SHA 232ms / 回填 <1ms）；health=200、记忆查询 200；2 bot + 1 user + About me 逐条缺失 **0**，lossRecords=0。
- **2c**（仅代码 revert，Hindsight 数据保留；pre-2c 打包 app `a1e222c6` 直接读同一 Hindsight 数据）：**总 605ms**（停新 102ms / 启动 pre-2c 打包 app 480ms）；health=200、bots=1、`GET /api/bots/<bot>/memory` 200；`mem` raw facts before=176 → after=176，数据保留一致。
- 以上全部 ≤15min 预算（900,000ms）；打包路径已按分段如实记录（本机真实规模如此快，未夸大或改为 dev 脚本测值）。
### §4.3 48 小时观察期（计划，未走完；签字仅预发布验收签认）
- **谁监控**：天一（主验）与用户本人；每日核对健康/指标与回滚触发条件。
- **触发回滚的指标**：① 聊天 first-frame/client wall p95 相对基线退化连续 3 个 1h 窗口超门（>10% 且 >150ms）；② 记忆工具不可用/错误率 >1% 或 auto-recall p95 >500ms 连续 3 窗口；③ 任一密钥/真实记忆泄露或真实数据损坏/丢失事件；④ 发布后真实数据硬场景冒烟失败。
- **备份保留**：保留 H3 真实规模备份与 SHA-256 校验包至少 7 天（跨整个 48h 窗口不删除），窗口结束后再按清理规则归档/删除。
- **边界**：H9 签字最多是「预发布验收签认」；48 小时观察期尚未开始/走完，不得表述为已完成或直接对外发布。

## 10. 真实无头浏览器 UI e2e

- 脚本：[run-h9-final-ui-e2e.ts](run-h9-final-ui-e2e.ts)；原始 [final-ui-e2e.json](raw/final-ui-e2e.json)；脱敏截图 [final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)（1280×1800，236,264 B）、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)（1280×1000，161,476 B）。
- 环境：打包新 main app `Contents/Resources/server/index.js`（**server bundle 字节未改**；因无桌面窗口注入 owner 能力头，将同一 bundle 目录复制并保留字节改为 `.ts` 入口副本 + `OMB_DEV_TRUST_LOCAL_BROWSER=1`/`OMB_LOOPBACK_TRUST=owner` 让本机无头浏览器取得本地 owner 信任，页面仍加载打包 `Resources/ui`），打包自带 `Resources/hindsight-helper`（bundle/1.0.0/hindsight 1.3.2，ONNX/64）+ 真实 DeepSeek + 真实数据副本（导入 bot 11 docs/176 facts + user-owner 6/6）；Chrome `--headless=new` 无窗口，`desktopVisibleWindowOperations=0`。
- 18/18 断言通过：核心记忆页打开、`[data-memory-health]="ok"` 显示 `Hindsight ready`、刷新 Core Page 显示正文、事实搜索/编辑/作废/恢复/删除（列表默认只列有效记忆，切到 Invalidated 筛选恢复；删除写入 invalidated 记录）、文档新建/编辑/删除/搜索、导出 ZIP 下载（>100 B）并经真实 import 文件输入导入提示、About me 保存后重新导航值仍在、helper 不可用可见 `role=alert`。
- **UX 发现（如实未闭合）**：helper 不可用时 `GET /api/bots/:id/memory` 返回 HTTP 500 `{"error":"fetch failed"}`，页面可见红色 `fetch failed` 报错，但右上健康徽标停在“检测中…”（loading），未显示明确 `Hindsight unavailable` 文案；见 [final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)。
- 截图脱敏：截图前将 Core Page / fact 正文 / doc 名 / About me 文本框替换为 `●●●● redacted ●●●●`，healthy 截图还把 `Bank: mem-…` 掩码；仓库只含脱敏截图，不含真实记忆正文/真实 bot id。

## 11. 发布结论（拆两层）与 H8 未验条件

- **内部可用 / 预发布验收**：证据齐备（除 §0 未闭合项 1 与 §7 结论），**待天一复核、顾问按 10 条口径正式签认（签认范围最多为「预发布验收签认」）**；本报告不代签、不构成对外发布批准。
- **对外可分发：未通过**。缺 Developer ID 签名 + 公证及 clean-mac 签名包重验（H8 仅 ad-hoc 签名）；在补齐前不得对外发布。
- H8 未验项/条件（沿用并明确）：ad-hoc 签名；无 LaunchAgent（仅父子进程监督）；仅 macOS arm64（x64/Windows/Linux 未验）；remote Hindsight 未真连；跨版本升级未测；server SIGKILL 残留未测；clean-mac 签名包未重验。
- §4.3 48 小时观察期未开始/未走完；首次上线前需按 §9 观察计划执行，不能称已走完。

## 12. 净代码账 / LOC / 100x / 全量测试耗时

### 12.1 净代码账（`6962612` 基线 → 新 main `35fd0953`，H1–H8 同口径累计）
脚本 [net-code-ledger.mjs](net-code-ledger.mjs)，完整 [net-code-ledger.json](raw/net-code-ledger.json)，摘要 [net-code-ledger-summary.txt](raw/net-code-ledger-summary.txt)。
- **H1–H8 统一口径合计**：生产 **+11,250 / -7,691 / 净 +3,559**（168 文件）；测试 **+4,926 / -11,102 / 净 -6,176**（173 文件）；fixtures/goldens 净 -264；evidence/docs 净 +54,013。
- 票面自报核对：
  - **H7** 仅生产 **-117 行**（-0.023%，票面 -142/-149 与统一口径差 7/2 来自 4 个 golden/契约文件单列）；距 ≤249,168 约差 **24.96 万行**。
  - **H8** 票面生产 **+2,539/-867**（净 +1,672）、测试 **+95/-1**（净 +94），生产+测试净 **+1,766**；统一分类生产 **+1,587/-3**（净 +1,584）、fixtures `http-contract.json` **+948/-864**（+84）、config `electron-builder.yml` +4 → 票面 2,539/867 = 统一生产 1,587/3 + fixtures 948/864 + config 4；差 4 行即 `electron-builder.yml` helper extraResources 4 行被归 config_locale。**H8 未满足「不许只增不减」字面要求**（生产+测试净 +1,766）。
- **LOC（§7.1 同口径，`workbench/server + src` 非测试源码）**：新 main `35fd0953` 实测 **500,201 行 / 3,156 文件**（server 332,121 + src 168,080）；相对 498,336 基线 **+1,865 行（+0.374%）**；距 ≤249,168 目标缺口 **251,033 行**（还需再减 50.19%）。[loc-current-35fd0953.json](raw/loc-current-35fd0953.json)。**未达标，下一步需专门删减票，不能以证据文档充当。**

### 12.2 快 100 倍方向
- 基线：旧文件引擎 auto-recall p95 ≈0.7ms（本轮同口径 0.668ms）；本轮新链路 p95 56.07ms（H6 时 220.75ms，ONNX/64 后下降约 4x），但仍比旧 FTS 慢约 84（56.07 / 0.668 ≈ 83.9） 倍；**方向未达**。下一轮：rerank 截断/缓存/预热、embedding 复用、把记忆读取彻底移出首字关键路径、删代码专项。

### 12.3 全量测试耗时
- 规格 S0 基线：`vitest run src` **446s / 12,204 passed**（main@`0fbac97`）。
- **本轮（新 main 35fd0953）全量测试耗时未重跑**（明确记录，不冒充实测）；CI 分 shard（vitest shard 1-8 + typecheck/build + evals + packaged/electron smokes）终态见 PR #249 checks；修复后 #250 本身聚焦 batch 27 files/221 tests 33.35s。若需接入前后同口径 446s 对比，应在合入后单独补跑。

## 13. 未验证项 / 限制 / 未闭合清单

1. **未闭合**：preferences 文档历史行自动取代未实现（H6 自报）；prefer 仅即时可见验证，不计真实数据通过。
2. **首字/降级对比红项**：healthy 对旧 tag 文件引擎 baseline 的 p95 增量 firstFrame +27.90%/+255ms、engine total +18.67%/+200ms、client wall +16.29%/+193ms，三项均超 H6 门（≤10% 且 ≤150ms）；故障态对 healthy 全过门、回复可用（hang-helper 无 2.5s 拖尾，dead/hang helper 工具明确不可用）。hang-gateway 严格 OK 49/50（1 次模型输出“好的”；收到回复 50/50）。
3. 真实 live 数据无 `expires_at` 事实、无 suppressed 词条、无 about-me 文档；对应场景以合成补位并明确标注；S4 是全真实场景，S6 learned 为真实部分。
4. 真实数据副本/备份在本地删除后不可复查；证据保留 SHA、计数与原始脱敏输出。
5. H3 备份归档的原始 manifest 含真实 workspace 路径/文件名，因此只保留本地并删除，未入库。
6. 外部可分发条件未满足（签名/公证/clean-mac 重验）；48h 观察期未走完；全量 446s 测试未重跑；Windows/Linux/x64/remote 未验；快 100x 与删一半未达。
7. 打包应用为本机 macOS arm64 ad-hoc 构建；旧 tag 基线用同机旧 tag 打包应用；两版 Electron 运行时均 43.8.13 / Node v24.22.3。

## 14. 签字栏（不代签）

| 角色 | 结论 | 日期/备注 |
|---|---|---|
| 暗水（执行者） | 提交最终证据，待复核 | 2026-12-17；未改实现/main，未合并，未发布 |
| 天一（主验复核） | **待复核** | — |
| 顾问（验收签认） | **待签认**（最多「预发布验收签认」，非 48h 完成/非对外发布批准） | — |

## 15. 清理汇报（20:15 规则）

- **#250 已合并清理**：已删除独立克隆 `/Users/shu/.workbench/task-workspaces/[workspace-id]/073b6bfe-98bf-48e8-9c4d-af3a25b380e8/plan-s`（289M / `du -sk` 296,176 KB ≈289.23 MiB）；共享仓库无 `ticket/250-h9-blockers` 本地分支；`/tmp` 无 `omb-250-*` 残留；保留 #250 已合入证据 `ai-docs/evidence/250/` 与 main 记录。
- **H9 本轮临时副本/缓存**：删除 `/tmp/omb-237-final-copy`、`/tmp/omb-237-final-backup`、e2e/temp workRoot、旧 tag 与 pre-2c 打包工作树/旧 app 构建（`/tmp/omb-237-old-src` 等）与测试日志/缓存；**保留** #249 未合并分支工作树 `/Users/shu/.workbench/workspaces/[workspace-id]/t-237`、已入库证据、main、#250 已合并证据。删除时间与空间数值：2026-12-17 03:05:05 CST 删除 H9 临时副本/备份/缓存与 old/pre-2c 打包工作树，共约 12,426 MB ≈12.13 GiB（df 可用空间 113Gi→125Gi，另 #250 清理 289.23 MiB）。
- 保留项：真实副本/归档删除前仅用于本地测试与扫描，不保留个人真实数据；`raw/` 仅脱敏证据。

## 16. 复跑命令与原始证据索引

主要命令（均已在 2026-12-17 执行，完整原文见 raw）：
```bash
# 0) 新 main 合入后的分支：ticket/237-h9-real-data-acceptance（base 35fd0953）
# 1) 真实 H3 备份 + 隔离恢复到 /tmp/omb-237-final-copy
node --experimental-strip-types ai-docs/evidence/237/stage-h9-backup.ts "$HOME/.workbench" /tmp/omb-237-final-backup /tmp/omb-237-final-copy /tmp/omb-237-final-backup-summary.json h9-real-final
# 2) 真实 e2e（迁移、往返、场景 1-6、200 次 auto-recall、隐私）
HINDSIGHT_API_BIN=<hindsight wrapper> HINDSIGHT_HF_HOME=<dist-native/hindsight/darwin-arm64/models> PG0_BIN=... \
  node --experimental-strip-types ai-docs/evidence/237/run-h9-real-e2e.ts --out ai-docs/evidence/237/raw --real-copy /tmp/omb-237-final-copy --perf-calls 200 --keep
# 3) 每日调度真实触发（打包 server + 受控时钟压缩）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-expiry-scheduler.ts --out ai-docs/evidence/237/raw/final-expiry-scheduler.json --server-entry <new app>/Contents/Resources/server/index.js --runtime-bin <new app>/Contents/MacOS/Workbench --server-kind packaged-app
# 4) 旧文件引擎 auto-recall 同口径
OMB_DATA_DIR=/tmp/omb-237-final-copy node --experimental-strip-types ai-docs/evidence/237/autorecall-before.ts /tmp/omb-237-old-src/workbench ai-docs/evidence/237/raw/final-autorecall-old.json <bot-alias> "plan-s 的目标用户和验收标准是什么？" 200
# 5) 打包应用全量聊天首字/降级（600 轮）
HINDSIGHT_API_BIN=... HINDSIGHT_HF_HOME=... PG0_BIN=... \
  node --experimental-strip-types ai-docs/evidence/237/run-h9-final-chat-perf.ts --out ai-docs/evidence/237/raw/final-chat-perf.json --real-copy /tmp/omb-237-final-copy --old-server-entry <old app>/Contents/Resources/server/index.js --new-server-entry <new app>/Contents/Resources/server/index.js --old-runtime-bin <old app>/Contents/MacOS/Workbench --runtime-bin <new app>/Contents/MacOS/Workbench --electron-run-as-node 1 --rounds 200 --dead-helper-rounds 50 --hang-helper-rounds 50 --gateway-off-rounds 50 --hang-gateway-rounds 50
# 6) 打包应用真实规模回滚 RTO（2a/2b/2c）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-rollback-packaged.ts --out ai-docs/evidence/237/raw/final-rollback-packaged.json --backup-dir /tmp/omb-237-final-backup --real-copy /tmp/omb-237-final-copy --new-server-entry ... --new-runtime-bin ... --old-server-entry ... --old-runtime-bin ...
# 7) 无头浏览器 UI e2e（打包 server + 自带 helper Hindsight + 真实副本）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-ui-e2e.ts --out ai-docs/evidence/237/raw/final-ui-e2e.json --app <new app>
# 8) 隐私扫描 + 账本
node ai-docs/evidence/237/privacy-scan.mjs --copy /tmp/omb-237-final-copy --evidence ai-docs/evidence/237 --temp-root <e2e workroot> --out ai-docs/evidence/237/raw/final-privacy-scan.json
node ai-docs/evidence/237/net-code-ledger.mjs . ai-docs/evidence/237/raw/net-code-ledger.json
node ai-docs/evidence/237/loc-ledger.mjs . > ai-docs/evidence/237/raw/loc-current-35fd0953.json
```

关键脱敏证据文件：
- 副本/迁移：[final-real-backup.json](raw/final-real-backup.json)、[real-migration-dry-run.json](raw/real-migration-dry-run.json)、[real-migration-import.json](raw/real-migration-import.json)、[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)
- 场景：[real-s1-preference.json](raw/real-s1-preference.json) … [real-s6-about-preferences.json](raw/real-s6-about-preferences.json)、[final-source-ledger.json](raw/final-source-ledger.json)、[final-expiry-scheduler.json](raw/final-expiry-scheduler.json)
- 性能/费用：[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[final-autorecall-old.json](raw/final-autorecall-old.json)、[final-deepseek-usage.json](raw/final-deepseek-usage.json)、[final-deepseek-pricing.json](raw/final-deepseek-pricing.json)、[final-chat-perf.json](raw/final-chat-perf.json)
- 回滚/UI：[final-rollback-packaged.json](raw/final-rollback-packaged.json)、[final-ui-e2e.json](raw/final-ui-e2e.json)、[final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)
- 隐私/账本：[final-privacy-scan.json](raw/final-privacy-scan.json)、[net-code-ledger.json](raw/net-code-ledger.json)、[loc-current-35fd0953.json](raw/loc-current-35fd0953.json)、[final-deepseek-usage.json](raw/final-deepseek-usage.json)
