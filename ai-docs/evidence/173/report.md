# #173 证据：词表统一与 Simple Details 重排

- 日期：2026-12-14（Asia/Shanghai）
- 仓库：ShuJ0/plan-s，基线 main@2adbcba，分支 feat/173-vocabulary-simple-details
- 唯一来源：[docs/plan-s-v3-词表-唯一来源-2026-12-13.md](../../../docs/plan-s-v3-词表-唯一来源-2026-12-13.md)（已纳入仓库）

## 逐条验收

### 1. UI 同一对象一个词；六组替换清单全量落地 — 已落

- 第 1 组「画布/Workflows」沿用 #175 的「预览步骤（不执行）/ Preview steps (read-only)」，本票未再改画布代码；删除残留的 `chat.openCanvasAria`/工具活动旧词。
- 第 2 组 Skills：`Skill Burger` 产品名从 en/zh 文案清掉（`skillBurger.*` → 技能/Skills，含列表标题、保存/撤销/更新文案）。
- 第 3 组 Routines/Automations/例行任务 → 自动化/Automations：`botPanel.*`、`botSettings.simple.*`、`chat.*`、`sidebar.*`、`usage.*`、`trace.*`、`routines.*`、`automations.*` 全量改词；中英同步。
- 第 4 组 Apps 拆成四词：Connected apps / 连接的应用（`botPanel.appsRow`、`sidebar.nav.apps`、Apps 弹层标题）；Published apps / 发布的应用（`botPanel.library.apps` 等）；This app / 这个应用（`settings.page.app`）；Library / 资料库（`botPanel.tab.library`）。
- 第 5 组工作位置：Simple 只留 这台电脑 / 云电脑 / 浏览器（`computer.simple.dest.*`、`WherePage` 与 `ComputerPanel` 在 Simple 隐藏 Private desktop/VM，Advanced 仍保留）；Phone 入口删除（侧栏账户菜单、Helper 引导 chip/step 不再出现 Phone，`default-bot.ts`/`HelperSetup.tsx`）；中文 云端桌面/云桌面 → 云电脑。
- 第 6 组 Bot：Chief/teammate/agent 的 UI 文案改为 bot / lead bot / other bots（en）/ bot、主 bot（zh）；代码层命名未改。
- 设置页黑话：Advanced mode → More settings / 更多设置；Other services → Voices, computers, apps and images / 语音、电脑、应用和图片；DeepSeek Harness → DeepSeek（含 `keys.*` 文案与 UI 引擎显示名映射，见 `engine-name.ts`）；CLI → 命令行程序/command-line app；Node/npm → 安装组件/installation component；Provider → AI 服务；Model 普通 → 哪个 AI；API key/Token/Key → 访问密钥/access key；Base URL → 服务地址；MCP 从普通模式隐藏（Bot apps 页 MCP 卡仅在 Advanced；Apps 弹层普通模式无 MCP 筛选/服务区，保留 hosted 应用卡）；Vault → 账号与密钥；Spending → 用量与花费；Data → 数据；Plan & billing 页已由 #167 删除。

### 2. Simple 隐藏画布；Advanced 叫「预览步骤（不执行）」 — 已验（#175 已合并）

- 本票未改画布实现；Simple `DetailsTab` 断言 `not.toContain("data-panel-canvas")`。
- `CanvasEntry.dom.test.ts`、`canvas-copy.test.ts`、`BotSettingsDialog.simple.test.ts` 通过；`src/locales` 中 canvas 文案禁词扫描 0。
- 证据文件：`targeted-tests.txt`、`normal-mode-scan.json`。

### 3. Simple Details 重排后，首屏不再出现引擎细节 — 已落

- `src/components/bot-panel/DetailsTab.tsx`：
  1. `What I have / 我有什么`：Skills、Connected apps、Automations（对应 `skills`/`apps`/`routines` Simple 页）
  2. `Where it works / 它在哪工作`：Where {name} works、Working folder
  3. `What it remembers / 它记得什么`：Memory
  4. Conversations、Try asking、本对话条目
  5. 底部折叠 `<details data-panel-engine-details>`（默认关闭）：Which AI（ModelPicker）与 Reasoning（EffortRow）
