# #250 H9 阻断项修复：hanging helper 阻塞首字 + healthy client wall p95 超线

本票只修两处退化并补自动化回归与针对性同口径复跑；不改验收阈值/口径/测法，不改 `ai-docs/evidence/237/`（#249 的 H9 报告与数字保持原样），不合并、不改 main、不发布。最终签认由 H9 #237 在合入后的新 main 上按顾问第 6 条全量重跑（n≥200 配对 / 各故障态 ≥50、打包后应用）。

## 根因

1. **hanging helper 阻塞用户可见首字/回复**：`server/host/turn-runner.ts` 与 `room-turn-runner.ts` 在 dispatch 前 `await` `memoryPrompt`/`autoRecall`；helper TCP 监听但不应答时走 Hindsight client 的 2.5s 超时预算，直接加到 client wall（修复前 hang-helper wall p50 3,361ms / p95 3,883ms）。另外 `transportError()` 未把 `aborted`/`timeout` 当传输不可用，挂起态记忆工具只报 `This operation was aborted`，未明确报 `Hindsight memory is unavailable`。
2. **healthy client wall p95 超线**：真实数据副本下 `autoRecall` 本身 p50 203ms / p95 207ms（`memoryPrompt` 仅 p50 2ms）；Hindsight trace 显示单次 recall 的 cross-encoder rerank 在 9 个候选上耗时 ~179ms（默认 local provider），整段 recall 在 dispatch 前等待，client wall 相对 baseline 增加 +194ms / +13.03%（1,489→1,683ms p95）。

## 修复

- 新增 `workbench/server/host/turn-memory-wait.ts`：turn 第一次需要记忆结果时起算，最多等待 `TURN_MEMORY_WAIT_MS = 120ms`，超时 abort 记忆读取并以空注入继续；direct 与 room turn runner 共用同一预算。
- `server/memory/http-client.ts`（recall/getPage/pageTree/getDocument + request signal）、`read.ts`、`runtime.ts`、`index.ts` 把 `AbortSignal` 传到 Hindsight HTTP 请求；被 turn 预算中止的读取按 timeout 记日志/指标（不静默），记忆工具路径的 `transportError` 识别 aborted/timeout 并返回明确的 `Hindsight memory is unavailable: ...`。
- `server/hindsight/helper.ts` 本地 Hindsight helper 配置改为 Hindsight 自带 ONNX reranker 导出（同一 `hindsight-ai/hs-rerank-1` 权重，仓库随包已带 `onnx/model.onnx`）：`HINDSIGHT_API_RERANKER_PROVIDER=onnx`、`HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS=64`；recall 请求形状、tag 过滤、token 预算、2.5s runtime 超时、工具/页面/用户画像路径均不变。失效条件：超过 64 token 的长候选只参与前段重排；若关键事实只出现在长候选尾部，排序可能变化（同一模型/ONNX 导出，非换模型或删功能）。外部 dev Hindsight stack 需带同样 env（打包后 helper 自动带）；未带时 healthy auto-recall 会被 120ms turn 预算按时中止并记 `timeout`，不会阻塞回复。

## 实测环境与口径

- 机器：macOS arm64，同机；Node v24.22.3；真实 DeepSeek Harness `dsh`（`deepseek-account/deepseek-flash`）；真实 Hindsight 1.3.2（bundled runtime，本地 embedding/rerank，pg0；打包前的隔离运行，打包后应用重跑留给 H9 #237）。
- 数据：真实 `~/.workbench` 只读快照 `/tmp/.../omb-250-real-copy`（`stage-real-data.mjs`：3 workspaces、`MEMORY.md` 3、memory 文件 35、journal 3、messages.db 92,450,816 B；sourceTreeHash `753c263a…`；测试后已删除，时间 2026-12-17 01:18:04 CST）。导入真实 bot bank 11 docs/175 facts + user-owner 6 docs/6 facts（与 H9 同源快照，导入计数见 raw `recall-latency.json`）。
- 口径：同一脚本 `ai-docs/evidence/250/run-chat-perf.ts`、同消息「请只回复 OK 两个字」、baseline（不配 Hindsight）/healthy 配对交错，每轮 healthy 后 drain `chat_retain` 并等 Hindsight `pending_operations=0`，含第 1 轮冷轮；主配对 **n=100**，故障态各 **n=20**；首帧=`[perf] engine turn prompt to first update`，engine total、client wall 均记录；回复成功=bot 文本严格 `OK`；记忆工具探针在 dead/hang helper 端口上用 5 个工具（500ms client timeout）实测。
- 修复前：`main@64271699` 干净树（`before-tree`），Hindsight 默认 local reranker；原始输出 [raw/chat-perf.before.json](raw/chat-perf.before.json)。
- 修复后：同脚本 + 本 PR 工作树（`git diff -- workbench/server` 的 sha256 `9ae284a30f67b843d5bdbcba100eeba7ec70528a01dbeda7045c549f55735ea9`，另含新增文件；运行发生在 commit 前，所以 raw JSON 里 `commit` 字段仍记录基点 HEAD `64271699`），Hindsight 用 helper 新配置 `HINDSIGHT_API_RERANKER_PROVIDER=onnx HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS=64`；原始输出 [raw/chat-perf.after.json](raw/chat-perf.after.json)。

