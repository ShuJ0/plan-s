# workbench — 工作台（Workbench）

个人模块化参数化工作台的桌面端源码：从上游桌面客户端拆出、按 #1 决策裁剪后的保留模块。

## 基线

- 上游基线：一个 Apache-2.0 的 Electron + TypeScript 桌面客户端（只读参考克隆在 `reference/openmausbot`）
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
`pnpm test`（vitest、electron node tests、packaged server smoke）可运行，但当前仍有 4 个**预存在**失败（非本票引入）：
`scripts/docker-image.test.ts` 的 cloud-home 子环境 stub、`scripts/server-installer.test.ts` 读取 #1 已删除的
`connector/install.sh`、`server/request-auth.test.ts` 的 companion 变更期望、`server/cli-lifecycle.test.ts` 的
phone 指示文案。全量测试仍受宿主 SIGKILL 限制（见 #27）；验收以相关子集和 electron node tests 为准。
保留功能里被连带裁掉的部分（引擎登录、MCP OAuth 登录、部门/分组对话框、sign-in 卡）已从上游恢复。
接下来是画布/卡片/执行器的施工票（#15–#18）。

**留下的云端 / 手机兼容 stub 逐个有结论（#26）**：见 [`../docs/adr/0001-cloud-seam-and-compat-stubs.md`](../docs/adr/0001-cloud-seam-and-compat-stubs.md)。
一句话：都**保留为 seam 并补了测试**（Cloud 出借闸门 fail-open、团队建 bot 空壳 fail-closed、`/provide` 503
兼容回执、`places-together` / `place-chat` 的类型化禁用态、`computer-sharing.mjs` 的 Cloud 半边默认关闭），
只有 `src/lib/e2e/*` 的握手覆盖缺口是**接受并记录**。本构建里这些功能**均不可用**。

## 改名与运行时身份（#34）

产品的显示名与运行时身份统一为 Workbench / 工作台：

- **appId** `com.shuj0.workbench`（`desktopName` `com.shuj0.workbench.desktop`；CUA、语音助手、通知与 Linux desktop entry 跟随）。
- **深链** `workbench://` 为主；过渡期同时注册并解析旧 `openmausbot://`（旧聊天里的链接仍然可用），新生成的链接只写新 scheme。
- **数据目录** `~/.workbench`（Electron `userData` = `<appData>/workbench`）。首次启动时，新目录不存在而旧 `~/.openmausbot` / `<appData>/openmausbot` 存在，就把旧目录**复制**到 staging 后原子改名到新路径，**旧目录原地保留**，供回滚的旧版本直接启动。复制/落位失败时桌面继续用旧目录（下次启动重试），服务端启动报错，不会用空目录顶替旧数据；两边都在时同样保留旧目录、绝不删除。`OMB_DATA_DIR` 仍然优先，且**显式设置时不做旧目录迁移**（桌面租约也一样）。
- **启动器标记** macOS `WorkbenchLocalApp`、Linux `X-Workbench-LocalApp`。安装器识别旧标记的 launcher，并在下一次安装时改写为新标记。
- **npm 包** `@shuj0/workbench`；CLI 二进制名仍是 `openmausbot`（历史命令，保留），`OMB_*` 环境变量前缀也保留为兼容前缀。
- **更新/发布源** 指向自有仓库 `ShuJ0/plan-s`。Windows 浏览器引擎冷启动修复所钉的上游二进制是唯一保留的上游 release asset，逐项理由见 ADR。

迁移步骤、回滚方式、每个保留的上游字样（LICENSE/NOTICE、third_party、图标、旧 fixture、旧 scheme/标记的兼容读取）都逐项列在
[`../docs/adr/0002-upstream-references.md`](../docs/adr/0002-upstream-references.md)。

### 上游运营入口（#44）

`openmausbot.com` 的 docs / pricing / accounts / cloud / relay 不再作为用户可见入口：

- `src/lib/app-links.ts` 只导出本仓库、自有 releases、Discord 与许可/审批文档链接；Docs、Pricing、Privacy Docs 与 Cloud Plan 常量已删除。
- Passkey 提示、隐私开关、首启欢迎里的 docs/privacy 链接、Bot 限额弹窗的“Open the Plan page”均改为应用内本地说明。
- What's new 的 Cloud/Team 网站按钮移除；team invite 仍使用服务器下发的团队页地址，不是硬编码上游域。
- 保留的运行期上游端点（accounts 控制面、cloud 反馈上报、relay 传输、companion broker）不是用户点击的链接，逐项理由与白名单见 ADR。

