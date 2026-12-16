# #253 修复 · helper 不可用时记忆页健康徽标停留“检测中…”且仅显示 fetch failed

- 日期：2026-12-17（Asia/Shanghai）
- 基线：`origin/main@35fd0953`（H9 阻断项 #251 已合并）
- 分支：`ticket/253-memory-unavailable-state`（只开 PR；**未合并、未改 main、未发布**）
- 范围：只做 #253 必要的接口/UI/测试与证据；不改 #237 验收线、不改既有健康路径功能、不扩平台。

## 根因

1. 服务端 `GET /api/bots/:id/memory` 在 `Promise.all([admin.health(), admin.counts(), admin.corePage()])` 中，`admin.health()` 会把连接失败转成 `{ok:false, error:"fetch failed"}`，但 `admin.corePage()` 仍会抛出 `fetch failed`，被路由统一 catch 成 HTTP 500 `{"error":"fetch failed"}`；页面拿不到 `overview`。
2. 前端 `MemorySection` 只在 `overview` 存在时计算健康状态；`overview` 为空且请求已失败时，徽标条件落到 `loading`，一直显示“检测中…”，`role=alert` 只展示原始英文 `fetch failed`，且没有可点击的重新检测入口。

## 修复

- `workbench/server/memory/admin.ts`：新增 `memoryHealthError()`，把传输类错误规整为明确的 `Hindsight memory is unavailable: ...`；`health()` 使用该文案。
- `workbench/server/routes/bot-memory.ts`：概览先查 `health`；不可用（或未就绪）时直接返回 HTTP 200 + `health.ok=false` + 空 counts/`corePage=null`，不再因取 Core Page 失败而 500；可用后 normal path 原样返回真实 counts/corePage。
- `workbench/src/components/bot-settings/MemorySection.tsx`：
  - 增加独立的加载失败态；请求失败或 `overview.health.ok=false` 时徽标为 `data-memory-health="down"`，显示 `Hindsight unavailable`（中文包为“Hindsight 记忆服务不可用”），不再停留“检测中…”。
  - 记忆卡片显示明确的不可用 `role=alert`（含操作提示），Core memory / Facts / Documents 区域同步显示不可用状态，不显示原始 `fetch failed`。
  - 增加 `data-memory-action="refresh-memory"` 的“刷新状态”按钮：helper 恢复后点击即可重新拉取 overview，健康且返回 `Hindsight ready`，并恢复 Core Page / Facts / Documents。
  - 不可用时不再发 `/memory/items`、`/memory/documents` 请求；健康路径仍先取 overview，再并行取 items/documents。
- `workbench/src/locales/en.json` / `zh.json`：补充 `memory.admin.unavailable`、`memory.admin.unavailableHint`、`memory.admin.refreshStatus` 以及中文 `healthOk`/`healthDown` 文案。
- 测试夹具：`workbench/scripts/control-omb-core.ts` 仅允许回环 `OMB_HINDSIGHT_URL`（及可选 token / helper-disable）进入隔离验证服务器；`workbench/scripts/control-omb.test.ts` 增加对应白名单断言。

## 验收对照

| #253 验收点 | 实现 / 证据 | 结果 |
|---|---|---|
| helper 不可用/未就绪时明确显示不可用状态，非无限 loading | 单测：`MemorySection.dom.test.ts` 2 条不可用态用例；服务端：`bot-memory.test.ts` 不可用概览用例；无头 e2e：`raw/helper-unavailable.png`、`raw/memory-health-ui.json`（`healthAttr=down`、`healthText=Hindsight unavailable`、`showsChecking=false`） | PASS |
| 非仅原始英文 `fetch failed` | UI 显示 `Hindsight memory service is unavailable` 明确文案；DOM 与 e2e 均断言页面不含 `fetch failed` / `Checking…` | PASS |
| helper 恢复后可刷新回到 ready | e2e 在代理恢复后点击“刷新状态”，`data-memory-health=ok`、`Hindsight ready`、Core Page / Facts 恢复；`raw/helper-recovered.png`、`raw/memory-health-ui.json`（`overview.health.ok=true`） | PASS |
| healthy 路径与现有功能不退化 | `MemorySection.dom.test.ts` 原 5 条用例（检索/编辑/失效/恢复/删除文档、About me、导出导入、mine 层路由）全过；`server/memory/*`、`server/routes/bot-memory.test.ts`、`server/hindsight/helper.test.ts` 全过 | PASS |
| 组件/单测 + 无头真实 e2e | 聚焦测试 4 files / 32 tests；服务端相关 19 files / 87 passed（1 skip 为 e2e 未带浏览器环境）；无头 e2e 1 passed（真实构建 server + 真实构建 UI + 无头 Chromium） | PASS |
| 证据脱敏入 `ai-docs/evidence/` | 本目录与 `raw/`：截图先遮罩合成内容，报告将 bot id 替换为 `synthetic-bot`、截图字段只保留文件名；无 token/密钥/用户路径 | PASS |
| CI 盯绿 | 本地复跑：typecheck 通过、i18n check 通过、oxlint 0 warnings/0 errors、`ai-docs check` 10 checks 0 failing、CI 静态守卫 29 files / 107 tests 通过；PR CI 结果见 PR 检查 | 待 PR CI 复核 |

