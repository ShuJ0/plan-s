# #235 H7 2c UI 重写 + 旧模块/路由/测试删净（核心）

- 日期：2026-12-16（Asia/Shanghai）
- 分支：`ticket/235-h7-ui-rewrite-legacy-delete`（基于 `main@a1e222c6`，H6 #234 已合并关票）
- PR：https://github.com/ShuJ0/plan-s/pull/247
- 范围：前端 Hindsight 记忆 UI 重写；旧路由/设置/环境/消费者收尾；只读备份迁移脚本；旧测试替换与新测试。只开 PR，不合并不改 main，不改发布包，不对外发布。
- 基线：`a1e222c6`（H6 合并后）；规格 LOC 基线引用 `498,336`（spec §7.1 口径）。
- 数据：全部为合成 fixture / 合成文本；未读写 live `~/.workbench` 或真实用户记忆；未对外发布。

## 0. 验收逐条

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | grep 无旧记忆读取/写出路径（除只读备份 `legacy-memory-backup/`） | 通过（运行时入口 0 命中；删除模块 import 0 命中） | [raw/grep-legacy.txt](raw/grep-legacy.txt)、`server/memory/cleanup.test.ts` |
| 2 | 旧模块/路由/旧工具/旧设置/旧环境变量不存在；消费者编译通过 | 通过（旧模块/UI 文件 absent；旧路由返回 404；`memoryModel`/`memoryUpkeep` 仅保留 400 拒绝文案；生产无 `memory_update`/`memory_log`/`memory_fts`/`recallMessages`；typecheck 0 错误） | [raw/grep-legacy.txt](raw/grep-legacy.txt)、[raw/typecheck-server.txt](raw/typecheck-server.txt)、[raw/typecheck-build.txt](raw/typecheck-build.txt)、`server/routes/table.inventory.test.ts`、`server/memory/cleanup.test.ts` |
| 3 | UI 全流程（核心页/编辑/作废/恢复/删除/搜索/导出导入/About me/状态健康）通过 | 通过（DOM 全流程 5 tests；路由全流程 5 tests + admin 5 tests，均全绿；见 §5 真实 vs mock 说明） | [raw/ui-admin-tests.txt](raw/ui-admin-tests.txt)、`src/components/bot-settings/MemorySection.dom.test.ts`、`server/routes/bot-memory.test.ts`、`server/memory/admin.test.ts` |
| 4 | 旧测试删除与新测试替换完成；CI 全绿、lint/typecheck 通过 | 本地 lint/typecheck/i18n/ai-docs 全绿；定向测试 10 files/146 tests + 聚焦 23 files/209 tests + memory 16 files/74 tests 全绿；CI 终态见 PR checks（提交后由 CI 补齐） | [raw/lint.txt](raw/lint.txt)、[raw/typecheck-server.txt](raw/typecheck-server.txt)、[raw/typecheck-build.txt](raw/typecheck-build.txt)、[raw/ui-admin-tests.txt](raw/ui-admin-tests.txt)、[raw/focused-tests.txt](raw/focused-tests.txt)、[raw/memory-tests.txt](raw/memory-tests.txt)、[raw/ai-docs-check.txt](raw/ai-docs-check.txt)、[raw/i18n-check.txt](raw/i18n-check.txt) |
| 5 | 旧记忆文件只读备份、运行时不再读取；迁移脚本退出运行时 | 通过（`moveLegacyMemoryToBackup` CLI 移到 `legacy-memory-backup/`，文件 0444/目录 0555；运行时入口不读旧文件；无运行时 import migration） | `server/memory/migration/legacy-backup.ts`、`server/memory/migration/legacy-backup.test.ts`、`server/memory/cleanup.test.ts`、[raw/grep-legacy.txt](raw/grep-legacy.txt) |
| 6 | 2b 已验证通过前未对外发布 | 通过（H6 已合并/签绿；本票未改发布包、未对外发布） | PR #246 已合并记录；本票 diff 无 release 文件 |

### 未验项 / 限制（如实）

