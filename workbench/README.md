# workbench — OpenMausBot 拆解后的保留代码（pruned fork）

我们需要的部分（保留模块）的完整源码，从 OpenMausBot 全量 clone 中拆出来。

## 基线

- 上游：`milind-soni/OpenMausBot`（Electron + TypeScript，主体 Apache-2.0，`enterprise/` 例外）
- 基提交：`f72c0581f2ba3f580129ae3d10eb51da5e3b2ff2`
- 本目录 = 上游工作树（含我们的画布原型改动）**删除「不要的部分」后的结果**，约 8544 个源文件。

## 删了什么（#1 决策）

- **整目录**：`companion/`（手机伴生）、`connector/`、`relay/`、`cloudflare/`（云控制面）、`enterprise/`（企业例外）、`apps/`（文档站）、`announcements/`、`server/phones/`、`server/phone-screen/`、`server/postiz/`（社媒营销）、`server/announcements/`、`server/cloud-browser/`、`packages/phone-protocol/`、`skills/phone-connection/`、`skills/phone-harness/`。
- **文件**：`server/cloud-*.ts`、`server/boat*.ts`（boat.dev 云 VM）、`server/team-*.ts`、`server/account-signin.ts`、`server/bot-logins.ts`、`electron/cloud-*.mjs`、`electron/phone-*.mjs`、`electron/team-*.mjs`、`electron/org-*.mjs`、`electron/*sign-in*.mjs`、`electron/home-pairing*.mjs`、`electron/home-window-*.mjs`、`electron/always-on-login.*`、`src/*-preview.tsx`（营销预览）、根目录 `*-preview.html`。
- 复制时排除了 `node_modules/`、`dist/`、`build/`、`docs/`（营销截图）、`.git/`。

## 保留了什么（#1 决策）

会话壳（`src/components/bot-panel/` + `server/board/` + `server/message-db.ts`）、节点画布（`src/components/bot-panel/CanvasPage.tsx` + `canvas-proto/`）、浏览器侧边栏（`server/browser/cdp/`）、VM/本地机侧边栏（`server/local-apps/` + `src/components/DesktopViewer.tsx`）、bot 互聊（`server/bot-link/`）、路由决策（`server/decider/`）、ACP 引擎驱动（`server/drivers/acp/`）、MCP（`server/mcp-*.ts`）、记忆（`server/memory-*.ts`）、动态效果（`src/mascot-preview.tsx` + `scripts/gen-mascot-bodies.ts`）。

## 状态：**结构已拆开，typecheck + 测试已收口**

指向已删模块的引用已逐处清理（#14）：`pnpm typecheck`（src 与 server 两个 tsconfig）0 错误，
`pnpm test`（vitest、electron node tests、packaged server smoke）可运行且全绿。
保留功能里被连带裁掉的部分（引擎登录、MCP OAuth 登录、部门/分组对话框、sign-in 卡）已从上游恢复。
接下来是画布/卡片/执行器的施工票（#15–#18）。

**留下的云端 / 手机兼容 stub 逐个有结论（#26）**：见 [`../docs/adr/0001-cloud-seam-and-compat-stubs.md`](../docs/adr/0001-cloud-seam-and-compat-stubs.md)。
一句话：都**保留为 seam 并补了测试**（Cloud 出借闸门 fail-open、团队建 bot 空壳 fail-closed、`/provide` 503
兼容回执、`places-together` / `place-chat` 的类型化禁用态、`computer-sharing.mjs` 的 Cloud 半边默认关闭），
只有 `src/lib/e2e/*` 的握手覆盖缺口是**接受并记录**。本构建里这些功能**均不可用**。

## 许可证与商标

- 主体 Apache-2.0；`enterprise/` 已删除，本目录不含企业例外代码。
- fork 产品需**自起名**，避开 OpenMausBot / MausBot 商标（Apache-2.0 不授予商标权）。
