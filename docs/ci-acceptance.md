# CI 验收矩阵（#52）

核对时间：2026-12-09 14:34–14:45 UTC（Asia/Shanghai 22:34–22:45）；2026-12-08 的历史矩阵保留。仓库 `ShuJ0/plan-s` 已公开；除特别注明外，下面的证据都是 GitHub Actions 上真实完成的 run。Linux/Docker 验收只能在这里跑：本机没有 Docker daemon（只有 podman），无法在本地复现 Ubuntu 安装。

## 验收矩阵

| 验收面 | workflow / job | 证明什么 | 当前证据（2026-12-08） | 结果 |
| --- | --- | --- | --- | --- |
| 完整 CI | `ci.yml`（gate job `CI`） | preflight/lint/typecheck/build、8×Linux + 8×Windows vitest shard、packaged server、behavior evals、无 enterprise 构建、macOS smokes、renderer smoke、browser identity；gate 逐项核对必需 job | PR #61 run [48073501410](https://github.com/ShuJ0/plan-s/actions/runs/48073501410)（head `7900564`，merge `bada2e0`）；main push [48077927982](https://github.com/ShuJ0/plan-s/actions/runs/48077927982)、[48081971758](https://github.com/ShuJ0/plan-s/actions/runs/48081971758) | 32/32 job success；两个 main run success |
| Linux 包安装/升级/卸载验收 | `package-linux.yml`（job `DEB + RPM + AppImage (Ubuntu 24.04 x64)`） | 构建 DEB/RPM/AppImage，并用 `smoke-linux-install.mjs` 做真实安装、同名升级、卸载检查；in-place DEB 升级、剪贴板命令安装、AppImage 更新、安装后启动 | `fix/43-linux-acceptance`（`cf19c44`，PR #67，已合入 `fd4c6e6`）run [48102447426](https://github.com/ShuJ0/plan-s/actions/runs/48102447426) | success：DEB/RPM 全新安装、启动、0.1.7→0.1.196 同名升级和卸载全部通过；AppImage 更新 lane 因没有已发布 feed（`latest-linux.yml` 404）按设计跳过并输出 `::notice`；artifact 已上传 |
| CI 内的 Linux 包 smoke | `ci.yml` job `package + smoke (Ubuntu 24.04 x64)` | 构建 .deb/.AppImage、`smoke-deb-upgrade`、安装后启动与浏览器 smoke | run [48073501410](https://github.com/ShuJ0/plan-s/actions/runs/48073501410) | success；不覆盖真实 DEB/RPM 安装与卸载验收 |
| 自托管 server 安装器 | `server-installer.yml`（ubuntu-22.04、ubuntu-24.04） | shellcheck、安装器单测、本 checkout 镜像经 runner 本地 registry 的真实 install / update / 重跑 / uninstall | PR #65 run [48088285382](https://github.com/ShuJ0/plan-s/actions/runs/48088285382)（head `7a37489`） | success ×2 |
| Docker 镜像 build + boot smoke | `docker.yml` jobs `build image + boot smoke` / `arm64 image + boot smoke` | 构建镜像并启动：健康检查、UI、DuckDB、内置 Chrome、tenant stack + Caddy 配对、bot sandbox、arm64 | PR #65 run [48088285251](https://github.com/ShuJ0/plan-s/actions/runs/48088285251)（head `7a37489`） | success ×2；`publish to GHCR` skipped（PR 不发布） |
| Release gate | `release.yml` job `prepare` | 5 个 Apple secret 齐全才构建 macOS；缺失时记录 notice、跳过 mac job，Windows/Linux 继续发布 | release run [48306630564](https://github.com/ShuJ0/plan-s/actions/runs/48306630564)（v0.1.196）；CI lane [48306741210](https://github.com/ShuJ0/plan-s/actions/runs/48306741210) attempt 2 | success：12 个 Windows/Linux 资产，mac job skipped，`latest.yml` / `latest-linux.yml` 未认证 200，`latest-mac.yml` 404（ADR-0005） |
| 版本 bump PR / stable 通道 | `prepare-release.yml` / `promote-stable.yml` | 开版本 PR；把已发布版本提升为 `stable` 并写 `channels/stable.json` | promote-stable run [48327506618](https://github.com/ShuJ0/plan-s/actions/runs/48327506618)（v0.1.196，urgent） | success：`stable.json` 200，digest 与 `stable`/`latest`/`v0.1.196` tag 一致 |

## 各 workflow 的复跑方式

### `ci.yml`

```sh
gh run rerun 48073501410 --repo ShuJ0/plan-s        # 重跑 PR #61 的 32 个 job
gh workflow run ci.yml --repo ShuJ0/plan-s --ref main
```

push 到 main 只跑 main lane（不含 package-linux、Windows CUA、browser driver S4、cloudflared ARM64；见 `workbench/scripts/ci-scope.mjs` 的 `MAIN_SCOPE`）；nightly、workflow_dispatch 和 release lane 才跑 full lane。因此“main 绿”不能替代 Linux 包验收。

### `package-linux.yml`

```sh
gh workflow run package-linux.yml --repo ShuJ0/plan-s --ref fix/43-linux-acceptance
gh run rerun 48102447426 --repo ShuJ0/plan-s
```

#43 合入后把 `--ref` 换成 `main`。workflow 只上传 artifact，不发布 release。

当前证据：run [48102447426](https://github.com/ShuJ0/plan-s/actions/runs/48102447426)（`fix/43-linux-acceptance` `cf19c44`，2026-12-08 16:09–16:25 UTC）success。`smoke-linux-install` 打印 `OK: openmausbot 0.1.196 fresh-installed, upgraded from 0.1.7, and uninstalled as Workbench; .workbench survived`，随后 in-place DEB 升级、剪贴板命令安装、浏览器和安装后生命周期检查都通过，artifact 带 `SHA256SUMS-ubuntu-x64.txt` 上传。RPM 验收用的是 Ubuntu 自带的 rpm，依赖以 `--nodeps` 跳过安装；Fedora/dnf 的依赖解析不在这个 workflow 的覆盖范围内。PR #67 已于 2026-12-08 16:28 UTC 合入 `integration/release-ops`（merge `fd4c6e6`）。AppImage 更新步骤执行时 `latest-linux.yml` 返回 404，按设计输出 `::notice` 并跳过实际 smoke（依赖 #39 的第一个 release）。同一分支更早的 run 48095521594、48099236985 分别暴露了 rpmdb 未固定和 legacy RPM fixture 依赖未跳过的问题，已由 `6dc44ad`、`cf19c44` 修掉。

### `server-installer.yml`

```sh
gh run rerun 48088285382 --repo ShuJ0/plan-s
gh workflow run server-installer.yml --repo ShuJ0/plan-s --ref main
```

需要 Docker，只能在 GitHub Actions（或一台有 Docker 的 Linux 主机）上跑。

### `docker.yml`

```sh
gh workflow run docker.yml --repo ShuJ0/plan-s --ref main   # 只 build + smoke
```

`publish to GHCR` 只在 push 到 main 或 `workflow_dispatch` 的 ref 是 `refs/tags/v*` 时运行；手动跑 main 只做 smoke。发布由 `release.yml` 在发布 tag 后 dispatch。

### `release.yml`

```sh
gh workflow run release.yml --repo ShuJ0/plan-s --ref main
```

首个 release v0.1.196 用 `-f publish=true` 一次发布（run 48306630564）：`prepare` 打印
`::notice::No macOS signing credentials`，mac job skipped，Windows/Linux 资产与 `latest*.yml` 校验通过。
后续版本走第 1 步的 bump PR；有 5 个 secrets 时同一个 workflow 自动恢复 macOS。完整的
draft/publish/回滚流程见 [docs/release.md](release.md)。

### `promote-stable.yml`

```sh
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f soaked=true
```

要求 `vX.Y.Z` 是已发布且非 prerelease 的 release，且 `ghcr.io/shuj0/workbench:vX.Y.Z` 带
linux/amd64 + linux/arm64。首次提升 v0.1.196 用 `-f urgent=true`（run 48327506618）跳过 48 小时
soak；之后按 48 小时 soak 执行。

## 已解除的阻塞（2026-12-09）

### #39：release gate / Apple 签名与公证凭据

- 决定不为 macOS 分发付费（[ADR-0005](adr/0005-no-paid-apple-release.md)）：`release.yml` 的 `prepare` 只检测 5 个 secret；缺失时 mac job skipped，Windows/Linux 照常发布。
- v0.1.196 的 release run [48306630564](https://github.com/ShuJ0/plan-s/actions/runs/48306630564) success：12 个 Windows/Linux 资产，mac job skipped，`latest.yml` / `latest-linux.yml` 的 sha512 按字节校验通过。
- CI 证据：PR #70 的 CI run [48297955581](https://github.com/ShuJ0/plan-s/actions/runs/48297955581) attempt 3 绿；release lane run [48306741210](https://github.com/ShuJ0/plan-s/actions/runs/48306741210) attempt 2 绿。
- 未认证：`latest.yml` 200、`latest-linux.yml` 200、`Workbench.AppImage` 200；`latest-mac.yml` 404 是设计（ADR-0005）。

### #41：`channels` 分支 / `stable.json`

- 首次 promote run [48327506618](https://github.com/ShuJ0/plan-s/actions/runs/48327506618)（v0.1.196，urgent）success：创建 `channels` 分支，`stable.json` 未认证 200。
- `stable.json`：`version: 0.1.196`、`image: ghcr.io/shuj0/workbench@sha256:2147628d1fcd6a46a98d4b5c227e48b16ae019b36e968733757d16f1a6a6a38b`、platforms linux/amd64 + linux/arm64。
- 匿名 GHCR：`v0.1.196`、`stable`、`latest` 的 `Docker-Content-Digest` 都是 `sha256:2147...a38b`，与 `stable.json` 一致。
- raw 安装链路：`workbench/deploy/install.sh`、`workbench/deploy/update.sh`、`workbench/server/model-manifest/model-manifest.json` 均未认证 200。

### GHCR 匿名 pull（首次发布后验证）

- 首次版本 tag 镜像由 v0.1.196 的 `docker.yml` run [48325418939](https://github.com/ShuJ0/plan-s/actions/runs/48325418939) 发布；`latest` / `stable` / `v0.1.196` 共享同一 digest，匿名可读。

### 分支状态（写本文时）

- main = `120617d`（PR #70 合并）；#39/#41 已关闭。
- v0.1.196 已发布并 promote；`stable.json` 与 GHCR `stable` tag 一致。
