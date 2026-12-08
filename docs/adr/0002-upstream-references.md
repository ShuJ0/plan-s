# ADR-0002 · 上游 OpenMausBot 痕迹白名单与运行时身份迁移

- **Status**: Accepted
- **Date**: 2026-12-06
- **Ticket**: #34（承接 #32「显示层改名 Workbench / 工作台」）；#44（收敛上游运营域名）
- **范围**: `workbench/` 全部源码、脚本、workflow、打包配置，以及仓库根目录的调研/原型记录

## Context

#32 只改了用户可见的显示名，仓库里仍留有大量上游 `OpenMausBot` / `MausBot` 文本与运行时身份。
#34 的实测基线（`main@0613032`）是：`git grep -e 'OpenMausBot' -e '\bMausBot\b'` 命中
**250 个文件 / 854 处**；仅 `workbench/` 内就有 **821 处**；另有 75 个文件含 `milind-soni` 上游链接。
（基线按 `git grep -o` 的次数计，收口白名单按 `git grep -n` 的行数计。）

本 ADR 记录两件事：

1. 哪些上游文本/标识**必须保留**（法律归属、第三方声明、图标、兼容读取），逐项给出理由；
2. 运行时身份（appId、协议、数据目录、launcher 标记、npm 包、更新源）的迁移方案、兼容窗口与回滚。

硬约束：Apache-2.0 的版权/许可文本不能删；商标替换不等于版权替换。用户明确要求图标不动。

## Decision

### 1. 运行时身份

| 项 | 旧值（上游） | 新值（Workbench） | 兼容方式 | 回滚 |
| --- | --- | --- | --- | --- |
| appId | `com.openmausbot.app` | `com.shuj0.workbench` | 无（macOS TCC/Dock/更新身份按 bundle id 重新登记；首次启动需重新授权系统权限） | 回退代码会把 appId 改回旧值；旧 app 仍按旧 bundle id 安装 |
| `desktopName` | `com.openmausbot.app.desktop` | `com.shuj0.workbench.desktop` | Linux desktop entry / StartupWMClass 同步改名 | 同上 |
| CUA host bundle id | `com.openmausbot.app` | `com.shuj0.workbench` | 与 appId 同步；driver 参数由本进程传入 | 同上 |
| 语音助手 bundle id | `com.openmausbot.app.speech-helper` | `com.shuj0.workbench.speech-helper` | 与 appId 同步 | 同上 |
| 深链 scheme | `openmausbot://` | `workbench://` | 过渡期**双注册 + 双解析**；新链接只生成 `workbench://`；macOS/Linux/Windows 都注册两个 scheme | 回退后旧 scheme 继续可用 |
| Electron userData | `<appData>/openmausbot` | `<appData>/workbench` | 新目录不存在且旧目录存在时，复制到 staging 并原子改名（**旧目录原地保留**）；复制/落位失败时**本启动继续用旧目录**并清理 staging，下次启动重试，绝不空启动；两边都在时保留两者、只读新目录 | 旧目录原样保留，回退旧版本直接读它；新目录只是副本 |
| 服务端数据目录默认值 | `~/.openmausbot` | `~/.workbench` | `OMB_DATA_DIR` 仍最优先，且**显式设置后不执行任何旧目录迁移**（那是 person 自己的路径；桌面租约同样不迁移）；未设置时，新目录不存在则依次尝试 `~/.openmausbot`、`~/.opengrokbot`，复制到 staging 并原子改名（**旧目录原地保留**）；复制/落位失败时**启动报错**，不创建空目录；新目录已存在则保留所有旧目录 | 旧目录原样保留时可直接指回；显式 `OMB_DATA_DIR` 不受影响 |
| launcher 标记 | `OpenMausBotLocalApp` / `X-OpenMausBot-LocalApp` | `WorkbenchLocalApp` / `X-Workbench-LocalApp` | **只写新标记**；读取时同时识别两个旧标记，已安装 launcher 在下次安装/清理时被识别并重写 | 旧 launcher 仍被旧版本识别；新版本不会把旧 launcher 当作“别人的”删掉 |
| npm 包名 | `openmausbot` | `@shuj0/workbench`（`workbench` 已被 npm 占用） | CLI 二进制名保留 `openmausbot`，因此已安装用户的命令不变；发版脚本与文档改用 scoped 包名；旧服务单元里的 `npx openmausbot` 与新 `npx @shuj0/workbench` 都报告为 npx 安装 | 回退后旧包名仍可发布；新包名需要另行 deprecate |
| Linux DEB/RPM 包名 | `openmausbot` | **保留 `openmausbot`** | `electron-builder.yml` 的 `linux.packageName` 显式钉住，升级仍替换同一包；应用显示名/可执行文件名不受影响 | 无需回滚；若将来改名需另写升级迁移 |
| 更新源 | `milind-soni/OpenMausBot` | `ShuJ0/plan-s` | electron-builder `publish.owner/repo`、`update-check.ts` 的 latest/stable URL、release notes URL 全部改指自有仓库 | 回退只改回 URL；不涉及本机数据 |
| desktop owner capability header | `x-openmausbot-desktop-owner` | `x-workbench-desktop-owner` | 服务端同时接受旧 header 一个过渡版本；客户端只发新 header | 旧 header 兼容读取可直接删 |
| `OMB_*` 环境变量前缀 | `OMB_*` | **保留** | 历史前缀，文档说明；不新增 `WORKBENCH_*` | 无需回滚 |