1. **真实 Hindsight 1.3.2 e2e 本票未重跑**：本会话环境没有 `hindsight-api`/H4 venv（已清理）；H7 未改 recall/reflect/chat-retain 热路径，沿用 H6 已入库真实 Hindsight+DeepSeek 硬场景 1–6 证据（`ai-docs/evidence/234/`，107 断言+2 环境检查，auto-recall p95 60.15ms）。新增 admin/route/UI 测试使用 loopback FakeHindsight / mocked fetch，已明确标 mock，不作为真实 Hindsight 通过证据。
2. **UI 全流程为 happy-dom DOM 测试 + 路由测试**，不是真实浏览器对真实 Hindsight 的端到端；真实 Hindsight 可用后应补真实 UI e2e。
3. **全量本地 vitest 未在 30 分钟单轮内跑完**：曾启动全量 `vitest run`，运行约 19 分钟无 FAIL 但被轮次边界中断（无终态汇总），故以 GitHub CI 全量 shard 终态为准；本地已跑完受影响定向套件全绿。
4. **`config.json#profile.aboutMe` 仍保留为迁移兼容字段**：运行时展示/注入/提示词均改读 Hindsight `user-owner` user bank；`/api/config` 响应的 profile.aboutMe 来自 user bank cache，UI/设置读写走 `/api/profile/about-me`；旧 config API 写入仍通过保存回调镜像到 user bank（未删 config schema 字段，供 H3 迁移与旧备份读取）。下一步可移除该字段与镜像回调。
5. **H8 helper 冒烟占位**：本地 helper 最小成品与 clean-mac 打包冒烟属 #236（https://github.com/ShuJ0/plan-s/issues/236），本票仅验证 helper 不可用/未配置时降级路径与链接，未声称 H8 通过。
6. **macOS CI runner 容量**：H6 曾遇 hosted macOS runner 取消；本票 CI 以 PR checks 终态为准，若取消按重跑处理并记录。
7. **旧测试删除**：H5 已完成 ~45 个旧服务端记忆/召回测试删除；H7 删除剩余 6 个旧前端记忆测试文件（`MemoryPage.dom/team`、`memory-notes`、`MemoryModelSetting.dom`、`MemorySection.test`（旧）、`src/lib/memory.test`）并替换为新测试；详细清单见 `git diff --stat` 与 §3。

## 1. 本票改动

### 服务端
- 新增 `server/memory/admin.ts`：Hindsight admin 操作（概览/计数/Core Page 读取与刷新；事实列表/搜索/作废/恢复/编辑/删除；文档列表/创建/编辑/删除；导出/导入；health）。
- `server/memory/http-client.ts`：新增 `exportTransfer`（`transfer/export` 操作轮询+下载）与 `health()`。
- `server/memory/runtime.ts`：注入 `admin`，新增 user document cache（About me 读写缓存，供同步提示/设置读取），不触碰旧文件。
- `server/routes/bot-memory.ts`：重写为纯 Hindsight 路由（overview/status/items/documents/core refresh/export/import/about-me/learned；支持 `/memory/mine` 权限层）；旧 `/memory/file`、`/memory/thread`、`/memory/journal`、`/memory/upkeep`、`/memory/tidy`、`/memory/open`、`/memory/reviewed`、`PUT /memory` 全部移除。
- 清理旧设置/消费者：移除 `memoryUpkeep`/`memoryModel`（`shared/wire.ts`、`store.tsx`、`bot-patch.ts`、`bot-patch-service.ts`、`app-settings/registry-bots.ts`、`side-jobs.ts`、`shared/memory-model.ts`；旧字段 PATCH 明确 400 拒绝）；`routes/me.ts`/`cloud-team-host.ts`/`people-about.ts` About me 改由 user bank（保留 name/email/avatar）；`setup-suggestions` 与 `configStatus` About me 改读 user bank cache；`digest` 移除旧 memory 字段；`workspace.ts` 不 mkdir/write 旧 memory；`moved-paths-repair` / `conversation-folder-cleanup` / `delete-leftovers` 不再读写旧记忆文件；`lending-memory` 退役旧记忆快照（仅保留工作文件夹安全锁）；`workspace-backup-team-private` 不再 rebuild `memory_fts`。
- 新增 `server/memory/migration/legacy-backup.ts`（一次性 CLI，不参与运行时）：把旧 `MEMORY.md`、`memory/**`、`memory-journal`、`memory-upkeep.json`、`memory-capture-pending.json`、`profile-learned.json`、`people/*/about.json` 移入 `legacy-memory-backup/` 并设只读。

