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
`pnpm test`（vitest、electron node tests、packaged server smoke）可运行，基线用例已全绿；#38 修正了原先
4 条预存在失败（`scripts/docker-image.test.ts`、`scripts/server-installer.test.ts`、`server/request-auth.test.ts`、
`server/cli-lifecycle.test.ts`），均按当前「无 Cloud / 无 phone companion」架构收口。全量测试仍受宿主
SIGKILL 限制（见 #27）；验收以相关子集和 electron node tests 为准。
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

Help Center / approval-levels 指向 `ShuJ0/plan-s` 的 `docs/`；仓库公开后 Help Center 可匿名读取，但 `docs/approval-levels.md` 不存在，approval-levels 链接仍 404（文档内容尚未补，与发布链路无关）。
`src/lib/app-links.ts` 导出的链接集合由 `src/lib/app-links.test.ts` 钉住；组件或服务器下发的 URL 不在该测试范围内。

### 自动更新的真实状态（重要）

`ShuJ0/plan-s` 已公开并发布了首个 release **[v0.1.196](https://github.com/ShuJ0/plan-s/releases/tag/v0.1.196)**（Windows + Linux；macOS 从源码构建，见 ADR-0005）。因此：

- raw 文件可匿名读取：`main/workbench/deploy/install.sh`、`main/workbench/deploy/podman/install.sh`、`main/workbench/deploy/box/prepare-host.sh` 与 `main/workbench/deploy/box/profiles/` 下的两个沙箱 profile、`main/workbench/server/model-manifest/model-manifest.json` 都不需要 GitHub 账号或 token。安装器按已安装版本的 tag（没有就退回 `main`）从同一个公开树取 `update.sh`、`update-runner.sh`、`compose.box.yaml` 和沙箱 profile；应用仍带随包的 `BUNDLED_MODEL_MANIFEST`，raw 清单读不到时继续用它。
- release 资产可匿名读取：`latest.yml`、`latest-linux.yml`、`/releases/latest/download/Workbench-setup.exe` / `Workbench.AppImage` / `Workbench-amd64.deb` / `Workbench-x86_64.rpm`。安装器与 Windows/Linux 自动更新都从这些公开链接取版本；`latest-mac.yml` 不存在，这是 ADR-0005 的设计结果，不是缺资产。
- `channels/stable.json` 已由首次 Promote to stable 创建：`version: 0.1.196`，镜像 `ghcr.io/shuj0/workbench@sha256:2147628d...`（linux/amd64 + linux/arm64）；`stable`、`latest`、`v0.1.196` 三个 tag 指向同一 digest。自托管服务器读这个文件取版本，不需要 token。
- 自托管 Docker/Podman 的默认镜像为 `ghcr.io/shuj0/workbench`（`deploy/install.sh`、`compose.yaml`、`deploy/podman/install.sh` 与 `docker.yml` 的发布端一致），可匿名拉取。Cloud home 镜像（`-cloud-home`）已随 cloud-home 栈退役，见 [ADR-0004](../docs/adr/0004-cloud-home-image-retired.md)。
- 结论：安装/升级链路已可用；Windows/Linux 自动更新可用。macOS 没有官方二进制与自动更新，按下方「打包」从源码构建。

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

- 仓库里 `notarize: false`；正式签名 + 公证只在 5 个 Apple secrets 齐全时由 `.github/workflows/release.yml`
  的 mac job 做，默认跳过。本机不配置证书时 electron-builder 会跳过签名（`CSC_IDENTITY_AUTO_DISCOVERY=false`
  可显式跳过）。
- 未签名的 app/dmg 首次打开会被 Gatekeeper 拦：右键「打开」，或 `xattr -dr com.apple.quarantine <path>`。
  未签名产物仅供本机验收，不要分发。
- `electron-builder.yml` 的 `publish.owner/repo` 指向 `ShuJ0/plan-s`；`app-update.yml` 指向的 feed 由
  v0.1.196 release 提供：Windows/Linux 有 `latest.yml` / `latest-linux.yml`；macOS 没有签名就不生成
  `latest-mac.yml`（ADR-0005），自动更新只对 Windows/Linux 生效。
- 图标按 #34 要求保持上游原样，不在本次改名范围内（所有图标文件相对 `0613032` 零改动）；`build/icon.svg` 与 `public/app-icon.svg` 的 `<title>` 仍是上游名，属 ADR 0002 白名单。

### 冷启动验收（需可见窗口，人工一步）

施工与 CI 都不允许打开 GUI，所以「产物能冷启动出主窗口」留作人工验收：

1. `open release/mac-arm64/Workbench.app`
2. 确认工作台主窗口出现（不是只有启动画面或空白）。

代码侧依据：#23 的 `electron/startup-window.mjs`（冷启动恢复主窗口）+ `electron/startup-window.node-test.mjs`；
打包产物已实测 `app.asar` 含 `electron/main.mjs` 与 `electron/startup-window.mjs`，且 `main.mjs` 有接线。

## 性能基线（S0）

S0 的四个读数（CI、本机全量测试、冷启动、首屏/首个 token）由同一脚本采样，输出一份可比的 JSON 和一张火焰图：

```sh
cd workbench
pnpm install --frozen-lockfile
gh auth login

node --experimental-strip-types scripts/bench-baseline.ts \
  --out ../docs/perf-baseline.json \
  --flame-out ../docs/perf-baseline-flamegraph.svg
```

不跑全量测试或没有 Chrome 时用 `--skip-tests` / `--skip-ui`；复用一次 UI 结果用 `--desktop <json>`。
结果与口径见 [`docs/perf-baseline.md`](../docs/perf-baseline.md)。

## Linux（Ubuntu 24.04 x64）安装与升级验收（#43）

`.deb` / `.rpm` / AppImage 只能在 Linux 上构建（本机 macOS 没有 dpkg/rpm，也没有 Docker）；
#34 收口时的 Linux 产物并不来自本机。本票补的是**真实安装、同包名升级、卸载**的验收脚本，
它可以在任意 Ubuntu 24.04 x86_64 主机或容器里以 root 直接运行：

```sh
cd workbench
pnpm install --frozen-lockfile
pnpm build:cua:linux          # 无网络时用 pnpm build:cua:linux:offline + pnpm package:linux:offline
pnpm package:linux
sudo apt-get update
sudo apt-get install -y apparmor rpm desktop-file-utils xvfb dbus-x11
sudo node scripts/smoke-linux-install.mjs \
  release/Workbench-<version>-amd64.deb \
  release/Workbench-<version>-x86_64.rpm
```

`pnpm smoke:linux-install` 是同一个脚本；root 下用 `sudo node` 更稳，免得 pnpm 丢环境。
脚本的可移植规则在 `scripts/linux-install-acceptance.mjs`，两条 lane（DEB / RPM），
每条都覆盖全新安装、同包名升级和卸载：

- **DEB**：`dpkg -i` 全新安装 → 断言包名仍是 `openmausbot`、版本正确、`/opt/Workbench/openmausbot` 可执行、
  `/usr/share/applications/com.shuj0.workbench.desktop` 是 `Name=Workbench` / `Exec=/opt/Workbench/openmausbot %U` /
  `StartupWMClass=com.shuj0.workbench` / `MimeType` 同时注册 `workbench` 与 `openmausbot` 两个 scheme，
  `app.asar` 里的 launcher 标记为 `X-Workbench-LocalApp`（同时保留 `X-OpenMausBot-LocalApp` 兼容读取），
  `~/.workbench` 的预置文件未被改动或删除，再用 `scripts/smoke-linux-package.mjs` 的单 lane 启动并断言窗口标题是
  `Workbench` → `dpkg --purge` → 包记录、`/opt/Workbench`、desktop entry、图标都消失，预置文件仍在。
- **同包名升级**：先装一个 `0.1.7` 的合成旧包（`0775` 目录、旧 `openmausbot.desktop`、旧 `openmausbot`），
  再 `dpkg -i` 新包 / 用 `rpm -U` 升级新包；断言只剩一条包记录、版本是新版本、旧文件被替换、预置文件未变，
  然后卸载并再次检查预置文件。
- **数据目录检查的范围**：只比对运行前已存在的文件；窗口标题 lane 会让应用写出缓存/日志等运行期文件，
  新增文件不在检查范围内，避免 Linux lane 因真实运行产物而误报。
- **RPM**：先 `rpm -i` 全新安装，同样用启动 lane 断言窗口标题是 `Workbench`；随后 `rpm -e`，再做同包名
  `rpm -U` 升级与卸载。两种格式装出的 `/opt/Workbench` 布局相同，复用同一个启动 lane。

**依赖处理（Ubuntu 上的真实约束）**：DEB lane 先读产物自己的 `Depends`（`dpkg-deb --field`），
声明里必须含 `apparmor`；缺的包用 `apt-get install -y --no-install-recommends` 补齐后再 `dpkg -i`——
最小 runner/容器里 `libsecret-1-0`、`libxss1` 等不一定在，缺了 `dpkg -i` 会停在未配置状态，postinst 不会跑。
RPM lane 用 `rpm -qpR` 断言产物声明了 Fedora 需要的 8 个依赖（`gtk3`、`libnotify`、`nss`、
`libXScrnSaver`、`libXtst or libXtst6`、`xdg-utils`、`at-spi2-core`、`libuuid or libuuid1`）。
但 Ubuntu 的 rpm 数据库不认识 dpkg 装的系统包，直接 `rpm -i` 必然报缺依赖，所以脚本在 Ubuntu 上
用 `--nodeps` 装（依赖声明由静态断言覆盖）；在 Fedora 上设 `OMB_RPM_RESOLVE_DEPS=1` 让 rpm 正常解析。

旧版本用合成包而不是下载历史 release：`ShuJ0/plan-s` 还没有带 Linux 产物的 release，CI 里取不到旧产物。
合成包只用同包名、旧版本号和旧品牌 desktop entry，升级路径与真实旧包一致（见 `docs/adr/0003-linux-package-acceptance.md`）。

本机（macOS）能执行的部分：

```sh
cd workbench
pnpm exec vitest run scripts/linux-install-acceptance.test.ts
node scripts/smoke-linux-install.mjs --dry-run <deb> <rpm>   # 路径可不存在；只打印计划与缺失工具，不需要 root
```

**CI 现状（重要）**：16 个 workflow 已在仓库根 `.github/workflows/`（GitHub 只读取这里），
`workbench/.github/workflows/` 不再存在。5 个引用已删除的 connector/relay/docs/enterprise 目录的死
workflow（`connector-e2e.yml`、`connector-release.yml`、`relay-image.yml`、`docs.yml`、
`contributors.yml`）已删除。会 checkout 仓库的 workflow/job 默认在 `workbench/` 执行
（`defaults.run.working-directory: workbench`）；`pnpm/action-setup` 指定 `workbench/package.json`，
`actions/setup-node` 指定 `workbench/pnpm-lock.yaml`。没有 checkout 的 job 在仓库根运行（有的显式设
`working-directory: .`；`ci-stop-closed.yml` 和 `sync-published-release.yml` 没有 checkout，也没有需要
该 package 的 run 步骤）。
artifact 路径、Docker build context、`on.*.paths` 过滤器和 Windows 绝对路径已按 monorepo 修正；
`ci.yml` 的 `Select checks` 在仓库根运行 `node workbench/scripts/ci-scope.mjs`，`ci-scope.mjs` 会识别
`workbench/package.json` 布局、剥掉 `workbench/` 前缀，并把 `.github/**` 归为只跑 static 的 `ci-config`。

**GitHub 侧现状**：PR #48 合并后，`gh workflow list` 显示 16 个 workflow 全部 active；
`release.yml` / `docker.yml` / `package-linux.yml` / `package-win.yml` 均已注册（是否被真实 dispatch
仍以各票的发布验收为准）。首次真实 CI 跑通了 preflight、typecheck + build、macOS smokes、Windows CUA、
packaged server、behavior evals、browser identity/driver、npm package；4 个 vitest shard、package-linux
的 heap OOM 与 renderer smoke 的失败已在 #49 修复（本地 27 个文件、index/team/misc/ACP 套件全绿），
package-linux 补 6GB heap，renderer 改 Details tab / DOM 选择。GitHub Actions 随后因账户计费或
spending limit 无法启动 job，所以还没有 ci.yml 全绿证据；恢复后需重跑。Server installer 在
Ubuntu 22.04/24.04 上完成真实 install + profile + prepare-host + sandbox + HTTPS + uninstall；
最后拉旧 GHCR 镜像被拒属 #40。当前仍不能当成 CI 已全绿。

**CI 接线（已验证）**：`.github/workflows/package-linux.yml` 的 `package` job 现在以 root 跑完整验收，
run [48102447426](https://github.com/ShuJ0/plan-s/actions/runs/48102447426)（2026-12-08 UTC）整体 `success`。
步骤 "Accept a real DEB/RPM install, same-name upgrade, and uninstall" 排在 `/opt` 父目录检查之后、
in-place DEB smoke 之前；脚本自己安装并 purge/erase 两种包，所以后面的 `smoke-deb-upgrade.mjs` 仍从
“未安装”开始。job `timeout-minutes` 从 30 提到 45。`release.yml` 的 `linux` 与 `ci.yml` 的
`package-linux` 两个 job 仍未接这一步（本票只改 `package-linux.yml`）。

这次 run 的验收结果：DEB lane（全新 `dpkg -i`、窗口标题启动、`0.1.7` → `0.1.196` 升级、purge）与
RPM lane（全新 `rpm -i`、窗口标题启动、`0.1.7` → `0.1.196` `rpm -U`、`rpm -e`）全部通过，日志末行是
`[smoke-linux-install] OK: openmausbot 0.1.196 fresh-installed, upgraded from 0.1.7, and uninstalled as Workbench; .workbench survived`
（`~/.workbench` 的预置文件全程未变）。同 run 里 `smoke-deb-upgrade.mjs`、`smoke:deb-command`、
installed-browser smoke 与 `smoke:linux-package` 也通过。

真实行为修正（初版文档写错的地方）：

- Ubuntu/Debian 的 `rpm` 会打印 "RPM should not be used directly install RPM packages, use Alien instead!"，
  但它只是警告，事务仍会执行；Debian 的 `rpmdb-in-home.patch` 把默认数据库放到 `~/.rpmdb`。脚本给
  `rpm --initdb/-i/-U/-e/-q` 统一传临时 `--dbpath`，否则安装和查询会因 `HOME` 不同落在不同数据库。
- 合成旧 RPM 的安装也要 `--nodeps`：rpmbuild 会给 fixture 的脚本文件加 `Requires: /bin/sh`，Ubuntu 的
  rpm 数据库不认识 dpkg 装出来的 `/bin/sh`。真实包与旧包的全部 rpm 事务都用 `--nodeps`（Fedora 上可用
  `OMB_RPM_RESOLVE_DEPS=1` 走正常解析）。
- Ubuntu 24.04 的 t64 重命名（`libgtk-3-0t64` / `libatspi2.0-0t64` Provide 旧名）由脚本按 `Provides`
  判断已安装，避免 apt 已选中 provider 后仍被判成缺依赖。

同一 job 的 "Prove an AppImage update lands on the launched path" 需要真实发布 feed：本次 run 里
`latest-linux.yml` 是 404（还没有 Linux release），步骤写出
`##[notice]No published Linux release feed at https://github.com/ShuJ0/plan-s/releases/latest/download/latest-linux.yml (needs #39).`
并跳过，没有运行 `pnpm smoke:linux-update`；首个 Linux release 之后它才会真正执行。

**仍未覆盖（不要当成已验证）**：

- Fedora 上的 `dnf install` 与不带 `--nodeps` 的 `rpm -i`：本次 CI 证据只来自 Ubuntu 24.04，Ubuntu 的
  rpm 数据库无法解析 Fedora 包依赖（本票发现并记录的阻塞点）。
- 真实 GNOME/Wayland 会话里的启动与 CUA 行为（仍按 CONTRIBUTING 的 Ubuntu release checklist 人工验收）。
- AppImage 发布 feed 的差分更新：本次被跳过，等待首个 Linux release（#39）。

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
