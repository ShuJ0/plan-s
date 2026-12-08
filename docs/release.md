# 发布 runbook

本文件是 Workbench 的发布操作手册：从版本 PR 到 `release.yml` 组装/发布、`latest*.yml` 与
`channels/stable.json` 的验证，以及回滚。读者是仓库 owner 或 release 值班人。

状态（2026-12-08 核对）：`ShuJ0/plan-s` 已公开（`visibility: public`），但**还没有任何 release**，
仓库也没有配置发布 secrets/variables。首个 release 仍缺 Apple 签名与公证凭据，见“阻塞与凭据”；补齐之前
`release.yml` 会在 `prepare` job 直接拒绝，不会先跑 90 分钟的 macOS 构建。

## 相关文件

| 文件 | 作用 |
| --- | --- |
| `.github/workflows/prepare-release.yml` | 开版本 bump 分支和 PR |
| `.github/workflows/release.yml` | 从同一个 pinned commit 构建三平台、组装 draft、校验 feed、发布 |
| `.github/workflows/promote-stable.yml` | 把已发布版本提升为 `stable` 通道 |
| `workbench/scripts/stable-channel.mjs` | soak/版本/镜像检查与 `stable.json` 记录 |
| `.github/workflows/sync-published-release.yml` | release 发布后镜像到 legacy updater 仓库（仅当配置变量） |
| `workbench/electron-builder.yml` | 产物定义与 `publish.owner/repo = ShuJ0/plan-s` |

## 阻塞与凭据

`release.yml` 的 `prepare` job 先检查 5 个 macOS 签名/公证 secrets。缺失时运行在构建前失败，并输出一行
`::error::release needs signing credentials; missing repository secrets: <全部缺失项>`。

| Secret | 内容 | 来源 |
| --- | --- | --- |
| `MAC_CERT_P12_BASE64` | Developer ID Application 证书与私钥导出的 `.p12`，base64 编码 | Apple Developer → Certificates, Identifiers & Profiles → Certificates → Developer ID Application |
| `MAC_CERT_PASSWORD` | 导出该 `.p12` 时设置的密码 | 导出时设定 |
| `APPLE_API_KEY_P8_BASE64` | App Store Connect API 密钥 `.p8`，base64 编码 | App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys |
| `APPLE_API_KEY_ID` | 该 key 的 Key ID | 同上 |
| `APPLE_API_ISSUER_ID` | 团队的 Issuer ID | 同上页面顶部 |

写入（文件名是示例，换成自己的路径；Linux 上把 `base64 -i` 换成 `base64 -w0`）：

```sh
base64 -i DeveloperIDApplication.p12 | gh secret set MAC_CERT_P12_BASE64 --repo ShuJ0/plan-s
base64 -i AuthKey_<KEY_ID>.p8 | gh secret set APPLE_API_KEY_P8_BASE64 --repo ShuJ0/plan-s
gh secret set MAC_CERT_PASSWORD --repo ShuJ0/plan-s
gh secret set APPLE_API_KEY_ID --repo ShuJ0/plan-s
gh secret set APPLE_API_ISSUER_ID --repo ShuJ0/plan-s
gh secret list --repo ShuJ0/plan-s
```

可选：legacy updater 镜像。只有配置仓库变量 `LEGACY_RELEASES_REPO`（`<owner>/<repo>`）并提供对该仓库有
`contents: write` 的 `RELEASES_PAT` 时，`release.yml`/`sync-published-release.yml` 才会镜像同一份字节。
首个 release 不需要：

```sh
gh variable set LEGACY_RELEASES_REPO --repo ShuJ0/plan-s --body "<owner>/<repo>"
printf '%s' "<PAT>" | gh secret set RELEASES_PAT --repo ShuJ0/plan-s
```

仓库设置检查（不满足会让 prepare 或发布步骤失败）：

