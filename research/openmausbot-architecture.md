# OpenMausBot 架构与可卡片化模块清单

> **Status: historical research (2026-12-06), not maintained.** Module inventory taken before the split in ADR-0001. Live decisions are in `docs/adr/`; the plan numbers here are stale.

> 调研对象：`milind-soni/OpenMausBot`（浅克隆至 `reference/openmausbot`，未提交进 plan-s）。
> 分析方法：archify `code-analysis prepare`（`--locale zh-CN --language ts`），4970 个文件被分析，3042 条 findings（17 error / 1143 warning / 1882 info），4064 个文件因 generated/test 角色排除。
> Analysis HTML：`reference/openmausbot-analysis/analysis/repo.analysis.html`（绝对路径 `/Users/shu/Documents/bot-项目工厂/Plan-s/reference/openmausbot-analysis/analysis/repo.analysis.html`）。

## 0. 一句话结论

OpenMausBot 不是“Electron + 简单 bot 壳”，而是一个 **local-first 的 AI agent 团队运行时**（`package.json` 自述：“A local-first chat app for running a team of AI agents”），本质是 OpenClaw/Clawdbot 一脉的 fork/改名（证据：`OMB_` 环境变量前缀、`server/bot-box/`、ACP 多引擎 driver、`server/harness/` 命名）。技术栈：Node ≥24、pnpm 10.33、Electron 43、React 19、Vite 7、TypeScript。

---

## 1. 整体架构与模块边界

| 边界 | 目录 | 角色 | 说明 |
|---|---|---|---|
| Server（核心后端） | `server/`（约 2257 文件） | bot 运行时、引擎 driver、MCP、记忆、board、沙箱、浏览器/CDP、CLI | 几乎所有业务逻辑都在这里，Node/TS |
| Electron 主进程 | `electron/`（约 646 文件，`.mjs`） | 窗口壳、浏览器侧边栏、桌面/设备/计算机控制、云/团队/手机链接、更新器、托盘 | 入口 `electron/boot.mjs` → `electron/main.mjs` |
| Renderer | `src/`（`.tsx`） | React UI：`App.tsx`、`rail.tsx`（侧边栏）、`components/`、`state/`（store）、`lib/`、`locales/` | 聊天窗口、bot 面板、Computer/DesktopViewer、设置 |
| 共享代码 | `shared/` | server / renderer / electron 之间共享的类型与工具 | `shared/server-text.ts` 等 |
| 手机伴生 | `companion/`（Node） | 手机伴生 app（桥接手机端会话） | 手机配对面 |
| 连接器 | `connector/`（Docker） | 连接外部服务/agent 的 host | 手机/外设连接 |
| 中继 | `relay/`（Docker + Rust） | 中继/隧道（手机中继、egress） | `relay/rust/` |
| 云控制面 | `cloudflare/` | `composio-broker` + `control-plane`（Cloudflare Workers） | 云端控制面/MCP broker |
| 企业例外层 | `enterprise/` | 企业授权（license、workspace-access、FEATURES） | 非 Apache，见 §6 |
| 第三方 | `third_party/` + `NOTICE` + `.oss-scanner/` | 捆绑第三方代码与 SBOM | 各自保留许可证 |
| 文档站 | `apps/docs`（Next.js） | 文档站点 | |
| 手机协议 | `packages/phone-protocol` | 手机协议类型包 | 供 companion/relay 共享 |
| 技能包 | `skills/`（顶层） | `animated-avatar`、`social-posts`、`video-studio`、`phone-connection`、`data-dashboards` 等 | playbook/skill 打包形态 |

**CLI 与 MCP 控制面**：

