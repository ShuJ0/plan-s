# ADR-0003 · Linux 包安装 / 升级验收放在可直接运行的脚本里

- **Status**: Accepted
- **Date**: 2026-12-07
- **Ticket**: #43（承接 #34「Linux 包只做了静态一致性检查」）
- **范围**: `workbench/scripts/smoke-linux-install.mjs`、`workbench/scripts/linux-install-acceptance.mjs`、
  对应单测、`workbench/README.md`、本 ADR

## Context

#34 收口时，`.deb` / `.rpm` 没有在 macOS 上实际构建/安装；`release.yml` 的 Linux job 会构建并跑
`smoke:linux-package`，`scripts/verify-linux-package.mjs` 只做静态一致性检查（`dpkg-deb --field`、
解包后比对 desktop entry、RPM metadata 与 scriptlet）。缺少的是：真实 `dpkg -i` / `rpm -i`、
同包名旧→新升级、卸载，以及升级不丢数据目录。

开发机是 macOS：没有 dpkg/rpm，也没有 Docker、apt 可用，所以这条验收在本机**不可执行**，只能在
Ubuntu 主机或容器里跑。

另有两个仓库事实决定了实现形态：

1. **workflow 在 #45 前不会被 GitHub 执行。** 当时所有 workflow 位于 `workbench/.github/workflows/`，
   GitHub 只读取仓库根目录的 `.github/workflows/`，`gh api repos/ShuJ0/plan-s/actions/workflows` 返回
   `total_count: 0`，把验收只写成 workflow 步骤等于写了一段不会执行的代码。#45 已把 workflow 移到仓库根
   的 `.github/workflows/`；GitHub 侧是否注册、首次运行是否成功，仍要在合并后观察，本 ADR 不声称 CI
   已运行或已全绿。
2. **取不到旧版本产物。** `ShuJ0/plan-s` 是私有仓库且没有 release，CI 无法下载上一版 `.deb` / `.rpm`
   作为升级起点（也不应为了测试把仓库公开）。

## Decision

1. **可独立运行的验收脚本**：`scripts/smoke-linux-install.mjs` 在任意 Ubuntu 24.04 x86_64 主机/容器里
   以 root 运行，不依赖 GitHub Actions 环境变量。`RUNNER_TEMP` 存在时用它，否则用 `os.tmpdir()`；
   `--dry-run` 只打印计划与缺失工具，可在 macOS 上执行。
2. **纯逻辑单独成模块**：`scripts/linux-install-acceptance.mjs` 放 desktop entry、包记录、launcher 标记、
   数据目录、卸载残留的判定，以及合成旧包的 control/spec 文本。`scripts/linux-install-acceptance.test.ts`
   在 macOS 与 Linux 上都能跑（本机已执行，见下）。
3. **升级起点用合成旧包**：同包名 `openmausbot`、`Version: 0.1.7`、`0775` 目录、旧 `openmausbot.desktop`、
   旧 `/opt/Workbench/openmausbot`。它复现真实旧包在升级路径上的关键事实（包名、版本、旧文件），
   而不是伪造一个与产品无关的包。
4. **数据目录是用户资产**：验收在临时 `HOME` 下预置 `~/.workbench/config.json` 与一条 thread NDJSON，
   每次安装、升级、卸载后都比对 sha256；预置的现有文件不得被改动或删除。启动 lane 会让应用写出运行期
   文件（缓存、日志等），新增文件不参与比对，避免把真实运行产物误判成安装器改动。
5. **依赖声明单独断言，安装参数按宿主选择**：DEB lane 用 `dpkg-deb --field` 读产物自己的 `Depends`，
   缺的包用 `apt-get install --no-install-recommends` 补齐后再 `dpkg -i`（最小 runner 上 `libsecret-1-0`、
   `libxss1` 等不在时，`dpkg -i` 只会把包留在未配置状态，postinst 不跑）；声明里必须含 `apparmor`。
   RPM lane 用 `rpm -qpR` 断言 Fedora 需要的 8 个依赖确实被声明，但 Ubuntu 的 rpm 数据库不认识
   dpkg 安装的系统包，`rpm -i` 无法解析这些依赖，因此 Ubuntu 上用 `--nodeps` 安装并由静态断言保证
   依赖声明完整；Fedora 上设 `OMB_RPM_RESOLVE_DEPS=1` 走正常解析。
