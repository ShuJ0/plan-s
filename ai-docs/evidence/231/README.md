# #231 H3 迁移导入脚本 + fact 级 manifest + 备份/回滚准备

- 日期：2026-12-16 01:13 – 01:30（Asia/Shanghai，约 17 分钟）
- 基线：`main@2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`
- 分支：`ticket/231-migration-manifest-backup`
- 实现 commit：`b9474a9223f80d844fc2481524050ee7aa2b9a12`（证据/runbook 在其后的 docs commit 入库；下列命令均在该实现 commit 的代码上执行）
- 运行环境：macOS arm64、Node v24.22.3、Hindsight `1.3.2`（H4 venv，`/version` 回读 `api_version: 1.3.2`）、Hindsight 本地 embedding/rerank 模型（H4 `.hf-cache` 拷贝）、pg0-embedded PostgreSQL 18.7.0（隔离临时实例）
- 数据来源：**全部为合成 fixture**（`make-fixture.ts`；每条事实带 `（合成测试 #231）` 标记；人物/主题/遗忘词均为合成占位）。没有读取、写入或迁移 live `~/.workbench` 数据。
- 本轮边界：只开 PR；未改 `main`；未切写者（旧文件引擎仍是唯一写者，代码无运行时接线）；未改生产数据。

## 1. 验收矩阵（命令 + commit sha + 原始输出）

