# ADR-0004 · 退役 Cloud home 镜像，stable 频道只记录服务端镜像

- **Status**: Accepted
- **Date**: 2026-12-08
- **Ticket**: #40
- **Supersedes**: ADR-0002 §3 中 `ghcr.io/<owner>/workbench-cloud-home` 的发布与可见性说明
- **范围**: `workbench/Dockerfile`、`.github/workflows/docker.yml`、`.github/workflows/promote-stable.yml`、
  `workbench/scripts/stable-channel.mjs` 及相关测试、`workbench/README.md`、本 ADR

## Context

`docker.yml` 原先同时构建/发布服务端镜像与 Cloud home 镜像：`ghcr.io/<owner>/workbench` 与
`ghcr.io/<owner>/workbench-cloud-home`。Cloud home 的 `--target cloud-home` 在 2026-12-08 的真实运行
（run 48077927943）中构建失败：Dockerfile 仍用 `dist-server/cloud-home-start.js` 做 Caddy 校验与 CMD，
而 `server/cloud-home-start.ts` 已随 cloud-home 栈在 #1 / ADR-0001 中删除，本 fork 的历史里也没有它。
该镜像从未发布成功。

仓库现在公开，publish job 有 `packages: write`；这解决的是“能不能推包”，不是“Cloud home 镜像是否还存在”。
产品决定：**不恢复 `cloud-home-start.ts`，退役 Cloud home 镜像及其 build/publish lane。**

## Decision

1. **只发布服务端镜像。** `workbench/Dockerfile` 删除 `cloud-home` target，以及只服务它的 `edge`（Caddy）
   和 `tunnel`（cloudflared）stage、`CLOUD_HOME_ENGINES` 引擎层；默认（最后）target 仍是 `server`。
   `.github/workflows/docker.yml` 的 `build-and-smoke` 不再构建/冒烟 Cloud home，`publish` 只推
   `ghcr.io/<owner>/workbench`（linux/amd64 + linux/arm64）。
2. **stable 频道只移动服务端镜像。** `promote-stable.yml` 只校验/移动服务端镜像的 `stable` tag。
3. **stable.json 不再写 `cloudHomeImage`。** `scripts/stable-channel.mjs` 生成的新记录只含 `image`；
   读取旧记录时忽略 `cloudHomeImage`（旧记录仍可 promote，新记录不再带该字段）。部署侧兼容：
   `deploy/update.sh` 的读取器只取顶层 `image` / `version`（`json_top`），`deploy/e2e/update.sh` 生成的
   fixture 本来就没有这个字段；没有 `cloudHomeImage` 的 stable.json 不会破坏已部署服务器。
4. **可见性由仓库管理员在网页设置。** 公开仓库 + publish job 的 `packages: write` 足以推送镜像；首次发布后
   `docker pull ghcr.io/shuj0/workbench:latest` 预期可匿名拉取。GitHub 不会因为仓库公开就把已有的 package
   自动改为 public：若匿名拉取仍返回 401，owner 必须在 GitHub 网页把 package 设为 public：
   **Personal → Packages → workbench → Package settings → Danger Zone → Change visibility → Public**。
   本仓库不需要任何 secret，也没有 API/CLI 步骤能代替这次点击。
5. **旧的 Cloud Pro 部署文件保留但无镜像可部署。** `workbench/deploy/fly/**` 不再被 Dockerfile 复制，
   也没有 workflow 构建它；若将来恢复 Cloud Pro，需要新的 ADR 和新的镜像 lane。

## Verification

本机（macOS，`workbench/` 内）：

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run scripts/docker-image.test.ts scripts/testing/stable-channel.test.ts scripts/testing/deploy-update.test.ts
# 3 files, 65 tests passed
bash -n deploy/e2e/run.sh
```

Docker/Linux 侧只能在 GitHub Actions 上验证：PR 的 `docker.yml` 重新构建服务端镜像并跑完整冒烟
（含 tenant stack），`server-installer.yml` 的 pre-sandbox 升级 lane 在 `v0.1.182` 不存在时跳过并写
step summary，其余安装 lane 仍安装本 checkout 的镜像。首次 `:latest` 发布发生在 main 合并之后，匿名拉取由
owner 在发布后验证。

## Consequences

- 自托管只需要一个镜像名；`deploy/install.sh`、`compose.yaml`、`deploy/podman/install.sh` 的默认名与
  发布端一致。
- 部署文档不再要求 `workbench-cloud-home` 的 digest；stable.json 更小，历史记录不受影响。
- 旧 stable.json（带 `cloudHomeImage`）仍可读；promote 不会把它带进新记录。
- 在 package 可见性改为 public 之前，匿名 pull 401 是预期状态，不是发布失败；owner 需按第 4 条点击，
  之后 `docker pull ghcr.io/shuj0/workbench:latest` 才是验收命令。
- pre-sandbox 升级 lane 暂时处于“有镜像才跑”的状态；要真正覆盖它，需要发布一个带 `OMB_SERVER_IMAGE=1`
  之前的真实版本，或由 owner 指定一个真实存在的旧 tag（`OLD_IMAGE`）。