6. **窗口标题用真实启动验证**：DEB 与 RPM 安装后都用 `scripts/smoke-linux-package.mjs` 的单 lane 启动
   `/opt/Workbench/openmausbot`，断言打包渲染器报告的标题含 `Workbench`（两种格式装出的布局相同）。没有伪造标题检查。
7. **保留既有检查**：`verify-linux-package.mjs`（静态内容与 metadata）与 `smoke-deb-upgrade.mjs`
   （目录 mode 修复）不改、不删；`smoke-linux-package.mjs` 的已安装 DEB lane 保留，只为 root 下复用
   增加 `--no-sandbox` 启动参数。
8. **CI 接线写成文档，不写进当前 workflow**：#45 已把 `.github/workflows/` 移到仓库根目录，但本 ADR
   的验收步骤仍未接进任何 workflow（这是 #43 尚未完成的工作）。要在 CI 里跑，再在 `release.yml` 的
   `linux`、`package-linux.yml` 的 `package`、`ci.yml` 的 `package-linux` 三个 job 各加一步（片段见
   `workbench/README.md` 的 Linux 验收一节）。验收命令目前在 README 与 `package.json` 的
   `smoke:linux-install`。

## Verification

本机（macOS）已执行：

```sh
cd workbench
pnpm exec vitest run scripts/linux-install-acceptance.test.ts   # 32 passed
node scripts/smoke-linux-install.mjs --help                     # exit 0
node scripts/smoke-linux-install.mjs --dry-run <deb> <rpm>      # 路径可不存在；打印计划与本机缺失工具，exit 0
```

真实安装验收仍需在 Linux 上执行：

```sh
cd workbench
pnpm install --frozen-lockfile
pnpm build:cua:linux
pnpm package:linux
sudo apt-get update
sudo apt-get install -y apparmor rpm desktop-file-utils xvfb dbus-x11
sudo node scripts/smoke-linux-install.mjs \
  release/Workbench-<version>-amd64.deb \
  release/Workbench-<version>-x86_64.rpm
```

覆盖：`dpkg -i` / `rpm -i` 全新安装、同包名 `0.1.7` → 新版本升级（`dpkg -i` / `rpm -U`，只剩一条包记录）、
desktop entry / launcher 标记 / 窗口标题、`dpkg --purge` / `rpm -e`、`~/.workbench` 的预置文件全程不变
（应用运行时新增的文件不参与比对）。

## Consequences

- **阻塞条件**：本 ADR 定稿时 workflow 位于 `workbench/.github/workflows/`，GitHub 不会注册
  （`total_count: 0`）。#45 已把 workflow 移到仓库根的 `.github/workflows/`，但注册与首次运行仍要在合并
  后观察，验收也还没有接进 workflow。验收目前只能手动在 Ubuntu 上运行；自动化仍需按 README 的片段把
  步骤接进三个打包 job，这是 #43 剩余的工作。
- **未覆盖**：Fedora 的 `dnf install` 与不带 `--nodeps` 的 `rpm -i`（Ubuntu 的 rpm 数据库无法解析
  Fedora 包依赖，这是真实阻塞点）；真实
  GNOME/Wayland 会话中的启动与 CUA 行为（仍按 CONTRIBUTING 的 Ubuntu release checklist 人工验收）；
  签名/公证与发布 feed 的端到端更新（属于发布 lane）。
- 合成旧包只验证升级路径的约定，不代表 0.1.7 的所有文件；真实历史产物一旦可取得，应把它作为升级起点
  再跑一次（替换 `buildLegacyDeb` / `buildLegacyRpm` 的输入即可）。
- 仓库保持私有；本 ADR 不引入任何发布或公开化步骤。
