# #189 结果卡 v0：名字 / 一句话结果 / 结果主体 / 打开·存成方法·再跑一次

- 日期：2026-12-15（Asia/Shanghai）
- 仓库：ShuJ0/plan-s
- 基线：`main@8d33a44c0a43f99b857942077408f7bcb95ab60c`
- 分支：`ticket/189-result-card`
- 口径：只开 PR，不合并、不改 main；不新建 store；不做画布卡编辑器重设计；不操作可见桌面/GUI，浏览器证据全部走无头模式。
- 复用现有结果行渲染（页面 `AppMessage`、表格 `DataResultChip`、文本 `Bubble`），在聊天里把完成的任务结果包成一张回执卡。

## 改动

- `workbench/src/lib/result-card.ts`：从既有消息派生结果卡模型，不新增数据字段/store。
  - 页面：`app.source === "html"` 的结果行，名字取 `app.title`，一句话结果用本地化说明「已生成页面：{name}」；
  - 表格/图表：`dataResult` 行，名字取 `dataResult.title`，表格另取前 5 行预览；
  - 文本：`turnTerminal === true` 的 bot 文本，名字取回复首个有意义的标题行，一句话结果取正文首行/首句；
  - 同一任务同时有页面/表格和收尾文本时只保留一个结果卡；保存任务原文供「再跑一次」；模型对象在会话更新时复用引用，避免历史行重渲染（保持 ChatView 既有渲染计数断言）。
- `workbench/src/components/ResultCard.tsx` + `result-card-context.ts`：
  - 卡片头部：名字（bot 给出，只读展示）+ 一句话结果；
  - 结果主体：复用原消息渲染（页面 iframe 预览 / 表格行+内联表格预览 / 文本气泡）；
  - 主操作 ≤3 个：`打开`、`存成方法`、`再跑一次`；其余收进「更多」（页面：保存为单文件、复制文本；文本：复制文本）；
  - 打开：页面复用 #164 `AppMessage` 的页面打开（结果卡内嵌时隐藏原页面 footer，用卡片打开状态驱动 `openPage`）；表格走既有 `openDataResult`；文本打开只读阅读层；
  - 存成方法：复用 #176 `POST /api/bots/:id/methods/draft` 起草（bot 先起名）→ 只显示「保存 / 取消」确认/取消，无分类选择器、无名字输入框；
  - 再跑一次：用同一线程的原始请求文本 dispatch `send`；
  - 结果卡用 hook + frame 渲染，文本结果在已 memo 的 `Bubble` 内直接包壳，不增加每行组件挂载；页面/表格结果在行外层包壳。
- `workbench/src/components/ChatView.tsx`：结果卡接入；页面/表格结果包壳，文本结果由 `Bubble` 内渲染结果卡壳；`ChatView.tsx` 1180 行（ratchet 上限 1180）。
- `workbench/src/components/app/AppMessage.tsx`：结果卡内嵌时读取卡片打开状态并省略自身 footer 的打开/保存按钮（原 #164 控件在独立页面卡中不变）。
- `workbench/src/components/DataResultChip.tsx`：结果卡内嵌时隐藏自身的「在数据中打开」按钮，统一由结果卡主操作「打开」调用同一 `openDataResult` action。
- `workbench/src/locales/en.json`、`zh.json`：新增 `chat.resultCard.*` 中英文案；全部通过 #173 `normal-mode-vocabulary` 扫描。
- 测试：`workbench/src/lib/result-card.test.ts`（7）、`workbench/src/components/ResultCard.dom.test.ts`（7，happy-dom DOM）、`workbench/src/components/ChatView.result-card.test.ts`（1，真实 ChatView 接入）、更新 `ChatView.data-result.test.ts`（1:1 表格结果卡主操作断言）。
- 无头浏览器证据脚本：`workbench/scripts/verify-result-card-ui.ts`（真实渲染器 + fake-engine fixture，1280px/360px 截图与读数写入 `ai-docs/evidence/189/ui/`）。

## 验收逐条

