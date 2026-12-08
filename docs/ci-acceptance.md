# CI 验收矩阵（#52）

核对时间：2026-12-08 15:35–16:30 UTC（Asia/Shanghai 23:35–00:30）。仓库 `ShuJ0/plan-s` 已公开；除特别注明外，下面的证据都是 GitHub Actions 上真实完成的 run。Linux/Docker 验收只能在这里跑：本机没有 Docker daemon（只有 podman），无法在本地复现 Ubuntu 安装。

## 验收矩阵

| 验收面 | workflow / job | 证明什么 | 当前证据（2026-12-08） | 结果 |
| --- | --- | --- | --- | --- |
| 完整 CI | `ci.yml`（gate job `CI`） | preflight/lint/typecheck/build、8×Linux + 8×Windows vitest shard、packaged server、behavior evals、无 enterprise 构建、macOS smokes、renderer smoke、browser identity；gate 逐项核对必需 job | PR #61 run [48073501410](https://github.com/ShuJ0/plan-s/actions/runs/48073501410)（head `7900564`，merge `bada2e0`）；main push [48077927982](https://github.com/ShuJ0/plan-s/actions/runs/48077927982)、[48081971758](https://github.com/ShuJ0/plan-s/actions/runs/48081971758) | 32/32 job success；两个 main run success |
| Linux 包安装/升级/卸载验收 | `package-linux.yml`（job `DEB + RPM + AppImage (Ubuntu 24.04 x64)`） | 构建 DEB/RPM/AppImage，并用 `smoke-linux-install.mjs` 做真实安装、同名升级、卸载检查；in-place DEB 升级、剪贴板命令安装、AppImage 更新、安装后启动 | `fix/43-linux-acceptance`（`cf19c44`，PR #67，已合入 `fd4c6e6`）run [48102447426](https://github.com/ShuJ0/plan-s/actions/runs/48102447426) | success：DEB/RPM 全新安装、启动、0.1.7→0.1.196 同名升级和卸载全部通过；AppImage 更新 lane 因没有已发布 feed（`latest-linux.yml` 404）按设计跳过并输出 `::notice`；artifact 已上传 |
| CI 内的 Linux 包 smoke | `ci.yml` job `package + smoke (Ubuntu 24.04 x64)` | 构建 .deb/.AppImage、`smoke-deb-upgrade`、安装后启动与浏览器 smoke | run [48073501410](https://github.com/ShuJ0/plan-s/actions/runs/48073501410) | success；不覆盖真实 DEB/RPM 安装与卸载验收 |
| 自托管 server 安装器 | `server-installer.yml`（ubuntu-22.04、ubuntu-24.04） | shellcheck、安装器单测、本 checkout 镜像经 runner 本地 registry 的真实 install / update / 重跑 / uninstall | PR #65 run [48088285382](https://github.com/ShuJ0/plan-s/actions/runs/48088285382)（head `7a37489`） | success ×2 |
| Docker 镜像 build + boot smoke | `docker.yml` jobs `build image + boot smoke` / `arm64 image + boot smoke` | 构建镜像并启动：健康检查、UI、DuckDB、内置 Chrome、tenant stack + Caddy 配对、bot sandbox、arm64 | PR #65 run [48088285251](https://github.com/ShuJ0/plan-s/actions/runs/48088285251)（head `7a37489`） | success ×2；`publish to GHCR` skipped（PR 不发布） |
| Release gate | `release.yml` job `prepare` | 5 个 Apple 签名/公证 secret 缺失时，在构建开始前拒绝 | dispatch 于 `integration/release-ops` 的 run [48096147869](https://github.com/ShuJ0/plan-s/actions/runs/48096147869) | **failure（gate 按设计生效）**：`::error::release needs signing credentials; missing repository secrets: MAC_CERT_P12_BASE64 MAC_CERT_PASSWORD APPLE_API_KEY_P8_BASE64 APPLE_API_KEY_ID APPLE_API_ISSUER_ID` |
| 版本 bump PR / stable 通道 | `prepare-release.yml` / `promote-stable.yml` | 开版本 PR；把已发布版本提升为 `stable` 并写 `channels/stable.json` | 两者从未运行 | 未验收，见“阻塞” |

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
gh workflow run release.yml --repo ShuJ0/plan-s --ref integration/release-ops
```

在 5 个 secret 配齐之前，这条命令会像 run 48096147869 一样在 `prepare` 拒绝。#39 合入 main 后把 `--ref` 换成 `main`。完整的 draft/publish/回滚流程见 [docs/release.md](release.md)。

### `promote-stable.yml`

```sh
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f soaked=true
```

要求 `vX.Y.Z` 是已发布且非 prerelease 的 release，且 `ghcr.io/shuj0/workbench:vX.Y.Z` 带 linux/amd64 + linux/arm64。

## 未解除的阻塞

### #39：release gate / Apple 签名与公证凭据

- `gh api repos/ShuJ0/plan-s/actions/secrets --jq .total_count` 为 `0`；5 个 secret 一个都没有。
- `release.yml` 已注册，但从未真正发布过；上面的 gate 验证 run 48096147869 只跑过 `prepare`。该 gate 在集成分支 `fb9d2fc`（#39）里，要等 `integration/release-ops` 合入 main 后才在 main 上生效。
- 当前没有任何 Workbench release：`gh api repos/ShuJ0/plan-s/releases` 只有 prerelease `browser-engine-v0.36.0-omb.1`，没有 `latest-linux.yml`（HTTP 404）。
- 本机只有 “Apple Development” 开发证书，没有 App Store Connect API key；本机无法产出已签名并公证的 Developer ID macOS 构建，也不会伪造。

### #41：`channels` 分支 / `stable.json`

- `gh api repos/ShuJ0/plan-s/branches/channels` → 404，`git ls-remote --heads origin channels` 为空。
- 首次 `promote-stable.yml` 需要已发布版本和已推送的双架构镜像；在 #39 完成前不可能产生 `stable.json`。首次提升后按 [docs/release.md](release.md) 第 5 节验证 record 与 `stable` tag 的 digest 一致。

### GHCR 匿名 pull（首次发布后验证）

- 目前没有任何已发布的 Workbench 镜像：PR #65 的 `publish to GHCR` 是 skipped；main 上的 Docker lane 仍是红的（main push run [48093974442](https://github.com/ShuJ0/plan-s/actions/runs/48093974442) 在 `build image + boot smoke` 失败），因为 main 还没有合入 #40；`release.yml` 从未发布 tag。匿名请求 `ghcr.io/v2/shuj0/workbench/tags/list` 返回 404。
- 首次发布（`release.yml` → 发布 tag → dispatch `docker.yml`）之后，用 `docker logout ghcr.io` 再 `docker pull ghcr.io/shuj0/workbench:vX.Y.Z` 验证匿名拉取，并确认 package 的可见性与公开仓库一致；这一步之前无法验收。

### 分支状态（写本文时）

- Linux DEB/RPM 验收已在 `fix/43-linux-acceptance` 上变绿（run 48102447426），PR #67 已合入 `integration/release-ops`（merge `fd4c6e6`）。该 run 构建的 `cf19c44` 就是合入的代码；合入 main 后可在 main 上复跑一次作为发布前复核。
- `integration/release-ops`（`c829f4a`）已合入 main 的 `9987b94` 与 #43 的验收（`fd4c6e6`）；release gate 与 #40 的 Docker 修复随本分支合入 main，main 的 Docker lane 会在合并后首次发布镜像。
