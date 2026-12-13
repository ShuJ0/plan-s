# 性能基线（S0，`0fbac97`）

- 日期：2026-12-13
- 基线：Workbench 0.1.196，`main@0fbac97`
- 机器：Apple M6，12 核，24 GB，macOS arm64，Node v24.22.3
- 复跑脚本：`workbench/scripts/bench-baseline.ts`
- 机器可读结果：`docs/perf-baseline.json`
- 火焰图：`docs/perf-baseline-flamegraph.svg`

## 结论

| 项 | 读数 | 口径 |
|---|---|---|
| CI main 全量 p50 / p95 | **1,121s / 2,402.4s** | `branch=main` + `event=push\|schedule`，最近 20 次 completed：6 success / 12 failure / 2 cancelled |
| CI main success-only p50 / p95 | **1,527s / 2,137.5s** | 同一 main 窗口，仅 6 次 success |
| PR CI 全量 p50 / p95 | **776.5s / 1,113.1s** | `event=pull_request`，最近 20 次 completed：8 success / 9 failure / 3 cancelled；单列 |
| 本机 src 测试 | **446s / 12,204 passed / 0 failed** | `pnpm exec vitest run src`，1,134 个文件，同一 checkout |
| 冷启动 listening p50 / p95 | **975ms / 985ms** | `bench-server-start.mjs --source --node`，20 次，源码服务端 |
| 冷启动 answered p50 / p95 | **996ms / 1,006ms** | 同上，`/api/health` 首次回答 |
| 首屏 FCP / 可用 | **96ms / 146ms** | `bench-desktop`，生产构建，假引擎，首次加载 |
| 首个 token | **117ms** | 发送后第一个 `message` SSE 帧到页面 |
| 首个服务端帧 | **116ms** | 发送后第一个 SSE 帧 |

## CI 窗口（口径）

main 与 PR 是两套 population，分表统计，不混：

### main（push / schedule）

- 采样：`branch=main`、`event=push|schedule`、`status=completed`，按 `created_at` 取最近 20 次。
- 窗口：`2026-12-13T09:06:18Z` → `2026-12-10T13:35:43Z`；6 success / 12 failure / 2 cancelled。
- 墙钟：`created_at` → `updated_at`（含排队）；p50/p95 用线性插值。
- 全量 p50 **1,121s** / p95 **2,402.4s**；success-only（6 次）p50 **1,527s** / p95 **2,137.5s**。

上一版把 PR/分支 CI 混进了 main 窗口（20 条里只有 2 条 main），所以 1,527/2,137.5 看似不可复现。按 main population 重算，这两个数与计划里的旧读数逐字一致：**旧读数没有问题，错的是 population**。

### PR（pull_request）

- 采样：`event=pull_request`、`status=completed`，按 `created_at` 取最近 20 次；head branch 不限。
- 窗口：`2026-12-13T14:44:18Z` → `2026-12-12T13:17:59Z`；8 success / 9 failure / 3 cancelled。
- 全量 p50 **776.5s** / p95 **1,113.1s**；success-only（8 次）p50 **875s** / p95 **1,016.6s**。
- 这 20 条含本 PR 两次被新 push 取消的 run（52s / 79s），只用于看 PR CI 的分布，不参与 main 表。

`ci.samples` 只放 main 的 20 条；PR 的 20 条在 `ci.pr.samples`。两处的 `population` 字段就是这张表的边界。

## 本机测试（src 与全范围）

命令：

```sh
cd workbench
pnpm install --frozen-lockfile
pnpm exec vitest run src
```

- 2026-12-13 实测：**exit 0，446s（7m26s）**，12,208 个测试中 **12,204 passed / 0 failed / 1 pending**，1,134 个文件。
- 这是 `src` 子树；票面写的就是「src 测试」。
- 额外尝试了 `OMB_VITEST_WORKERS=8 pnpm exec vitest run`（server/electron/evals 全范围）：跑到 **17m27s 时 CPU 0%**，卡在宿主相关 e2e，手动停掉；记为**未验**，不是通过，也不是失败，JSON 的 `fullSuite.completed` 为 `false`。CI 的 8 分片全量仍然由 CI 覆盖；本机全范围需要一个干净的 e2e 环境，另开票处理。

## 冷启动

命令：

```sh
cd workbench
node --experimental-strip-types scripts/bench-server-start.mjs \
  --data /tmp/openmausbot-bench-s0/data \
  --source --node --runs 20 --cpu-prof /tmp/openmausbot-bench-s0/cpu
```

- 20 个 listening 样本：962–1,436ms；answered：984–1,444ms；CPU：1,200–1,419ms。
- 这是**源码服务端**的冷启动，不是打包 App。打包 App 的 0 终端口径是 #192（S2），不能拿这张表替代。
- 冷启动的第一次 run 含首次数据目录初始化，数值偏高；p95 已包含它。

## 首屏 / 首个 token

命令：

```sh
cd workbench
NODE_OPTIONS=--max-old-space-size=10240 node --experimental-strip-types scripts/bench-desktop.ts \
  --only start,stream --out /tmp/bench-desktop.json \
  --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

- 首屏：`domContentLoaded 18ms`、`FCP 96ms`、`sidebar/transcript 146ms`、`LCP 176ms`。这是生产构建 + 假引擎的
  **桌面窗口内页面**，不含 Electron 主进程/窗口创建；窗口创建在 #192 的打包 App 口径里。
- 首个 token：**117ms**（`stream.firstTokenMs`，发送后第一条 `message` SSE 帧到页面）。
- 首个服务端帧：**116ms**（`stream.firstServerFrameMs`）。

## 火焰图

`docs/perf-baseline-flamegraph.svg` 来自冷启动的一次 V8 `.cpuprofile`（5,849 帧、818 样本）：宽度是 self time，深度是调用栈；不是采样
timeline，也不是 Electron 主进程的 profile。用 `--cpu-prof` 重新生成，再跑脚本的 `flame` 段即可替换。

## 复跑（干净 clone）

```sh
git clone https://github.com/ShuJ0/plan-s.git
cd plan-s/workbench
pnpm install --frozen-lockfile
gh auth login                      # CI API
node --experimental-strip-types scripts/bench-baseline.ts \
  --out ../docs/perf-baseline.json \
  --flame-out ../docs/perf-baseline-flamegraph.svg
```

可选：

- `--skip-tests`：不跑全量 Vitest，只取 CI + 冷启动 + UI。
- `--skip-ui`：没有 Chrome 或不需要 UI 时。
- `--desktop /tmp/desktop.json`：复用一次 `bench-desktop` 的结果。
- `--tests-json /tmp/vitest.json --tests-ms 446000`：复用一次已有的 Vitest JSON 与墙钟，不重跑。
- `--test-scope all|src`、`--test-workers N`：全量或只跑 `src`，以及并行 worker 数（默认 `min(8, cores/2)`）。
- `--ci-runs 20` / `--cold-runs 20`：采样次数。

## 失效条件

- CI 数字随 GitHub 保留窗口变化；脚本每次按 population 重新选 20 次窗口，结果写进 JSON 的 `ci.first/last/samples`（main）和 `ci.pr.first/last/samples`（PR），不写死。main 与 PR 不合并统计。
- 冷启动和 UI 是本机、单机、当次负载下的数；不是 P1 真机，也不是 Windows。跨机器比较只能看同一脚本的同一口径。
- UI 用假引擎，测的是渲染与传输入口，不是真实模型的首 token 延迟。
- 全量测试依赖 `pnpm install`；没有依赖或 Node 版本不同，数字不可比。
