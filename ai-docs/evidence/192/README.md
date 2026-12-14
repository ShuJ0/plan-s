# #192 打包 App 桌面图标启动 · 实证

- **结论**：3/3 从桌面图标双击启动，3/3 拿到真实 dsh 回复，3 次「双击前标记 → 第一个非空结果」= **28.65s / 19.62s / 21.43s**，全部 ≤ 180 秒。
- **0 次选择 provider / model，0 次终端命令**（每次运行窗口内只做了下表的 GUI 动作；初始化、录屏、观察脚本都在 t0 之前，不属于用户操作）。
- **进程树无 shell / dev-server**：3 次进程树根均为 `/Users/lume/Desktop/Workbench.app/Contents/MacOS/Workbench`，`shell/dev-server descendants: NONE`，无 `vite` / `server/dev-server` / `/bin/sh` / `zsh`。
- **#188 真实 dsh 复验**：`旧 model` profile 在同一 profile 上跑 **2 次冷启动 × 2 轮**：首轮自动回退并把 `bots.json` 落盘为新 model；后续 3 轮 0 次回退、0 次 `unknown model option`、0 次 `rpc_error`。
- 只开 PR，未合并、未改 main（基线 `dd23b31a`）；产品代码未改动。

## 环境与基线

| 项 | 值 |
|---|---|
| 工作树 | `main@dd23b31a`（#188 已合并） |
| 打包产物 | macOS arm64 `release/mac-arm64/Workbench.app`，`0.1.196`，`app.asar` sha256 `7baf49d15ca5d4b10d2421220488a8c96b1899d3c338a72bb36521dc75fb28fd` |
| 部署位置 | VM `botmac` 的 `~/Desktop/Workbench.app`（sha256 与宿主机构建一致） |
| VM | Lume `botmac`，macOS 27.2.1 arm64（VirtualMac2,1），4 vCPU / 12 GB，1920×1200 屏（960×600 pts @2x） |
| 引擎 | 真实 `dsh` 0.2.2-rc.5（`/usr/local/bin/dsh`），`authenticated: true`，`method: api-key`；运行期间未安装引擎、未配 key |
| 观察工具 | macOS `screencapture -v -k` 录屏 1920×1200 H.264；`screencapture -x` 截图；`watch-messages.py` 每 40ms 只读轮询 `messages.db`，记录首个非空 bot text 的墙钟毫秒 |

### 打包

- 旧 VM 里的 `Workbench.app` 早于 #188，先清掉；按 `README` 默认链路执行 `CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir`。
- **第一次 `package:mac:dir` 在 `afterPack` 校验失败**（`build-package-mac-dir.log`）：`verifyBrowserBundle` 对 `release/mac-arm64/Workbench.app/Contents/Resources/browser-engine/chrome/chrome-headless-shell-mac-arm64/headless_command_resources.pak` 报 `ENOENT`（文件在 `dist-native` 里存在）。**单独重跑 `pnpm exec electron-builder --mac dir --arm64 --publish never` 成功（exit 0）**，见 `build-electron-builder-retry.log`；根因未定位，按打包流水线一次性 flake 记录。
- 最终产物 `app.asar` sha256 与 VM 桌面 App 一致；`Resources/server/index.js` 含 `persistModelFallback`（#188 修复）。**没有用 dev server / Vite 冒充打包**。

## 3 次运行

每个 run 的 t0 = 双击桌面图标前的 VM 墙钟标记；`首屏确认` = 自动化首次读到完整主窗口（含消息输入框）；`server ready` 来自 `Library/Logs/Workbench/server.log`。**启动→第一个结果** 用 t0→首个非空 bot text 落库（保守包含自动化操作延迟）；**发出→结果** 用 user text 落库→bot text 落库。