Help Center / approval-levels 仍指向本仓库 `docs/`；仓库公开前这些链接不可读，这是发布链路的已知缺口（见上文与 ADR）。
链接集合由 `src/lib/app-links.test.ts` 钉住：任何指向 `openmausbot.com` 的用户可见地址都会让该测试失败。

### 自动更新的真实状态（重要）

`ShuJ0/plan-s` 是**私有仓库**，且目前**没有任何 release**。因此：

- 打包产物里的 `app-update.yml` 指向 `ShuJ0/plan-s`，但未认证请求读不到私有仓库的 release；`latest*.yml` 与 `channels/stable.json` 在首个 release 发布前都不存在。
- 在发布首个 release（并让安装者具备仓库读取权限）之前，检查更新会得到“无更新 / 读取失败”，不会再把用户带到上游；自动更新不会静默降级为别的源。
- AppImage 等 `/releases/latest/download/...` 稳定链接同样要等首个 release 才有内容。
- 自托管 Docker/Podman 的默认镜像为 `ghcr.io/shuj0/workbench`（`deploy/install.sh`、`compose.yaml`、`deploy/podman/install.sh` 与 `docker.yml` 的发布端一致）；当前镜像尚未发布。私有仓库的 GHCR 包也会拒绝匿名拉取（401），所以自托管安装要么把包公开，要么在部署机上 `docker login ghcr.io`（或用本地构建的镜像）。
- `raw.githubusercontent.com/ShuJ0/plan-s` 的 installer / `stable.json` 链接要求仓库公开；仓库仍私有时，`curl` 安装需要可读的仓库或本地副本。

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
| `build:speech` | `electron/resources/Workbench Speech.app` | `Resources/Workbench Speech.app` |
| `build:cua` | `dist-native/{arm64,x64}/{cua-driver,cua-sdk}/` | `Resources/cua-driver`、`Resources/cua-sdk/` |

产物（`directories.output: release`，版本号取 `package.json`）：

- `release/mac-arm64/Workbench.app` —— 未签名 arm64 `.app`，实测 783 MB
- `release/Workbench-<version>-arm64.dmg` —— 未签名 arm64 dmg，实测 310 MB（另有 `.blockmap`、`latest-mac.yml`）
- `pnpm package:mac` 另出 `release/mac/Workbench.app`（x64）与两架构的 dmg/zip

`Resources/` 应含：`ui/`、`server/`、`skills/`、`cua-driver`、`cua-sdk/`、`browser-engine/`、
`duckdb/node_modules/`、`cloudflared/`、`Workbench Speech.app`、`android-platform-tools/`、`licenses/`；
`app.asar` 内应含 `electron/boot.mjs`、`electron/main.mjs`、`electron/startup-window.mjs`。
无头自查：

```sh
ls release/mac-arm64/Workbench.app/Contents/Resources
pnpm test:packaged-server   # 用打包后的 dist-server 起真服务
```

### 未签名 / 公证限制

- 仓库里 `notarize: false`；正式签名 + 公证由 `.github/workflows/release.yml` 的发布 lane 手动做，
  本机不配置证书时 electron-builder 会跳过签名（`CSC_IDENTITY_AUTO_DISCOVERY=false` 可显式跳过）。
- 未签名的 app/dmg 首次打开会被 Gatekeeper 拦：右键「打开」，或 `xattr -dr com.apple.quarantine <path>`。
  未签名产物仅供本机验收，不要分发。
- `electron-builder.yml` 的 `publish.owner/repo` 指向 `ShuJ0/plan-s`；因为仓库私有且尚无 release，
  `app-update.yml` / `latest-mac.yml` 的自动更新在首个 release 前不可用（见上文「自动更新的真实状态」）。
- 图标按 #34 要求保持上游原样，不在本次改名范围内（所有图标文件相对 `0613032` 零改动）；`build/icon.svg` 与 `public/app-icon.svg` 的 `<title>` 仍是上游名，属 ADR 0002 白名单。

### 冷启动验收（需可见窗口，人工一步）

施工与 CI 都不允许打开 GUI，所以「产物能冷启动出主窗口」留作人工验收：

1. `open release/mac-arm64/Workbench.app`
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
- 上游品牌与图标仅作对照；本 fork 已改名 Workbench/工作台，图标按需自行替换（Apache-2.0 不授予商标权）。
