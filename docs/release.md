# 发布 runbook

本文件是 Workbench 的发布操作手册：从版本 PR 到 `release.yml` 组装/发布、`latest*.yml` 与
`channels/stable.json` 的验证，以及回滚。读者是仓库 owner 或 release 值班人。

状态（2026-12-09 核对）：`ShuJ0/plan-s` 已公开（`visibility: public`），但**还没有任何 release**。
发布 lane 默认**不要求 Apple 凭据**：没有 5 个 macOS 签名/公证 secrets 时，`release.yml` 只构建
Windows 与 Linux，macOS 从源码构建（[ADR-0005](adr/0005-no-paid-apple-release.md)）。补齐 secrets 后
同一个 workflow 自动把 macOS 加回发布集，不需要改代码。

## 相关文件

| 文件 | 作用 |
| --- | --- |
| `.github/workflows/prepare-release.yml` | 开版本 bump 分支和 PR |
| `.github/workflows/release.yml` | 从同一个 pinned commit 构建（按凭据决定是否含 macOS）、组装 draft、校验 feed、发布 |
| `.github/workflows/promote-stable.yml` | 把已发布版本提升为 `stable` 通道 |
| `workbench/scripts/stable-channel.mjs` | soak/版本/镜像检查与 `stable.json` 记录 |
| `.github/workflows/sync-published-release.yml` | release 发布后镜像到 legacy updater 仓库（仅当配置变量） |
| `workbench/electron-builder.yml` | 产物定义与 `publish.owner/repo = ShuJ0/plan-s` |

## macOS 签名凭据（可选）

`release.yml` 的 `prepare` job 读取 5 个 macOS 签名/公证 secrets，把是否存在写进 `macos` output：

- **齐全**：`mac` job 构建、签名、公证并 staple macOS；`latest-mac.yml` 与两架构 dmg/zip 进入 draft。
- **缺失**：`mac` job 跳过；`assemble` 只要求 Windows/Linux 资产与 `latest.yml` /
  `latest-linux.yml`。这是默认状态（本机只有 Apple Development 证书，仓库 secrets 为 0）。

| Secret | 内容 | 来源 |
| --- | --- | --- |
| `MAC_CERT_P12_BASE64` | Developer ID Application 证书与私钥导出的 `.p12`，base64 编码 | Apple Developer → Certificates, Identifiers & Profiles → Certificates → Developer ID Application |
| `MAC_CERT_PASSWORD` | 导出该 `.p12` 时设置的密码 | 导出时设定 |
| `APPLE_API_KEY_P8_BASE64` | App Store Connect API 密钥 `.p8`，base64 编码 | App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys |
| `APPLE_API_KEY_ID` | 该 key 的 Key ID | 同上 |
| `APPLE_API_ISSUER_ID` | 团队的 Issuer ID | 同上页面顶部 |

写入（文件名是示例，换成自己的路径；Linux 上把 `base64 -i` 换成 `base64 -w0`）：

``sh
base64 -i DeveloperIDApplication.p12 | gh secret set MAC_CERT_P12_BASE64 --repo ShuJ0/plan-s
base64 -i AuthKey_<KEY_ID>.p8 | gh secret set APPLE_API_KEY_P8_BASE64 --repo ShuJ0/plan-s
gh secret set MAC_CERT_PASSWORD --repo ShuJ0/plan-s
gh secret set APPLE_API_KEY_ID --repo ShuJ0/plan-s
gh secret set APPLE_API_ISSUER_ID --repo ShuJ0/plan-s
gh secret list --repo ShuJ0/plan-s
``

可选：legacy updater 镜像。只有配置仓库变量 `LEGACY_RELEASES_REPO`（`<owner>/<repo>`）并提供对该仓库有
`contents: write` 的 `RELEASES_PAT` 时，`release.yml`/`sync-published-release.yml` 才会镜像同一份字节。
首个 release 不需要：

``sh
gh variable set LEGACY_RELEASES_REPO --repo ShuJ0/plan-s --body "<owner>/<repo>"
printf '%s' "<PAT>" | gh secret set RELEASES_PAT --repo ShuJ0/plan-s
``

仓库设置检查（不满足会让 prepare 或发布步骤失败）：

- Settings → Actions → General：允许 GitHub Actions 创建 PR（`prepare-release.yml` 用 `GITHUB_TOKEN` 开 PR）；
- 不要给 `v*` tag 或 `channels` 分支加阻止 `github-actions[bot]` 的 ruleset；
- 各 job 已声明需要的 `contents: write` / `actions: write` / `packages: write`，默认 token 权限保持 read 即可。