| 验收项 | 机器断言 / 无头证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 结果出现后，聊天里出现结果卡；卡上有名字、一句话结果、结果主体 | `ChatView.result-card.test.ts` 断言页面结果与文本结果各生成一张卡，名字/一句话结果/主体存在；`ResultCard.dom.test.ts` 断言页面、文本、表格三种主体；无头浏览器 `desktop-1280` / `mobile360` 两张卡都有 `name`、`summary` 且截图可见。 | `./node_modules/.bin/vitest run src/components/ChatView.result-card.test.ts src/components/ResultCard.dom.test.ts src/lib/result-card.test.ts` |
| 主操作 ≤3 个：打开、存成方法、再跑一次；其余在「更多」 | `ResultCard.dom.test.ts` 断言页面/文本/表格每张卡 `[data-result-primary]` 恰为 `Open / Save as method / Run again`（中文：`打开 / 存成方法 / 再跑一次`），「更多」关闭时 `[data-result-more]` 为空，点开后才有「保存为单文件 / 复制文本」；无头浏览器在 1280px 和 360px 实测每卡 3 个主操作且 `elementFromPoint` 命中；「更多」里的「保存为单文件」命中且未溢出。 | 同上；UI：见下方无头浏览器命令 |
| 「打开」复用 #164 页面打开/存单文件 | `ChatView.result-card.test.ts` 断言结果卡内嵌时隐藏 `[data-page-footer]`、点结果卡打开按钮；无头浏览器点击页面卡 `Open` 出现 `[data-page-fullscreen]` 页面面板，再点 `Close` 关闭；DOM 测试点「更多 → 保存为单文件」断言请求走 `/api/threads/t1/messages/a1/app/download?rev=2`（#164 单文件下载路径）。 | `./node_modules/.bin/vitest run src/components/ResultCard.dom.test.ts src/components/ChatView.result-card.test.ts src/components/app/PageTools.test.ts` |
| 「存成方法」复用 #176 方法架/起草确认流 | `ResultCard.dom.test.ts` 断言点击后请求 `POST /api/bots/b1/methods/draft`（body 含结果文本与标题），展示 bot 起的名字 `weekly-spend`，草稿面板只有 2 个按钮、无 `select`/`input`，确认调用 `/confirm`、取消调用 `/cancel`；无头浏览器实测草稿为 `weekly-summary`，按钮 `["Cancel","Save"]`，`selects=0`、`inputs=0`，取消后草稿关闭。 | `./node_modules/.bin/vitest run src/components/ResultCard.dom.test.ts src/components/ChatView.result-card.test.ts`；UI 见下 |
| 「再跑一次」能发起同一任务 | `ResultCard.dom.test.ts` / `ChatView.result-card.test.ts` 断言点击 dispatch `{type:"send", botId, threadId, text: 原请求}`；无头浏览器点击文本卡 Run again 后，会话用户消息数 2→3，最后一条用户文本仍为 `Write the key points`（原请求）。 | 同上；UI 见下 |
| 卡上 0 个端口、0 条连线、0 个「节点」「工作流」字样/概念 | 无头浏览器 `measure.cardBanned=[]`、`measure.portLike=0`（无 `[data-port]/[data-edge]/[data-node]`）；DOM 测试扫描卡片文本不含 `端口/连线/节点/工作流/workflow/canvas/routine/provider/token`；新增中英文案全部通过 `normalModeCopyViolations` / `retiredChineseCopyViolations`。 | `./node_modules/.bin/vitest run src/components/ResultCard.dom.test.ts src/locales/normal-mode-vocabulary.test.ts` |
| 桌面 1280px 与 360px 都不溢出；主操作可点 | 无头浏览器证据 `ai-docs/evidence/189/ui/evidence.json`：1280px 下 `documentScrollWidth=1280`、两卡 `fitsViewport=true`、`overflowX=false`；360px 下 `documentScrollWidth=360`、两卡 `fitsViewport=true`、`overflowX=false`、阅读层 `left=12 right=348 fits=true`；两档下 3 个主操作全部 `hit=true`；截图 `desktop-1280.png`、`mobile-360.png`。 | 见下方无头浏览器命令 |
| 不做画布卡编辑器重设计 | 未新增/修改画布编辑器、端口、连线或 store 文件；`git diff --stat` 只涉及结果卡、聊天接入、既有结果组件内嵌态与文案/测试/证据；无新 store 文件。 | `git diff --stat`；`./node_modules/.bin/vitest run scripts/testing/store-read-ratchet.test.ts scripts/testing/file-size-ratchet.test.ts` |

