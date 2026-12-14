# #174 设置 S1：搜索、语言/通知、去调试项

- 日期：2026-12-15（Asia/Shanghai）
- 仓库：ShuJ0/plan-s
- 基线：`main@f96f6cfa`（含 #173 词表）
- 分支：`ticket/174-settings-s1`
- 范围：设置 B1（搜索、语言/通知、去调试项）；**不做** B2（≤12 项精简）与中文包长尾；只开 PR，不合并、不改 main。

## 逐条验收（票面）

| 验收项 | 实测证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 设置搜索框可用（能搜到页面与锚点）或完全不存在，不留假输入框 | 搜索框是真实 `<input data-settings-search>`（`SettingsNav.tsx`），没有删掉入口：`SettingsModal.search.test.ts` 实测打开即聚焦、`/` 与 `⌘F` 回焦、输入 `notifications`/`parallel threads`/`zzqx`/`vault` 的结果与清空。`SettingsWindow.peek.dom.test.ts` 新增实测：搜 `language` 显示 This app/browser › Language，点击落到 `data-settings-block="language"`；搜 `notifications` 落到 `data-settings-block="notifications"`；搜 `diagnostics`、`tool calls` 命中 Advanced 并以 Advanced 标记揭示锚点。`settings-index.test.ts` 新增断言：每个页面与 `SETTINGS_INDEX` 每行都能按标签搜到，并带自己的 anchor；另验证 `page:overview`、`page:app` 页面级命中。 | `./node_modules/.bin/vitest run src/components/SettingsModal.search.test.ts src/components/settings/SettingsWindow.peek.dom.test.ts src/components/settings/settings-index.test.ts` |
| 语言只在一处；通知只在一处 | 语言与通知都固定到 **This app**（浏览器为 This browser），Simple/Advanced 都在同一处；General 不再有语言或通知。`AppPages.tsx`：`LanguageRow` 与 `NotificationRows` 只在 `AppPage` 渲染（高级只增加通知细项，不搬家），`GeneralPage` 已移除两者；旧链接 `notifications` 始终指向 `app#notification-status`；搜索索引与 `shared/settings-places.ts` 同步（`Settings → General → Language/Notifications` 旧路径改为 `Settings → This app → ...`）。`settings-b1.test.ts` 实测：遍历两种模式所有可见页面，`[data-settings-block="language"]` 计数 1、`select[aria-label="App language"]` 计数 1、`[data-settings-block="notifications"]` 计数 1，`general` 两动作皆为 0。`SettingsWindow.test.ts` 同步断言。 | `./node_modules/.bin/vitest run src/components/settings/settings-b1.test.ts src/components/settings/SettingsWindow.test.ts src/components/settings/settings-index.test.ts src/components/settings/settings-places.test.ts` |
| 普通模式 0 个调试项 | 审计列出的 6 类调试项在 Simple 全部不可见（Advanced 仍保留）：`Open logs folder` / `Export diagnostics…` 由 `AdvancedSection anchor="diagnostics"` 包住；`New environment` 仅在 Advanced 的本地环境组；`Connect to another computer` 在 `ServerList` 与 `PlacesFromHere` 由 `advanced`/`ctx.advanced` 门控；`Show tool calls in chat` 收进 `AdvancedSection anchor="tool-calls"`；`Import / New theme`（`CustomThemesSettings`）仅在 Advanced，Simple 只保留 `Reset look`。`settings-b1.test.ts` 实测：SSR 扫描 Simple 全部可见页（真实桌面桥含 `exportDiagnostics`/`openLogsFolder`/`workspaces.add`），6 类文案/控件命中 0；另测无 environments 桥时 `Connect to another computer` 在 Simple 隐藏、Advanced 保留，以及 Advanced 仍保留 6 类工具。`ConnectedWorkspacesSettings.test.ts`、`ServerList.test.ts` 补充 Simple/Advanced 门控断言。 | `./node_modules/.bin/vitest run src/components/settings/settings-b1.test.ts src/components/ConnectedWorkspacesSettings.test.ts src/components/ServerList.test.ts` |
| 个人版页面数与 #167 后一致（12） | `SETTINGS_PAGES` / `SETTINGS_PAGE_IDS` 未增删页面；`settings-index.test.ts` "has twelve pages, with no Plan & billing page" 断言 12 页且无 `plan`；`settings-pages-preload.test.ts` 验证启动页表与设置页一致；`settings-places.test.ts` 验证索引与生成文件一致。 | `./node_modules/.bin/vitest run src/components/settings/settings-index.test.ts src/components/settings/settings-pages-preload.test.ts src/components/settings/settings-places.test.ts` |
| 设置页无死链、无空 section | 修复两个实际问题：① `UsageSection.tsx` 的 Settings Runs 组在 traces 未加载（`list === null`）时曾渲染空 `SettingsRows`，现在仅在 list 到达后渲染 Runs 组；② 搜索索引里原 `teammate-skills` 锚点无实现（旧代码是返回 null 的占位），本次补回真实 `TeammateSkillsSettings` 行（写 `teammateSkills: apply/ask/off`，`data-settings-block="teammate-skills"`），使索引/服务器 `placePath("teammate-skills")` 有真实落点；`diagnostics`、`tool-calls` 也有真实锚点。`settings-b1.test.ts` 实测：Simple + Advanced 全部可见页正文非空，且每个 `section[data-settings-block]` 都有文本或可操作控件（无空 section）；Advanced 下除异步 Grok 连接器外，每个静态 `SETTINGS_INDEX` 行的 anchor 都在对应页面渲染。既有 `settings-index.test.ts` 验证全部 LEGACY 链接落在真实页面；`server/app-settings/places.test.ts` 扫描文案里的 `Settings → ...` 路径都是真实路径。 | `./node_modules/.bin/vitest run src/components/settings/settings-b1.test.ts src/components/settings/settings-index.test.ts server/app-settings/places.test.ts` |

