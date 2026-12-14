# #194 流程度：5 秒说在做什么 / 90 秒三个动作 / 取消不丢步骤

- 日期：2026-12-15（Asia/Shanghai）
- 仓库：ShuJ0/plan-s
- 基线：`main@4e9e6843986a2c7bca3fbdb00205ce0632a58339`
- 分支：`ticket/194-flow`
- 口径：只开 PR，不合并、不改 main；不改测试架构；新增文案通过 #173 词表检查；不操作可见桌面/GUI。

## 改动

- `workbench/src/lib/now-steps.ts`：`SILENCE_SHOWN_MS` 120s → 90s；静默文案从 90s 起按分钟/小时显示。
- `workbench/src/components/TurnPresence.tsx`：
  - 状态行在没有步骤/状态时也显示 `Thinking`（中文「思考中」），不再只显示计时；有步骤/文件/命令时显示当前步骤。
  - 静默计时精确对齐最后一帧后的 90s（`subscribeTurnFrames` 在每帧重置计时，不因每帧重渲染）；到点显示三个动作「继续等 / 换引擎 / 取消」（中文，英文 Keep waiting / Switch AI / Cancel），89s 前不出现。
  - 「继续等」只在当前静默段内关闭提示，不发请求、不重启 turn；新帧到来后可重新计时。
  - 「取消」调用既有 Stop 路径；「换引擎」调用 `switchEngineFromSilence`。
- `workbench/src/lib/turn-recovery.ts`（新）：`nextEngineSelection` 按「bot 配置的备份 AI → 其他可用 AI → 同 AI 其他模型」选目标；`switchEngineForTurn` 先 POST `/interrupt` 停当前 turn，再 PATCH `/api/bots/:botId/tasks/:threadId`（服务端走 `checkedTaskModelSwitch`）；PATCH 若因 busy 返回 409（`serverError.model.botBusy`）则再次停 turn、等待 300ms 后重试，最多 60 次；成功后 dispatch `botPatched`，下一轮用新引擎。
- `workbench/src/state/turn-status.ts`：新增 `subscribeTurnFrames`，每帧通知静默计时器而不触发状态行渲染。
- `workbench/src/components/ChatView.tsx` / `GroupView.tsx`：接入「换引擎」「取消」回调；ChatView 行数保持 1180（ratchet 上限）。
- `workbench/src/locales/en.json`、`zh.json`：新增 `chat.silence.*` 5 条文案；中文动作为「继续等 / 换引擎 / 取消」，英文为 `Keep waiting / Switch AI / Cancel`，无 #173 禁词。
- 测试：`TurnPresence.test.ts`（时间/DOM）、`ChatView.live-status.test.ts`（真实 ChatView 接入）、`turn-recovery.test.ts`（接口顺序/409 重试）、`turn-context.test.ts`（切换后 transcript 重建）、`now-steps.test.ts`（90s 阈值）；新增 `server/turn-flow-194.e2e.test.ts`（真实 server + fake engines 接口/取消/重建）。
- 证据脚本：`workbench/scripts/verify-flow-194-dom.ts`（Vite 真实模块 + happy-dom，假时钟渲染 5s/89s/90s DOM 读数）。

## 验收逐条