- CLI：`server/headless/`（`server/openmausbot.ts` 为入口；`package.json` scripts 暴露 `omb`、`pair`、`mcp`、`control:omb`、`dev:server`）。headless 内含 `fleet`、`connect`、`saved-servers`、`login`、`run`、`send`、`edit`。
- MCP 控制面：`server/mcp-*`（registry/bridge/http/gate/proxy/oauth/shape）、`server/harness-mcp-proxy.ts`、`server/drivers/agents-proxy.ts`、`cloudflare/control-plane/`。
- “harness” 一词在仓库里有双重含义，务必区分：`server/harness/` 是 OpenMausBot **自己的**内部运行时 harness（HTTP 控制面 + MCP 代理，环境变量 `OMB_HARNESS_URL`），**不是** DeepSeek Harness。

---

## 2. 要保留的模块（bot 会话壳 / 浏览器侧边栏 / 虚拟机侧边栏 / bot 互聊 / 读 DSH）

| 能力 | 证据（文件/目录） |
|---|---|
| **Bot 会话壳**：新建 bot、会话机制、聊天窗口 | `server/bot-*.ts`（`bot-library.ts`、`bot-owners.ts`、`bot-profile.ts`、`bot-avatar.ts`、`bot-moves.ts`…）、`server/board/`（共享消息板 + `dispatcher.ts`）、`server/message-db.ts`（threads/sessions 持久化）、`server/bot-link/`（bot 间链接）；renderer：`src/App.tsx`、`src/rail.tsx`、`src/components/bot-panel/`（`Conversations.tsx`、`DetailsTab.tsx`、`MemoryPage.tsx`、`side-panel.ts`）、`src/components/`（`AskCard.tsx`、`AskReply.*`、`Attachment*`） |
| **动态效果** | `src/mascot-preview.tsx` + `scripts/gen-mascot-bodies.ts`（mascot 动画）、`electron/skin-overlay.cjs`（皮肤覆盖层）、`src/assets/`、`server/avatar-image.ts`；顶层 `*-preview.html` 是营销预览页（见 §3 删除） |
| **浏览器侧边栏（WebContentsView + CDP）** | `electron/browser-pane-main.mjs`（+ `browser-pane-capture/input/dialogs.mjs`）、`electron/chrome-rail.mjs`、`server/browser/`（`engines.ts`、`control.ts`、`dispatch.ts`、`pane/`、`desktop/`、`viewers/`）、`server/browser/cdp/`（`transport.ts`、`targets.ts`、`screencast.ts`、`input.ts`、`snapshot.ts`、`page.ts`…） |
| **虚拟机侧边栏（VM / 本地计算机）** | `@novnc/novnc` 依赖 + `src/novnc.d.ts`、`src/components/DesktopViewer.tsx`、`ComputerPanel.tsx`、`ComputerTab.tsx`、`LiveDesktop.tsx`、`LocalScreenPreview.tsx`、`computer-takeover.ts`、`src/local-app-window.tsx`；`server/local-apps/`（`starters.ts`、`service.ts`）、`server/headless/`（`fleet.ts`、`connect.ts`）、`server/boat.ts`（boat.dev 云 VM API，`server/boat-*` 是其生命周期） |
| **Bot 互聊（bot ↔ bot）** | `server/bot-link/`（`link.ts`、`dial.ts`、`away.ts`、`both-places.ts`、`link-state.ts`、`protocol.ts`、`link-peers.ts`）、`server/board/`（`dispatcher.ts`、`host.ts`、`state.ts`）、`electron/bot-link-main.mjs`、`electron/chat-link.mjs` |
| **读本地 DSH** | 见 §4，核心在 `server/drivers/acp/deepseek.ts` + `server/env-path.ts` |

**保留范围补充**：`server/bot-box/`（bot 执行沙箱：seccomp/egress-gate/broker/git-push-guard）是 bot 运行时的安全基座，做节点工作台时若仍要真跑 bot，应保留；`server/decider/`（room-routing / inbox-triage / turn-effort）是“消息 → 哪个 agent/模型”的路由层，可与连线图的“执行顺序”概念对齐。

---

## 3. 要删除的模块（登录 / 营销 / 手机配对 / 团队 / 云）

