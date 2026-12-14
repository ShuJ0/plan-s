# #205 mac `package:mac:dir` 首次 `afterPack` ENOENT（#192）验证

- 日期：2026-12-15（Asia/Shanghai）
- 基线：`main@13286b463ed955d5936a915efd6d798e1783ebe9`（最新 main；比 #192 的 `dd23b31a` 新，但 `workbench/scripts/after-pack.mjs`、`workbench/scripts/prepare-browser.mjs`、`workbench/electron-builder.yml`、`workbench/package.json` 相对 `dd23b31a` **没有改动**）
- 环境：macOS 27.2.1（26B131）arm64；Node `v24.22.3`；pnpm `10.33.0`；electron-builder `26.15.3`；Electron `43.8.13`
- 工作树：从 `origin/main` 新建的干净 worktree（分支 `ticket/205-mac-dir-afterpack`）；只执行过一次 `pnpm install --frozen-lockfile`，之后**没有手动重跑 electron-builder、没有手动删 release/dist-native、没有并发构建**
- 证据文件：`run{1,2,3}.log`（完整 stdout/stderr）、`run{1,2,3}.txt`（退出码/hash/pak 读数）、`build-metadata.txt`、`targeted-tests.txt`、`ai-docs-check.txt`

## 结论

**未复现。** 在最新 main 的干净 checkout 上，连续 3 次 `CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir` 都直接 exit 0（无手动重跑），3 次 `app.asar` SHA-256 完全一致，且打包后的 `Resources/browser-engine/chrome/chrome-headless-shell-mac-arm64/headless_command_resources.pak` 每次都在。

**#192 的失败形态不是单进程内的构建顺序 / 目录清理 / extraResources 复制 / arm64-x64 双目标竞争缺陷**：

- #192 报错栈是 `verifyBrowserBundle` → `verifyBundleInventory` → `bundleInventory` 的 `visit()` 里对 `lstatSync` 得 `ENOENT`（`prepare-browser.mjs:59`），对象是 `readdirSync(parent).sort()` **刚返回**的文件名（`prepare-browser.mjs:55`）。
- 如果 `extraResources` 只是漏复制了这个 `.pak`，它不会出现在 `readdirSync` 结果里，`visit()` 不会对它 `lstatSync`，失败会变成 `bundleInventory` 结果与 manifest 不符（`Browser bundle inventory is incomplete or modified`），而不是 `lstatSync` 的 `ENOENT`。
- 因此 #192 的读数是：该目录项在 `readdirSync` 枚举时存在，紧接着 `lstatSync` 时消失了——即 `afterPack` 校验期间 `release/mac-arm64/Workbench.app/Contents/Resources/browser-engine` 被并发删改（TOCTOU）。#192 的失败产物目录已被后续重试重建（`release/mac-arm64` 目录及 `app.asar`/`browser-engine` 等主要产物的 birth time 为重试时刻 19:46:50–19:46:54；Chrome 源文件保留 zip 时间戳），现存证据无法指认当时具体是哪个外部进程（另一个构建/清理/手工 `rm`）改动了它；#192 提交的 `build-package-mac-dir.log` 本身也有多行片段拼接/覆盖痕迹（598、601、622–623 行，两个 `Browser ready` 片段挤在一行等），与并发写/终端覆盖一致，但不足以作为唯一实证。

### 四个候选的逐条判定

| 候选 | 判定 | 代码/实测依据 |
|---|---|---|
| 构建顺序 | 排除 | `package.json` 的 `package:mac:dir` 用 `&&` 串行：`pnpm package:prepare && pnpm build:speech && pnpm build:cua && electron-builder --mac dir --arm64 --publish never`；`package:prepare` 也是 `&&` 串行，`build:browser` 在 `electron-builder` 之前完成。`run1.log` 干净首跑按顺序走完并以 exit 0 结束。 |
| 目录清理 | 排除 | `package:mac:dir` 不调用 `pnpm clean`；`prepare-browser.mjs` 的 `stageBrowserTarget` 只清理自己在 `dist-native/browser/.prepare-*` 下的临时目录，先 `verifyBrowserBundle(stage)` 再原子 `renameSync(stage, destination)`，且 `finally` 只删本次 scratch；`prepare-duckdb`/`prepare-cua` 只动各自的 `dist-native/duckdb`、`dist-native/<arch>` 树，不碰 `release/mac-arm64`。 |
| extraResources 复制 | 排除（单进程） | `electron-builder.yml` 的 `mac.extraResources` 把 `dist-native/browser/darwin-${arch}` 复制到 `browser-engine`。electron-builder 26.15.3 的 `PlatformPackager.doPack` 在 `emitAfterPack` 之前 `await copyFiles(extraResourceMatchers)` 与 `await copyFiles(extraFileMatchers)`；`copyFiles` → `copyDir` → `walk` 对每个文件 `await` 复制完成。3 次实跑都在 `afterPack` 的完整 inventory 校验处通过。 |
| arm64/x64 双目标竞争 | 排除 | 命令 `--mac dir --arm64` 只打包 arm64（日志只有一行 `packaging platform=darwin arch=arm64`，`release/builder-debug.yml` 只有 `arm64` 顶层键）；`prepare-browser.mjs` 在 macOS 无参数时按 `["darwin-arm64", "darwin-x64"]` **for-await 串行**准备，每个 target 用独立 `mkdtempSync` 临时目录和独立 destination，不共享文件。 |
| `release/mac-arm64` 在 `afterPack` 校验期间被并发删改（TOCTOU） | 与 #192 栈最吻合；具体进程无法从现存证据确认 | `verifyBrowserBundle` 的 `lstatSync` ENOENT 只能来自枚举后文件消失；`prepare-browser.mjs`/`after-pack.mjs` 自身没有删除 `browser-engine` 的路径，`afterPack` 内部各校验是 `await` 串行。若在同一工作树里并行跑第二个 electron-builder/清理/手工 `rm` 就会命中此窗口。 |

