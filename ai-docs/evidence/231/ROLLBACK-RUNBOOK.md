# 旧文件记忆 → Hindsight 回滚 Runbook（H3 / v4 §4.3）

目标：任一回退点内停止新引擎、恢复旧文件记忆备份、切回 `memory-v0-file-engine` tag，旧引擎继续读写且数据零丢失；**RTO ≤ 15 分钟**（实测演练 749ms，见 `raw/rollback-drill.json`）。

## 0. 前置（切流前完成，只做一次）

1. **Tag**：`memory-v0-file-engine` 指向旧文件引擎最后基线 `2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`（annotated tag `e942ba515f28788fbd9cb95dc14e156b623040f5`，已 push）。若远端已存在同名 tag 且指向不同 commit：**停止并回报**，不改已有 tag / 不改 main 历史。
2. **备份（数据目录外）**：
   ```bash
   node --experimental-strip-types workbench/scripts/memory-backup.ts create \
     --data-dir ~/.workbench --out <数据目录外的安全目录> --label production
   node --experimental-strip-types workbench/scripts/memory-backup.ts verify \
     --archive <数据目录外的安全目录>/memory-backup-<stamp>.tar.zst
   ```
   备份内容：每个 bot/layer 的 `MEMORY.md`、`memory/**`（topics/logs/threads/archive）、`memory-journal/*.ndjson`、`memory-upkeep.json`、`memory-capture-pending.json`、`profile-learned.json`、`messages.db`（+WAL/SHM 若存在）、`people/*/about.json`、`config.json#profile`（仅 profile 抽取为 `config-profile.json`；其它配置键/密钥不进备份）。备份目录与 `.tar.zst`/`.sha256` 必须 0700/0600，且位于数据目录外。
3. **Hindsight 每 bank export**（v4 §4.3）：切流前对将使用的 `mem-*`/`user-*` bank 各执行 `transfer/export` 一份，存数据目录外。

## 1. 回滚触发与回退点

- 2a 冻结窗口内失败：停写 → 恢复备份 → 旧代码 tag；Hindsight 若已写入需先 `transfer/export`。
- 2a 之后回滚：先 `transfer/export` 导出 Hindsight 新写入，再停新版/Hindsight、恢复备份、切旧 tag；窗口期新记忆按 v4 §4.3 人工/脚本回填并如实记为损失。
- 2b/2c 回滚：按 v4 §4.3 对应回退点；数据在 Hindsight 时仅代码 revert，不回滚数据。
- 首次上线前 48 小时为可回滚观察期。

## 2. 回滚步骤（RTO 计时从第 1 步开始）

1. **停新写者/Hindsight**：停止使用 Hindsight 的新版进程（Workbench server/helper）及本地 Hindsight runtime（`hindsight-api` 及其 pg0 实例）；确认 `GET http://127.0.0.1:<port>/health` 连接失败（本演练实测 `fetch failed`，2s 超时内）。
2. **撤掉 Hindsight 数据（可选但演练已做）**：确认进程已停后，移除/隔离 Hindsight 数据目录（默认 plan-s `~/.workbench/hindsight/`；演练中为隔离 pg0 实例目录），避免旧/新引擎误读；保留切流前 `transfer/export` 归档在数据目录外。
3. **恢复备份**：
   ```bash
   node --experimental-strip-types workbench/scripts/memory-backup.ts restore \
     --archive <数据目录外>/memory-backup-<stamp>.tar.zst \
     --target-data-dir ~/.workbench
   ```
   脚本先校验 `.sha256`，再解包并逐文件校验 manifest 的 SHA-256/大小；`config-profile.json` 仅把 `profile` 合并回 `config.json`（其它键保留目标现值）；恢复 `messages.db` 时清理目标 stale `messages.db-wal/-shm`（若备份未含）。实测 15 文件全部 hash 吻合、profile 一致。
4. **切回旧代码 tag**：在 plan-s 仓库检出/部署 `memory-v0-file-engine`（commit `2b6ce9846f96fa561b7018c6bc9e84f28e0f78e6`）并启动旧版；确认仓库 `HEAD` 或部署产物对应上述 commit。
5. **旧引擎验收**：旧代码可读 `MEMORY.md`（`loadMemory`/`memoryOverview`）、topics/logs/threads/archive、`config.profile.aboutMe`、`profile-learned.json`（learned/removed）、`messages.db`；与切换前摘要一致（演练用旧 tag 模块 probe 对比 `probeDigest`、aboutMe sha、learned/removed 计数、消息行数，全部一致）。旧引擎随后恢复为唯一写者。
6. **记录**：把开始时间、各步耗时、恢复文件 hash 校验结果、旧 tag commit 与验收结果写入回滚记录；目标总耗时 ≤ 15 分钟（900,000ms）。

## 3. 受控失效条件（本 runbook 的边界）

- 仅保证**切流前备份**覆盖的数据不丢；切流后仅存在于 Hindsight 的新写入必须先 `transfer/export`，否则回滚会丢失该窗口增量（v4 §4.3 记为损失），这是流程失效条件而非脚本可补救项。
- 备份不含 `config.json` 中 `profile` 以外的配置/密钥；这些值在回滚后保持目标 `config.json` 现值（若数据目录被整体清空，需另行恢复配置/密钥）。
- 恢复假设目标旧文件记忆可被备份覆盖（演练从备份恢复到全新目录并覆盖场景均验证）；若旧数据目录仍有冻结写者未停，先停写者再恢复，否则出现并发写冲突。
- 演练使用合成 fixture（`（合成测试 #231）` 标记）+ 隔离临时数据目录，未触碰 live `~/.workbench`；真实大 `messages.db`/真实数据耗时未测，RTO 实测 749ms 仅代表该 fixture 规模与单机环境。
- 未启动完整 Electron 旧版 UI 做人工点验；旧引擎读取通过旧 tag 模块 + SQLite 读取验证。生产切换前建议按同一 runbook 在真实备份副本上再演练一次并记录耗时。

## 4. 演练原始证据

- 脚本：`workbench/scripts/memory-rollback-drill.ts`、`workbench/scripts/memory-legacy-probe.ts`、`workbench/scripts/memory-backup.ts`
- 结果：`ai-docs/evidence/231/raw/rollback-drill.json`（RTO 749ms / 预算 900,000ms；Hindsight health failed；恢复 15/15 文件；旧代码 tag 读取摘要一致；源 fixture 未变）
- 复跑命令见 `ai-docs/evidence/231/README.md` §8。
