# #237 H9 真实数据验收最终报告（新 main `053cc018` 复验稿；待天一复核、顾问重签「预发布验收签认」）

- 日期：2026-12-17（Asia/Shanghai）
- 分支 / 基线：`ticket/237-h9-real-data-acceptance`，已并入最新 `main@053cc018`（含 #250/#252/#253/#256）。分支相对 `origin/main` 仅修改 `ai-docs/evidence/237/`；`git diff origin/main..HEAD -- workbench` 为空，产品代码与 main 一致（见 [build-provenance.json](raw/build-provenance.json)）。**本票只改证据文档与证据脚本，不改实现代码、不合并、不改 main、不对外发布、不代签**
- PR：https://github.com/ShuJ0/plan-s/pull/249
- 构建来源：新 main 打包 app 由本机 electron-builder `--mac dir --arm64` 构建（server bundle 6,946,361B / sha256 `e21694ba51f900da…`；ad-hoc/未做 Developer ID 签名与公证）；旧 tag baseline 为 `memory-v0-file-engine@2b6ce984` 预构建打包 app（6,917,202B / sha256 `22d978bfc05648a1…`）；2c 为 pre-2c `a1e222c6` 打包 app（6,886,881B / sha256 `ec6545d1fd64bf6b…`）。原始证据 commit/构建 SHA 见 [build-provenance.json](raw/build-provenance.json)
- 状态：**按新 main 全量重跑/更新的验收证据稿，交天一复核后请顾问对新 head 重签「预发布验收签认」；本报告不代签。** 10 条前置条件均闭合/按实列条件；新 main 下旧 tag 性能红线与 UI 不可用状态已复验通过；preferences 历史行自动取代已由 #256 实现并有新 main 实测证据。

## 0. 结论摘要（新 main 053cc018 口径）