结论边界：以上代码判定针对**单次 `package:mac:dir` 进程**。#192 当时是否确有第二个进程/外部清理，现存日志和产物不足以唯一指认；本 PR 不靠加重试盖子，也不改无关代码。

## 连续 3 次构建读数

开始前工作树无 `dist-native/` 与 `release/`（run 1 是干净首跑）；run 2、run 3 在同一工作树**连续**执行，期间不清理产物、不手动重跑 electron-builder。

| 运行 | 命令 | exit | 耗时（`time` real） | `app.asar` SHA-256 | `app.asar` 字节 | `.pak` 存在 | `.pak` SHA-256 / 字节 | 日志 |
|---|---|---:|---:|---|---:|---|---|---|
| run 1 | `CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir` | 0 | 1m19.597s | `203f8072dc25a19efd436ef9ccd9f9f5366755ba9df76d8c8a2e20b938a98e19` | 18245818 | yes | `5dacfe683bbd88ab1c96dfbaa1f375b54821235772cb71dd71273350cdfec867` / 3033 | `run1.log`、`run1.txt` |
| run 2 | 同上 | 0 | 40.687s | `203f8072dc25a19efd436ef9ccd9f9f5366755ba9df76d8c8a2e20b938a98e19` | 18245818 | yes | `5dacfe683bbd88ab1c96dfbaa1f375b54821235772cb71dd71273350cdfec867` / 3033 | `run2.log`、`run2.txt` |
| run 3 | 同上 | 0 | 31.799s | `203f8072dc25a19efd436ef9ccd9f9f5366755ba9df76d8c8a2e20b938a98e19` | 18245818 | yes | `5dacfe683bbd88ab1c96dfbaa1f375b54821235772cb71dd71273350cdfec867` / 3033 | `run3.log`、`run3.txt` |

- 三次 `.pak` 路径：`release/mac-arm64/Workbench.app/Contents/Resources/browser-engine/chrome/chrome-headless-shell-mac-arm64/headless_command_resources.pak`（与 `dist-native/browser/darwin-arm64/...` 源文件 sha256 一致）。
- 三次产物 `app.asar` sha256 一致：`203f8072dc25a19efd436ef9ccd9f9f5366755ba9df76d8c8a2e20b938a98e19`。
- run 1 较慢是首次下载/解压 Electron、Chromium、cloudflared、CUA、Android platform-tools、DuckDB 等；run 2/3 使用已生成的缓存/产物但仍是完整 `package:mac:dir`（`build` → `package:prepare` → `build:speech` → `build:cua` → `electron-builder`），没有跳过任何步骤。

## 针对性测试与配置检查

- `./node_modules/.bin/vitest run scripts/prepare-browser.test.mjs scripts/after-pack.test.mjs scripts/packaging.test.ts --maxWorkers=4` → **3 个文件 / 32 个测试全部通过**（`targeted-tests.txt`）。
- `node --experimental-strip-types ai-docs/cli.ts check` → 通过（结果见 `ai-docs-check.txt`）。

## 复跑命令

```bash
# 从最新 main 的干净 checkout（无 dist-native/、release/）
cd workbench
pnpm install --frozen-lockfile
for i in 1 2 3; do
  CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir || exit 1
  shasum -a 256 release/mac-arm64/Workbench.app/Contents/Resources/app.asar
  test -f release/mac-arm64/Workbench.app/Contents/Resources/browser-engine/chrome/chrome-headless-shell-mac-arm64/headless_command_resources.pak
done
```

若要复现/验证针对性测试：

```bash
cd workbench
./node_modules/.bin/vitest run scripts/prepare-browser.test.mjs scripts/after-pack.test.mjs scripts/packaging.test.ts --maxWorkers=4
```

## 失效条件 / 未验证

- 只在 macOS 27.2.1 arm64 本机验证；未在 GitHub Actions macOS runner、Intel mac 或 Windows/Linux 上验证打包矩阵。
- 本结论不能排除外部并发修改这类环境故障：若在同一 `workbench/` 下同时跑第二个 electron-builder、`pnpm clean` 或手工清理，`afterPack` 仍可能在校验窗口里看到文件消失；要根治这类外部竞争需在 CI/本机保证同一 checkout 不并发打包。
- #192 发生时的确切外部进程无法从现存日志/产物确认；若下次再遇到，需先保留失败时的 `release/mac-arm64` 现场、并发进程列表与日志原文再判读。
- 本 PR 不改产品代码（没有找到可复现的代码缺陷）；只新增本证据目录。