## 自动化测试与本地命令

- 环境：macOS arm64，Node v24.22.3，pnpm 10.33.0；无头 Chromium（headless=true，无桌面可见窗口操作）；生产 UI 由 `pnpm exec vite build` 生成。
- 聚焦/相关测试原始输出：[raw/unit-tests.txt](raw/unit-tests.txt)
  - `pnpm exec vitest run server/memory/admin.test.ts server/routes/bot-memory.test.ts src/components/bot-settings/MemorySection.dom.test.ts scripts/control-omb.test.ts` → 4 files / 32 tests passed
  - `pnpm exec vitest run server/memory server/routes/bot-memory.test.ts server/routes/memory-helper.test.ts server/hindsight/helper.test.ts` → 19 files / 87 passed, 1 skipped（未带浏览器环境的 e2e 文件）
- 静态检查原始输出：[raw/checks.txt](raw/checks.txt)
  - `pnpm exec tsc -b` + `tsc -p tsconfig.server.json --noEmit` 通过
  - `pnpm i18n:check` → 19 languages / 13299 English strings valid
  - `pnpm lint` → 0 warnings / 0 errors
  - `node ../ai-docs/cli.ts check` → 10 checks, 0 failing
  - CI 静态守卫（ratchets / comment-history / lazy-server-modules / host-e2e / locales 等）→ 29 files / 107 tests passed（3 todo）
- 无头真实 e2e 原始输出：[raw/e2e-run.txt](raw/e2e-run.txt)（1 passed）；结构化读数 [raw/memory-health-ui.json](raw/memory-health-ui.json)；脱敏截图 [raw/helper-unavailable.png](raw/helper-unavailable.png)、[raw/helper-recovered.png](raw/helper-recovered.png)
  - 命令（在 `workbench/` 下，需本机 Chromium 与 playwright-core）：
    `OMB_UI_CHROMIUM=<chrome> OMB_UI_PLAYWRIGHT_CORE=<playwright-core dir> OMB_UI_DIST=$PWD/dist OMB_UI_SHOTS=<evidence raw dir> OMB_UI_REPORT=<report json> pnpm exec vitest run server/memory-health.ui.e2e.test.ts`
  - 场景：隔离验证服务器（真实 `server/index.ts` + 构建后的 `dist` UI）+ 无头 Chromium；Hindsight 端点初始不可达（无监听连接拒绝）→ 记忆页显示 `Hindsight unavailable`/明确不可用 banner，不显示“检测中…”/`fetch failed` → 启动仅回环的可控代理连接 Hindsight 兼容夹具（`FakeHindsight`）→ 点击“刷新状态” → 徽标回到 `Hindsight ready`，Core Page 与 Facts 重新出现。

## 失效条件 / 未验项

- 无头 e2e 使用回环 Hindsight 兼容夹具（`server/testing/fake-hindsight.ts`）经可控代理模拟“不可达→恢复”，不是打包后的真实 Hindsight helper/二进制进程 kill-restart；真实构建 server/UI/Chromium 与完整 HTTP/UI 路径已实测。若需打包后真实 helper 进程级验收，留待 H9 合入后全量打包复跑。
- 恢复由用户点击“刷新状态”按钮（或重新进入/重载页面）触发，没有做后台自动轮询；如果希望 helper 自启后无需点击自动变绿，需要另开票明确轮询频率与停止条件。
- e2e 文件遵循既有 `server/*.ui.e2e.test.ts` 约定：未提供 `OMB_UI_CHROMIUM` / `OMB_UI_PLAYWRIGHT_CORE` / `OMB_UI_DIST` 时跳过；本次本地已带浏览器环境实跑通过并落证。
- 未改 main、未合并、未发布；未触碰真实用户数据/真实 Hindsight 数据库，只用临时 fixture 数据目录。

## 清理行

- 工作树：`t-253`（分支 `ticket/253-memory-unavailable-state`），未删除、待 PR 合并后按清理流程处理；`workbench/node_modules` 为指向同仓库已安装依赖的临时链接（gitignored，未入库）。
- 残留：无数据库/用户数据残留；e2e 临时目录由测试/夹具清理；仅保留本票 `ai-docs/evidence/253/` 证据与代码修改。