- Settings → Actions → General：允许 GitHub Actions 创建 PR（`prepare-release.yml` 用 `GITHUB_TOKEN` 开 PR）；
- 不要给 `v*` tag 或 `channels` 分支加阻止 `github-actions[bot]` 的 ruleset；
- 各 job 已声明需要的 `contents: write` / `actions: write` / `packages: write`，默认 token 权限保持 read 即可。

## 1. 开版本 bump PR

```sh
gh workflow run prepare-release.yml --repo ShuJ0/plan-s --ref main -f bump=patch
# minor 用 -f bump=minor；自定义用 -f bump=custom -f version=0.1.197
```

workflow 会从 `workbench/package.json` 的当前版本算出下一个版本，拒绝已存在的 release 或
`release/vX.Y.Z` 分支，在 `release/vX.Y.Z` 上提交 bump（同步 data-format、locale 与 ratchet 文件），
开 PR 到 `main`，再 dispatch `ci.yml`。等该 PR 的 CI 全绿后合并（`gh pr checks <n> --repo ShuJ0/plan-s`）；
合并方式沿用仓库默认。

## 2. 合并后组装 draft

合并会以 `workbench/package.json` 变更触发 `release.yml`（push 到 `main`）。它从合并 commit 构建 macOS
arm64+x64、Windows、Ubuntu，签名/公证/装订 macOS 产物、校验每个 feed 的 sha512，然后创建或更新
**draft** release `vX.Y.Z`，不会自动发布。

```sh
gh run list --repo ShuJ0/plan-s --workflow release.yml --limit 3
gh run watch <run-id> --repo ShuJ0/plan-s
gh release view vX.Y.Z --repo ShuJ0/plan-s --json isDraft,assets,url
```

draft 的资产必须齐全（`assemble` job 会拒绝缺项）：`latest-mac.yml`、`latest.yml`、`latest-linux.yml`；
两架构的 dmg/zip 与 blockmap；`Workbench-X.Y.Z-setup.exe` 与 blockmap；`Workbench-X.Y.Z-amd64.deb`、
`Workbench-X.Y.Z-x86_64.AppImage`、`Workbench-X.Y.Z-x86_64.rpm`；稳定名副本 `Workbench.dmg`、
`Workbench-intel.dmg`、`Workbench-setup.exe`、`Workbench-amd64.deb`、`Workbench.AppImage`、
`Workbench-x86_64.rpm`；以及 `SHA256SUMS-ubuntu-x64.txt`。

## 3. 发布 draft

发布要再手动跑一次 `release.yml`，带 `publish=true`，让它在同一个 pinned commit 上重建、重校验并 publish。
`ref` 用 draft 的 `targetCommitish`（即 bump PR 的合并 commit），这样即使 `main` 已经前进也不会把 draft
指到别的 commit：

```sh
target=$(gh release view vX.Y.Z --repo ShuJ0/plan-s --json targetCommitish --jq .targetCommitish)
gh workflow run release.yml --repo ShuJ0/plan-s --ref main -f ref="$target" -f publish=true
```

这次运行按同一套 feed 校验重新上传资产（`--clobber`），然后 `gh release edit --draft=false --latest` 发布
`vX.Y.Z`，并在 tag 上 dispatch `npm-package.yml` 与 `docker.yml`。配置了 legacy 镜像时还会同步发布。
`release.yml` 不会覆盖已发布版本；同一版本的重跑只能发生在 publish 之前。

## 4. 验证发布

```sh
gh release view vX.Y.Z --repo ShuJ0/plan-s --json tagName,isDraft,isPrerelease,url \
  --jq '{tag:.tagName,draft:.isDraft,prerelease:.isPrerelease,url:.url}'
gh api repos/ShuJ0/plan-s/releases/latest --jq '.tag_name, (.assets[].name)'

for f in latest-mac.yml latest.yml latest-linux.yml; do
  curl -fsSL "https://github.com/ShuJ0/plan-s/releases/latest/download/$f" | head -5
done

curl -fsSIL -o /dev/null -w '%{http_code} %{url_effective}' \
  https://github.com/ShuJ0/plan-s/releases/latest/download/Workbench.AppImage
echo
```

