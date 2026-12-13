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
| CI 全量 p50 / p95 | **779s / 1,035s** | GitHub Actions `CI` workflow，20 次窗口，6 success / 12 failure / 2 cancelled |
| CI success-only p50 / p95 | **875s / 935s** | 同一窗口，仅 success |
| 本机 src 测试 | **446s / 12,204 passed / 0 failed** | `pnpm exec vitest run src`，1,134 个文件，同一 checkout |
| 冷启动 listening p50 / p95 | **975ms / 985ms** | `bench-server-start.mjs --source --node`，20 次，源码服务端 |
| 冷启动 answered p50 / p95 | **996ms / 1,006ms** | 同上，`/api/health` 首次回答 |
| 首屏 FCP / 可用 | **96ms / 146ms** | `bench-desktop`，生产构建，假引擎，首次加载 |
| 首个 token | **117ms** | 发送后第一个 `message` SSE 帧到页面 |
| 首个服务端帧 | **116ms** | 发送后第一个 SSE 帧 |

## CI 窗口（重要）

计划里的旧读数是 `success-only p50 1,527s / p95 2,137.5s`。用当前 GitHub API 能取到的 100 个 CI run 里，唯一满足
`6 success / 12 failure / 2 cancelled` 的 20 次窗口是：

- `2026-12-12T14:47:12Z` → `2026-12-12T07:54:48Z`
- 当前 API 重算：全量 p50 **779s** / p95 **1,035s**；success-only p50 **875s** / p95 **935s**

**旧 1,527/2,137.5 不能从当前 API 复现。** 可能的原因：旧窗口包含已被 GitHub 清理的 run，或旧口径按 job 累计时长而不是
workflow 墙钟。本文件记录**当前可复现**的 workflow 墙钟；如果要用 job 累计口径，需要另写一个 job-level 采样，不能把它和
workflow 墙钟混在一张表里。

## 本机测试（src 与全范围）

命令：

```sh
cd workbench
pnpm install --frozen-lockfile
pnpm exec vitest run
```

- 2026-12-13 实测：**exit 0，446s（7m26s）**，12,208 个测试中 **12,204 passed / 0 failed / 1 pending**，1,134 个文件。
- 这是 `src` 子树；票面写的就是「src 测试」。
- 额外尝试了 `OMB_VITEST_WORKERS=8 pnpm exec vitest run`（server/electron/evals 全范围）：跑到 **17m27s 时 CPU 0%**，卡在宿主相关 e2e，手动停掉；**没有**把它写成通过或一个假墙钟。CI 的 8 分片全量仍然由 CI 覆盖；本机全范围需要一个干净的 e2e 环境，另开票处理。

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

- CI 数字随 GitHub 保留窗口变化；脚本每次重新选 20 次窗口，结果写进 JSON 的 `ci.first/last/samples`，不写死。
- 冷启动和 UI 是本机、单机、当次负载下的数；不是 P1 真机，也不是 Windows。跨机器比较只能看同一脚本的同一口径。
- UI 用假引擎，测的是渲染与传输入口，不是真实模型的首 token 延迟。
- 全量测试依赖 `pnpm install`；没有依赖或 Node 版本不同，数字不可比。