### 2. 兼容窗口

- **深链**：旧 `openmausbot://` 与旧大小写混写（解析现在按大小写不敏感）都继续打开；新生成的链接一律 `workbench://`。
  兼容读取的落点：`electron/app-link.mjs`、`electron/chat-link.mjs`、`electron/package-link.mjs`、
  `electron/server-address.mjs`、`shared/settings-link.ts`、`shared/use-my-computer.ts`、`src/lib/thread-refs.ts`。
- **launcher**：兼容读取的落点在 `electron/app-install/launchers.mjs`；写入函数只写新 key。
- **数据目录**：迁移发生在 `ensureDirs()`（服务端）与 `acquireDataDirLease()`（桌面租约）之前，
  避免先创建新目录让复制误以为已经迁移完成。桌面 userData 的迁移在 `electron/boot.mjs` 调 `app.setPath()` 之前。
- **旧数据永不静默丢**：三处迁移都**只复制、不移动**旧目录；旧目录始终留在原路径，回滚的旧版本可直接启动。
  桌面 userData 的复制/落位失败时保留旧目录、清理 staging，下次启动重试；服务端与租约的复制/落位失败时抛错，
  绝不 `mkdir` 空目录顶替旧数据。服务端 TS 与 Electron（租约 + userData）的复制代码各自实现：服务端要在
  vitest 中注入文件系统并抛错，Electron 两处共用 `electron/staging-copy.mjs`；策略差异见“回滚”。
- **不需要 bump DATA_FORMAT**：迁移只复制、不移动，旧目录保持可读，回滚的旧版本仍读它自己的目录与格式；
  新目录只由新版本写入。数据格式本身没有变化。

### 3. 更新源与发布链路的真实状态

`ShuJ0/plan-s` **已公开**（2026-12-08 核对：`visibility: public`），但当前**没有任何 release**。因此：

- `electron-builder.yml` 的 `publish.owner/repo` 指向 `ShuJ0/plan-s`，产物内 `app-update.yml` 不再出现上游坐标；
- `server/update-check.ts` 的 latest/stable URL 指向自有仓库；首个 release 发布前 stable channel 不存在（404），
  update-check 会按既有逻辑报“读取失败/无更新”，不会回退到上游；