## 0. 首个 release（没有版本 bump PR 时）

仓库还没有 release，可以直接从 `main` 发布当前 `package.json` 版本，不需要先跑 `prepare-release.yml`：

``sh
gh workflow run release.yml --repo ShuJ0/plan-s --ref main -f publish=true
``

之后所有版本都走第 1 步的 bump PR。

## 1. 开版本 bump PR

``sh
gh workflow run prepare-release.yml --repo ShuJ0/plan-s --ref main -f bump=patch
# minor 用 -f bump=minor；自定义用 -f bump=custom -f version=0.1.197
``

workflow 会从 `workbench/package.json` 的当前版本算出下一个版本，拒绝已存在的 release 或
`release/vX.Y.Z` 分支，在 `release/vX.Y.Z` 上提交 bump（同步 data-format、locale 与 ratchet 文件），
开 PR 到 `main`，再 dispatch `ci.yml`。等该 PR 的 CI 全绿后合并（`gh pr checks <n> --repo ShuJ0/plan-s`）；
合并方式沿用仓库默认。

## 2. 合并后组装 draft

合并会以 `workbench/package.json` 变更触发 `release.yml`（push 到 `main`）。它从合并 commit 构建
macOS（仅签名模式）、Windows、Ubuntu，签名/公证/装订 macOS 产物、校验每个 feed 的 sha512，然后创建或更新
**draft** release `vX.Y.Z`，不会自动发布。

``sh
gh run list --repo ShuJ0/plan-s --workflow release.yml --limit 3
gh run watch <run-id> --repo ShuJ0/plan-s
gh release view vX.Y.Z --repo ShuJ0/plan-s --json isDraft,assets,url
``

draft 资产必须与 `macos` 模式一致（`assemble` job 会拒绝缺项）：

- 两种模式都有：`latest.yml`、`latest-linux.yml`、`Workbench-X.Y.Z-setup.exe` 与 blockmap、
  `Workbench-X.Y.Z-amd64.deb`、`Workbench-X.Y.Z-x86_64.AppImage`、`Workbench-X.Y.Z-x86_64.rpm`；
  稳定名副本 `Workbench-setup.exe`、`Workbench-amd64.deb`、`Workbench.AppImage`、
  `Workbench-x86_64.rpm`；以及 `SHA256SUMS-ubuntu-x64.txt`。
- 仅签名模式（`macos=true`）：`latest-mac.yml`、两架构的 dmg/zip 与 blockmap、`Workbench.dmg`、
  `Workbench-intel.dmg`。无凭据时这些文件不存在是预期，不是漏传。

## 3. 发布 draft

发布要再手动跑一次 `release.yml`，带 `publish=true`，让它在同一个 pinned commit 上重建、重校验并 publish。
`ref` 用 draft 的 `targetCommitish`（即 bump PR 的合并 commit），这样即使 `main` 已经前进也不会把 draft
指到别的 commit：

``sh
target=$(gh release view vX.Y.Z --repo ShuJ0/plan-s --json targetCommitish --jq .targetCommitish)
gh workflow run release.yml --repo ShuJ0/plan-s --ref main -f ref="$target" -f publish=true
``

这次运行按同一套 feed 校验重新上传资产（`--clobber`），然后 `gh release edit --draft=false --latest` 发布
`vX.Y.Z`，并在 tag 上 dispatch `npm-package.yml` 与 `docker.yml`。配置了 legacy 镜像时还会同步发布。
`release.yml` 不会覆盖已发布版本；同一版本的重跑只能发生在 publish 之前。

## 4. 验证发布

``sh
gh release view vX.Y.Z --repo ShuJ0/plan-s --json tagName,isDraft,isPrerelease,url \
  --jq '{tag:.tagName,draft:.isDraft,prerelease:.isPrerelease,url:.url}'
gh api repos/ShuJ0/plan-s/releases/latest --jq '.tag_name, (.assets[].name)'

for f in latest.yml latest-linux.yml; do
  curl -fsSL "https://github.com/ShuJ0/plan-s/releases/latest/download/$f" | head -5
done
# 有签名凭据的 release 再验 macOS feed
curl -fsSL "https://github.com/ShuJ0/plan-s/releases/latest/download/latest-mac.yml" | head -5