- 测试：`BotSettingsDialog.simple.test.ts` 断言顺序、三个标题、`data-panel-card="what-i-have"` 在 "Which AI" 之前、`<details>` 无 `open`；Model/Reasoning 旧测试仍通过（在折叠内保持可达）。
- 证据文件：`targeted-tests.txt`。

### 4. 文案表进仓库；旧词在普通模式可见文案为 0 — 已落并机器断言

- 唯一来源表：`docs/plan-s-v3-词表-唯一来源-2026-12-13.md`。
- 扫描器：`workbench/src/lib/normal-mode-vocabulary.ts`（21 个禁止词 + 中文旧词，忽略 `{placeholders}` 与产品专名，避免允许清单误杀）。
- `workbench/src/locales/normal-mode-vocabulary.test.ts`：扫描 en/zh 的 25 个 Simple copy 前缀（含 settings/chat/keys/engines/routines/automations 等），并验证每个禁词可被抓到、允许清单不误杀、六组与设置黑话锚点值。
- `workbench/scripts/verify-onboarding-ui.ts`：在首启 Simple 对话点追加 `document.body.innerText` 与 snapshot 的 `normalModeCopyViolations` 断言（挂在现有 harness 文案断言里，未新造 harness）。
- 结果：`normal-mode-scan.json` -> checked 8642，violations 0；`normal-mode-vocabulary.test.ts` 4 passed；`src/locales` 16 files / 60 passed。

### 5. 冷跑记录 — 未做（只记录，不作合并门）

- 见 `cold-run.md`：0/3 真人，未编造；留给主线程/下一轮。

## 验证命令与结果

- 定向测试：`./node_modules/.bin/vitest run src/locales/normal-mode-vocabulary.test.ts src/components/BotSettingsDialog.simple.test.ts src/components/bot-panel/CanvasEntry.dom.test.ts src/components/bot-panel/canvas-copy.test.ts src/components/bot-panel/DetailsTab.test.ts src/locales src/lib/engine-name.test.ts` → 21 files passed / 188 passed, 3 todo。
- 全量前端/库/locale（src/components, src/lib, src/locales, shared）：`./node_modules/.bin/vitest run src/components/ src/lib/ src/locales/ shared/ --maxWorkers=6` → 1137 files passed / 12608 tests passed；2 个文件共 3 条「today」断言恰跨本地午夜（now-60s 落在昨日），00:05 复跑 2 files / 57 tests 全过（见 `final-broad-tests.txt`）。
- 受影响 server 合同：11 files passed / 709 passed（`server/chat-notices.test.ts`、`server/drivers/claude-elicitation.test.ts`、`server/routine-lines.test.ts`、`server/user-errors.test.ts`、`src/lib/approval-request-contract.test.ts`、`src/lib/server-word-contracts.test.ts` 等）。
- `./node_modules/.bin/tsc -b && ./node_modules/.bin/tsc -p tsconfig.server.json` → 0。
- `./node_modules/.bin/oxlint --deny-warnings .` → 0 warnings / 0 errors。
- `node scripts/generate-locale.mjs --check` → locale catalogs valid（19 languages, 13151 English strings）。

## 未验 / 边界

- **实时无头 UI fixture 未跑成**：本机试跑 `scripts/control-omb.ts ui launch` 报 `agent-browser open failed: CDP response channel closed`，未拿到 ui.json handle；本机约束禁止操作可见桌面/GUI，未改用桌面绕过。`verify-onboarding-ui.ts` 的新断言需在有可用无头浏览器 fixture 的环境（CI/后续）复跑；脚本本身已通过 lint/typecheck，扫描逻辑由单测覆盖。
- **冷跑 3 人未做**（见 cold-run.md）。
- **未截图**：本票证据以测试、扫描输出与文件为准。
- **中文包长尾、代码层命名、画布实现**：均未改（issue Out of scope / 已合并 #175）。
- **其他语言包**：唯一来源与 CI 范围只要求 en/zh 落地；其余语言包保留原译文，仅刷新 source-hashes 使其通过 `i18n:check`；未逐语言重译。