- 首个 release 仍被两件事阻塞：为 macOS 签名/公证准备 5 个仓库 secrets（`MAC_CERT_P12_BASE64`、
  `MAC_CERT_PASSWORD`、`APPLE_API_KEY_P8_BASE64`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER_ID`），以及一次
  真实的 `release.yml` 运行；`release.yml` 的 `prepare` job 现在缺任何一个就在构建前失败，并用一行
  `::error::` 列出全部缺失项。发布步骤见 `docs/release.md`；README 的公开状态文案由 #41 更新；
- `/releases/latest/download/Workbench.AppImage` 等稳定链接同样要等首个 release；
- `docker.yml` 只发布 `ghcr.io/<owner>/workbench`（`<owner>` 为小写仓库 owner），与 `deploy/install.sh`、
  `compose.yaml`、`deploy/podman/install.sh` 拉取的名字一致；`promote-stable.yml` 只移动这个镜像的 stable tag。
  Cloud home 镜像（`-cloud-home`）已退役，见 ADR-0004。当前还没有发布过镜像。
- 仓库现已公开；publish job 有 `packages: write`，首次发布后预期可匿名拉取。若 GitHub 仍把 package 默认为
  private（匿名 pull 401），owner 必须在 package 设置里把 `workbench` 改为 public（Package settings →
  Danger Zone → Change visibility），或让部署机 `docker login ghcr.io`。详见 ADR-0004。
- `raw.githubusercontent.com/ShuJ0/plan-s` 的 installer 链接现在可匿名读取；`channels/stable.json` 要等
  `promote-stable.yml` 第一次运行后才存在（见 `docs/release.md`）。

### 4. 上游 issue / PR / 文档链接

源码、测试 fixture、workflow、脚本中的 `milind-soni/OpenMausBot` 与 `milind-soni` 坐标已改为自有仓库或删除。

用户可见的 `openmausbot.com` 运营入口（docs / pricing / accounts / cloud / relay）已按 #44 收敛：应用不再打开上游
Docs、Pricing、Accounts、Cloud 或 Relay 页面。本仓库没有公开文档站，所以没有把 Docs 链接改指自有仓库，而是删除入口、
保留本地说明；Help Center / approval-levels 仍指向 `ShuJ0/plan-s` 的 docs，仓库已公开，这些链接可匿名读取。保留的
小写域只出现在运行期端点、兼容读取和测试数据中，逐项见“上游运营域名（小写）白名单”。

## 迁移步骤（运维/用户视角）

1. **升级桌面 app**：首次启动时 `boot.mjs` 在 `setPath("userData")` 前把 `<appData>/openmausbot` 复制到
   `<appData>/workbench`，旧目录原地保留。若两个目录都在（例如手动回滚过一次），不删除旧目录，继续用新目录。
2. **升级数据目录**：仅当未设置 `OMB_DATA_DIR` 时迁移；`~/.workbench` 不存在时，优先 `~/.openmausbot`，其次 `~/.opengrokbot`，复制到 staging 并原子改名，旧目录原地保留；复制/落位失败时服务端启动报错（桌面 userData 继续用旧目录并重试），不让空目录顶替旧数据。显式 `OMB_DATA_DIR` 原样使用，不读取、不复制任何旧目录。
   若 `~/.workbench` 已存在，保留旧目录不动（可回滚）。
3. **旧深链**：邮件/聊天里的旧 `openmausbot://...` 链接在过渡期继续打开；新复制出去的链接是 `workbench://...`。
4. **旧 launcher**：已安装的 `~/Applications/Workbench Apps/*.app`、Linux desktop entry 由安装器按旧标记识别，
   下一次安装/重命名/卸载时重写为新标记。
5. **npm 用户**：新装用 `npm install -g @shuj0/workbench`；已装旧包的用户需要重新安装新包（旧包仍可用，但不再更新）。
   CLI 命令仍是 `openmausbot ...`。
6. **回滚**：代码回退旧版本即可；迁移只复制不移动，旧数据目录 `~/.openmausbot` / `<appData>/openmausbot`
   始终在原路径，旧版本直接读它。新目录可留着或手动删除。

## 白名单（逐项）

硬验收命令（在 `workbench/` 内执行）：

```sh
git grep -n -e 'OpenMausBot' -e '\bMausBot\b'
```

本 ADR 提交后的剩余命中为 **33 个文件 / 75 行**（`git grep -n`），全部是下列白名单：