curl -fsSIL -o /dev/null -w '%{http_code} %{url_effective}' \
  https://github.com/ShuJ0/plan-s/releases/latest/download/Workbench.AppImage
echo
``

验收：`isDraft=false`、`isPrerelease=false`；`/releases/latest` 的 `tag_name` 是 `vX.Y.Z`；`latest*.yml`
的 `version`/`path`/`sha512` 与实际资产一致（assemble job 已按字节比对）；产物内 `app-update.yml` 是
`owner: ShuJ0` / `repo: plan-s`（macOS/Windows/Linux job 都会检查）。没有 macOS 资产的 release 不提供
`latest-mac.yml`，这是设计（ADR-0005），不是发布失败。

## 5. 提升 stable

`stable` 是自托管服务器跟随的通道。`promote-stable.yml` 把 `ghcr.io/shuj0/workbench` 的 `stable` tag
移到该 release 已发布的 digest，并把记录写到
`channels` 分支的 `stable.json`；它不重新构建镜像。Cloud home 镜像已退役（ADR-0004），只提升服务端镜像。

``sh
# 发布后我们自己的 Cloud 跑满 48 小时
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f soaked=true

# 首个 release 或紧急修复可跳过 soak
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f urgent=true
``

要求：`vX.Y.Z` 是已发布且非 prerelease 的 release；`ghcr.io/shuj0/workbench:vX.Y.Z` 带
linux/amd64 + linux/arm64（由 tag 上的 `docker.yml` 发布）。第一次运行会创建 `channels` 分支。

``sh
curl -fsSL https://raw.githubusercontent.com/ShuJ0/plan-s/channels/stable.json \
  | jq '{version,image,releaseUrl,promotedAt,history}'
docker buildx imagetools inspect ghcr.io/shuj0/workbench:stable
``

`stable.json` 的 `image` 必须是 digest 固定的引用；`version` 是刚提升的版本。仓库已公开，
`raw.githubusercontent.com` 的读取不需要认证。

## 6. macOS 本地构建（不发布）

没有 Developer ID 时，macOS 只在本机从源码构建，不进 release：

``sh
cd workbench
pnpm install --frozen-lockfile
pnpm package:mac
# release/mac-arm64/Workbench.app（未签名）
``

未签名 `.app` 在本机可以直接运行；Gatekeeper 只拦从网络下载的副本。不要把这个包分发给别人，
也不要期待 macOS 自动更新：没有签名就没有可用的 `latest-mac.yml`。

## 7. 回滚

- **draft 阶段出错**：修好原因后重新 dispatch `release.yml`（同一版本会覆盖 draft 资产）；若决定放弃该版本，
  `gh release delete vX.Y.Z --repo ShuJ0/plan-s --yes --cleanup-tag`，再用更大的版本重新走第 1 步。删除 draft
  不影响已安装客户端。
- **已发布版本有问题**：不要手改 `latest*.yml`。`release.yml` 拒绝覆盖已发布版本；正确做法是尽快用
  `prepare-release` 发一个更高的 patch，安装中的客户端只认更高版本。已发布 release 的资产是 `latest*.yml`
  的 sha512 指向对象，替换字节会让所有更新失败。
- **stable 通道回滚**：用 record 里的上一个版本再跑一次 `promote-stable.yml` 并带 `allow_older=true`：

  ``sh
  gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
    -f version=<previous> -f soaked=true -f allow_older=true
  ``

  写 `stable.json` 失败时，workflow 会把服务器镜像的 `stable` tag 放回 record 仍指向的 digest；`stable.json` 的
  `history` 保留 90 天内提升过的版本。
- **镜像/npm 包**：按 tag 推送的制品不可变；回滚等于发新版本并重新提升 stable。

## 首次发布检查清单

1. 决定是否要 macOS 资产：要就配置 5 个 secrets；不配置则接受 Windows/Linux-only（默认）。
2. `gh variable list --repo ShuJ0/plan-s` 里 `LEGACY_RELEASES_REPO` 为空，或已同时配置 `RELEASES_PAT`；
3. 无凭据时 `release.yml` 的 `prepare` 打印 `No macOS signing credentials` 是预期，不阻塞发布；
4. draft 资产与 `macos` 模式一致，两个（或三个）feed 校验通过；
5. 发布后 `/releases/latest`、`latest.yml`、`latest-linux.yml`、稳定名链接都可读；有 macOS 时另验 `latest-mac.yml`；
6. 首次 `promote-stable.yml` 后 `channels/stable.json` 存在，digest 与 `stable` tag 一致。