## 修复前后结果（n=100 配对；故障态各 n=20）

### 修复前（main 64271699，local rerank）

| 模式(n) | 首帧 p50/p95 (ms) | engine total p50/p95 (ms) | client wall p50/p95/p99/max (ms) | 回复 OK | errors | memory timeouts/errors |
|---|---:|---:|---:|---:|---:|---:|
| baseline (100) | 638/1278 | 761/1444 | 853/1489/2117/2252 | 100/100 | 0 | 0/0 |
| healthy (100) | 687/1286 | 786/1410 | 1067/1683/2113/2116 | 100/100 | 0 | 0/0 |
| dead-helper (20) | 520/1060 | 648/1364 | 746/1488/1921/1921 | 20/20 | 0 | 0/100 |
| hang-helper (20) | 643/856 | 776/1311 | 3361/3883/4105/4105 | 20/20 | 0 | 31/60 |
| dead-gateway (20) | 522/1140 | 621/1426 | 948/1786/1899/1899 | 20/20 | 0 | 0/19 |
| hang-gateway (20) | 556/1074 | 654/1475 | 944/1873/3344/3344 | 20/20 | 0 | 12/0 |

### 修复后（PR 工作树 + helper ONNX/64 rerank）

| 模式(n) | 首帧 p50/p95 (ms) | engine total p50/p95 (ms) | client wall p50/p95/p99/max (ms) | 回复 OK | errors | memory timeouts/errors |
|---|---:|---:|---:|---:|---:|---:|
| baseline (100) | 723/1411 | 862/1539 | 959/1614/1935/2021 | 100/100 | 0 | 0/0 |
| healthy (100) | 713/1491 | 812/1590 | 964/1710/1926/2018 | 100/100 | 0 | 0/0 |
| dead-helper (20) | 516/1159 | 644/1378 | 743/1469/2229/2229 | 20/20 | 0 | 0/100 |
| hang-helper (20) | 531/1295 | 671/1760 | 855/2025/2322/2322 | 20/20 | 0 | 80/0 |
| dead-gateway (20) | 613/1178 | 715/1434 | 843/1580/1763/1763 | 20/20 | 0 | 1/20 |
| hang-gateway (20) | 652/932 | 750/1110 | 857/1269/1839/1839 | 20/20 | 0 | 12/0 |

### 门槛与降级摘要

| 项 | 修复前 | 修复后 | 判定 |
|---|---:|---:|---|
| healthy−baseline firstFrame p95 | +8ms / +0.63% (1,278→1,286) | **+80ms / +5.67% (1,411→1,491)** | 通过（≤10% 且 ≤150ms） |
| healthy−baseline total p95 | -34ms / -2.35% (1,444→1,410) | **+51ms / +3.31% (1,539→1,590)** | 通过 |
| healthy−baseline client wall p95 | **+194ms / +13.03% (1,489→1,683)** | **+96ms / +5.95% (1,614→1,710)** | 修复前 FAIL → 修复后 PASS（≤10% 且 ≤150ms） |
| healthy client wall−engine total p50/p95（纯客户端额外等待） | 289.5 / 349ms | **150 / 201ms** | 记忆等待明显收回 |
| hang-helper client wall−engine total p50/p95/max | 2,564 / 2,614 / 2,615ms | **215 / 251 / 265ms** | 不再被 2.5s 超时预算阻塞 |
| hang-helper 回复 OK / 首帧 p95 | 20/20；856ms | **20/20；1,295ms**（engine total p95 1,760） | 回复成功率 100% |
| 记忆工具明确不可用（5 工具探针） | dead=true；**hang=false**（只报 `This operation was aborted`） | **dead=true；hang=true**（均含 `Hindsight memory is unavailable`） | 修复 |
| healthy memory 日志 timeouts/errors | 0/0 | **0/0** | auto-recall 正常注入，无超时 |

说明：hang-helper 修复后 engine first-frame p95 1,295ms、client wall p95 2,025ms、max 2,322ms 的尾来自 DeepSeek 单轮波动（例如 run 6 first-frame 1,971ms），但 client wall−engine total 始终 ≤265ms（setup+turn 预算），不再出现 +2.5s 量级；首帧 gate 比较 healthy，不把 hang-helper 的模型波动混入。gateway 死/挂时读取侧仍可用，`chat_retain` 的 LLM 上游失败/挂起按预期记 `errors=20` / `timeouts=12`（partial recall 仍注入 notes=6，回复 20/20 OK）；修复前 dead-gateway errors=19（单次波动）。

### recall 延迟读数（真实副本，10 次，原始 [raw/recall-latency.json](raw/recall-latency.json)）