| 验收项 | 机器断言 / 证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 5 秒断言：`turn.started` 后 5s 状态行有当前步骤；无步骤时显示「思考中」/Thinking，不是空白，也不能只显示计时 | `ChatView.live-status.test.ts`：fake clock 设为 `started`，`turn.started` 后推进 5s，断言 `Working · 5s · Thinking`；随后收到 `turn.progress` command 断言 `Working · 5s · Running scrape.py` 且 hover 为完整命令。`TurnPresence.test.ts` 断言无步骤时 `Working · 12s · Thinking`；DOM 读数 `dom.json`：`5s_no_step.text="Working · 5s · Thinking"`、`5s_no_step_zh.text="工作中 · 5s · 思考中"`、`5s_with_step.text="Working · 5s · Running scrape.py"`。 | `./node_modules/.bin/vitest run src/components/ChatView.live-status.test.ts src/components/TurnPresence.test.ts`；`node --experimental-strip-types scripts/verify-flow-194-dom.ts --out ../ai-docs/evidence/194/dom.json` |
| 90 秒断言：最后一条事件 90s 后出现三个动作；90s 前不出现 | `now-steps.test.ts`：89,999ms 为 `undefined`、90,000ms 为 `nothing new for 1 min`，`SILENCE_SHOWN_MS===90_000`。`TurnPresence.test.ts`：89s 无按钮、90s 出现 `Keep waiting / Switch AI / Cancel`，中文为 `继续等 / 换引擎 / 取消`；中途事件会重置 90s 计时。`ChatView.live-status.test.ts` 在真实 ChatView 上断言 89s 空、90s 三按钮。`dom.json`：`89s.actions=[]`，`90s_en.actions=["Keep waiting","Switch AI","Cancel"]`，`90s_zh.actions=["继续等","换引擎","取消"]`。 | `./node_modules/.bin/vitest run src/lib/now-steps.test.ts src/components/TurnPresence.test.ts src/components/ChatView.live-status.test.ts`；同上 DOM 脚本 |
| 「继续等」只关提示，不重启 turn | `TurnPresence.test.ts` 点击 `keep` 后按钮消失，`onCancel`/`onSwitchEngine` 均未调用，状态行仍在；`ChatView.live-status.test.ts` 点击前后 `dispatch` 无新调用、mascot 仍在。 | `./node_modules/.bin/vitest run src/components/TurnPresence.test.ts src/components/ChatView.live-status.test.ts` |
| 「换引擎」先 stop 再切，切后下一轮用新引擎；走 `checkedTaskModelSwitch`，busy 409 先停 | `turn-recovery.test.ts`：默认先 POST `/interrupt`（带 threadId+turnId）再 PATCH task `modelSelection`；PATCH 首次 409 (`serverError.model.botBusy`) 时再次 POST `/interrupt`（不带 turnId）并延迟后重试成功，dispatch `botPatched`；`server/turn-flow-194.e2e.test.ts`：真实 server 在 busy 时 PATCH 返回 409 + `errorKey: "serverError.model.botBusy"`，停 turn 后 PATCH 200 成功，下一轮请求落到新引擎（fake ACP prompt dump 验证）。 | `./node_modules/.bin/vitest run src/lib/turn-recovery.test.ts server/turn-flow-194.e2e.test.ts` |
| 「取消」保留已产生的步骤/消息/工具行 | `server/turn-flow-194.e2e.test.ts`：真实 server 在 fake ACP 工具运行中 interrupt，消息里仍有用户消息和工具 activity 行，并多一条 `stopped: You stopped this.`；`ChatView.live-status.test.ts` 点击取消后原提问与工具行仍在 DOM 中。既有 `person-stop.e2e.test.ts` 另覆盖半截回答保留。 | `./node_modules/.bin/vitest run server/turn-flow-194.e2e.test.ts src/components/ChatView.live-status.test.ts` |
| 换引擎后 transcript 重建：新引擎能看到之前 user/assistant 文本；工具步骤只在聊天里可见，不重放半条工具调用 | `server/turn-context.test.ts`（#194 用例）：`isContextMessage` 过滤掉 tool activity 与未完成工具行，fresh engine `buildTurnContext` 输出 `User/Assistant` 文本且不含工具命令、`[ran:`；`server/turn-flow-194.e2e.test.ts`：Claude → cline 切换后 cline 收到的 prompt 含 `User: Make the weekly report`、`Assistant: First answer from Claude.`、`Now tidy the numbers`，不含工具命令 `FLOW_194_TOOL` / `[ran:`；被取消的半截工具 `sleep 45` 与新引擎 prompt 无 `sleep 45`/`no result recorded`。 | `./node_modules/.bin/vitest run server/turn-context.test.ts server/turn-flow-194.e2e.test.ts` |
| 阈值在 `now-steps.ts`、动作在 `TurnPresence.tsx`、不改测试架构、文案合规 | 代码位置见上；`normal-mode-vocabulary.test.ts`、`everyday-words.test.ts` 通过；`pnpm lint`、`pnpm typecheck`、`pnpm i18n:check`、`pnpm check:layers`、`node ai-docs/cli.ts check` 通过；`ChatView.tsx` 1180 行未超 ratchet。 | `./node_modules/.bin/vitest run src/locales/normal-mode-vocabulary.test.ts src/locales/everyday-words.test.ts`；见 `static-checks.txt` |

## 证据文件与复跑

- `ai-docs/evidence/194/dom.json`：假时钟下真实 `TurnPresence` 的 5s（无步骤/有步骤/中文）、89s、90s（英/中）状态行、静默文字与三动作 DOM 读数。生成命令见上。
- `ai-docs/evidence/194/targeted-tests.txt`：8 个定向测试文件 97 passed / 3 todo（verbose 输出）。
- `ai-docs/evidence/194/e2e.txt`：真实 server + fake Claude/ACP 引擎 e2e，1 passed。
- `ai-docs/evidence/194/static-checks.txt`：lint / typecheck / i18n / layers 全绿。
- 定向测试复跑：
  ```bash
  cd workbench
  ./node_modules/.bin/vitest run \
    src/lib/now-steps.test.ts \
    src/components/TurnPresence.test.ts \
    src/components/ChatView.live-status.test.ts \
    src/lib/turn-recovery.test.ts \
    src/state/turn-status.test.ts \
    server/turn-context.test.ts \
    src/locales/normal-mode-vocabulary.test.ts \
    src/locales/everyday-words.test.ts
  ./node_modules/.bin/vitest run server/turn-flow-194.e2e.test.ts
  node --experimental-strip-types scripts/verify-flow-194-dom.ts --out ../ai-docs/evidence/194/dom.json
  ```

## 未验项与边界（如实记录）

- **真实模型/真实引擎长静默**：未跑真实 Claude/Codex/DeepSeek 等 90 秒静默与切换；时间断言用假时钟覆盖 5s / 89s / 90s，接口用真实 server + 仓库 fake 引擎（Claude/ACP fixture）验证。真实引擎的 90s 墙钟体验、切换后的实际语言理解效果未验。
- **可见桌面 / 真实打包 App**：按约束未操作可见桌面/GUI，未跑打包 App 或真机点击；DOM 证据为 happy-dom + Vite 真实组件渲染，接口证据为隔离 fixture server，不是真机 App 录屏。
- **聊天窗内「换引擎」的自动目标选择**：按配置的备份 AI → 其他可用 AI → 同 AI 其他模型选择；若当前只有一个可用 AI 且只有一个模型，「换引擎」会提示「没有其他可换的 AI。」（不凭空造目标）。真实多引擎机器上的目标排序体验未验。
- **房间（GroupView）**：「换引擎」在房间中打开该发言 bot 的设置/模型页（房间没有聊天头模型 chip），未在房间内做直接 stop-then-PATCH 的端到端点击验证；直接聊天路径已按票面覆盖。
- **静默提示再次出现**：点「继续等」后当前静默段内不再打扰；若之后有新事件、再静默 90s，会重新出现提示（由计时重置测试覆盖）。