## 验证结果

- 定向测试（含 settings/locales/usage/ServerList/ConnectedWorkspaces/places）：`47 files passed / 346 passed, 3 todo`，完整输出见 `targeted-tests.txt`。
- 服务器设置合同：`server/app-settings` 5 files / **104 passed**，见 `server-tests.txt`（含 `bots.teammateSkills` 的 place path 与 host 测试）。
- CI preflight 源守卫本地复跑（`src/locales/` + `scripts/testing/*ratchet*` + `comment-history` 等 29 文件）：**107 passed, 3 todo**；已确认 `comment-history` 不放 issue 号在源码注释里。
- 静态检查（`checks.txt`）：`tsc -b && tsc -p tsconfig.server.json` 0；`oxlint --deny-warnings .` 0 warnings / 0 errors；`generate-locale.mjs --check` 19 languages valid（13154 English strings）；`check-layer-imports.mjs` OK；`check-skin-contrast.mjs` OK；`node ai-docs/cli.ts check` 10 checks / 0 failing。
- 未操作可见桌面/GUI；未提交任何密钥。

## 边界与未做

- **B2（普通设置 ≤12 项精简）**：未做（票面 Out of scope）。
- **中文包长尾补 key**：未做；仅改本次受影响英文源文案（`settings.simple.group.typing`、`settings.app.intro`、`settings.app.introBrowserAdvanced`）并同步 zh；其余语言保留原译文，按 #173 做法刷新 `source-hashes.json` 通过 `i18n:check`。`fa.json` 补齐了渲染 `settings.teammateSkills.*` 所需的 5 个英文回退键（原先仅缺 title）。
- **实时无头 UI 探针/截图**：本机约束禁止可见 GUI；证据以真实组件 DOM/happy-dom 测试与 SSR 断言为准。
- **异步 Grok 连接器**：`mausbot-mcp` 索引行只在连接器可用后渲染（service 异步状态），不在静态锚点断言内，本次未改其行为。
- CI 终态由 PR 运行后回报。
