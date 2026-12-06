# workbench — OpenMausBot 拆解后的保留代码（pruned fork）

我们需要的部分（保留模块）的完整源码，从 OpenMausBot 全量 clone 中拆出来。

## 基线

- 上游：`milind-soni/OpenMausBot`（Electron + TypeScript，主体 Apache-2.0，`enterprise/` 例外）
- 基提交：`f72c0581f2ba3f580129ae3d10eb51da5e3b2ff2`
- 本目录 = 上游工作树（含我们的画布原型改动）**删除「不要的部分」后的结果**，约 8544 个源文件。

## 删了什么（#1 决策）

- **整目录**：`companion/`（手机伴生）、`connector/`、`relay/`、`cloudflare/`（云控制面）、`enterprise/`（企业例外）、`apps/`（文档站）、`announcements/`、`server/phones/`、`server/phone-screen/`、`server/postiz/`（社媒营销）、`server/announcements/`、`server/cloud-browser/`、`packages/phone-protocol/`、`skills/phone-connection/`、`skills/phone-harness/`。
- **文件**：`server/cloud-*.ts`、`server/boat*.ts`（boat.dev 云 VM）、`server/team-*.ts`、`server/account-signin.ts`、`server/bot-logins.ts`、`electron/cloud-*.mjs`、`electron/phone-*.mjs`、`electron/team-*.mjs`、`electron/org-*.mjs`、`electron/*sign-in*.mjs`、`electron/home-pairing*.mjs`、`electron/home-window-*.mjs`、`electron/always-on-login.*`、`src/*-preview.tsx`（营销预览）、根目录 `*-preview.html`。
- 复制时排除了 `node_modules/`、`dist/`、`build/`、`docs/`（营销截图）、`.git/`。其中 `build/` 的打包资源（图标、macOS entitlements、dmg 背景、Linux 安装钩子）已按 #24 从上游参考补回，否则 electron-builder 无法出包。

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

## 打包（macOS，未签名链路仅 arm64）

打包在 `workbench/` 下执行，需要 macOS + Xcode 命令行工具（`swiftc`，构建语音助手）与网络
（首次打包下载 Electron、cloudflared、浏览器引擎、DuckDB/CUA 原生包；之后走缓存）。

```sh
pnpm install --frozen-lockfile
pnpm package:prepare   # tsc ×2 + Vite → dist、dist-server、updater、android-tools、cloudflared、browser、duckdb
pnpm package:mac       # package:prepare + 语音助手 + CUA + electron-builder --mac（dmg + zip，两架构）
```

没有 Apple Developer ID 的本机用未签名链路（#24 收口时实测）。`package:mac:dir` 固定 `--arm64`，
产物是**未签名 arm64**，不是通用包；要 x64 或两架构包用 `pnpm package:mac`（本机无证书时同样未签名）：

```sh
# 未签名 arm64 .app（最快）
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir
# 未签名 arm64 .dmg
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dmg --arm64 --publish never
```

`package:prepare` 由保留功能各自的步骤组成，删掉的是指向已删 `companion/` 的 `build:companion`：

| 步骤 | 产物 | electron-builder 去向 |
| --- | --- | --- |
| `build` | `dist/` | `Resources/ui/` |
| `build:server` | `dist-server/` | `Resources/server/` |
| `build:updater` | `electron/vendor/electron-updater.cjs` | `app.asar` |
| `build:android-tools` | `dist-native/android-platform-tools/` | `Resources/android-platform-tools/` |
| `build:cloudflared` | `dist-native/cloudflared/{darwin-arm64,darwin-x64}/` | `Resources/cloudflared/` |
| `build:browser` | `dist-native/browser/{darwin-arm64,darwin-x64}/` | `Resources/browser-engine/` |
| `build:duckdb` | `dist-native/duckdb/{darwin-arm64,darwin-x64}/node_modules/` | `Resources/duckdb/node_modules/` |
| `build:speech` | `electron/resources/OpenMausBot Speech.app` | `Resources/OpenMausBot Speech.app` |
| `build:cua` | `dist-native/{arm64,x64}/{cua-driver,cua-sdk}/` | `Resources/cua-driver`、`Resources/cua-sdk/` |

产物（`directories.output: release`，版本号取 `package.json`）：

