# ADR-0005 · 不付 Apple Developer Program 费用，发布只含 Windows 与 Linux

- **Status**: Accepted
- **Date**: 2026-12-09
- **Ticket**: #39
- **范围**: `.github/workflows/release.yml`、`workbench/scripts/ci-workflow.test.ts`、
  `docs/release.md`、`workbench/README.md`

## Context

macOS 的正式分发需要 Developer ID Application 证书和 App Store Connect API key，二者只能从付费的
Apple Developer Program（99 美元/年）获得。本机只有 Apple Development 证书，仓库 secrets 为 0，
首个 release 因此无法发布：`latest*.yml`、`/releases/latest/download/...` 与
`channels/stable.json` 都不存在（#39/#41）。

项目不通过发布获利，owner 决定不为 macOS 分发付这笔费用。

## Decision

1. **macOS 签名是可选能力，不是发布的前置条件。** `release.yml` 的 prepare 读取 5 个 secrets 并输出
   `macos`；齐全才跑 mac job，否则跳过。
2. **无凭据时发布 Windows + Linux。** assemble 只要求 `latest.yml`、`latest-linux.yml` 与两平台的
   安装包；`latest-mac.yml`、dmg/zip 不属于发布集。
3. **macOS 只从源码构建。** `workbench` 的 `pnpm package:mac` 出未签名 `.app`，供本机使用；
   不分发、不提供自动更新。
4. **有凭据后不改代码。** 补齐 5 个 secrets 后，同一条 workflow 自动恢复 mac job 与 `latest-mac.yml`。

## Verification

本机（`workbench/` 内）：

```sh
pnpm exec vitest run scripts/ci-workflow.test.ts
```

测试钉住：prepare 输出 `macos`、mac job 的条件、assemble 在 mac 跳过时仍运行、macOS 资产只在
`macos=true` 时进入必需清单。

真实发布由 `release.yml` 在 GitHub Actions 上验证：无 secrets 时 prepare 打印 notice、mac job
skipped、assemble 通过；发布后 `/releases/latest/download/latest.yml` 与 `latest-linux.yml`
未认证 200。

## Consequences

- 首个 release 不再被 Apple 凭据阻塞；Windows/Linux 的安装包、自动更新与稳定链接可以发布。
- macOS 用户没有官方二进制，也没有自动更新；需要自行构建。
- Windows 安装包仍无代码签名（SmartScreen “unknown publisher”），Linux 包未签名；两者与 macOS
  签名无关。
- 如果将来获得 Developer ID，只需配置 5 个 secrets；发布 lane 的 macOS 分支保持原样。
