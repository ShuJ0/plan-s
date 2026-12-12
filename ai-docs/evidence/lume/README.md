# Lume 私有桌面 · 实证（#150）

真实 Lume 虚拟机 `botmac`：macOS 27.2.1 arm64，4 vCPU / 12 GB，Cua Driver 0.45.4，SSH `lume@192.168.64.2`。以下全部来自实际运行，不是夹具。

## 文件

| 文件 | 内容 |
|---|---|
| `computer-panel-lume.png` | Workbench Computer 面板显示真实 VM 画面（watch-only，无"实时桌面"/"接管控制"） |
| `operation-recording.mp4` | 真实 VM 屏幕录屏：start_recording → get_desktop_state → launch_app TextEdit → bring_to_front → type_text → 回读 → stop_recording（960×600，3.84 s，111 帧） |
| `operation-frame.png` | 录屏中的一帧：TextEdit 里可见 `DSH T153 Lume real-machine check ✓ 私有桌面` |
| `operation-summary.json` | 操作时间线、MCP 参数、PNG 校验与视频回传（已去掉 base64 图） |
| `performance.json` / `performance-ssh.json` | 性能数据：raw ssh vs `lume ssh`、MCP 握手、帧 p50/p95、唤醒耗时 |
| `frames-30.json` | 30 帧真机取帧样本（#154） |
| `timeline.json` | 停着的 VM 被 adapter 唤醒的实测时间线（#152） |
| `ui-lume.png` / `textedit-after.png` | 全屏 UI 与操作后的 VM 画面 |
| `capture-panel.mjs` / `record-operation.mjs` | 实际使用的仓库外 harness；其中的绝对路径是本次运行的临时 worktree |

## 关键结果

- **MCP over SSH**：同一个 stdio 桥，62 个工具；initialize 228.5 ms；`get_desktop_state` 110–125 ms，PNG 含 IEND。
- **真实操作**：TextEdit 打开 234 ms、置前 231 ms、输入 1,002 ms，回读确认文本写入；录屏为 VM 自身屏幕（ScreenCaptureKit），不是页面截图。
- **帧流**：单条 ssh 取帧 p50 214.1 ms / p95 277.9 ms，PNG 256 KB；Computer 面板首帧 3,511 ms（含服务状态探测）。
- **唤醒**：stopped 状态 34 ms 给出原因；`lume run` 到 ready 15.4 s。
- **传输选择**：raw ssh 中位 79.7 ms vs `lume ssh` 包装 360.4 ms（4.5×），所以产品直接用 ssh + 绝对路径 `/usr/local/bin/cua-driver`。

## 限制

- 本机没有 Docker daemon、Podman machine 未初始化，容器后端无法做同条件延迟对比；容器行为由既有单测与 CI 锁定。
- 操作回合由仓库 fake engine 驱动（脚本化 tool call），但 MCP → ssh → guest Cua Driver → VM 的链路全部真实；模型不是真实 LLM。
