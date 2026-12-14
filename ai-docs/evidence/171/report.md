# #171 默认任务与 3 个可改样例

- 基线：`main@5ccc6ee0`
- 分支：`ticket/171-default-tasks`
- 口径：只开 PR，不合并、不改 main。
- v3 修正口径：第一个任务是 `type: "once"` 的一次性任务，不创建 routine、不出现 routine 创建界面；排程是第二个动作，不在本票首任务路径里。

## 改动

- `workbench/src/lib/start-tasks.ts`：新增首任务数据。默认任务与 3 个样例都标记 `type: "once"`；默认任务是「把这周的对话整理成一页要点，现在就要。」（英文：`Turn this week's chats into a one-page summary, now.`），不再提「每天 9 点」。
- `workbench/src/components/ChatEmptyState.tsx`：空状态渲染 1 张默认任务卡 + 3 张可改样例卡；点默认卡一次把整句话写进 composer 草稿；点样例展开参数表单，可改字段并实时预览整句，再一键放进输入框。空状态不渲染空白输入框。
- `workbench/src/components/ChatView.tsx`：空会话初始只渲染首任务卡，不挂载 `Composer`；点任务/样例后再挂载带预填内容的 `Composer`，可直接发送。
- `workbench/src/locales/en.json`、`zh.json`：新增 `start.*` 文案，默认任务与样例均不含 cron / 工作流 / 提示词 / routine / workflow / prompt 等词。
- 单测：`ChatEmptyState.test.ts`、`ChatView.empty-start.test.ts`；更新两处旧测试 fixture，让原本断言 composer 控件的测试使用非空会话（`ChatView.controls.test.ts`、`ChatView.render-count.test.ts`）。
- 无头 UI 验证：`workbench/scripts/verify-start-tasks-ui.ts`。

## 验收逐条

| 验收项 | 实测证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 空状态出现 1 个默认任务卡，1 次点击把整句话填进输入框，可直接发送 | `ChatEmptyState.test.ts` 断言 1 张默认卡且单击写入完整默认句；`ChatView.empty-start.test.ts` 断言初始无 textarea/无 composer，单击默认卡后出现 textarea 且 value = 默认整句、Send 可用，点击 Send 发出 `send` action；无头 UI `evidence.json`：`defaultFill.clickToFilledMs=61`、`sendReady=true`；截图 `ui/default-filled.png` | `pnpm exec vitest run src/components/ChatEmptyState.test.ts src/components/ChatView.empty-start.test.ts`；UI：`OMB_AGENT_BROWSER_PATH=... AGENT_BROWSER_EXECUTABLE_PATH=... node --experimental-strip-types scripts/verify-start-tasks-ui.ts --out ../ai-docs/evidence/171/ui` |
| 另有 3 个可改样例，点开可改参数 | `start-tasks.ts` 定义 email / rewrite / day 3 个样例，每个 3 个可改字段；`ChatEmptyState.test.ts` 逐样例打开、改参、提交后草稿包含改后的参数；UI 脚本逐一点开 3 个样例核对参数默认值，并把 email 收件人改为 `Lin` 后把整句放进输入框；截图 `ui/sample-editor-edited.png`、`ui/sample-edited.png` | `pnpm exec vitest run src/components/ChatEmptyState.test.ts src/components/ChatView.empty-start.test.ts`；同上 UI 脚本 |
| 默认任务 / 样例不出现 cron / 工作流 / 提示词等词 | `ChatEmptyState.test.ts` 扫描 `en.json` / `zh.json` 全部 `start.*` 文案并断言不匹配 `/\bcron\b\|工作流\|提示词\|workflow\|prompt\|routine/i`，且渲染文本不出现「每天 / daily / 9 点 / 9am」；UI 脚本 `initial.bannedMatches=[]` | `pnpm exec vitest run src/components/ChatEmptyState.test.ts` |
| v3 硬口径：首个任务是 `type: "once"`，不创建 routine、不出现 routine 创建界面；排程是第二个动作 | `DEFAULT_START_TASK.type === "once"` 且 3 个样例 `type === "once"`；首任务点击只写入草稿并走现有 `send`，不发 `/api/routines`；`ChatView.empty-start.test.ts` 断言全程没有 `/api/routines` 请求；UI 脚本 `routinesBefore.count=0`、`routinesAfter.count=0`、`created=0`、`defaultResult.routineEditorBeforeReply=false`；本票首任务路径不做排程入口，后续排程是独立第二步 | `pnpm exec vitest run src/components/ChatEmptyState.test.ts src/components/ChatView.empty-start.test.ts`；同上 UI 脚本 |
| 空状态没有空白输入框、0 次「我该输入什么」 | `ChatEmptyState.test.ts` 初始 `textarea, input` 数量为 0，文本不含 `What should I type` / `我该输入什么` / `Send a message to start the conversation` / `发送一条消息即可开始对话`；`ChatView.empty-start.test.ts` 初始 `[data-tour="composer"]` 与 `textarea` 均为空；UI 脚本 `initial.textareas=0`、`composers=0`、`hasAskWhatToType=false`；截图 `ui/empty-start.png` | 同上单测；同上 UI 脚本 |
| 首次结果 ≤ 3 分钟 | 无头真实渲染器 + fixture 引擎实测：从点默认卡到收到首条 bot 回复 `defaultResult.clickToFirstReplyMs=453`，`fill→send→reply` 全流程均 < 1 秒；原始读数见 `ui/evidence.json`，截图 `ui/first-result.png`。**口径限制见下** | 同上 UI 脚本 |

## 测试与守卫

- 新增用例：`ChatEmptyState.test.ts` + `ChatView.empty-start.test.ts` 共 **10 passed**。
- 相关回归：`ChatView.*` + `Composer.*` **39 files / 318 passed**；其余引用 `ChatView` 的测试 **48 files / 376 passed**；`App*.test.ts` + `onboarding/*` **9 files / 79 passed**。
- `pnpm exec tsc -b`、`pnpm lint`（0 warnings / 0 errors）、`pnpm i18n:check`（19 languages valid）、`pnpm check:layers`、`pnpm check:contrast` 全通过。
- source guards：`file-size-ratchet` / `index-route-ratchet` / `store-read-ratchet` / `layer-import-ratchet` / `tighten-ratchets` / `generate-locale` **6 files / 30 passed**。

## 口径与未验证

- **未在已装 Workbench 打包 App 上跑真机冷启动**（本机约束禁止打开图形界面）；≤3 分钟读数来自无头真实渲染器 + 仓库自带 fake-engine fixture，所用引擎是 scripted fake Claude，不是真实 DeepSeek 响应延迟。因此该条只能证明首任务交互路径与本地渲染耗时远低于 3 分钟，**不能冒充真实已装 App + 真实模型链路的端到端实测**。
- 本机测试沙箱下测试浏览器通过一个仅追加 `--no-sandbox --disable-gpu` 的本地 Chrome 包装脚本启动；这是测试宿主限制，不涉及产品代码。脚本只接受 `OMB_AGENT_BROWSER_PATH` / `AGENT_BROWSER_EXECUTABLE_PATH` 环境变量。
- UI 脚本把 fixture 的 Pepper 设为 `browser=false`，避免沙箱进程表限制在引擎 turn 前准备浏览器登录状态时打断；这只是 fixture setup，不是产品行为。
- Windows 测试机未确认，未跑 Windows；未做真人冷跑；未新增/修改词表（#173 范围）。