- `release/mac-arm64/OpenMausBot.app` —— 未签名 arm64 `.app`，实测 783 MB
- `release/OpenMausBot-<version>-arm64.dmg` —— 未签名 arm64 dmg，实测 310 MB（另有 `.blockmap`、`latest-mac.yml`）
- `pnpm package:mac` 另出 `release/mac/OpenMausBot.app`（x64）与两架构的 dmg/zip

`Resources/` 应含：`ui/`、`server/`、`skills/`、`cua-driver`、`cua-sdk/`、`browser-engine/`、
`duckdb/node_modules/`、`cloudflared/`、`OpenMausBot Speech.app`、`android-platform-tools/`、`licenses/`；
`app.asar` 内应含 `electron/boot.mjs`、`electron/main.mjs`、`electron/startup-window.mjs`。
无头自查：

```sh
ls release/mac-arm64/OpenMausBot.app/Contents/Resources
pnpm test:packaged-server   # 用打包后的 dist-server 起真服务
```

### 未签名 / 公证限制

- 仓库里 `notarize: false`；正式签名 + 公证由 `.github/workflows/release.yml` 的发布 lane 手动做，
  本机不配置证书时 electron-builder 会跳过签名（`CSC_IDENTITY_AUTO_DISCOVERY=false` 可显式跳过）。
- 未签名的 app/dmg 首次打开会被 Gatekeeper 拦：右键「打开」，或 `xattr -dr com.apple.quarantine <path>`。
  未签名产物仅供本机验收，不要分发。
- `electron-builder.yml` 的 `publish.owner/repo` 仍指上游 `milind-soni/OpenMausBot`（#24 不改），
  因此 `app-update.yml` 与 `latest-mac.yml` 也指上游；自动更新在改名/换仓前不可用。

### 冷启动验收（需可见窗口，人工一步）

施工与 CI 都不允许打开 GUI，所以「产物能冷启动出主窗口」留作人工验收：

1. `open release/mac-arm64/OpenMausBot.app`
2. 确认工作台主窗口出现（不是只有启动画面或空白）。

代码侧依据：#23 的 `electron/startup-window.mjs`（冷启动恢复主窗口）+ `electron/startup-window.node-test.mjs`；
打包产物已实测 `app.asar` 含 `electron/main.mjs` 与 `electron/startup-window.mjs`，且 `main.mjs` 有接线。

## 已删功能的残留清理（#25）

Postiz / Boat 的用户可见残留已清掉：key catalog、credential bridge、config-reload、社媒 bot 模板、
analytics allowlist、locale 里的死 `native.*` 键与 Postiz 文案都不再保留。仍出现 `postiz` / `Postiz` 的
位置都有意保留：

- 本页「删了什么」清单里的 `server/postiz/`：记录的是已删目录，不是现存功能（README 自身也因此被扫到）。
- `skills/social-posts/`（含 `SKILL.md` 与 manifest 触发词）：这是保留下来的社媒帖子预览技能，
  用 `show_html` 排版 Instagram / LinkedIn / X 等平台；它把 Postiz 当作「用户自己接的 MCP app」的名称，
  不依赖已删的 `server/postiz/` 集成。用户手动在 Apps → MCP servers 里接上 Postiz MCP 时，
  `integrationSchema` 等工具仍由该技能指引使用。
- `server/skill-social-posts.test.ts`：只测上面这个保留技能。
- `src/locales/native-keys.test.ts`、`src/components/keys/key-catalog.test.ts`、`src/lib/analytics-allowlist.test.ts`、
  `src/lib/ready-bots.test.ts`：分别断言 Postiz 的 locale 键、key catalog 行、credential 名与 bot 模板确已不存在，
  防止它们悄悄接回来。

`src/locales/source-hashes.json` 仍留有已删键的历史哈希：它是逐语言翻译基线的记录，按生成脚本的约定
不随删键手改（`node scripts/generate-locale.mjs --check` 会忽略已不在英文源里的键）。

## 许可证与商标

- 主体 Apache-2.0；`enterprise/` 已删除，本目录不含企业例外代码。
- fork 产品需**自起名**，避开 OpenMausBot / MausBot 商标（Apache-2.0 不授予商标权）。