### 前端
- 重写 `src/lib/memory.ts`：Hindsight admin API 客户端（overview/status/items/documents/core refresh/export/import/about-me/learned）。
- 重写 `src/components/bot-settings/MemorySection.tsx`：状态/健康、Core memory 页（刷新）、事实（搜索/编辑/作废/恢复/删除）、文档（搜索/打开/编辑/新建/删除）、About me/learned、导出/导入、记忆开关；移除文件编辑/topic/journal/tidy/memoryModel。
- `pages.tsx` MemoryPage 改用新 MemorySection；`Keeps.tsx` 用新 overview 计数；`HeavyBotRow` 移除旧 tidy；`SoulChanges` 自包含（不再依赖旧记忆 journal 组件）；`AboutMeSettings.tsx` 读写 user bank（team 走 `/api/me`，personal 走 `/api/profile/about-me`）。
- 删除：`MemoryText.tsx`、`use-memory-doc.ts`、`memory-notes.ts`、`MemoryModelSetting.tsx`、`use-memory-upkeep-status.ts` 及其旧测试；更新 `grok-move` 把 handover 写入 Hindsight 文档（不再写 `MEMORY.md`）。
- 新增 locale 文案（`en.json`，其余语言按既有 fallback）。

### 测试
- 新增：`server/memory/admin.test.ts`、`server/routes/bot-memory.test.ts`、`server/memory/cleanup.test.ts`、`server/memory/migration/legacy-backup.test.ts`、`src/components/bot-settings/MemorySection.dom.test.ts`。
- 更新受影响旧测试（旧 410/200 冻结断言改为 404/Hindsight overview；grok handover 改为文档；模板种子改断言不写旧文件；digest 字段移除；AboutMe 改 user bank；route inventory 更新等）。
- 现有守卫：`server/memory/policy-performance.test.ts`（import guard/旧 FTS/旧 About-me 注入）、`server/persona-guard.test.ts`、`server/memory/http-client.test.ts`（HTTP-only 契约）；H6 6 条真实硬场景 e2e 沿用 `ai-docs/evidence/234/`。

## 2. 净代码账（`git diff --numstat a1e222c6`，原始 [raw/numstat.txt](raw/numstat.txt)）

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（server/src/shared 非测试，不含 locale/evidence） | 40 | +1,575 | -1,717 | **-142** |
| 测试（`*.test.*` + `server/testing`） | 37 | +906 | -1,055 | **-149** |
| locale（`src/locales/en.json`） | 1 | +47 | -1 | +46 |
| evidence（`ai-docs/evidence/235/`） | 16 | +1,573 | -0 | +1,573 |

- 生产删除 > 新增（净 -142），测试删除 > 新增（净 -149）；无双层逻辑复活：旧路由/旧设置/旧工具/旧消费方已删或改指 Hindsight，旧文件只有只读备份迁移脚本，无运行时 import migration。
- 完整删除模块清单（H5 已删 + H7 确认不存在）见 [raw/grep-legacy.txt](raw/grep-legacy.txt)。

## 3. 自有源码 LOC 相对 498,336 的实数（未达 ≥50% 净减）

口径：`workbench/server` + `workbench/src` 生产 `.ts/.tsx/.js/.jsx/.mjs/.cjs`，排除 `.test.*`/`testing`/`.d.ts`/`locales`/`generated`/`third_party`/`node_modules`/`dist`（实测脚本按换行数 `wc -l` 口径）。

| 口径 | 文件数 | LOC |
|---|---:|---:|
| 基线 `main@a1e222c6` 实测 | 3,155 | **498,920** |
| 本票 H7 实测 | 3,152 | **498,803** |
| 变化 | -3 | **-117 行（-0.023%）** |
| 规格基线引用值（spec §7.1） | 3,153 | 498,336 |
| H6 报告记录值（同口径） | 3,155 | 498,937（本脚本在同 commit 复算 498,920，差异 17 行为换行/计数口径；以本脚本为可复现实测） |
| 目标（≤50%） | — | ≤249,168 |
| 缺口 | — | **仍高于目标 ≥249,635 行（按实测 498,803）／≥249,649（按 H6 记录 498,937-117=498,820 推算）** |

**结论：未达到自有源码净减 ≥50%。** 真实净减仅 117 行（H7 删除了大量旧 UI/设置/旧模块消费者，但新增了 Hindsight admin API/新 UI/测试，抵消了删除量）。下一步（H9/后续）：① 删除 legacy 迁移脚本出主仓库或移到 `ai-docs` 工具目录（约 3k 行，且本票已退出运行时）；② 继续拆/删旧 `Memory`/历史记忆遗留提示词与模板兼容字段；③ 专门清理票做生产代码删减（不以估算/文档冒充）。本条如实记为未达标。

## 4. 性能与耗时（本票前后同命令，本机 macOS arm64/Node v24.22.3；mock/单测口径）

