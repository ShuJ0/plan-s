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

## 已删功能的残留清理（#25）

Postiz / Boat 的用户可见残留已清掉：key catalog、credential bridge、config-reload、社媒 bot 模板、
analytics allowlist、locale 里的死 `native.*` 键与 Postiz 文案都不再保留。以下三处仍出现
`postiz` / `Postiz`，都是有意保留：

- 本页「删了什么」清单里的 `server/postiz/`：记录的是已删目录，不是现存功能。
- `skills/social-posts/`（含 `SKILL.md` 与 manifest 触发词）：这是保留下来的社媒帖子预览技能，
  用 `show_html` 排版 Instagram / LinkedIn / X 等平台；它把 Postiz 当作「用户自己接的 MCP app」的名称，
  不依赖已删的 `server/postiz/` 集成。用户手动在 Apps → MCP servers 里接上 Postiz MCP 时，
  `integrationSchema` 等工具仍由该技能指引使用。
- `server/skill-social-posts.test.ts`：只测上面这个保留技能。

`src/locales/source-hashes.json` 仍留有已删键的历史哈希：它是逐语言翻译基线的记录，按生成脚本的约定
不随删键手改（`node scripts/generate-locale.mjs --check` 会忽略已不在英文源里的键）。

## 许可证与商标

- 主体 Apache-2.0；`enterprise/` 已删除，本目录不含企业例外代码。
- fork 产品需**自起名**，避开 OpenMausBot / MausBot 商标（Apache-2.0 不授予商标权）。