| 类别 | 大致涉及目录/文件 |
|---|---|
| **登录 / 账号** | `server/account-signin.ts`、`server/boat-sign-in*.ts`、`server/boat-sign-in-host.ts`、`server/bot-logins.ts`、`electron/*sign-in*.mjs`（`boat-sign-in-store.mjs`、`github-sign-in-preview` 对应）、`electron/home-window-profile.mjs`、`electron/always-on-login.*`、`electron/local-sign-in-repair.mjs` |
| **营销** | `server/postiz/`（社媒营销发布）、`server/announcements/` + 顶层 `announcements/`（releases/营销通告）、`src/*-preview.tsx`（`boat-sign-in-preview.tsx`、`cloud-buy-preview.tsx`、`onboarding-preview.tsx` 等营销预览）、`src/components/AnnouncementCard.tsx` |
| **手机配对** | `electron/phone-*.mjs`、`electron/home-pairing.mjs`、`electron/home-window-pairing.*`、`server/phones/`、`server/phone-screen/`、`companion/`、`relay/`、`connector/`、`packages/phone-protocol/`、`skills/phone-connection/`、`skills/phone-harness/` |
| **团队** | `server/team-library.ts`、`server/team-*.ts`（`team-memory.ts`、`team-private.ts`）、`server/cloud-team-*`、`electron/team-*.mjs`、`electron/org-library.mjs`、`electron/organization-*.mjs`、`src/components/TeamMapPage.tsx` |
| **云** | `server/cloud-*.ts`（`cloud-sharing.ts`、`cloud-lending-*`、`cloud-browser/`）、`electron/cloud-*.mjs`（约 60 个 cloud-* 文件）、`cloudflare/`（composio-broker + control-plane）、`server/boat.ts`+`server/boat-*`（boat.dev 云 VM，注意：若“虚拟机侧边栏”只保留本地 VNC 则可删 boat 云 VM，仅保留 `server/local-apps/` + `src/components/DesktopViewer.tsx`） |

> 说明：`enterprise/` 目录按 §6 属于“要么删掉走 OSS 版、要么保留企业功能”，与上面的删除清单性质不同。

---

## 4. DSH 端口读取（关键问题）

**结论：OpenMausBot 不读取本地 DSH 的“端口”。** 它是把本地安装的 `dsh` CLI 当作 **ACP（Agent Client Protocol，JSON-RPC 2.0 over stdio）子进程** 启动（`dsh --profile acp`），通过 stdin/stdout 走换行分隔 JSON 通信，**没有任何 TCP/HTTP 端口参与**。API key 来自 `DEEPSEEK_API_KEY` 环境变量或 `~/.dsh/.credentials.yaml` / `~/.dsh/.env`。

证据（文件:行号）：

- `server/drivers/acp/deepseek.ts:1-2` — 文件头：`DeepSeek Harness support — DeepSeek's dsh … over ACP stdio (dsh --profile acp)`。
- `server/drivers/acp/deepseek.ts:346` — `defaultCli: "dsh"`；`server/drivers/acp/deepseek.ts:341` — `driverKind: "deepseekAgent"`。
- `server/drivers/acp/deepseek.ts:376-377` — `spawnArgs: … const args = ["--profile", "acp"]`。
- `server/drivers/acp/deepseek.ts:213` — 目录探测时 `resolveCli(cli, ["--profile", "acp"], …)`。
- `server/drivers/acp/core.ts:2` — 注释：`The shared ACP (JSON-RPC 2.0 over stdio) driver`。
- `server/drivers/acp/core.ts:529` — 启动子进程：`spawnCli(launch.command, argv, { cwd, env, stdio: ["pipe", "pipe", "pipe"], … }, "bot")`。
- `server/env-path.ts:215-217` — `harnessHome(name, env) = join(userHome(env), \`.${name}\`)`，即 `harnessHome("dsh")` = `~/.dsh`（这是**主目录**，不是端口）。
- `server/drivers/acp/deepseek.ts:78-80` — `dshHome(env) = env.DSH_HOME || harnessHome("dsh", env)`。
- `server/drivers/acp/deepseek.ts:125-128` — `hasDeepSeekKey` 读取 `DEEPSEEK_API_KEY` env 或 `~/.dsh/.credentials.yaml` / `~/.dsh/.env`。
- `server/env-path.ts:387-400` — Windows `dsh.cmd` shim 解析：`DeepSeek Harness.exe --expose-internals "…\app.asar\dsh\cli.js"`；`server/env-path.test.ts:633-653` 是 Mac ASAR 解析测试。