| 项目 | 基线 `a1e222c6` | H7 | 变化 |
|---|---:|---:|---:|
| `vitest run server/memory` | 3.26s（13 files / 64 tests，内测 2.99s） | 3.84s（16 files / 74 tests，内测 3.63s） | +0.58s（新增 3 test 文件） |
| 聚焦 batch（memory+message-db+message-search+system-prompt+shared-user-profile e2e+bot-api e2e+table inventory） | 32.91s（20 files / 199 tests） | 33.10s（23 files / 209 tests） | +0.19s |
| H7 UI/admin/cleanup 专项 batch | — | 6.09s（10 files / 146 tests） | — |
| `pnpm build`（tsc -b + tsc server + vite build） | 19.03s（vite 11.08s） | 19.21s（vite 11.65s） | +0.18s |
| `tsc -p tsconfig.server.json --noEmit` | 3.29s | 3.35s | +0.06s |
| `tsc -b` | （含于 build） | 3.23s | — |

- 原始输出：[raw/memory-tests.txt](raw/memory-tests.txt)、[raw/baseline-memory-test.txt](raw/baseline-memory-test.txt)、[raw/focused-tests.txt](raw/focused-tests.txt)、[raw/baseline-focused-test.txt](raw/baseline-focused-test.txt)、[raw/ui-admin-tests.txt](raw/ui-admin-tests.txt)、[raw/build.txt](raw/build.txt)、[raw/baseline-build.txt](raw/baseline-build.txt)、[raw/typecheck-server.txt](raw/typecheck-server.txt)、[raw/baseline-typecheck.txt](raw/baseline-typecheck.txt)、[raw/typecheck-build.txt](raw/typecheck-build.txt)。
- **核心路径实测**：H7 未改 recall/reflect/auto-recall/chat-retain 热路径；H6 已入库真实 Hindsight 1.3.2 + DeepSeek 证据：auto-recall 200/200 non-empty，p50 58.97ms / p95 60.15ms / p99 61.77ms，错误/超时 0；`server/memory/policy-performance.test.ts` microbench 0.79–0.80µs/iter（10,000 iter），无网络。**本票未取得新的真实 Hindsight 核心路径读数**（本机无 Hindsight binary/venv，见 §0 未验项 1）；新增 admin/route 流程只用 loopback FakeHindsight 验证协议，不冒充真实延迟证据。

## 5. 真实 vs mock

- **真实**：本地 HTTP loopback 路由/服务端流程（`server/routes/bot-memory.test.ts` + `server/memory/admin.test.ts` 直连本地 fake Hindsight HTTP 服务，验证真实 HTTP 请求/响应/操作轮询/导出下载/重定向路径）；真实文件系统只读备份迁移测试；真实 typecheck/lint/build/i18n/ai-docs。
- **Mock / 测试替身**：FakeHindsight（本仓 `server/testing/fake-hindsight.ts`，新增 health/operations/transfer 路由）用于 admin/route 单测；DOM UI 测试用 mocked `fetch` 状态机覆盖全流程；未作为真实 Hindsight 通过证据。
- **H6 真实证据沿用**：`ai-docs/evidence/234/README.md`（Hindsight 1.3.2 + 真实 DeepSeek 硬场景 1–6 / 隔离矩阵 / forget/export-import / expiry 三条件 / About me / 降级 / 200 次 auto-recall 性能）。

## 6. 复跑命令

```bash
cd workbench
node_modules/.bin/tsc -p tsconfig.server.json --noEmit
node_modules/.bin/tsc -b --pretty false
node_modules/.bin/oxlint --deny-warnings .
node scripts/generate-locale.mjs --check
node_modules/.bin/vitest run server/memory server/message-db.test.ts server/message-search-unicode.test.ts \
  server/message-search-worker.test.ts server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts \
  server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=verbose
node_modules/.bin/vitest run server/memory/admin.test.ts server/routes/bot-memory.test.ts \
  server/memory/cleanup.test.ts server/memory/migration/legacy-backup.test.ts \
  src/components/bot-settings/MemorySection.dom.test.ts src/components/AboutMeSettings.test.ts \
  src/components/BotSettingsDialog.simple.test.ts src/components/bot-panel/HeavyBotRow.dom.test.ts \
  src/components/bot-panel/SoulChanges.dom.test.ts src/components/bot-panel/Keeps.dom.test.ts --reporter=verbose
cd .. && node ai-docs/cli.ts check
# H7 旧文件只读备份 CLI（一次性，不在运行时执行；先备份再按需执行）
cd workbench && node --experimental-strip-types server/memory/migration/legacy-backup.ts <dataDir>
```