| run | profile | 双击→server ready | 首屏确认 | 提问（用户输入） | 启动→第一个结果 | 发出→结果 | 首条回复 | 额外轮次 |
|---|---|---:|---:|---|---:|---:|---|---|
| run-1 | `seed-old`：`bots.json` 写入旧 model `deepseek-account/deepseek-flash` | 2.88s | 13.90s | 用一句话回答：2+2 等于几？ | **28.65s** | 6.27s | `2+2 等于 4。` | 3+3 等于几？→ `3+3 等于 6。`（发出→结果 1.61s） |
| run-2 | 同一 profile 退出后冷启动 2：`bots.json` 已是 `deepseek-official/deepseek-v4-flash` | 3.45s | 11.92s | 用一句话回答：6+6 等于几？ | **19.62s** | 5.03s | `6+6 等于 12。` | 7+7 等于几？→ `7+7 等于 14。`（发出→结果 0.88s） |
| run-3 | 干净 `seed-normal`（同 setup 快照，默认 model） | 3.10s | 12.89s | 用一句话回答：8+8 等于几？ | **21.43s** | 6.15s | `8+8 等于 16。` | — |

> 说明：`首屏确认` 与 `启动→第一个结果` 含自动化读无障碍树、点系统弹窗等延迟；VM 服务从双击到 `server ready` 仅 2.9–3.5s，真实引擎 `turn.completed` 与 watcher 的首个非空结果时间一致（见各 run `timeline.json` 的 `server_fork_ms` / `perf_lines`）。
> run-1 与 run-3 在首个回复后弹出新 profile 的「Meet Workbench」引导卡，点 `Not now` 关闭后才截图/录到完整结果；`first_bot_text` 时间以弹卡前落库为准（非引擎失败）。

### 每次 run 的文件

每个 `run-N/` 都有：

| 文件 | 内容 |
|---|---|
| `recording.mp4` | 真实桌面录屏：桌面图标（带点击标记）→ App 首屏 → 首个结果（run-1 54.1s / run-2 32.2s / run-3 34.9s） |
| `00-desktop.jpg` | 双击前桌面（`Workbench` 图标） |
| `01-first-screen.png` | 首屏（App 主窗口，模型选择器显示预置/回退后的 model） |
| `03-result.png` / `04-turn2-result.png` | 首个结果 / 第二轮结果 |
| `process-tree.txt` / `process-tree.png` | 运行时 Workbench 进程树（实际 `ps` 输出；根为 Desktop/Workbench.app，无 shell/dev-server） |
| `watcher.log` / `timeline.json` / `marks.tsv` | 对话落库、轮次事件、时间表 |
| `actions.json` | 本次运行窗口内全部 GUI 动作（0 provider/model 选择、0 终端命令） |
| `bots-before.json` / `bots-after.json` | 运行前后 `modelSelection` |
| `events-window.jsonl` / `server-log-excerpt.txt` | 运行时间窗内的引擎事件与服务器日志 |

## #188 复验（真实 dsh，2 次冷启动 × 2 轮）

- **种子**：`run-1/bots-before.json` 的 `modelSelection = {"instanceId":"deepseek","model":"deepseek-account/deepseek-flash"}`（该值不在 VM dsh 0.2.2-rc.5 提供的 `deepseek-official/*` 列表里）。
- **冷启动 1（run-1）**：
  - 第 1 轮 `events-window.jsonl`：1 次 `runtime.notice`（DeepSeek Harness no longer offers `["deepseek-account","deepseek-flash"]` → uses `["deepseek-official","deepseek-v4-flash"]`）；`session.started` 带 `modelFallback: {from: deepseek-account/deepseek-flash, to: deepseek-official/deepseek-v4-flash}`；`turn.completed ok:true`。`bots-after.json` 已持久化为 `deepseek-official/deepseek-v4-flash`。
  - 第 1 轮结束后、第 2 轮前读 `bots.json` 已是 `deepseek-official/deepseek-v4-flash`。
  - 第 2 轮：`session.started` 直接使用 `["deepseek-official","deepseek-v4-flash"]`，**无 modelFallback、无 runtime.notice**；`turn.completed ok:true`。