**“端口”一词的澄清**：仓库里与 “harness + port” 相关的只有 `server/mcp-app-mounts.test.ts` 里 `harness.address().port` 和 `OMB_HARNESS_URL` —— 那是 OpenMausBot 自己的内部 harness（`server/harness/`，HTTP 控制面/MCP 代理），与 DeepSeek Harness 无关。对 `deepseek.*port` / `dsh.*port` 的 grep **无任何匹配**。

因此用户“会自动读本地 DSH 端口”的直觉基本正确、但机制不同：它**自动发现本地 `dsh` CLI + `~/.dsh` 主目录 + API key**，并走 stdio 通信，**不读端口**。

---

## 5. 卡片候选（哪些基础能力能干净拆成 ComfyUI 式卡片）

“连线 = 数据流 + 执行顺序”的映射建议：OpenMausBot 已有清晰的“输入→处理→输出”模块，且多有显式协议/类型边界，适合拆卡。

| 卡片 | OpenMausBot 等价物 | 输入 | 输出 | 参数 | 依赖 | 证据 |
|---|---|---|---|---|---|---|
| **Agent 引擎**（DSH/Claude/Grok/Kimi/Qwen/OpenCode…） | ACP driver | 会话上下文 + 工具结果 | 文本 / 工具调用 | model、reasoning_effort、凭证 | `acp/core.ts`、`procs.ts`、`env-path.ts` | `server/drivers/acp/*`、`server/drivers/builtIn.ts` |
| **MCP 服务器** | MCP registry/proxy | 工具调用 | 工具结果 | 命令或 URL、授权、schema 校验 | `mcp-bridge/registry/http/gate` | `server/mcp-*.ts`、`server/harness-mcp-proxy.ts` |
| **记忆（Memory）** | memory store/upkeep | 事实/条目、查询 | 检索到的记忆 | 层、cap、topics、forget 规则 | `message-db.ts`、`memory-store.ts` | `server/memory-*.ts`、`server/bot-memory-cap.ts`、`server/recall-memory-layers.e2e.test.ts` |
| **保存步骤 / Playbook（重放）** | saved-steps | 记录的 UI/computer 步骤 | 重放结果 | rules、dispatch、journal | `computer-client.ts`、`journal.ts` | `server/saved-steps/*` |
| **技能工作流** | skill-burger（routes/runner/executors/delegation/workflow-revisions） | 步骤定义 | 执行结果 | 路由、委托、输入重命名 | `runner.ts`、`turn-host.ts`、`desk.ts` | `server/skill-burger/*`、顶层 `skills/` |
| **例行 / Routine（调度）** | routine-holds + active-routines-context + routine-wake | cron/触发 | 执行 | 调度表、holds | `active-routines-context.ts` | `server/routine-holds.ts`、`server/active-routines-context.ts`、`electron/routine-wake.mjs` |
| **会话板（多 bot 共享会话）** | board | 消息 | 路由/回复 | 参与者、dispatcher | `message-db.ts` | `server/board/*` |
| **Bot 链接（互聊）** | bot-link | 链接请求/消息 | 跨 bot 消息 | peer、away、ack-batch | `link-state.ts`、`protocol.ts` | `server/bot-link/*` |
| **浏览器（CDP）** | browser + browser/cdp | URL/操作 | 页面快照/DOM/截图 | headless、profile、敏感词过滤 | `browser/engines.ts`、`browser/cdp/transport.ts` | `server/browser/*`、`server/browser/cdp/*`、`electron/browser-pane-*.mjs` |
| **本地应用 / VM（VNC）** | local-apps + DesktopViewer | app 启动 | 屏幕流/输入 | starter、分辨率 | `@novnc/novnc`、`server/headless/fleet.ts` | `server/local-apps/*`、`src/components/DesktopViewer.tsx`、`src/local-app-window.tsx` |
| **沙箱（Bot Box）** | bot-box | 命令 | 结果 | seccomp、egress、harness-gate | `box.ts`、`broker.ts` | `server/bot-box/*` |
| **路由决策（Decider）** | decider | 消息 | 目标 agent/模型/effort | room-routing、inbox-triage | 各 engine driver | `server/decider/*` |
| **CLI（Headless）** | headless | 命令/文件 | 文本/文件输出 | server 地址、token | `headless/*` | `server/headless/*`、`server/openmausbot.ts` |