| 文件 | 处 | 为什么保留 |
| --- | --- | --- |
| `NOTICE` | 3 | Apache-2.0 的版权与再许可声明，法律要求保留。 |
| `LICENSING.md` | 4 | 许可/商标说明，明确 `OpenMausBot` / `MausBot` 名称属于 Supamaus；改掉会误述法律事实。 |
| `CLA.md` | 3 | 上游贡献者协议的正式文本；CLA 检查 workflow 已随 `enterprise/` 目录一起删除。 |
| `public/novnc-NOTICE.txt` | 1 | noVNC 的第三方声明。 |
| `build/icon.svg` | 1 | 图标按本次要求**保持不动**；其 `<title>` 仍是上游名，属明确例外。 |
| `public/app-icon.svg` | 1 | 同理：用户明确要求图标不变，已回退到 `0613032` 的版本。 |
| `README.md` | 1 | 旧 launcher 标记 `X-OpenMausBot-LocalApp` 的兼容读取说明。 |
| `third_party/**` | 29 | 第三方组件的来源、版本、签名与再分发声明；逐文件列在下方。 |
| `cloudflare/composio-broker/README.md` | 2 | connected-apps broker 的历史文档标题与 connector 说明；不影响运行时身份。 |
| `deploy/box/profiles/README.md` | 4 | 上游 sandbox profile 的来源、版本与许可说明（文件按原样复制）。 |
| `deploy/box/profiles/seccomp-omb-home.json` | 1 | 上游 profile 内的注释文本；文件按原样复制，不参与运行时语义。 |
| `scripts/linux-install-acceptance.mjs` | 3 | 旧 launcher 标记与桌面项 `Name` 的升级兼容 fixture。 |
| `scripts/linux-install-acceptance.test.ts` | 2 | 上述兼容 fixture 的回归断言。 |
| `server/tool-schema-profile.ts` | 1 | 上游 issue 链接 `milind-soni/OpenMausBot#7341`；AGENTS 明确允许引用上游 issue，它是 64K 工具 JSON 预算的实测来源，改指自有仓库会指向不存在的 issue。 |
| `shared/package-fixtures/legacy-botmrr.v1.md` | 2 | 旧版 BotMRR 包 fixture；`author.name` 与正文模拟上游生成的包，用于迁移/导入覆盖。 |
| `shared/package-fixtures/legacy-team.v1.json` | 1 | 与上一条成对，测试 v1 JSON 与 Markdown 读成同一个 v2 文档；保留上游作者名使 fixture 真实。 |
| `electron/app-install/launchers.mjs` | 2 | 旧 launcher 标记的兼容读取常量（只读，不写）。 |
| `electron/app-install.node-test.mjs` | 5 | 旧标记识别/改写的回归测试。 |
| `electron/app-link.node-test.mjs` | 1 | 旧 scheme 大小写混写的解析回归。 |
| `electron/chat-link.node-test.mjs` | 1 | 旧 scheme chat link 的解析回归。 |
| `src/components/ChatMarkdown.renderers.test.ts` | 1 | 旧 scheme 链接仍渲染为聊天气泡链接的回归。 |
| `src/lib/thread-refs.test.ts` | 2 | 旧 `openmausbot://thread|bot/...`（含大写）解析回归。 |
| `src/locales/vocabulary.test.ts` | 4 | 词汇表必须拿旧品牌当“已退休词”才能断言它不再出现；这是测试数据，不是 UI 文案。 |

`third_party/` 的 29 处分文件：

| 文件 | 处 | 内容 |
| --- | --- | --- |
| `third_party/app-icons/README.md` | 1 | 图标来源说明 |
| `third_party/browser/README.md` | 5 | Windows vendor 构建、签名与 provenance |
| `third_party/browser/agent-browser-windows-stdio.patch` | 5 | 上游补丁的原始标记（保持补丁可复现） |
| `third_party/cloudflared/README.md` | 3 | cloudflared 版本/签名记录 |
| `third_party/cua-driver/README.md` | 6 | Cua Driver 再分发与 license 说明 |
| `third_party/cua-driver/THIRD_PARTY_LICENSES.html` | 1 | 第三方 license 汇编标题 |
| `third_party/cua-driver/THIRD_PARTY_NOTICES.md` | 2 | Cua Driver 第三方 notice |
| `third_party/playwright-injected/README.md` | 1 | Playwright 注入层来源 |
| `third_party/playwright-injected/secretInput.ts` | 1 | 注入层策略注释（vendored 源） |
| `third_party/provider-icons/README.md` | 1 | provider 图标来源 |
| `third_party/scrcpy/README.md` | 3 | scrcpy 再分发说明 |

仓库根目录（不在 `cd workbench && git grep` 范围，但仓库级 grep 会看到）：

| 文件 | 为什么保留 |
| --- | --- |
| `docs/adr/0001-cloud-seam-and-compat-stubs.md` | 已接受的历史 ADR，记录上游来源；改写会篡改历史记录。 |
| `docs/adr/0002-upstream-references.md` | 本白名单自身。 |
| `research/**` | 上游架构/参数化调研，描述对象就是上游项目。 |
| `prototype/card-workbench-ui-prototype.html` | 基于上游壳的静态原型，文中是来源说明。 |
| `reference/` | 未跟踪的只读参考克隆（`.gitignore` 排除），不在仓库内。 |