- **冷启动 2（run-2）**：`bots-before.json` 已是 `deepseek-official/deepseek-v4-flash`；2 轮（6+6、7+7）各 1 次 `session.started`（wire `["deepseek-official","deepseek-v4-flash"]`）+ 1 次 `turn.completed ok:true`；**0 modelFallback、0 runtime.notice、0 turn.failed**。
- **全程 0 次 `unknown model option` / `rpc_error`**：各 run 的 `events-window.jsonl` 与 `server-log-excerpt.txt` 均为 0 命中；每个 run 完整 `server.log` 也无这两类文本。
- **实际使用 = 落盘**：`session.started.model` 的 wire pair `["deepseek-official","deepseek-v4-flash"]` 对应 picker `deepseek-official/deepseek-v4-flash`，等于 `bots-after.json` 的 `modelSelection.model`。
- 兼容记录：同一 profile 在正式 run-2 前有一次因 watcher 只读 WAL 基线读取失败而废弃的预跑（该次 4+4 已成功，不纳入三跑）；run-2 的 `events-window.jsonl` 已按时间窗过滤，只含正式 run-2 的 2 次 `session.started` / 2 次 `turn.completed` / 0 次 `modelFallback`。

## 进程树与 0 终端

- 3 次 `process-tree.txt` 的树根都是 `/Users/lume/Desktop/Workbench.app/Contents/MacOS/Workbench`（pid `7414`/`6775`/`5417` 等随运行而变），下游是 Workbench Helper（node.mojom.NodeService）→ `node /usr/local/bin/dsh --profile acp ...` → harness 代理/工具进程；**没有 `/bin/sh`、`zsh`、`vite`、`server/dev-server` 子进程**（run-3 `process-tree.txt` 打印 `shell/dev-server descendants: NONE`；run-1/2 同格式原始树无命中）。
- 运行窗口内无终端命令：用户输入只通过 GUI 聚焦消息框并键入/Enter；`actions.json` 记录全部动作（双击、拒绝 macOS Computer 权限弹窗、输入/发送、关闭 Meet Workbench 引导卡）。

## 失败点 / 注意事项（不藏）

1. **打包首轮失败**：`afterPack` 校验 `headless_command_resources.pak` `ENOENT`；单跑 electron-builder 重试 exit 0。根因未定位，不影响本产物；日志两份都提交。
2. 每次启动 macOS 弹出 Workbench「Device Control and Data Access」权限弹窗（Computer 功能请求）；点了 **Deny**，不影响聊天/引擎，属于系统权限交互，不是 provider/model 选择。
3. 新 profile 首条回复后弹「Meet Workbench」引导卡遮挡结果，点 `Not now` 后可看到结果；录屏与截图保留了该过程。
4. 后台杂音：run-1/run-3 的 `server.log` 有 `[err] title generation: model-unavailable`（背景标题生成），run-3 有 `[model-manifest] could not refresh the model list (did not answer in time); keeping the current one`；两者均不是 turn 失败，窗口内 `turn.completed ok:true` / 首条回复正常。没有 `unknown model option` / `rpc_error`。
5. 未验证/不做：Windows 真机、5 人测试、装引擎、配 key、签名/公证分发。macOS 为未签名本地验收构建。

## 复跑入口与 harness

- 构建：`cd workbench && pnpm install --frozen-lockfile && CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir`（若命中本次 `afterPack` flake，重跑 `pnpm exec electron-builder --mac dir --arm64 --publish never`）。
- VM 侧 harness 原始脚本在 [`harness/`](harness/)：
  - `watch-messages.py`：只读轮询 `messages.db`（WAL 下用 `mode=ro`，无 WAL 时回退 `immutable=1`），记录 user text 与首个非空 bot text 的 wallMs；
  - `pre-run.sh` / `post-run.sh` / `snapshot.sh` / `mark.sh`：profile 切换、录屏/watcher 起停、进程树与事件时间窗采集；
  - `analyze.py` / `make-process-png.mjs`：生成 `timeline.json` 与进程树截图。
- 证据输入与结果：`summary.json`、`build-metadata.txt`、`vm-metadata.txt`、`run-*/`。