**“routine / playbook / 工具 / 流程”对应关系小结**：

- “routine 等价物” = `server/routine-holds.ts` + `server/active-routines-context.ts` + `electron/routine-wake.mjs`（定时/调度）。
- “playbook 等价物” = `server/saved-steps/`（可重放的已保存步骤）+ `server/skill-burger/`（可组合的技能工作流，含 `workflow-revisions`）+ 顶层 `skills/`（打包成包的技能）。
- “工具 等价物” = `server/browser/*`、`server/local-apps/*`、`server/drivers/`（每个 engine 的工具面）。
- “流程 等价物” = `server/board/`（会话流转）+ `server/decider/`（路由）。

---

## 6. 许可证边界（Apache-2.0 主体 vs `enterprise/` 例外）

- **主体**：Apache License 2.0（根 `LICENSE`；`package.json` 的 `"license": "Apache-2.0"`）。
- **`enterprise/` 例外**：`LICENSING.md` 明确 —— `enterprise/` 下所有代码是 **source-available**（OpenMausBot Enterprise License，`enterprise/LICENSE`），**不是** Apache 2.0。可读、构建、评测，开发/测试可免费运行；**生产运行需机构 license key**；面向第三方 hosting 或白标需 partner agreement。功能入口在 `enterprise/FEATURES`，实现见 `enterprise/server/`（`license.ts`、`workspace-access.ts`）。
- **删掉 `enterprise/` 的后果**：剩余即 OSS 版，server 上报 `{"edition":"oss"}`，普通单机运行不变（CI 有 “open-source edition builds without enterprise/” job 证明 OSS 构建与启动）。
- **商标**：`LICENSING.md` —— “OpenMausBot”/“MausBot” 名称与 mascot 是 **Supamaus Software Private Limited** 的商标；Apache §6 不授予商标权，因此 fork 出来的产品必须**自起名**（除非另有 partner agreement）。
- **第三方**：`third_party/` + `NOTICE` + `.oss-scanner/`（SBOM），捆绑第三方软件各自保留许可证。

**对 fork 后修改/再分发的影响**：核心代码可自由 fork、修改、再分发（遵守 Apache-2.0：保留版权/许可证/NOTICE 声明）；`enterprise/` 不能当 Apache 使用（其生产功能需要 license key，若不需要企业功能，直接删除该目录即可得到干净 OSS 基线）；再分发时产品需避开 OpenMausBot/MausBot 商标（自起名）；并保留 `NOTICE` 中第三方组件信息。

---

## 附：archify 分析的结构性信号（供重构参考）

- 顶部耦合 lead：`coupling/cycle`（error）—— `electron → electron/app-install → electron` 等 57 个模块存在包级循环；`server/message-db-goals.ts ↔ server/message-db.ts` 构成模块级 import cycle；`companion/src ↔ companion/src/e2e` 循环。
- 复杂度/耦合以 warning（1143）与 info（1882）为主；error 仅 17 条，集中在 import/模块环。
- 这些环主要集中在 `electron/`（窗口壳 + app-install）与 `server/message-db*`，做 ComfyUI 式节点化时，`electron/` 里与登录/云/团队/手机相关的文件正是要删除的部分，删掉后其循环也会随之消除。

_注：本文所有路径均相对 `reference/openmausbot/` 仓库根；行号为本次浅克隆（depth 1）快照的行号。_