### 上游运营域名（小写）白名单

#44 之后，用户可见入口只保留本仓库、自有 releases 与 Discord；以下上游 `openmausbot.com` / `mausbot.com` 只作为
运行期端点、兼容读取或测试数据保留，应用不会把它们作为按钮或链接打开：

| 文件 / 位置 | 域 | 为什么保留 |
| --- | --- | --- |
| `electron/companion-account-service.mjs` | `accounts.openmausbot.com` | companion 账号控制面的默认值；运行期端点，`OMB_CONTROL_PLANE_URL` 可覆盖，不是用户点击的链接。 |
| `electron/desktop-companion-client.mjs`、`electron/managed-composio.mjs` | `openmausbot.com`、`mausbot.si`、`mcp.mausbot.com` | 已安装 companion 的兼容 host 列表与托管 MCP 的默认 broker；运行期使用，不是 UI 链接。 |
| `src/lib/launch-marks.ts`、`electron/launch-probes.mjs` | `accounts.openmausbot.com`、`*.openmausbot.com` | 按 host 归类浏览器页面；只读字符串，不打开地址。 |
| `src/lib/e2e/session.ts`、`src/lib/e2e/vectors/v1.json` | `relayN.openmausbot.com` | 端到端加密 relay 的传输测试向量；实际节点由配对服务器下发。 |
| `server/devs-report-send.ts` | `cloud.openmausbot.com` | `@devs` 反馈在未设置 `OMB_BUG_REPORT_URL` 时的运行期上报端点，不是链接。 |
| `deploy/install.sh`、`deploy/fly/fly.toml` | `cloud.openmausbot.com`、`accounts.openmausbot.com` | 自托管/部署脚本的默认值与环境变量示例，均可覆盖，不是应用 UI。 |
| `scripts/verify-place-inbox-rail.mjs`、`scripts/control-omb.test.ts`、electron `*.test.mjs`、`src/**/*.test.*` | 同上各域 | 开发期验收脚本与测试 fixture，用来 pin URL 解析/拒绝行为，不随应用发布。 |
| `shared/skill-burger/fixtures/qa-delegation-run.json` | `mausbot.com` | 技能 fixture 里的示例 QA 目标，属于测试数据。 |
| `.well-known/funding-manifest-urls` | `mausbot.com` | 上游项目的 funding manifest，属于来源/归属信息，不是产品入口。 |

## Windows 浏览器二进制（自有公开资产）

`server/browser-engine-release.ts` 的 `win32-x64` 是 pinned 的 Windows 冷启动修复构建，现由本仓库的
**prerelease** 提供公开、匿名的不可变下载：

```
https://github.com/ShuJ0/plan-s/releases/download/browser-engine-v0.36.0-omb.1/agent-browser-win32-x64-0.36.0-omb.1.exe
```

- 版本 `0.36.0-omb.1`，SHA-256 `33bee834f6a6072ec8688b0914726e0262874d758f69f27e8baf7eaac6b5ed15`，
  13,806,080 bytes；asset 名保持不变。
- 字节来自上游 `milind-soni/OpenMausBot` 的 `browser-engine-v0.36.0-omb.1` release（tag commit
  `ca1742be32e5b79b92b6da2ee15c7523f9d64ac4`，2026-09-07）：下载后逐字节核对 SHA-256 与大小，再原样上传，
  未修改任何字节。上游 `provenance.json` 记录的基础版本为 `vercel-labs/agent-browser` commit
  `eb05921bad874cd2a1b4fa5d1149f1ed26576cae`，加上 PR #1781 的 Windows handle-inheritance backport。
- 该 release 是 **prerelease、不是 latest**：它只用来给 Windows 打包提供不可变 URL，canonical release 仍由
  #39 的发布链路负责；不要把它提升为 latest。
- 许可证：agent-browser 为 Apache-2.0，原始 license 与 axe-core 第三方 notices 原样保留在 `third_party/browser/`
  （上游 release 没有根级 NOTICE）。