| 配置 | autoRecall p50/p95 (ms) | memoryPrompt p50/p95 (ms) | 失败 |
|---|---:|---:|---:|
| 修复前 helper 默认（local cross-encoder） | 203 / 207 | 2 / 3 | 0 |
| 修复后 helper（ONNX, max_tokens=64） | **53 / 53** | 2 / 6 | 0 |

## 自动化回归测试 / 静态检查

- `workbench/server/host/turn-memory-wait.test.ts`：hanging 读被共享预算截断并 abort（fallback 生效、总耗时受控）；fast 读保留值、拒绝降级空串且不 abort；真实延迟 40ms<预算保留值；两次顺序等待共享一个 deadline。
- `workbench/server/memory/turn-read-budget.test.ts`：真实 `createMemoryRuntime` 对 hanging HTTP server，turn 预算内返回空并记录 `decision=timeout` / metrics timeouts；挂起 helper 的 `recall` 与 `session_search` 明确返回 `Hindsight memory is unavailable`。
- 既有 `server/memory`、`server/host/turn-runner.test.ts`、`server/hindsight/helper.test.ts` 等聚焦 batch：**27 files / 221 tests passed**（[raw/tests.txt](raw/tests.txt)，33.35s）；`tsc -p tsconfig.server.json --noEmit` 通过；`oxlint --deny-warnings .` 0 warning/0 error；`node ai-docs/cli.ts check` 通过（原始输出见 raw）。

## 未验项 / 限制

- 打包后应用、旧 tag `memory-v0-file-engine` vs 新 main、n≥200 / 各故障态 ≥50 的全量重跑按票面留给 H9 #237 合入后执行；本 PR 是隔离 dev server 的针对性修复复跑，不改 #249 报告数字。
- 本机 H9 打包后 helper 需要 `helper.ts` 新 env 才获得 ONNX/64 的 recall 延迟；若手工用外部 Hindsight stack 复跑，必须同样设置 `HINDSIGHT_API_RERANKER_PROVIDER=onnx HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS=64`（否则 auto-recall 会因 120ms turn 预算记 timeout 而跳过，但回复不阻塞）。
- ONNX max_tokens=64 的排序失效条件：候选内容超过 64 token 的后半段不参与 rerank 打分；如需长候选完整重排，应把召回改为异步/预热路径，而不是重新拉长首字等待。
- 故障态 n=20，p95 受少量 DeepSeek 单轮尾影响；报告中保留 p50/p95/p99/max 和 engine total，client wall−engine total 用来剥离模型侧波动。
- 真实数据副本与本地 trace 临时文件已在 2026-12-17 01:18:04 CST 删除；未改动 main、未合并、未发布、未代签。

## 命令摘要

```bash
# 真实数据只读副本（只复制到隔离目录，测试后已删）
node ai-docs/evidence/237/stage-real-data.mjs "$HOME/.workbench" "$TMP/omb-250-real-copy" "$TMP/omb-250-source-before.json"
# 修复前（before-tree = main@64271699，Hindsight 默认 local rerank）
HINDSIGHT_API_BIN=... HINDSIGHT_HF_HOME=... PG0_BIN=... HF_HUB_OFFLINE=1 \
  node --experimental-strip-types ai-docs/evidence/250/run-chat-perf.ts \
  --out "$TMP/chat-perf-before.json" --real-copy "$TMP/omb-250-real-copy" \
  --rounds 100 --dead-helper-rounds 20 --hang-helper-rounds 20 --dead-gateway-rounds 20 --hang-gateway-rounds 20
# 修复后（本 PR；helper 同款 reranker env）
HINDSIGHT_API_BIN=... HINDSIGHT_HF_HOME=... PG0_BIN=... HF_HUB_OFFLINE=1 \
  HINDSIGHT_API_RERANKER_PROVIDER=onnx HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS=64 \
  node --experimental-strip-types ai-docs/evidence/250/run-chat-perf.ts \
  --out "$TMP/chat-perf-after.json" --real-copy "$TMP/omb-250-real-copy" \
  --rounds 100 --dead-helper-rounds 20 --hang-helper-rounds 20 --dead-gateway-rounds 20 --hang-gateway-rounds 20
# recall 延迟 probe（真实副本；默认 vs ONNX64）
node --experimental-strip-types ai-docs/evidence/250/measure-recall.ts --real-copy "$TMP/omb-250-real-copy" --calls 10
HINDSIGHT_API_RERANKER_PROVIDER=onnx HINDSIGHT_API_RERANKER_ONNX_MAX_TOKENS=64 \
  node --experimental-strip-types ai-docs/evidence/250/measure-recall.ts --real-copy "$TMP/omb-250-real-copy" --calls 10
# 回归测试 / 静态检查
cd workbench && node_modules/.bin/vitest run server/memory server/host/turn-memory-wait.test.ts server/host/turn-runner.test.ts \
  server/hindsight/helper.test.ts server/message-db.test.ts server/message-search-unicode.test.ts server/message-search-worker.test.ts \
  server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=dot
node_modules/.bin/tsc -p tsconfig.server.json --noEmit
node_modules/.bin/oxlint --deny-warnings .
```