验收：`isDraft=false`、`isPrerelease=false`；`/releases/latest` 的 `tag_name` 是 `vX.Y.Z`；`latest*.yml`
的 `version`/`path`/`sha512` 与实际资产一致（assemble job 已按字节比对）；产物内 `app-update.yml` 是
`owner: ShuJ0` / `repo: plan-s`（macOS/Windows/Linux job 都会检查）。

## 5. 提升 stable

`stable` 是自托管服务器跟随的通道。`promote-stable.yml` 把 `ghcr.io/shuj0/workbench` 与
`ghcr.io/shuj0/workbench-cloud-home` 的 `stable` tag 移到该 release 已发布的 digest，并把记录写到
`channels` 分支的 `stable.json`；它不重新构建镜像。

```sh
# 发布后我们自己的 Cloud 跑满 48 小时
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f soaked=true

# 紧急修复可跳过 soak
gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
  -f version=X.Y.Z -f urgent=true
```

要求：`vX.Y.Z` 是已发布且非 prerelease 的 release；两个镜像的 `vX.Y.Z` 都带所需平台（server 为
linux/amd64 + linux/arm64，cloud-home 为 linux/amd64）。第一次运行会创建 `channels` 分支。

```sh
curl -fsSL https://raw.githubusercontent.com/ShuJ0/plan-s/channels/stable.json \
  | jq '{version,image,cloudHomeImage,releaseUrl,promotedAt,history}'
docker buildx imagetools inspect ghcr.io/shuj0/workbench:stable
```

`stable.json` 的 `image`/`cloudHomeImage` 必须是 digest 固定的引用；`version` 是刚提升的版本。仓库已公开，
`raw.githubusercontent.com` 的读取不需要认证。

## 6. 回滚

- **draft 阶段出错**：修好原因后重新 dispatch `release.yml`（同一版本会覆盖 draft 资产）；若决定放弃该版本，
  `gh release delete vX.Y.Z --repo ShuJ0/plan-s --yes --cleanup-tag`，再用更大的版本重新走第 1 步。删除 draft
  不影响已安装客户端。
- **已发布版本有问题**：不要手改 `latest*.yml`。`release.yml` 拒绝覆盖已发布版本；正确做法是尽快用
  `prepare-release` 发一个更高的 patch，安装中的客户端只认更高版本。已发布 release 的资产是 `latest*.yml`
  的 sha512 指向对象，替换字节会让所有更新失败。
- **stable 通道回滚**：用 record 里的上一个版本再跑一次 `promote-stable.yml` 并带 `allow_older=true`：

  ```sh
  gh workflow run promote-stable.yml --repo ShuJ0/plan-s --ref main \
    -f version=<previous> -f soaked=true -f allow_older=true
  ```

  写 `stable.json` 失败时，workflow 会把两个 `stable` tag 放回 record 仍指向的 digest；`stable.json` 的
  `history` 保留 90 天内提升过的版本。
- **镜像/npm 包**：按 tag 推送的制品不可变；回滚等于发新版本并重新提升 stable。

## 首次发布检查清单

1. `gh secret list --repo ShuJ0/plan-s` 能看到 5 个签名/公证 secrets；
2. `gh variable list --repo ShuJ0/plan-s` 里 `LEGACY_RELEASES_REPO` 为空，或已同时配置 `RELEASES_PAT`；
3. `release.yml` 的 `prepare` 不再报 missing secrets；
4. draft 资产齐全，三个 feed 校验通过；
5. 发布后 `/releases/latest`、`latest*.yml`、稳定名链接都可读；
6. 首次 `promote-stable.yml` 后 `channels/stable.json` 存在，digest 与 `stable` tag 一致。