## 无头浏览器证据口径与复跑

- 真实渲染器 + 随仓库的 fake-engine fixture（非打包 App 冷启动）：用 `FAKE_CLAUDE_TOOL_CALLS_FILE` 让脚本化引擎在首轮调用 `show_html` 生成页面结果，第二轮回复终态文本结果；脚本截图/读数写入 `ai-docs/evidence/189/ui/`。
- 本机沙箱下 headless Chrome 需要仅追加 `--no-sandbox --disable-gpu` 的本地包装脚本（与 #171 记录同口径）；这是测试宿主限制，不是产品代码。复跑命令（在 `workbench/` 下）：

```bash
# 本机已安装的 Chrome for Testing；如 CI 沙箱需要，AGENT_BROWSER_EXECUTABLE_PATH 指向追加 --no-sandbox --disable-gpu 的包装脚本
OMB_AGENT_BROWSER_PATH=/Applications/Workbench.app/Contents/Resources/browser-engine/agent-browser \
AGENT_BROWSER_EXECUTABLE_PATH="/Users/shu/.agent-browser/browsers/chrome-158.0.8127.36/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" \
node --experimental-strip-types scripts/verify-result-card-ui.ts --out ../ai-docs/evidence/189/ui
```

- 无头浏览器实测读数：页面卡/文本卡在 1280px 与 360px 均无横向溢出、3 个主操作命中；页面打开/关闭、文本阅读层开/关、方法起草面板取消、再跑一次发起原请求均已执行。表格结果的主体与前 5 行预览、主操作打开（`openDataResult`）、存成方法/再跑一次由 happy-dom DOM 测试与 ChatView 接入测试覆盖（未在无头浏览器中单独造表格 fixture；不把它写成浏览器实测）。
- 本机 `tsc -b`、`tsc -p tsconfig.server.json`、`oxlint --deny-warnings .`、`generate-locale.mjs --check`、`check-layer-imports.mjs`、`check-skin-contrast.mjs`、`ai-docs/cli.ts check` 均通过；定向测试 17 files / 95 tests passed（见 `targeted-tests.txt`）。
- `ai-docs/cli.ts check` 的 `design-tokens` 409/411、`comment-policy` 357/357 通过；未新增禁用词/设计违规。

## 未验项与边界（如实记录）

- **结果卡满意度**：按 v3 §7 仍是「未验」；本票只验可用性/机器断言，0/0 真人满意度，不写通过率。
- **真实模型起名**：名字来自既有结果数据（页面 `app.title`、表格 `dataResult.title`、文本首行）；存成方法的 bot 先起名走 #176 服务端确定性规则，未接真实模型生成名字。
- **表格卡无头浏览器布局**：表格主体 DOM/组件测试通过，但无头浏览器脚本只造了页面和文本结果；未在 1280/360 真实浏览器中测表格卡，理由与范围如上。
- **真实打包 App / Windows / 真实 DeepSeek 回合**：未跑（本机约束禁止操作可见桌面/GUI，且不启动打包 App）；无头证据口径为 headless Chrome + fake-engine fixture。
- **真实「保存为单文件」下载**：DOM 测试验证点击请求走 #164 下载路径；无头浏览器只验证「更多」入口与按钮命中，未把 headless 下载文件落地校验（#164 既有测试覆盖单文件保存规则）。
- **历史会话**：结果卡由消息现场派生，未改存储；旧会话中的完成文本/页面/表格同样会显示结果卡（同一条规则），未做旧数据迁移。