| 顾问 10 条前置条件 | 状态 | 关键结果 / 证据 |
|---|---|---|
| 1. 真实数据副本（H3 新备份、元数据对齐、隔离、源目录 hash） | **闭合** | 从 live `~/.workbench` 只读新取 H3 备份：**49 文件 / 19,990,953 B / SHA-256 `be967729dd63f884a7c27c07eb06833f4711b5429faf6ef3c518a6932ec1fe49`**；3 bots / 3 layers：MEMORY 3、topics 22、logs 15、journals 3、upkeep 1、profile-learned 1（6 条）、config-profile 1、aboutMe 0、messages.db 3；`verifyBackup` 49/49、`restoreBackup` 49/49（111,935,494 B）。live 源树前后 hash 均为 `786dc80d24a2d1e446bb776abae3aa55c998f27ccb0e11fc7ef991012cd858ed`、`changedFilesCount=0`、`liveUnchanged=true`（注：本轮 live 较上轮多 1 个当日 log，跟踪文件由 48 增至 49，全部 49 个前后 hash 不变）。测试全程隔离 `OMB_DATA_DIR`/HOME/端口/pg0；[final-real-backup.json](raw/final-real-backup.json) |
| 2. 隐私与证据边界 | **闭合（勘误①⑤完成，最终文件树定稿后重扫 0 命中）** | 隔离副本权限 **700**、归档 **600**（内部子目录 700 / 文件 600）；已查清并更正旧 `final-privacy-scan.json copyPermissions="755"` 冲突（见 §2.1：旧字段为副本删除后手工改写时写入的错误记录；`backup.ts` 恢复代码与 `stage-h9-backup.ts` 均只建 700/600，新副本实测 700/600；最坏假设下其他用户也只能看到顶层目录项，无法读取 600 文件/700 子目录正文）。最终扫描 `filesScanned=59`（与定稿文件树 59 一致）、3 个真实 bot id / 923 条真实记忆片段 / 凭据 **0 命中**；本地日志/prompt/配置/导出归档凭据 0 命中；[final-privacy-scan.json](raw/final-privacy-scan.json) |
| 3. 硬场景 1–6 按真实/合成计数 | **闭合（逐场景标注，不拿合成充数）** | 真实迁移 4 banks / **46 docs / 398 facts**：`11/182、7/71、22/139、6/6`；S4 真实 thread note 实测通过；S1/S2/S3/S5 为「真实背景 + 合成补位探针」，明确不计为真实数据通过；S6 真实 learned 6→5 + 合成 About/prefer 探针，**preferences 同主题历史行自动取代已实现并实测通过**（真实副本文档/prompt 只含新值，autoRecall/recall probe 仅见新值；#256 raw 覆盖跨通道/reflect/restart），未闭合项清零；见 §4、[real-s6-about-preferences.json](raw/real-s6-about-preferences.json)、[../256/raw/s1-supersede.json](../256/raw/s1-supersede.json) |
| 4. `expires_at` 三条件 + 每日调度真实触发（含关停跨午夜重启补救） | **闭合（10/10 PASS）** | 新 main 打包 server（`--server-kind packaged-app`）+ 真实 Hindsight/DeepSeek + 受控时钟：三条件真实副本全部通过；真实调度 `setInterval → sweepExpiry(day)` 跨午夜 `invalidated=1`，关停跨午夜重启后首个压缩 hourly tick 自动 `invalidated=1` 补救（重启到 tick 观测 1915ms，boot 406ms；真实生产为重启后首个 1h tick 内补救并明示压缩）；[final-expiry-scheduler.json](raw/final-expiry-scheduler.json) |
| 5. §4.2-5/6 漏口 | **闭合** | suppressed 全范围扫描 prompt/mission/日志/observations/Core Page/export 归档 0 命中；export→import document 级 `tags/created_at/chunks/retain_params/original_text` 与 fact 级全部 0 差异；**preferences 同主题历史行自动取代已实现（#256）并实测通过，不再列未闭合**；保留 #256 可控失效条件（主题识别为确定性规则；并发读改写无锁；forget 删整篇 preferences；旧多行文档迁移未测）；[real-s5-forget.json](raw/real-s5-forget.json)、[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)、[real-s6-about-preferences.json](raw/real-s6-about-preferences.json) |
| 6. 首字/降级全量实测（打包应用、旧 tag vs 新 main、n≥200/各故障≥50） | **闭合（三项 p95 全过门）** | baseline/healthy 各 n=200 配对交错，4 故障态各 n=50；收到回复成功：baseline 200/200、healthy 200/200、dead-helper 50/50、hang-helper 50/50、gateway-off 50/50、hang-gateway 50/50（严格字面 OK 50/50，非基础设施/记忆故障，按勘误④不记红项）；记忆工具 dead/hang helper 均 5/5 明确 `Hindsight memory is unavailable`；healthy 对旧 tag baseline p95：firstFrame +5.65%/+42ms、total +3.72%/+32ms、wall +8.95%/+88ms（门 ≤10% 且 ≤150ms，**PASS**）；故障态对 healthy p95 全过门，hang-helper 无 2.5s 拖尾；[final-chat-perf.json](raw/final-chat-perf.json) |
| 7. auto-recall 200 + DeepSeek 费用/JSON-schema | **闭合（如实记录 3 次 JSON 解析失败与 100x 未达）** | 新链路 ONNX/64：200/200 非空，p50 54.78ms / p95 56.56ms / p99 58.33ms / max 59.42ms，0 错/0 超时；旧文件引擎同副本同 query 200 次 p50 0.492ms / p95 0.595ms / p99 0.79ms / max 1.16ms，non-empty 200/200；DeepSeek 86 次调用全部 HTTP 200、HTTP/网络失败 0、重试类重复体 1/86；prompt 387814（cached 330496）/completion 21346；JSON-schema 严格解析 55/58（94.83%，3 次失败）；json_object 27/27；官方价目折算 **$0.022396788**（非高峰；本地 embedding/rerank 外部 API $0）；[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[final-autorecall-old.json](raw/final-autorecall-old.json)、[final-deepseek-usage.json](raw/final-deepseek-usage.json)、[final-deepseek-pricing.json](raw/final-deepseek-pricing.json) |
| 8. 真实规模回滚 RTO + 48h 观察期 | **闭合（含勘误③边界）** | 新 H3 备份（49 文件/19,990,953 B/SHA 校验）恢复 + 三个打包应用：**2a 3775ms / 2b 2648ms / 2c 602ms**（均 ≤15min）；2a/2b 窗口写入 2 bot+1 user+About me 逐条 0 丢失，2c Hindsight 数据 182 raw facts 前后一致保留；**RTO 边界：旧 tag 用预构建打包 app，不含从源码重建旧 tag 时间**；§4.3 48h 观察期未开始/未走完，**7 天备份保留指观察期开始时另取的新预发布 H3 备份，不是本轮已删除的测试副本**；[final-rollback-packaged.json](raw/final-rollback-packaged.json) |
| 9. 真实无头浏览器 UI e2e | **闭合（含 #253 实测）** | 打包 server + 自带 helper Hindsight 1.3.2 ONNX/64 + 真实数据副本；**24/24 断言通过**：核心记忆页/健康/刷新 Core Page/事实搜索编辑作废恢复删除/文档新建编辑删除搜索/导出下载+导入/About me 持久化；**#253 实测**：真实打包 helper 进程 `POST /api/memory/helper/stop` 后，记忆页徽标 `data-memory-health="down"` 显示「Hindsight 记忆服务不可用」（非 loading）、`role=alert` 与 Core Page 均显示明确中文不可用、overview API 返回 200+`health.ok=false`+`Hindsight memory is unavailable: fetch failed`，刷新按钮可见；停机时点刷新仍保持明确 down；`POST /api/memory/helper/start` 恢复 ready 后点刷新回到 `data-memory-health="ok"` /「Hindsight 已就绪」且 alert 清零；dead endpoint 同样显示明确状态。脱敏截图 [final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)、[final-ui-helper-recovered.png](raw/final-ui-helper-recovered.png)；[final-ui-e2e.json](raw/final-ui-e2e.json) |
| 10. 发布结论 / 净代码账 / 测试耗时 | **如实分层，不标达标** | 内部可用/预发布验收：**待顾问新 head 签认（非对外发布批准）**；对外可分发：**未通过（缺 Developer ID + 公证及 clean-mac 签名包重验）**；新 main `053cc018` LOC **500,654 行 / 3,158 文件**，距 ≤249,168 缺口 **251,486 行**（还需再减 50.23%）；H1–H8 统一口径生产 +11,250 / -7,691 / 净 +3,559；测试 净 -6,176；后续修复 #250/#252/#253/#256 单列生产 净 +511、测试 净 +775；全量测试 446s / 12,204 passed 基线本轮**未重跑**（CI 分 shard 终态见 PR） |

> **未闭合 / 条件项（不粉饰）**
> 1. **预发布验收签认待顾问对新 head 重签**（本报告不代签；#249 保持 OPEN 不合并）。
> 2. **对外可分发未通过**：缺 Developer ID 签名 + 公证及 clean-mac 签名包重验；本轮打包为 ad-hoc/未签名 app。H8 未验项保持：ad-hoc 签名、无 LaunchAgent（仅父子进程监督）、仅 macOS arm64、remote Hindsight 未真连、跨版本升级未测、server SIGKILL 残留未测。
> 3. **48h 观察期未开始/未走完**，最多只能签「预发布验收签认」；观察期备份保留指届时另取的预发布备份（见 §9）。
> 4. **快 100 倍方向未达**：新链路 auto-recall p95 56.56ms vs 旧文件引擎 0.595ms，仍慢约 **95.1 倍**；**删一半未达**（LOC 已增至 500,654 行，缺口 251,486）；H8 净增 +1,766 未满足“不许只增不减”字面要求。
> 5. 全量测试 `446s / 12,204 passed`（main@`0fbac97`）基线本轮未重跑；CI 分 shard 通过不替代该口径读数。
> 6. preferences 取代为确定性主题规则（#256 文档已列失效条件：无共同标签/领域词/框架的完全换词开放式主题会并存；并发读改写无锁；forget 整篇删除；旧多行文档迁移未测），不声称覆盖所有语义改口。
> 7. 真实 live 数据无 `expires_at` 事实、无 suppressed 词条、无 about-me 文档；对应探针为合成补位并已明确标注，S4 为全真实场景，S6 learned 与 preferences 文档/提示词取代为真实副本实测。
> 8. 无头 UI 用打包 server bundle 的字节一致副本（改用 `.ts` 入口 + 本地 owner 信任环境供无头 Chrome 使用）与打包 `Resources/ui`、打包 helper；未打开可见桌面窗口；完整可见 Electron 窗口点击流不在本轮范围。

## 1. 真实数据副本（H3 新备份 + 隔离恢复 + 只读实证）

命令：`node --experimental-strip-types ai-docs/evidence/237/stage-h9-backup.ts "$HOME/.workbench" /tmp/omb-237-final-backup /tmp/omb-237-final-copy /tmp/omb-237-final-backup-summary.json h9-real-final`（调用 `workbench/server/memory/migration/backup.ts` 的 `createBackup/verifyBackup/restoreBackup`，非旧合成 fixture）。

- **最终归档（唯一口径）**：`memory-backup-20261216T223902Z.tar.zst`；`19,990,953 B`；SHA-256 `be967729dd63f884a7c27c07eb06833f4711b5429faf6ef3c518a6932ec1fe49`；`report.archiveSha256`、`verifyBackup`、`sha256sum` 一致；归档文件数 **49**；`verifyBackup` 校验 49/49；`restoreBackup` 恢复 49/49（111,935,494 B）；归档权限 `600`（600），目录 700；隔离副本权限 `700`（700）。原始本地路径 `/tmp/omb-237-final-backup/memory-backup-20261216T223902Z.tar.zst` / `/tmp/omb-237-final-copy`（测试及扫描后删除，删除时间见 §15）。
- **每层条数（49 文件）**：3 bots / 3 layers；`MEMORY.md` 3；memory topics 22；memory logs 15（memory 文件合计 37）；memory-journal 3；memory-upkeep 1；`profile-learned.json` 1（6 条 learned）；`config-profile.json` 1（仅 `config.json#profile`，不含任何 key/token）；about-me 0；`messages.db` 3（db+wal+shm）。较上轮多 1 个 live 当日 memory log（48→49 文件），属 live 正常增长；本轮计数、SHA、报告与 raw 全部按新副本对齐。
- **源目录前后 hash 不变（实测）**：H9 只读 live、未停止用户 app；在 `createBackup` 窗口紧邻前后对 49 个跟踪源文件计算树 hash：before=`786dc80d24a2d1e446bb776abae3aa55c998f27ccb0e11fc7ef991012cd858ed`，after=`786dc80d24a2d1e446bb776abae3aa55c998f27ccb0e11fc7ef991012cd858ed`；`changedFilesCount=0`，`liveUnchanged=true`。全程 `OMB_DATA_DIR`/HOME/端口/pg0 隔离在临时目录，H9 命令向 live 写入 0 字节。
- 计时：stage 79ms / tar 24ms / compress 176ms / sha256 8ms / backup total 287ms / verify 170ms / restore 206ms。
- 恢复后的隔离副本全程只读测试：e2e 迁移/导入/场景/200 次 auto-recall 后树 hash 不变（`stagedCopyUnchanged=true`，files=49，hash `fcd2fecd53580f0eadb08fc73a0ad38f302bacb2a08f1e33fd2fff309c486ccf`，`H9-RO`）；旧文件引擎 baseline 与回滚测试使用独立临时拷贝（或临时工作目录），不污染主副本。
- 删除：原始归档/副本/临时工作目录在全部测试与最终扫描完成后删除（具体时间与释放空间见 §15）。

## 2. 隐私 / 证据边界（扫描 0 命中）

扫描器：[privacy-scan.mjs](privacy-scan.mjs)，原始结果 [final-privacy-scan.json](raw/final-privacy-scan.json)（在最终文件树定稿后重跑，`filesScanned=59` 与最终文件数 59 对齐）。

### 2.1 勘误①：权限记录冲突（`755` vs `700`）查清与更正
- **冲突来源**：旧 `final-privacy-scan.json` 记录 `copyPermissions="755"`，而 `final-real-backup.json` 与报告记录 700；同时旧扫描 JSON 的 `copyPath` 已被手工替换为删除说明文本而非真实路径。
- **查清结论**：`stage-h9-backup.ts` 在 `restoreBackup` 后立即 `chmodSync(restoreDir, 0o700)` 并把 `copyPermissions` 写入 summary；产品恢复代码 `workbench/server/memory/migration/backup.ts` 在目标目录 `mkdirSync(..., { recursive: true, mode: 0o700 })`、子目录 700、文件 `chmodSync(destination, 0o600)`；H9 所有测试脚本无任何对副本 `chmod 755` 的调用。旧 JSON 的 `755` 是副本删除后手工脱敏/补写扫描结果时写入的**错误记录字段**，不是副本实际权限读数（旧副本已删，无法事后 stat，本轮如实披露无法回溯历史 stat；但代码路径、创建时 summary 700、以及本轮新副本实测 700 相互一致）。
- **期间真实记忆是否对同机其他用户可读**：按实际代码/流程，副本目录 700、子目录 700、文件 600，同机其他用户不可遍历或读取。即使按最坏假设根目录曾短暂为 755，`restoreBackup` 创建的 `workspaces/` 等子目录仍为 700、所有文件为 600，其他用户只能看到根目录顶层条目名（如 `config.json`、`workspaces`、`messages.db`），无法进入子目录或读取任何真实记忆正文/凭据；未发现实际 755 存在或持续时间的证据。
- **本轮更正与验证**：新副本 `statSync(copy).mode & 0o777` = **700**（700），归档 600，实际随机抽查文件 600/子目录 700；最终 `final-privacy-scan.json` 记录 `copyPermissions="700"`、真实 `copyPath` 与最终 `filesScanned`；后续所有隔离副本全程 700/600。

### 2.2 扫描结果
- 跟踪对象：3 个真实 bot id、923 条真实记忆片段（来自副本 MEMORY/topics/logs/learned/profile）、live 凭据（DeepSeek grant token；配置中无其他 key 字段）。
- **仓库证据目录**（`ai-docs/evidence/237/` 全量 59 文件）：真实 bot id **0** 命中、真实记忆片段 **0** 命中、凭据/模式 **0** 命中。
- **本地临时日志 / prompt / 配置 / 导出归档**（e2e workRoot，pg0 数据除外）：扫描 26 文件（文本 14），凭据 **0** 命中、凭据模式 0；日志正文真实记忆片段 **0** 命中；9 个 zip 导出归档凭据 0 命中、含真实记忆为功能所需。
- suppressed 词条：见 §6，prompt / mission / 运行时日志 / 记忆日志 / observations / Core Page / export 归档 0 命中；`suppressed.json` 按设计保存词条本身（仅本地运行时台账，不入库）。
- `memoryEnabled=false`：8 个记忆入口 0 HTTP 调用（0/0 对比真实栈），记录 skipped 日志；[real-a2-disabled.json](raw/real-a2-disabled.json)。
- 仅 `127.0.0.1`：本轮所有测试栈监听均 `127.0.0.1:*`；打包 helper 监听同样 loopback。

## 3. 真实数据迁移与 export→import 往返

- 新 H3 dry-run：4 banks / **46 docs / 398 facts**（`11/182、7/71、22/139、6/6`）；`selfCheck.ok=true`、`differences=[]`、`sourceUnchanged=true`；9 MEMORY 行、21 topics、15 logs、1 thread note、6 learned、5 excluded、1 skipped（about-me-empty）；manifest SHA `3bfbaa25…`；[real-migration-dry-run.json](raw/real-migration-dry-run.json)。
- 真实 Hindsight transfer/import：4/4 banks 首次 completed、幂等二轮 0 差异；`allOk=true`；dryRun+import 总 11165ms；[real-migration-import.json](raw/real-migration-import.json)。
- **export→import 往返（真实 4 banks，全部 46 docs/398 raw facts）**：计数一致、raw-fact recall 结果集合一致；**document 级** `tags` / `created_at` / `chunks` / `retain_params` / `original_text` 逐字段 **0 差异**；**fact 级** `document_id/text/fact_type/state/tags/observation_scopes/metadata/mentioned_at/occurred_start/occurred_end/context` **0 差异**；无遗漏/多余文档；[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)。
- 说明：Hindsight 1.3.2 `transfer/export` 默认 `include_observations=false`，派生 observation 由目标侧重巩固；比较针对 raw facts 与 documents（明确口径）。

## 4. §4.2 硬场景 1–6（真实/合成逐项计数，不充数）

脚本：[run-h9-real-e2e.ts](run-h9-real-e2e.ts)；真实 Hindsight 1.3.2 + 真实 DeepSeek + ONNX/64 rerank；场景原始输出 `raw/real-s*.json`；关闭全局后台自动巩固，由场景显式 consolidate/Core Page refresh 控制；**H6 的 107 条 fixture 未复用**。新 main e2e 14/14 PASS（[summary.json](raw/summary.json)、[tests.txt](raw/tests.txt)）。

| 场景 | 真实数据来源与条数 | 合成补位（单列，不计真实通过） | 结果 | 原始证据 |
|---|---|---|---|---|
| 1 中文偏好召回不编造 | bot-a 1 真实文档/1 真实 fact + user-owner 6 真实文档/6 facts 作背景；真实背景 fact hash 召回复现 | 1 条合成偏好探针（乌龙茶） | **真实背景召回通过；偏好探针=合成补位通过（不计真实数据通过）** | [real-s1-preference.json](raw/real-s1-preference.json) |
| 2 改口/取代 | bot-b 1 文档/1 fact + user 6 文档/6 facts | 2 条合成探针（旧乌龙茶→新红茶） | **合成补位通过**（真实 consolidation 链路） | [real-s2-change-mind.json](raw/real-s2-change-mind.json) |
| 3 `expires_at` 三条件（手动路径） | bot-c 1 文档/1 fact + user 6 文档/6 facts | 2 条合成探针（到期事实+非法日期事实） | **合成补位通过**；真实 live 无 expires_at 事实；另见 §5 调度实测 | [real-s3-expiry.json](raw/real-s3-expiry.json) |
| 4 thread note 隔离对抗矩阵 | **真实迁移 thread note 1 文档/1 fact**（真实 `tnote` tag）+ 5 上下文×4 通道矩阵 | 0 | **真实数据通过**（5×4 全 0 泄漏，显式允许 chat 仍隐藏，tag_groups 不含 tnote） | [real-s4-thread-isolation.json](raw/real-s4-thread-isolation.json) |
| 5 forget 完整验收 + 往返 | bot-a 1 文档/1 fact + user 6 文档/6 facts 为真实背景 | 5 条合成探针（bot 3 + user 2，含 `琥珀鲸H9S5`） | **合成补位通过**；真实背景保留且 recalled | [real-s5-forget.json](raw/real-s5-forget.json) |
| 6 About me / prefer / learned | **真实 user-owner 6 条 learned**（删 1 剩 5）+ 2 个 bot 各 1 真实文档/1 fact；真实 about-me 为空 | 2 条合成探针（About me 文档、prefer 文档） | **通过，无未闭合**：learned 删除/不再学/About me 跨 bot 即时可见；**preferences 同主题改口自动取代**：真实副本写入新偏好返回 `superseded=1`，文档仅剩新行（33B，sha256 `1b679041f578…`），两 bot `memoryPrompt` 均只含新值不含旧值，autoRecall/recall probe 只见新值（`autoHasNew=true`, `autoHasOld=false`, `recallJsonHasNew=true`, `recallJsonHasOld=false`），有效 memories 仅 1 条且只含新值；**同机制跨通道/reflect/restart 证据见 `ai-docs/evidence/256/raw/s1-supersede.json`（新 main 产品代码一致，27/27 断言 + 2/2 环境检查）** | [real-s6-about-preferences.json](raw/real-s6-about-preferences.json)、[../256/README.md](../256/README.md) |

来源账本：[final-source-ledger.json](raw/final-source-ledger.json)（记录每个场景来源 bank 别名与真实 docs/facts 数，无真实 id）。`real-s6-about-preferences.json` 的 `preferenceSupersede` 逐项记录 supersede 结果与探针，`unclosed=[]`；不再把 preferences 列为未闭合硬场景，但保留 #256 的失效条件（确定性主题键、并发写、整篇 forget、旧多行迁移）。

## 5. `expires_at`：三条件 + 每日调度真实触发（含跨午夜关停重启补救）

### 5.1 三条件（真实副本，手动/显式调用路径）
[real-s3-expiry.json](raw/real-s3-expiry.json) 13/13 断言通过：当天可见（fact/recall/autoRecall/prompt/Core Page 引用）；跨午夜 fact=`invalidated`、派生 observation 不活跃、Core Page 重建不含词条、recall/autoRecall skip；restore 当天恢复可见；非法日期 `2026-02-31` 保留 `valid`+告警、永不自动失效、仍可召回。

### 5.2 每日调度真实触发 + 应用关闭跨午夜重启补救
脚本：[run-h9-final-expiry-scheduler.ts](run-h9-final-expiry-scheduler.ts)；原始：[final-expiry-scheduler.json](raw/final-expiry-scheduler.json)。
- 运行环境：新 main 打包应用 `Resources/server/index.js`（`--server-kind packaged-app`，Electron 43.8.13 / Node v24.22.3）+ 真实 Hindsight 1.3.2（ONNX/64）+ 真实 DeepSeek；**10/10 检查 PASS**，`productCodeCommit=053cc018`。
- 真实产品调度路径：`server/index.ts` 的 `setInterval(..., 60*60*1000)` 每小时检查日号变化 → `memoryRuntime.sweepExpiry(day)`；未手工 sweep/PATCH。受控时钟/定时器压缩仅把 `Date.now` 指向测试时钟文件、1h `setInterval` 映射 1,500ms，产品 server 代码未改。日志：day 2026-12-16 首个 tick `op=expiry decision=ok ms=0 banks=2 invalidated=0 warnings=1`；时钟推至 2026-12-17 00:00:05 后自动 tick `invalidated=1 warnings=1`（事实 `invalidated`、recall/autoRecall/prompt 均不含词条、observation 不活跃、Core Page 重建不含词条；跨午夜观测 1511ms 压缩时钟）；非法日期全程 `valid` 且日志 `expiry_warning raw=2026-02-31`；restore 后同实例 recall 再次可见。
- 应用关闭跨午夜重启补救：停 server 100ms，时钟推到 2026-12-18 00:00:05，重启打包 server（boot 406ms），首个压缩 hourly tick 自动 `invalidated=1`（重启到 tick 观测 1915ms）；未做任何手工 sweep/PATCH。
- **真实时间条件/失效条件**：生产定时器为 1 小时 `setInterval`，重启后首个 tick 最多约 1 小时内补救，不是启动瞬间立即执行；测试用受控时钟把 1h 压缩为 1.5s，证明真实 server 调度回调与 Hindsight invalidation 路径，而非真实等待 24h；压缩口径在 raw `clockCompression` 明示。

## 6. §4.2-5/6 漏口闭合证据

- **suppressed 全范围扫描**（[real-s5-forget.json](raw/real-s5-forget.json) `suppressedAudit`）：prompt/retain/observations/reflect mission 0 命中；运行时日志/Hindsight 日志/gateway 日志/记忆日志正文 0 命中（`allLogsTextHits=0`、`logBodyHasTerm=false`）；observations 全扫 0 命中；Core Page 刷新后不含词条；export 归档解压扫描 0 命中；recall JSON/autoRecall/prompt 0 命中；`suppressed.json` 按设计保存词条本身以持久阻断（本地运行台账，非日志/prompt，不入库）。
- **export→import 逐项字段核对**：见 §3；document 级 `tags/created_at/chunks/retain_params/original_text` 与 fact 级全部 0 差异；S5 forget 后 bot+user 往返 0 差异且无被忘词/实体残留。
- **preferences 历史行自动取代**：已由 #256 实现并合入 main `053cc018`（`workbench/server/memory/preferences.ts` 确定性同主题合并 + `tools.ts` `update_mode="replace"`）；H9 真实副本 S6 实测文档/两 bot prompt/autoRecall/recall 仅新值，`unclosed=[]`；[../256/README.md](../256/README.md) 提供 4 组场景 27/27 断言（跨 bot、重启持久、不同主题并存、同值幂等、suppressed/forget 硬闸门、disabled 零调用）与原始证据。**失效条件保留**：主题识别是确定性规则不是语义模型；并发读改写无跨进程锁；forget 命中 preferences 整篇删除；未验旧多行 preferences 文档迁移。

## 7. 首字 / 降级全量实测（同机、真实数据只读副本、真实模型、打包应用）

- **环境/口径**：同机 macOS arm64，真实数据只读副本（H3 备份 SHA `be967729…`）；真实 DeepSeek `deepseek-account/deepseek-flash` 经 dsh；同消息「请只回复 OK 两个字」；**打包应用**：旧 tag `memory-v0-file-engine@2b6ce984` 打包 app（旧文件引擎读取注入的 1 个真实 bot 工作区真实文件）vs **新 main `053cc018` 打包 app**（其自身运行时 + 真实 Hindsight 1.3.2 外部栈 ONNX max_tokens=64、max_concurrent=2，导入真实 bot 11 docs/182 facts + user-owner 6 docs/6 facts，Core Page 生成）；两版均 `ELECTRON_RUN_AS_NODE=1` 运行打包 `Resources/server/index.js`。证据 commit=`053cc01823d3ee9fe24b488d780642cd1b2919fe`（产品代码 SHA，`productTreeMatchesMain=True`，分支 head 为证据提交）。
- baseline/healthy 配对交错 n=200（含冷首轮；healthy 每轮后 drain `chat_retain` 并等 Hindsight `pending_operations=0`，drain 失败 0 / idle 超时 0）；故障态各 n=50（新 main 打包 app + 真实 Hindsight 或死/挂端点点；gateway 禁用=Hindsight 读正常但 LLM gateway 指向关闭端口；gateway 挂起=LLM gateway 接受连接不应答）；全部错误未隐藏。原始 [final-chat-perf.json](raw/final-chat-perf.json)。

| 模式（n） | engine firstFrame p50/p95/p99/max (ms) | engine total p50/p95/p99/max (ms) | client wall p50/p95/p99/max (ms) | 收到回复 / 严格字面 OK | 运行期 memory errors / timeouts |
|---|---:|---:|---:|---:|---:|
| baseline：旧 tag 文件引擎（200） | 442 / 743 / 1017 / 1323 | 555 / 861 / 1137 / 1437 | 648 / 983 / 1221 / 1491 | 200/200 / 200/200 | 0 / 0 |
| healthy：新 main + 真实 Hindsight ONNX/64（200） | 414 / 785 / 1093 / 1360 | 511 / 893 / 1192 / 1459 | 640 / 1071 / 1374 / 1583 | 200/200 / 200/200 | 0 / 0 |
| dead-helper（50） | 371 / 568 / 718 / 718 | 502 / 837 / 1201 / 1201 | 542 / 945 / 1271 / 1271 | 50/50 / 50/50 | 250 / 0 |
| hang-helper（50） | 393 / 676 / 871 / 871 | 530 / 848 / 1010 / 1010 | 740 / 1066 / 1162 / 1162 | 50/50 / 50/50 | 0 / 211 |
| gateway-off（50） | 388 / 728 / 768 / 768 | 492 / 858 / 1036 / 1036 | 634 / 947 / 1198 / 1198 | 50/50 / 50/50 | 50 / 4 |
| hang-gateway（50） | 344 / 628 / 699 / 699 | 447 / 787 / 1065 / 1065 | 538 / 946 / 1297 / 1297 | **50/50 / 50/50** | 0 / 41 |

- **门槛判定（p95，`≤10%` 且 `≤150ms`）**：
  - healthy 对旧 tag baseline：firstFrame `743→785ms，+42ms / +5.65%` **PASS**；engine total `861→893ms，+32ms / +3.72%` **PASS**；client wall `983→1071ms，+88ms / +8.95%` **PASS**。新 main 纳入 #252（注入预算 3000 字符/最多 4 memory note +2 conversation passage、同会话 24 轮 passages 去重、ONNX max_concurrent=2），修复前 H9 红线消失。**performanceGate.allPass=true**。
  - dead-helper 对 healthy：firstFrame -217ms/-27.64%、total -56ms/-6.27%、wall -126ms/-11.76%，收到回复 100% → **PASS**。
  - hang-helper 对 healthy：firstFrame -109ms/-13.89%、total -45ms/-5.04%、wall -5ms/-0.47%，收到回复 100%，工具 5/5 明确不可用，无 2.5s 拖尾 → **PASS**。
  - gateway-off 对 healthy：firstFrame -57ms/-7.26%、total -35ms/-3.92%、wall -124ms/-11.58%，收到回复 100% → **PASS**；后台 chat_retain 失败被降级记录，不阻断回复。
  - hang-gateway 对 healthy：firstFrame -157ms/-20.00%、total -106ms/-11.87%、wall -125ms/-11.67%，收到回复 **50/50=100%**，严格字面 OK **50/50**（本轮未出现非 OK 文本；上一轮 #249 的 1 次模型输出「好的」致严格字面 49/50，`errors=[]`、非基础设施/记忆故障，按顾问勘误④分列不记红项；本轮按“收到回复成功率 100%”与严格字面分列报告）→ **PASS**。
- 记忆工具探针（500ms client timeout，5 工具 remember/recall/reflect/forget/session_search）：dead-helper 与 hang-helper 均 5/5 返回 `Hindsight memory is unavailable: ...`；[final-chat-perf.json](raw/final-chat-perf.json) `memoryTools`。

## 8. auto-recall 200 次与费用（本地 embedding/rerank $0 与 DeepSeek 真实调用分列）

- 新链路（main@053cc018 + ONNX rerank max_tokens=64/max_concurrent=2，真实副本 bot+user 两 bank，200 次，同 query）：p50 **54.78ms** / p95 **56.56ms** / p99 **58.33ms** / max **59.42ms** / mean 54.9ms；200/200 非空且带 fence；0 错误/0 超时；runtime httpCalls +400；[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[real-perf-metrics-delta.json](raw/real-perf-metrics-delta.json)。
- 旧文件引擎同口径（tag `memory-v0-file-engine@2b6ce984` 旧 `buildRecall`，同一新副本、同一 query、200 次，使用独立只读临时副本）：p50 0.492ms / p95 0.595ms / p99 0.79ms / max 1.16ms / mean 0.507ms，200/200 非空；[final-autorecall-old.json](raw/final-autorecall-old.json)。
- 相对旧引擎诚实结论：Hindsight 链路绝对值远低于 2.5s 预算，但相对旧进程内 FTS 仍慢约 **95.1（56.56 / 0.595 ≈ 95.1）倍**；「快 100 倍」未达。
- **费用分列**：
  - 本地 embedding（bge-small-en-v1.5）/ rerank（hs-rerank-1 ONNX）/ pg0 / 进程内推理：外部 API **$0**。
  - DeepSeek 真实调用（e2e 捕获代理逐请求记录，请求/响应正文未落盘）：[final-deepseek-usage.json](raw/final-deepseek-usage.json) — **86 次请求，HTTP 200 86 / 其他状态 0，HTTP 错误 0、网络错误 0、重试类重复请求 1（1.16%，非 HTTP 错误）**；input prompt **387,814**（cached **330,496**、cache-miss 57,318），output **21,346**，reasoning 12,278，total 409,160。
  - **JSON-schema 解析成功率**：`response_format=json_schema` 58 次，严格 `JSON.parse` 成功 **55**（94.83%），失败 **3**（finish_reason 均 stop，无 code fence）；成功解析后按 schema 校验 55/55 通过；`json_object` 27/27 解析成功（100%）。失败请求未被隐藏，也未导致 Hindsight 操作失败（无 HTTP 错误/网络错误）。
  - 按测试当天官方价目（[https://api-docs.deepseek.com/quick_start/pricing](https://api-docs.deepseek.com/quick_start/pricing)，测试期间 2026-12-17 07:02 CST 复核；deepseek-flash；测试窗口 2026-12-16 22:53–22:57 UTC 周三为 off-peak）：cache-hit $0.003/1M、cache-miss $0.15/1M、output $0.6/1M → **$0.000991488 + $0.008597700 + $0.012807600 = $0.022396788（约 $0.0224）**；若按 peak 价则约 $0.044794。价目依据 [final-deepseek-pricing.json](raw/final-deepseek-pricing.json)。

## 9. 回退演练（真实规模备份 + 打包应用）与 §4.3 48h 观察期

- 脚本：[run-h9-final-rollback-packaged.ts](run-h9-final-rollback-packaged.ts)；原始 [final-rollback-packaged.json](raw/final-rollback-packaged.json)（`productCodeCommit=053cc018`）。真实规模备份即 §1 的 `19,990,953 B` 归档（SHA 校验通过，49 文件，恢复 111,935,494 B / 49 文件，47 个普通文件 hash 复核 + config-profile 合并）。
- **2a**：停新打包 app → 导出窗口写入 → 停 Hindsight/删本地 store → 恢复 H3 备份 → 回填 → 切旧 tag 打包 app → health/记忆查询：**总 3775ms**（分段：停新版 103ms / export 窗口写入 928ms / 停 Hindsight+删 store 1700ms / 恢复+解包+SHA 校验 238ms / 复制 bots 元数据 5ms / 回填 0ms；旧打包 app 启动+health+查询含在总时长内）。旧打包 app `health=200`、真实 bot 找到、`GET /api/bots/<bot>/memory/file?path=MEMORY.md` 200（986 bytes）；窗口写入 2 bot facts + 1 user fact + About me，回填后逐条缺失 **0**（lossRecords=0）。
- **2b**：旧 tag 代码本无 Hindsight 读取；恢复/冻结旧文件 + export 回填 → 旧打包 app health/查询：**总 2648ms**（停新 102ms / export 回填 929ms / 恢复+SHA 230ms / 回填 1ms）；health=200、记忆查询 200；2 bot + 1 user + About me 逐条缺失 **0**。
- **2c**：仅代码 revert，Hindsight 数据保留；pre-2c 打包 app `a1e222c6` 直接读同一 Hindsight 数据：**总 602ms**（停新 100ms / 启动 pre-2c 打包 app 478ms）；health=200、bots=1、`GET /api/bots/<bot>/memory` 200；`mem` raw facts before=182 → after=182，数据保留一致。
- 以上全部 ≤15min 预算（900,000ms）。**RTO 边界（勘误③）**：旧 tag 与 pre-2c 均使用预构建打包产物，RTO 不含从源码重建旧 tag 的时间；实际回滚到历史版本若需本地重新打包会额外增加构建时间，应按预构建发布物演练/部署。
- **§4.3 48 小时观察期（计划，未走完；签字仅预发布验收签认）**：谁监控：天一（主验）与用户本人，每日核对健康/指标与回滚触发条件；触发指标：① 聊天 first-frame/client wall p95 相对基线退化连续 3 个 1h 窗口超门（>10% 且 >150ms）；② 记忆工具不可用/错误率 >1% 或 auto-recall p95 >500ms 连续 3 窗口；③ 任一密钥/真实记忆泄露或真实数据损坏/丢失；④ 发布后真实数据硬场景冒烟失败。**备份保留（勘误③）**：48h 观察期开始时另行从 live 生成一份新的预发布 H3 备份并保留至少 7 天（跨整个 48h 窗口不删除），**不是本轮已删除的测试副本/归档**；窗口结束后再按清理规则归档/删除。观察期尚未开始/走完，不得表述为已完成或直接对外发布。

## 10. 真实无头浏览器 UI e2e（含 #253 不可用/恢复实测）

- 脚本：[run-h9-final-ui-e2e.ts](run-h9-final-ui-e2e.ts)；原始 [final-ui-e2e.json](raw/final-ui-e2e.json)（`productCodeCommit=053cc018`，24/24 checks true，`headless=true`、`desktopVisibleWindowOperations=0`）；脱敏截图 [final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)（236,311 B）、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)（213,188 B）、[final-ui-helper-recovered.png](raw/final-ui-helper-recovered.png)（279,853 B）。
- 环境：新 main 打包 app `Contents/Resources/server/index.js`（server bundle 字节未改；因无桌面窗口注入 owner 能力头，将同一 bundle 目录复制并保留字节改为 `.ts` 入口副本 + `OMB_DEV_TRUST_LOCAL_BROWSER=1`/`OMB_LOOPBACK_TRUST=owner` 让本机无头 Chrome 取得本地 owner 信任，页面仍加载打包 `Resources/ui`），打包自带 `Resources/hindsight-helper`（bundle/1.0.0/hindsight 1.3.2，ONNX/64）+ 真实 DeepSeek + 真实数据副本（导入 bot 11 docs/182 facts + user-owner 6/6）；Chrome `--headless=new` 无窗口。
- 通过断言：核心记忆页打开、徽标 `ok`（中文环境「Hindsight 已就绪」）、刷新 Core Page 正文、事实搜索/编辑/作废/恢复/删除、文档新建/编辑/删除/搜索、导出 ZIP 下载并经真实 import 文件输入导入、About me 保存后重新导航仍在、helper 不可用状态清晰显示。
- **#253 实测（真实打包 helper 进程停止→恢复，非 FakeHindsight 夹具）**：`POST /api/memory/helper/stop` 后 helper 状态 `stopped`；重新进入记忆页显示 `data-memory-health="down"`、徽标文本「Hindsight 记忆服务不可用」，`[data-memory-unavailable][role=alert]` 文本「Hindsight 记忆服务不可用 / 请确认本地 Hindsight helper 已启动，然后刷新状态。」，Core Page 显示同一不可用文案，overview API 返回 HTTP **200**（`health.ok=false`, `error="Hindsight memory is unavailable: fetch failed"`），不再停留 loading、不只露英文 `fetch failed`；刷新按钮可见，停机时点击刷新仍保持明确 down；`POST /api/memory/helper/start` 返回 200 且 helper `state=ready` 后，点击刷新按钮「refresh-memory」→ 徽标回到 `ok` /「Hindsight 已就绪」、alert 清零、Core Page 恢复正常正文（254B）；dead endpoint 模式同样显示明确不可用状态。结果字段：`helperStop`、`helperUnavailableRealProcess`、`helperRecoveryClick`、`helperRecovered`、`helperUnavailableDeadEndpoint`。自动化侧 #253 仓库内 e2e/单元测试同时覆盖同一状态；[../253/README.md](../253/README.md)。
- 截图脱敏：截图前将 Core Page / fact 正文 / doc 名 / About me 文本框替换为 `●●●● redacted ●●●●`，healthy 截图还把 `Bank: mem-…` 掩码；仓库只含脱敏截图，不含真实记忆正文/真实 bot id。

## 11. 发布结论（拆两层）与 H8 未验条件

- **内部可用 / 预发布验收**：新 main 下 10 条前置条件证据齐备（见 §0），**待天一复核、顾问对新 head 正式重签「预发布验收签认」**；本报告不代签、不构成对外发布批准，#249 保持 OPEN 不合并。
- **对外可分发：未通过**。缺 Developer ID 签名 + 公证及 clean-mac 签名包重验（本机打包为 ad-hoc/未签名，仅用于验收实测）；补齐前不得对外发布。
- H8 未验项/条件（沿用并明确）：ad-hoc 签名；无 LaunchAgent（仅父子进程监督）；仅 macOS arm64；remote Hindsight 未真连；跨版本升级未测；server SIGKILL 残留未测；clean-mac 签名包未重验。
- §4.3 48 小时观察期未开始/未走完；首次上线前需按 §9 观察计划执行，不能称已走完。

## 12. 净代码账 / LOC / 100x / 全量测试耗时

### 12.1 净代码账（`6962612` 基线 → 新 main `053cc018`，H1–H8 同口径累计 + 后续修复单列）
脚本 [net-code-ledger.mjs](net-code-ledger.mjs)，完整 [net-code-ledger.json](raw/net-code-ledger.json)，摘要 [net-code-ledger-summary.txt](raw/net-code-ledger-summary.txt)。
- **H1–H8 统一口径合计（保持原口径）**：生产 **+11,250 / -7,691 / 净 +3,559**（168 文件）；测试 **+4,926 / -11,102 / 净 -6,176**（173 文件）；fixtures/goldens 净 -264；evidence/docs 净 +54,013；config_locale 净 +38。
- **后续修复单列（#250/#252/#253/#256，各自 merge^1..merge 统计）**：
  - #250（PR #251，`35fd0953`）：生产 +90/-39/净 +51，测试 +133；
  - #253（PR #254，`e196c431`）：生产 +77/-22/净 +55，测试 +324；
  - #252（PR #255，`402099d8`）：生产 +117/-2/净 +115，测试 +82；
  - #256（PR #257，`053cc018`）：生产 +293/-3/净 +290，测试 +236；
  - **后续修复合计**：生产 净 **+511**（+577/-66），测试 净 **+775**（+775），evidence/docs 净 +16,941。**H1–H8 + 后续修复累计参考**：生产 净 +4,070，测试 净 -5,401（fixtures/goldens 净 -264）。
- 票面自报核对：**H7** 统一分类 ledger 为生产 **+1,582/-1,717（净 -135）**、测试 **+908/-1,055（净 -147）**；H7 的 LOC 实测为 498,920→498,809（**-111 行 / -0.022%**，3155→3152 文件；`raw/loc-h6-a1e222c6.json`、`raw/loc-h7-3abdb512.json`），不能把 LOC 变化与生产 ledger 混用（票面 -142/-149 与统一口径差来自 golden/契约单列）。**H8** 票面生产 +2,539/-867（净 +1,672）、测试 +95/-1（净 +94），生产+测试净 +1,766；统一分类生产 +1,587/-3（净 +1,584）、fixtures `http-contract.json` +948/-864、config `electron-builder.yml` +4；H8 未满足「不许只增不减」字面要求（生产+测试净 +1,766）。
- **LOC（§7.1 同口径，`workbench/server + src` 非测试源码）**：新 main `053cc018` 实测 **500,654 行 / 3,158 文件**（server 332,542 + src 168,112）；相对 raw 基线 `loc-baseline-6962612.json` 实测 **498,318 行 / 3,153 文件** **+2,336 行（+0.469%）**；距 ≤249,168 目标缺口 **251,486 行**（还需再减 50.23%）。[loc-current-053cc018.json](raw/loc-current-053cc018.json)、[loc-baseline-6962612.json](raw/loc-baseline-6962612.json)。**未达标，下一步需专门删减票，不能以证据文档充当。**

### 12.2 快 100 倍方向
- 基线：旧文件引擎 auto-recall p95 ≈0.595ms（本轮同口径）；本轮新链路 p95 56.56ms，比旧 FTS 慢约 95.1 倍；**方向未达**。下一轮：rerank 截断/缓存/预热、embedding 复用、把记忆读取彻底移出首字关键路径、删代码专项。

### 12.3 全量测试耗时
- 规格 S0 基线：`vitest run src` **446s / 12,204 passed**（main@`0fbac97`）。
- **本轮（新 main 053cc018）全量测试耗时未重跑**（明确记录，不冒充实测）；CI 分 shard（vitest shard 1-8 + typecheck/build + evals + packaged/electron smokes）终态见 PR #249 checks；分 shard 通过不替代 446s 全量口径。若需接入前后同口径 446s 对比，应在合入后单独补跑。

## 13. 未验证项 / 限制 / 未闭合清单

1. **待顾问新 head 重签**「预发布验收签认」（不代签）；#249 保持 OPEN 未合并。
2. **对外可分发未通过**：缺 Developer ID 签名 + 公证 + clean-mac 签名包重验；H8 未验项（ad-hoc 签名、无 LaunchAgent、仅 macOS arm64、remote 未验、跨版本升级未测、server SIGKILL 未测）保持条件。
3. **48h 观察期未开始/未走完**；备份保留指观察期开始时另取的新预发布备份（不是本轮已删测试副本）。
4. **快 100x 未达**（慢约 95.1 倍）；**删一半未达**（LOC 500,654，缺口 251,486）；**全量 446s/12,204 测试基线未重跑**。
5. H8 净增 +1,766 未满足“不许只增不减”字面要求。
6. preferences 自动取代的边界：确定性主题识别（无共同标签/领域词/框架的开放式换词会并存）、并发读改写无锁、forget 整篇删除 preferences、旧多行文档迁移未测。
7. 真实 live 数据无 `expires_at` 事实、无 suppressed 词条、无 about-me 文档；对应场景以合成补位并明确标注；S4 是全真实场景，S6 learned 与 preferences 为真实副本实测。
8. 真实数据副本/备份在本地删除后不可复查；证据保留 SHA、计数与原始脱敏输出。H3 备份归档的原始 manifest 含真实 workspace 路径/文件名，因此只保留本地并删除，未入库。
9. 无头 UI 使用打包 server bundle 的字节一致 `.ts` 入口副本 + 本地 owner 信任 env 供无头 Chrome 使用；未打开可见桌面窗口。
10. Windows/Linux/x64/remote 未验；打包为本机 macOS arm64 ad-hoc；旧 tag 与新 main 均 Electron 43.8.13 / Node v24.22.3。
11. RTO 使用旧 tag / pre-2c 预构建打包产物，不含从源码重建时间。

## 14. 签字栏（不代签）

| 角色 | 结论 | 日期/备注 |
|---|---|---|
| 暗水（执行者） | 提交新 main 053cc018 复验终稿，待复核 | 2026-12-17；未改实现/main，未合并，未发布，未代签 |
| 天一（主验复核） | **待复核** | — |
| 顾问（验收签认） | **待新 head 重签**（最多「预发布验收签认」，非 48h 完成/非对外发布批准） | — |

## 15. 清理汇报（20:15 规则）

- **#252（PR #255）/ #256（PR #257）已合并清理（先核对分支已合入 `origin/main`、工作树 `git status` 干净）**：已删除 worktree `/Users/shu/.workbench/workspaces/[workspace-id]/t-252`（2,015,008 KB ≈1.92 GiB）与 `/Users/shu/.workbench/workspaces/[workspace-id]/t-256`（176,308 KB ≈168.2 MiB），并删除本地分支 `ticket/252-healthy-perf`（曾指向 `05013d57`）与 `ticket/256-preferences-supersede`（曾指向 `3ca348c3`）；合计约 2,191,316 KB ≈2.09 GiB（du）。保留 main 与已合入证据 `ai-docs/evidence/252`、`253`、`256`。
- **H9 临时工作树/构建缓存**：已删除旧 tag / pre-2c 打包工作树 `/tmp/omb-237-old-src`（2,180,044 KB ≈2.08 GiB）、`/tmp/omb-237-pre2c-src`（2,166,356 KB ≈2.07 GiB）；已删除 #249 工作树内临时构建输出 `workbench/release`（3,326,092 KB）、`workbench/dist-native`（3,600,728 KB）、`workbench/dist`（33,504 KB）、`workbench/dist-server`（21,892 KB），合计 6,982,216 KB ≈6.66 GiB（du）；清理前 df 可用 118,636,756 KB → 清理后 129,505,184 KB（可用空间 +10,868,428 KB ≈10.36 GiB）。
- **H9 临时副本/备份/测试临时目录**：`/tmp/omb-237-final-copy`、`/tmp/omb-237-final-backup`、`/tmp/omb-237-final-backup-full.json`、`/tmp/omb-237-final-backup-summary.json`、`/tmp/omb-237-hindsight-api`、e2e 临时 workRoot（最终扫描用 `omb-237-e2e-p3aoxY`，已删除旧临时 workRoot）与旧/新/UI/性能测试临时目录及进程已清理；删除时间：2026-12-17 07:14:41 CST (+0800)（删除前完成最终隐私扫描：59 文件 0 命中；删除副本/备份/最终 e2e workRoot 的 du 合计 403,164 KB ≈393.7 MiB，df 可用空间 +424,912 KB ≈415 MiB；本轮清理总计 df 可用 118,636,756 KB → 131,434,756 KB，+12,781,000 KB ≈12.19 GiB；真实副本/归档按规则不留存）。**保留**：#249 未合并分支工作树（含 `node_modules`，约 2.2 GiB 总占用）、已入库证据 `ai-docs/evidence/237/`、main、已合入证据 #250/#252/#253/#256 与既有 H1–H8 证据。
- 保留项说明：真实副本/归档删除前仅用于本地测试与最终扫描，不保留个人真实数据；`raw/` 仅脱敏证据（含计数、hash、脱敏探针；不含真实记忆正文/真实 bot id/key/token）。

## 16. 复跑命令与原始证据索引

主要命令（均已在 2026-12-17 新 main 上执行，完整原文见 raw 与 [build-provenance.json](raw/build-provenance.json)）：
```bash
# 0) 新 main 合入后的分支：ticket/237-h9-real-data-acceptance（base 053cc018）
# 1) 真实 H3 备份 + 隔离恢复到 /tmp/omb-237-final-copy
node --experimental-strip-types ai-docs/evidence/237/stage-h9-backup.ts "$HOME/.workbench" /tmp/omb-237-final-backup /tmp/omb-237-final-copy /tmp/omb-237-final-backup-summary.json h9-real-final
# 2) 真实 e2e（迁移、往返、场景 1-6、200 次 auto-recall、DeepSeek 用量、隐私）
HINDSIGHT_API_BIN=/tmp/omb-237-hindsight-api HINDSIGHT_HF_HOME=<dist-native/.../models> PG0_BIN=<.../pg0>   node --experimental-strip-types ai-docs/evidence/237/run-h9-real-e2e.ts --out ai-docs/evidence/237/raw --real-copy /tmp/omb-237-final-copy --perf-calls 200 --keep
# 3) 每日调度真实触发（打包 server + 受控时钟压缩）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-expiry-scheduler.ts --out ai-docs/evidence/237/raw/final-expiry-scheduler.json --server-entry <new app>/Contents/Resources/server/index.js --runtime-bin <new app>/Contents/MacOS/Workbench --server-kind packaged-app
# 4) 旧文件引擎 auto-recall 同口径（独立只读临时副本）
OMB_DATA_DIR=<restored-old-copy> node --experimental-strip-types ai-docs/evidence/237/autorecall-before.ts /tmp/omb-237-old-src/workbench ai-docs/evidence/237/raw/final-autorecall-old.json <bot-alias> "plan-s 的目标用户和验收标准是什么？" 200
# 5) 打包应用全量聊天首字/降级（600 轮）
HINDSIGHT_API_BIN=<...> HINDSIGHT_HF_HOME=<...> PG0_BIN=<...>   node --experimental-strip-types ai-docs/evidence/237/run-h9-final-chat-perf.ts --out ai-docs/evidence/237/raw/final-chat-perf.json --real-copy /tmp/omb-237-final-copy --old-server-entry <old app>/Contents/Resources/server/index.js --new-server-entry <new app>/Contents/Resources/server/index.js --old-runtime-bin <old app>/Contents/MacOS/Workbench --runtime-bin <new app>/Contents/MacOS/Workbench --electron-run-as-node 1 --rounds 200 --dead-helper-rounds 50 --hang-helper-rounds 50 --gateway-off-rounds 50 --hang-gateway-rounds 50 --main-commit 053cc01823d3ee9fe24b488d780642cd1b2919fe
# 6) 打包应用真实规模回滚 RTO（2a/2b/2c）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-rollback-packaged.ts --out ai-docs/evidence/237/raw/final-rollback-packaged.json --backup-dir /tmp/omb-237-final-backup --real-copy /tmp/omb-237-final-copy --new-server-entry ... --new-runtime-bin ... --old-server-entry ... --old-runtime-bin ... --pre2c-server-entry ... --pre2c-runtime-bin ...
# 7) 无头浏览器 UI e2e（打包 server + 自带 helper Hindsight + 真实副本）
node --experimental-strip-types ai-docs/evidence/237/run-h9-final-ui-e2e.ts --out ai-docs/evidence/237/raw/final-ui-e2e.json --app <new app> --real-copy /tmp/omb-237-final-copy --keep
# 8) 隐私扫描（最终文件树定稿后）+ 账本
node ai-docs/evidence/237/privacy-scan.mjs --copy /tmp/omb-237-final-copy --evidence ai-docs/evidence/237 --temp-root <e2e workroot> --out ai-docs/evidence/237/raw/final-privacy-scan.json
node ai-docs/evidence/237/net-code-ledger.mjs . ai-docs/evidence/237/raw/net-code-ledger.json
node ai-docs/evidence/237/loc-ledger.mjs . > ai-docs/evidence/237/raw/loc-current-053cc018.json
```

关键脱敏证据文件：
- 构建/副本/迁移：[build-provenance.json](raw/build-provenance.json)、[final-real-backup.json](raw/final-real-backup.json)、[real-migration-dry-run.json](raw/real-migration-dry-run.json)、[real-migration-import.json](raw/real-migration-import.json)、[real-export-import-roundtrip.json](raw/real-export-import-roundtrip.json)
- 场景/调度：[real-s1-preference.json](raw/real-s1-preference.json) … [real-s6-about-preferences.json](raw/real-s6-about-preferences.json)、[final-source-ledger.json](raw/final-source-ledger.json)、[final-expiry-scheduler.json](raw/final-expiry-scheduler.json)、[summary.json](raw/summary.json)、[tests.txt](raw/tests.txt)
- 性能/费用：[real-perf-autorecall.json](raw/real-perf-autorecall.json)、[final-autorecall-old.json](raw/final-autorecall-old.json)、[final-deepseek-usage.json](raw/final-deepseek-usage.json)、[final-deepseek-pricing.json](raw/final-deepseek-pricing.json)、[final-chat-perf.json](raw/final-chat-perf.json)
- 回滚/UI：[final-rollback-packaged.json](raw/final-rollback-packaged.json)、[final-ui-e2e.json](raw/final-ui-e2e.json)、[final-ui-memory-healthy.png](raw/final-ui-memory-healthy.png)、[final-ui-helper-unavailable.png](raw/final-ui-helper-unavailable.png)、[final-ui-helper-recovered.png](raw/final-ui-helper-recovered.png)
- 隐私/账本：[final-privacy-scan.json](raw/final-privacy-scan.json)、[net-code-ledger.json](raw/net-code-ledger.json)、[loc-current-053cc018.json](raw/loc-current-053cc018.json)