- 上游 0.39.0 仍没有该修复；在替换构建通过 Windows 原生冷启动验收前，保留这个 revision。
- 2026-12-08 用无 token 的 `curl -fsSL` 验证：HTTP 200，13,806,080 bytes，SHA-256 与 pin 一致。
- 更新步骤：新构建先通过 Windows 冷启动验收，再把新资产上传到新的 pinned release（不覆盖已有 asset），
  最后同时更新 `server/browser-engine-release.ts` 与 `server/browser-engine.test.ts` 的 version/URL/SHA-256/大小。

## 保留的小写标识符与已知缺口

以下故意**不改**（避免破坏已安装服务/数据/脚本；`git grep` 的硬验收也不覆盖小写）：

- `OMB_*` 环境变量前缀（历史兼容前缀）；
- systemd 单元 `openmausbot.service`、launchd `com.openmausbot.serve|sentinel|server`、sentinel 状态目录；
- Docker 容器标签 `com.openmausbot.*`（已存在容器/卷的识别依赖它们）；
- Bonjour 服务 `_openmausbot._tcp`（手机/局域网发现兼容）；
- 保存的 app 图标目录 `.../icons/mausbot-apps` 与代码内的 `mausbot-app-` 文件名；
- CLI 二进制名 `openmausbot`（已安装用户与脚本兼容）；
- Linux DEB/RPM 包名 `openmausbot`（升级替换同一包；`electron-builder.yml` 的 `linux.packageName` 固定）；
- npm 包内部模块/文件名、`server/openmausbot.ts`、`skills/openmausbot-docs/` 等内部路径。

已知缺口：

- 用户可见的 `openmausbot.com` 运营入口已移除（#44）：`src/lib/app-links.ts` 不再导出 Docs / Pricing / Privacy /
  Cloud Plan 链接；Passkey、隐私开关、首启欢迎和 Bot 限额弹窗改成本地说明；What's new 的 Cloud/Team 网站按钮移除。
  Help Center / docs / approval-levels 仍指向 `ShuJ0/plan-s` 的 docs；仓库已公开，这些链接可匿名读取。
- 运行期仍保留少量上游运营域（accounts / cloud / relay / `mcp.mausbot.com` 等）：它们不是用户点击的链接，且都可由
  环境变量或服务器下发的地址覆盖；逐项理由见“上游运营域名（小写）白名单”。
- Windows 浏览器二进制已改为本仓库 prerelease 的自有公开资产（见上），不再依赖上游 asset 的可用性；
  但替换构建仍须先通过 Windows 冷启动验收。
- 指向 `ShuJ0/plan-s` 的链接与数据源：仓库已公开，`raw.githubusercontent.com` 的 installer/doc 链接可匿名读取；
  `releases` 链接仍要等首个 release，`channels/stable.json` 要等首次 `promote-stable.yml`，GHCR 镜像要等首次
  镜像发布并确认包为 public（#40）。涉及 `src/lib/app-links.ts` 的 Help Center / docs / releases /
  approval-levels 链接、`shared/release-notes.ts` 的 release notes 文件、`server/update-check.ts` 返回的
  release 页，以及 `server/model-manifest/manifest.ts`、`deploy/`、`src/lib/bot-sandbox.ts` 里
  `raw.githubusercontent.com/ShuJ0/plan-s` 的 installer/stable 链接。模型清单读取失败时回退到随包内置副本
  （`BUNDLED_MODEL_MANIFEST`）；`curl` 安装器在 `channels` 分支存在前仍读不到 `stable.json`。
- 发布链路：`release.yml` 的 legacy updater mirror（含 Publish 步骤里的 legacy edit/view）由仓库变量
  `LEGACY_RELEASES_REPO` 控制；未配置时只发布 canonical feed，npm/docker/connector/relay 的 dispatch 照常运行。
- 图标文件保持上游原样（用户明确要求）。

## Consequences

- 用户首次启动新版本会看到系统重新询问 TCC 权限（appId 变了），这是预期的一次性成本；
- 旧深链/旧数据/旧 launcher 不静默丢；代价是兼容读取代码至少保留一个版本；
- 自动更新在首个 release 前不可用，README 已如实说明；
- 上游运营域名的用户可见入口已清掉；运行期端点保留并逐项有理由。若将来补公开文档站，再把 Help Center / docs 从
  本仓库 docs 迁过去，并更新 `src/lib/app-links.test.ts` 的链接集合。