| 验收项 | 命令 / 测试 | 真实 / mock | commit | 原始输出 | 结果 |
|---|---|---|---|---|---|
| 迁移/备份单测（12 条：映射、manifest、schema 正反例、归档↔manifest 差异、导入核验、备份恢复） | `cd workbench && node_modules/.bin/vitest run server/memory/ --reporter=verbose` | mock transport（`FakeTransferClient` / 注入 fetch）验证协议、幂等与漂移检出；不替代真实 Hindsight | `b9474a9` | [unit-tests.txt](raw/unit-tests.txt) | 通过：11 files / 52 tests（含既有 H2 40 条 + 本票 12 条，0 失败）；见 §2 |
| dry-run manifest 逐 fact 0 差异（含 metadata/tags/obs scopes/日期） | `cd workbench && node --experimental-strip-types ../ai-docs/evidence/231/make-fixture.ts $RUN/fixture && node --experimental-strip-types scripts/memory-migrate.ts dry-run --data-dir $RUN/fixture --out $RUN/dry-run --label synthetic-fixture-231 --generated-at 2026-12-16T00:00:00.000Z` | 真实本地脚本（无网络）；自检 archive↔manifest 逐 fact | `b9474a9` | [dry-run-report.json](raw/dry-run-report.json)、[dry-run-manifest.json](raw/dry-run-manifest.json)、[archives-sha256.txt](raw/archives-sha256.txt) | 通过：4 banks / 9 docs / 13 facts；`selfCheck.ok=true`、`differences=[]`；`sourceUnchanged=true`；manifest 24,062B，4 个归档共 6,103B；两次 dry-run manifest/zip 字节一致 |
| 外部归档通过 Hindsight 1.3.2 schema 校验，文档无非法 metadata 字段；每条 fact 带 `fact_type/text` | `$HINDSIGHT_VENV/bin/python ai-docs/evidence/231/validate-schema.py $RUN/dry-run/archives`（用 `hindsight_api.engine.transfer.schema` 的 `TransferManifest/TransferDocument/TransferFact`） | **真实 Hindsight 1.3.2 Pydantic schema**（非复制/非 mock） | `b9474a9` | [schema-check.json](raw/schema-check.json) | 通过：4/4 归档 `schema_version=1`、`archive_type=documents`；document 原始 key 恰为 `chunks/created_at/facts/id/original_text/retain_params/tags` 7 个；`document_metadata_present=false`、`unknown_document_fields=[]`、`unknown_fact_fields=[]`、`fact_missing_text_or_type=[]` |
| 真实 Hindsight `transfer/import?mode=merge`：逐 fact 断言文档数/原文 hash/facts 数/tags/obs/metadata/日期 0 差异，轮询 operations 终态成功 | `HINDSIGHT_API_TOKEN=<ephemeral> node --experimental-strip-types scripts/memory-migrate.ts import --data-dir $RUN/fixture --out $RUN/import-out --base-url http://127.0.0.1:$HPORT2 --label synthetic-fixture-231 --generated-at 2026-12-16T00:00:00.000Z --timeout-ms 120000 --poll-interval-ms 200` | **真实 Hindsight 1.3.2 + 本地 embedding + pg0 PostgreSQL**；`HINDSIGHT_API_LLM_PROVIDER=none`（导入无 LLM/无 consolidation） | `b9474a9` | [import-report.json](raw/import-report.json)、[import-summary.json](raw/import-summary.json)、[hindsight-readback.json](raw/hindsight-readback.json)、[hindsight-health-version.json](raw/hindsight-health-version.json) | 通过：4/4 bank `status=completed`；operation result 合计 documents_imported=9、facts_imported=13、documents_skipped=0；逐 fact 校验 tags 13/13、observation_scopes 13/13、metadata 13/13、dates 13/13、fact_type 13/13、state=valid 13/13、document tags 9/9、document_metadata=null 9/9、created_at 9/9、original_text hash 9/9、facts 数 9/9，全部 0 mismatch、`totalDifferences=0`；Hindsight 回读 4 banks/9 docs/13 memories |
| 重复 import 幂等不重复计数 | 同上（CLI 内第二次以同一 archive `mode=merge&document_conflict=skip` 导入并重新全量核验） | **真实 Hindsight 1.3.2** | `b9474a9` | [import-summary.json](raw/import-summary.json)（各 bank `second`/`verificationAfterReimport`/`idempotent`） | 通过：第二次 4/4 bank `status=completed`、`documents_imported=0`、`facts_imported=0`、`documents_skipped` 分别 5/1/2/1；重新核验 `totalDifferences=0`，文档/fact 总数不变 |
| `memory-v0-file-engine` tag 指向旧文件引擎最后基线 | `git ls-remote --tags origin 'memory-v0-file-engine*' && git rev-parse memory-v0-file-engine^{commit}` | 真实远端查询 | `b9474a9`（tag 在任务开始创建并 push） | [tag-verify.txt](raw/tag-verify.txt) | 通过：远端轻量引用 `refs/tags/memory-v0-file-engine` → annotated tag `e942ba515f28788fbd9cb95dc14e156b623040f5`，其 commit 为 `2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`；未改 `main` 历史；创建前远端无同名 tag |
| 全量备份 tar.zst + SHA-256 校验通过并存数据目录外 | `node --experimental-strip-types scripts/memory-backup.ts create --data-dir $RUN/fixture --out $RUN/backup-out --label synthetic-fixture-231 --created-at 2026-12-16T01:00:00.000Z`；`verify`；`shasum -a 256` | 真实本地备份/校验（Node `tar` + Node 24 zlib zstd） | `b9474a9` | [backup-create.json](raw/backup-create.json)、[backup-verify.json](raw/backup-verify.json)、[backup-sha256-check.txt](raw/backup-sha256-check.txt)、[备份归档](raw/backup/memory-backup-20261216T010000Z.tar.zst) | 通过：`memory-backup-20261216T010000Z.tar.zst`（2,897B，在 fixture 目录外）SHA-256 `76354a4a…7b4b7` 与 `.sha256` 及 `shasum -a 256` 一致；15/15 文件校验通过，0 mismatch；含每 bot/layer MEMORY.md(3)、memory/**(5)、journal(1)、upkeep(2)、profile-learned、config-profile、people About me、messages.db；`config.json` 其它键/密钥未进归档 |
| 回滚演练：恢复备份 + 切回旧代码 tag，RTO ≤15 分钟，撤掉 Hindsight 数据不丢数据 | `node --experimental-strip-types scripts/memory-rollback-drill.ts --source-data $RUN/fixture --work-dir $WORK/final-rollback-work --out $RUN/rollback-drill.json --old-ref memory-v0-file-engine --repo $REPO --hindsight-url http://127.0.0.1:$HPORT2 --hindsight-data-dir $WORK/home/.pg0/instances/h3231b` | **真实**：真实 Hindsight 1.3.2 进程先被停止并确认 `/health` fetch failed；pg0 实例被停止并删除其数据目录；真实 backup/restore；真实 `git worktree` 检出旧 tag 并由旧代码读取恢复目录 | `b9474a9` | [rollback-drill.json](raw/rollback-drill.json) | 通过：**RTO 749ms**（预算 900,000ms）；Hindsight 不可达（fetch failed）+ 数据目录删除确认 40ms；恢复 6ms、15/15 文件 hash 与 profile 一致；切旧代码 tag 2b6ce984 580ms；旧代码读取 120ms；`oldCodeProbeMatchesPreSwitch=true`（probeDigest `ccd30f68…`、aboutMe hash、1 learned/1 removed、消息行数 1 均一致）；源 fixture 未变 |
| 本轮未改生产数据、未切写者 | `cd workbench && node_modules/.bin/vitest run server/memory/ --reporter=verbose`（`policy-performance.test.ts` 运行时 import 守卫）；`git diff --name-status 2b6ce984..b9474a92` | 静态 + 单测 | `b9474a9` | [unit-tests.txt](raw/unit-tests.txt)、[net-code-ledger.txt](raw/net-code-ledger.txt) | 通过：`runtime import guard: files_scanned=1860 memory_adapter_importers=0`；新增仅 `server/memory/migration/*`、`scripts/memory-*.ts`、`server/testing/memory-migration-fixture.ts` 及 `server/memory/http-client.ts`/`types.ts` 的导入/类型方法；未接 `index.ts`/启动路径；未触碰 live 数据 |
| 静态检查（typecheck/lint/ai-docs） | 见 §1 下三行原始输出 | 非模型检查 | `b9474a9` | [typecheck.txt](raw/typecheck.txt)、[scripts-typecheck.txt](raw/scripts-typecheck.txt)、[lint.txt](raw/lint.txt)、[ai-docs-check.txt](raw/ai-docs-check.txt) | 通过：server tsc exit 0；scripts tsc exit 0；oxlint 0 warnings/errors；ai-docs 10 checks 0 failing |
| 净代码账 | `git diff --numstat 2b6ce984..b9474a92 -- workbench/server workbench/scripts workbench/src` | 静态 | `b9474a9` | [net-code-ledger.txt](raw/net-code-ledger.txt) | 见 §4：生产 +2,736、测试 +711、测试辅助 +86、CLI/脚本 +562；删除 0 |
| 性能读数 | 见 §5 | 真实运行计时（单机合成 fixture） | `b9474a9` | [perf.json](raw/perf.json) | dry-run 11ms；真实导入+核验+幂等 4,249ms；备份 13ms（SHA 0ms 粒度/<1ms）、校验 10ms；回滚 RTO 749ms |

## 2. 映射规则落地（实现 + 真实导入验证）

| 旧数据 | bank / 文档 id | facts 与 scope | 关键 metadata / 日期 |
|---|---|---|---|
| `workspaces/<id>/MEMORY.md` | `mem-<id>` / `memory-md` | 活跃 dated entry（含缩进续行）与 undated 手写行逐条 fact，`fact_type=world`，`tags=["scope:bot"]`，`obs=[["scope:bot"]]`；struck（`~~…~~`）不导；seed 模板跳过 | `legacy=memory-md`、`source=MEMORY.md`、`line`；`· until YYYY-MM-DD` → `expires_at`；`mentioned_at/occurred_start/occurred_end` = 行日期（无日期回退源文件 mtime） |
| `memory/<topic>.md` | 同 bank / `topic:<file>` | 原文进 `original_text`；chunks 与逐段 facts 一一对应，`fact_type=world`、`scope:bot` | `legacy=topic`、`source`、`topic`、`title`/`description`/`aliases`（JSON 字符串）写每条 fact metadata；段首日期 → 日期，否则源文件 mtime |
| `memory/archive.md` | 同 bank / `archive` | 活跃条目/undated 行，`tags=["scope:bot"]`、`obs=[["scope:bot"]]` | `origin=archive`、`legacy=archive`、`source=memory/archive.md`、`line`；`expires_at` 保留 until |
| `memory/log/YYYY-MM-DD.md` | 同 bank / `log:<day>` | 逐行 fact，`fact_type=experience`，`tags=["scope:log","day:<day>"]`、`obs=[["scope:log","day:*"]]` | `legacy=memory-log`、`source`、`day`、`time`（解析 `HH:MM`）；日期取文件名 + 行内时间 |
| `memory/threads/<tid>.md` | 同 bank / `thread:<tid>` | 同 MEMORY.md 解析规则，`tags=["scope:thread","tnote:<tid>"]`、`obs=[["scope:thread","tnote:*"]]` | `legacy=thread-notes`、`source`、`threadId`、`line`、`expires_at` |
| 个人 `config.json#profile.aboutMe` | `user-owner` / `about-me` | 原文完整保留；非 learned 行逐行 fact，`tags=["scope:user"]`、`obs=[["scope:user"]]` | `legacy=about-me`、`source=config.profile.aboutMe`、`line`；learned 行不重复进 about-me facts |
| 团队 `people/<personKey>/about.json` | `user-<personKey>` / `about-me` | 同上 | 同上，`source=people/<personKey>/about.json` |
| `profile-learned.json` `learned[]` | `user-owner` / `learned:<id>` | 逐条 fact（原文=fact text），`tags=["scope:user","kind:learned"]`、`obs=[["scope:user"]]` | `legacy=profile-learned`、`learned_id`、`bot_id`、`bot_name`、`learned_at`；日期=fact.at |
| `profile-learned.json` `removed[]` | 不导入 | 无 fact / 无文档 | 仅计数进 manifest（`removed=1`），原始字符串不进任何归档/manifest |
| `profile-learned.json` `forgotten[]` | suppressed 策略表 | 不导 fact；输出 `suppressed.json`（adapter 兼容 `{version:1,terms:[…]}`） | manifest 只记 `count=1` 与 sha256，不写词条正文 |
| `memory-journal/**`、`memory-upkeep.json`、`memory-capture-pending.json`、`messages.db`（含旧 FTS） | 不导入 | 不生成 fact / 不灌 FTS | 逐文件记录 sha256+bytes+reason 到 manifest `excluded`，仅进备份 |

归档为**每个 bank 一个 ZIP**（`archives/<bank>.zip`；Hindsight 的 `transfer/import` 目标 bank 在 URL 中，单 ZIP 导入多个 bank 会串库）；ZIP 内严格为 `manifest.json`（schema_version 1 / archive_type documents / 计数）+ `documents/NNNNNN.json`；document 顶层仅 7 个真实字段，metadata 只在每条 fact。

## 3. 真实 vs mock 标注

- **真实调用**：
  - Hindsight `1.3.2` daemon（pg0 PostgreSQL 18.7 + pgvector，本地 `bge-small-en-v1.5`/`hs-rerank-1`，`HINDSIGHT_API_LLM_PROVIDER=none`）真实 `POST /v1/default/banks/{bank}/transfer/import?mode=merge&document_conflict=skip`、轮询 `GET .../operations/{id}`、`GET /documents`、`GET /documents/{id}`、`GET /memories/list?document_id=`、`GET /memories/{id}`、`GET /memories/list`（见 `import-report.json` / `hindsight-readback.json`）。两次导入共 8 个 operation 全部 `completed`；真实 embedding 重算 + 入库；无 LLM 抽取/consolidation/recall。
  - Hindsight 1.3.2 安装包内的 Pydantic `TransferManifest/TransferDocument/TransferFact` 校验 4 个归档（`schema-check.json`）。
  - 备份/恢复真实 tar.zst + SHA-256 + restore；回滚演练真实停止 Hindsight 进程 + 删除 pg0 数据目录 + 恢复备份 + `git worktree` 检出 `memory-v0-file-engine` 并用旧 tag 代码读取恢复数据。
- **mock / fake**：单元测试中 `FakeTransferClient`（`import.test.ts`）与注入的 `fetch`（multipart/URL/错误路径）用于验证协议、漂移检出与幂等逻辑，不作为真实 Hindsight 已验证据；真实集成证据全部来自上述 1.3.2 进程。
- **未验**：真实 LLM/consolidation/recall 下的导入 fact 召回行为（H5/H6）；`day:*` glob 在 consolidation 展开后的 observation scope（H4 已验机制，本票只验证导入 fact 上 `observation_scopes` 字面保留为 `[["scope:log","day:*"]]` 等，0 差异）；真实数据规模/性能；非 sandbox 宿主 pg0 状态探测（沿用 H4 的显式 PostgreSQL URL 绕过）；完整 Electron 应用启动回滚（仅旧代码模块 + messages DB 读取）。详见 §6。

## 4. 净代码账（`git diff --numstat`，基线 `2b6ce984` → 实现 `b9474a92`）

原始输出见 [raw/net-code-ledger.txt](raw/net-code-ledger.txt)：

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 核心生产（`workbench/server/memory/**`，非测试） | 9 | +2,736 | -0 | **+2,736** |
| 核心测试（`workbench/server/memory/migration/*.test.ts`） | 3 | +711 | -0 | **+711** |
| 测试辅助（`workbench/server/testing/memory-migration-fixture.ts`） | 1 | +86 | -0 | **+86** |
| CLI / 脚本（`workbench/scripts/memory-*.ts`） | 4 | +562 | -0 | **+562** |
| 合计 | 17 | +4,095 | -0 | **+4,095** |

- 旧代码/测试删除 **0 行**：H3 是新增迁移/备份工具链，票面明确「本轮不改生产数据、不切写者」；旧文件记忆模块仍由旧引擎唯一使用，按 v4 §3 在 H7（2c）统一下线删除，本票不抢先删、不新增运行时双写双读（`policy-performance.test.ts` runtime guard 证明运行时无 adapter 导入）。与「不得只增不减」字面要求的差距如实上报，未擅自删无关旧代码；如要求本票必须有净删，需明确允许删除范围。

## 5. 性能读数（同合成 fixture、同机实测，详见 [raw/perf.json](raw/perf.json)）

- fixture：16 文件 / 14,298B；4 banks / 9 docs / 13 facts。
- dry-run：11ms（build 5ms）；manifest 24,062B；4 个 ZIP 共 6,103B。
- 真实 Hindsight 导入（含首次导入、逐 fact 核验、第二次幂等导入、再核验）：总 **4,249ms**（dry-run 10ms + import 4,239ms）；单 bank 首次 ~425–435ms，第二次 ~421–632ms；核验 11–36ms（精确值见 import-report）。
- 备份：创建 **13ms**（stage 6 / tar 4 / zstd 2 / SHA-256 0ms 粒度 <1ms；2,897B）；校验 **10ms**（SHA-256 2ms / 解压 8ms / 文件校验 0ms）。
- 回滚演练：**RTO 749ms**（Hindsight 停止确认+数据删除 40ms → 备份校验+恢复 6ms → 旧代码 tag 检出 580ms → 旧代码读取 120ms）；整场演练 1,777ms（含预检与两次旧代码 probe）。
- 说明：H3 是新增能力，没有 H3 之前的导入/备份实现可作同口径“前后”对比；以上为单机合成 fixture 读数，未测真实数据规模/跨机，不推断生产耗时。

## 6. 未验项与限制（如实）

- 未在 live `~/.workbench` 数据上运行（票面禁止）；仅有合成 fixture（9 docs/13 facts）。真实数据规模、长文档/大 messages.db、多 bot/多 layer 规模性能未测。
- Hindsight 以 `HINDSIGHT_API_LLM_PROVIDER=none` 启动：`/version` 显示 `observations=false`；本票真实验证限于无 LLM 的 `transfer/import`、operation 轮询与读回核验，未做 consolidation/reflect/recall 实跑（H5/H6 范围）；导入 fact 上的 `observation_scopes` 字面值已逐条读回 0 差异。
- 回滚演练使用旧 tag 的 `workspace.ts`/`memory-store.ts`/`config.ts`/`profile-learned.ts` + `node:sqlite` 读取恢复后的数据（`memory-legacy-probe.ts`），**未启动完整旧版 Electron 服务**；代码切换通过真实 `git worktree add --detach memory-v0-file-engine` 验证（2b6ce984）。
- 回滚演练模拟的是切流前备份覆盖的回滚；若 2a 切流后 Hindsight 已有新写入，回滚前须先 `transfer/export`（后续窗口期新记忆按 v4 §4.3 记为损失/脚本回填），该增量导出与本票 H3 的导入方向相反，未实跑。
- 备份有意只抽取 `config.json#profile`，不复制 `config.json` 其它键（含密钥）；恢复不会恢复这些非记忆配置键（runbook 已写明）。
- 环境沿用 H4 的 sandbox 卡点绕过：`/bin/ps` 被拒导致 pg0 状态探测误判，使用 `pg0 start` 显式端口 + `HINDSIGHT_API_DATABASE_URL=postgresql://…`；非 sandbox 宿主行为未验。Vite 在只读符号链接 `node_modules` 下无法写 `.vite-temp`，本地用可写 overlay 解决（仅开发环境，不是仓库改动）。
- 运行中发现并修复：poll 等待定时器曾 `unref()` 导致首次真导入在提交操作后进程提前以 0 退出（服务端操作仍完成）；移除 unref 后最终证据为完整轮询终态。该问题仅存在于迁移脚本，未影响 H4/H2。

## 7. 回滚演练脚本 / Runbook

见 [ROLLBACK-RUNBOOK.md](ROLLBACK-RUNBOOK.md)（步骤、命令、RTO 预算、回退点、数据来源与安全边界）；脚本：

- `workbench/scripts/memory-migrate.ts`（`dry-run` / `import`）
- `workbench/scripts/memory-backup.ts`（`create` / `verify` / `restore`）
- `workbench/scripts/memory-rollback-drill.ts` + `workbench/scripts/memory-legacy-probe.ts`
- 证据辅助：`ai-docs/evidence/231/make-fixture.ts`、`ai-docs/evidence/231/validate-schema.py`

## 8. 复跑命令（合成 fixture + 隔离 Hindsight）

依赖安装同 #232 H4 证据 §0（`hindsight-api==1.3.2` venv + HF 模型缓存）。本票启动用 `HINDSIGHT_API_LLM_PROVIDER=none`（导入不需 LLM），pg0 用隔离 HOME/端口：

```bash
# 0) 生成合成 fixture（不触碰 live 数据）
RUN=/tmp/omb-231-final; rm -rf "$RUN"; mkdir -p "$RUN"
node --experimental-strip-types ai-docs/evidence/231/make-fixture.ts "$RUN/fixture"

# 1) dry-run + 真实 1.3.2 schema 校验
cd workbench
node --experimental-strip-types scripts/memory-migrate.ts dry-run \
  --data-dir "$RUN/fixture" --out "$RUN/dry-run" \
  --label synthetic-fixture-231 --generated-at 2026-12-16T00:00:00.000Z
"$HINDSIGHT_VENV/bin/python" ../ai-docs/evidence/231/validate-schema.py "$RUN/dry-run/archives"

# 2) 启动隔离 pg0 + Hindsight（HINDSIGHT_API_LLM_PROVIDER=none, local embedding/rerank, 127.0.0.1）
#    参考 H4 evidence/232 README §0 与 §4 的显式 PostgreSQL URL 绕过；/health 200 后：
HINDSIGHT_API_TOKEN="$(openssl rand -hex 20)" node --experimental-strip-types scripts/memory-migrate.ts import \
  --data-dir "$RUN/fixture" --out "$RUN/import-out" \
  --base-url "http://127.0.0.1:$HPORT" --label synthetic-fixture-231 \
  --generated-at 2026-12-16T00:00:00.000Z --timeout-ms 120000 --poll-interval-ms 200

# 3) 全量备份 + 校验 + shasum
node --experimental-strip-types scripts/memory-backup.ts create \
  --data-dir "$RUN/fixture" --out "$RUN/backup-out" \
  --label synthetic-fixture-231 --created-at 2026-12-16T01:00:00.000Z
node --experimental-strip-types scripts/memory-backup.ts verify \
  --archive "$RUN/backup-out/memory-backup-20261216T010000Z.tar.zst"

# 4) 停止 Hindsight 进程与 pg0 实例后，回滚演练（传入已停 Hindsight URL 与将被撤掉的 pg0 实例数据目录）
node --experimental-strip-types scripts/memory-rollback-drill.ts \
  --source-data "$RUN/fixture" --work-dir /tmp/omb-231-rollback-work \
  --out "$RUN/rollback-drill.json" --old-ref memory-v0-file-engine \
  --repo "$PWD/.." --hindsight-url "http://127.0.0.1:$HPORT" \
  --hindsight-data-dir "$PG0_HOME/.pg0/instances/<isolated-instance>"
```

注意：所有证据输出只含合成文本/hash/计数；`HINDSIGHT_API_TOKEN` 只经环境变量传入进程，不写入 argv/报告/日志。
