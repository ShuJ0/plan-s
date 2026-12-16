# #252 修复：H9 红线（healthy 相对旧 tag 文件引擎首字/端到端/wall p95 超门）

本票修复 H9 #237 的唯一延迟红线，只开 PR：不改 main、不合并、不发布、不代签，不改 `ai-docs/evidence/237/`（#249 报告与数字保持原样），不改验收阈值/口径/旧 tag 基线，不删记忆功能、不静默跳过召回。

## 根因（读数与分量拆解）

H9 #249 `raw/final-chat-perf.json` 的配对样本按轮次分四段看（p50，ms）：

| 轮次 | baseline firstFrame | healthy firstFrame | baseline wall | healthy wall |
|---|---:|---:|---:|---:|
| 1–25 | 445 | 465（+20） | 645 | 739（+94） |
| 26–50 | 428 | 487（+59） | 648 | 738（+90） |
| 51–100 | 482 | 610（+128） | 653 | 849（+196） |
| 101–150 | 519 | 703（+184） | 739 | 956（+217） |
| 151–200 | 583 | 816（+233） | 767 | 1065（+298） |

两条主因，均为新记忆链路自身行为，不是阈值或测量环境问题：

1. **每轮把同一召回块重复拼进用户消息，永久累积进 engine 会话历史（主因，拉高 firstFrame/total/wall）**：旧 tag 文件引擎对验收消息「请只回复 OK 两个字」关键词召回为空（0B）；healthy Hindsight 语义召回每轮返回 12 条/6,872B 并前置到用户消息。ACP 会话消息留在 conversation history 中，200 轮约累积 1.3–1.4MB 的重复召回文本，导致 healthy 的 firstFrame p50 从 +20ms 漂移到 +233ms，而 baseline 同期只随模型服务整体漂移约 +138ms。修正后 healthy 第 2 轮起对同一会话里未变化的 4 条召回不再重复注入（见下），四段 firstFrame p50 为 414/478/467/491，不再逐段恶化。
2. **每轮 turn setup 阻塞等待 Hindsight auto-recall（次因，叠加到 client wall）**：dev 同机三路探针（旧 tag / 新 main 关记忆 / 新 main + 真实 Hindsight，n=24–36 配对）读数：`memoryPrompt` 等待 6–19ms，`autoRecall` 55–79ms；按轮次 `wall-total` p50：旧 tag 61ms、新 main 关记忆 58ms、healthy 146ms（+81–88ms）。Hindsight 单 bank trace：总 33ms = query embedding 5.8ms + retrieval 3.0ms + ONNX rerank 22.7ms；两个 bank（bot + user-owner）并发请求但 rerank 串行执行，合计 p50 53–55ms。这是 wall 的主要增量。
3. **排除项**：同探针中「新 main 关记忆」与旧 tag 的 firstFrame/total/wall 差值在噪声内（p50 372 vs 440、481 vs 556、536 vs 629 ms），未见新 main 其他变更造成系统性 ~200ms 退化；测试期间 Hindsight 为外部栈、打包 helper 未自动启动，空闲时无进程资源竞争，ONNX 推理只发生在 recall 请求内，预热后 p95 稳定 42ms。每轮 prompt 字节数：旧 tag 30,865B（stable 23,348 + volatile 7,517），修复前 healthy 31,208B（stable 21,743 + volatile 2,593 + recalled 6,872），单轮静态体积相近，问题在重复累积与阻塞等待而非 prompt 模板变大。

## 修复内容

- `workbench/server/memory/prompt.ts`：注入预算 `RECALL_MAX_CHARS` 6000→3000，并限制单轮最多 4 条 memory note + 2 条 conversation passage。召回仍完整执行，完整结果集仍可通过 `memory_recall` 工具取回。**失效条件**：排在第 5 条之后或超出 3000 字符的召回片段不会自动注入本轮 prompt（仍可由工具按需取回）。
- `workbench/server/memory/recall-inject.ts` + `host/turn-runner.ts`：同一 bot/thread/engine session 内，最近 24 轮已经注入过的相同 passage 不重复注入（按 passage 文本去重并重编号、保留 fence）；每轮仍完整执行 `autoRecall`，并打印 `[memory] op=recall_inject decision=ok|deduped injected=… skipped=… bytes=…`，不是静默跳过。超过 24 轮窗口、`sessionReset` 或 engine session key 变化时重新注入。**失效条件**：若 engine 在同一 session id 内自行压缩历史而 Workbench 未收到 `sessionReset`，被去重的旧 passage 最迟在 24 轮窗口后重新注入。
- `workbench/server/hindsight/helper.ts`：打包 helper 增加 `HINDSIGHT_API_RERANKER_ONNX_MAX_CONCURRENT=2`，让 bot 与 user-owner 两个 bank 的 ONNX rerank 并行；同一模型、同 `max_tokens=64`、同排序逻辑，不改请求形状与 tag 过滤。**失效条件**：同时超过 2 个 bank 查询时仍排队。
- 新增回归测试 `workbench/server/memory/recall-inject.test.ts`（去重/新片段保留/24 轮后重注入/sessionReset/session 变更/非 fenced 透传/注入预算）。

## 修复前后同口径实测

### 1) 打包应用 baseline/healthy（n=200 配对交错，含冷首轮）

- 机器：macOS arm64 同机；Node v24.22.3 / Electron 43.8.13。
- 打包应用：旧 tag `memory-v0-file-engine@2b6ce984` `Workbench.app/Contents/Resources/server/index.js`（6,909,626B，sha256 `d8ccef66…1c9`，`ELECTRON_RUN_AS_NODE=1`）vs 修复后新 main `35fd0953` + 本 PR 工作树（6,937,016B，sha256 `d95286dc…b67`，`ELECTRON_RUN_AS_NODE=1`）；两版均 electron-builder `--mac dir --arm64` 打包。
- 数据：真实 `~/.workbench` 只读快照 `/tmp/omb-252-real-copy`（3 workspaces、`MEMORY.md` 3、memory 文件 37、journal 3、messages.db 97,599,488B；sourceTreeHash `c5533806…`；测试后已删除）；healthy 外部 Hindsight 1.3.2 导入真实 bot 11 docs/178 facts + user-owner 6 docs/6 facts（ONNX/64，max_concurrent=2），Core Page 生成；真实 DeepSeek `deepseek-account/deepseek-flash` 经 dsh；同消息「请只回复 OK 两个字」；auto-consolidation 关闭；每轮 healthy 后 drain chat retain 并等 Hindsight `pending_operations=0`。
- 原始：[raw/chat-perf.json](raw/chat-perf.json)、[raw/chat-perf-summary.json](raw/chat-perf-summary.json)。

| 模式(n) | firstFrame p50/p95/p99/max (ms) | engine total p50/p95/p99/max (ms) | client wall p50/p95/p99/max (ms) | 回复收到/严格 OK | 运行期错误 |
|---|---:|---:|---:|---:|---:|
| baseline 旧 tag (200) | 431 / 725 / 911 / 1054 | 545 / 853 / 1147 / 1217 | 645 / 948 / 1193 / 1324 | 200/200；200/200 | 0 |
| healthy 修复后 (200) | 464 / 736 / 1047 / 1197 | 563 / 851 / 1161 / 1301 | 648 / 956 / 1269 / 1487 | 200/200；200/200 | 0 |

**p95 门槛（≤10% 且 ≤150ms）**：

| 指标 | H9 修复前（#249） | 本次修复后 | 判定 |
|---|---:|---:|---|
| firstFrame p95 | 914→1,169 (+255ms / +27.90%) FAIL | 725→736（**+11ms / +1.52%**） | **PASS** |
| engine total p95 | 1,071→1,271 (+200ms / +18.67%) FAIL | 853→851（**−2ms / −0.23%**） | **PASS** |
| client wall p95 | 1,185→1,378 (+193ms / +16.29%) FAIL | 948→956（**+8ms / +0.84%**） | **PASS** |

- healthy 200 轮 `memoryLogs`：errors=0 / timeouts=0；discarded=0。`recall_inject` 200 轮均记录：ok=9 轮（每 25 轮重注入一次，合计 36 条/每次约 4.5KB），deduped=191 轮（跳过 764 条重复 passage）；`auto_recall` 每轮实际执行（200/200 ok，notes=4）。drain 失败 0、Hindsight idle 超时 0。首轮冷轮包含在统计内（healthy 首轮 wall 1,269ms / baseline 1,324ms）。
- 绝对基线随测量时段有波动（H9 时 baseline firstFrame p95 914ms，本次 725ms），本表只比较同轮配对 delta，并如实保留两次原始 JSON。

### 2) 故障态（各 n=50，打包新 app + 真实 Hindsight 或死/挂端点点）

| 模式(n=50) | firstFrame p50/p95 (ms) | total p50/p95 (ms) | wall p50/p95/p99/max (ms) | 回复收到/严格 OK | 运行期 memory 日志 | 对 healthy wall p95 | 过门 |
|---|---:|---:|---:|---:|---|---:|---|
| dead-helper | 389 / 602 | 516 / 748 | 631 / 845 / 1260 / 1260 | 50/50；50/50 | errors=250，tools 明确不可用 true | −111ms / −11.61% | PASS |
| hang-helper | 398 / 610 | 535 / 770 | 740 / 964 / 3023 / 3023 | 50/50；50/50 | timeouts=213，errors=0，tools 明确不可用 true | +8ms / +0.84% | PASS |
| gateway-off | 362 / 674 | 468 / 883 | 631 / 1051 / 1285 / 1285 | 50/50；50/50 | errors=49，timeouts=4（retain 上游，读取仍注入） | +95ms / +9.94% | PASS |
| hang-gateway | 414 / 606 | 514 / 753 | 634 / 840 / 1268 / 1268 | 50/50；50/50 | timeouts=41，errors=0 | −116ms / −12.13% | PASS |

- 四态 firstFrame/total/wall p95 全部 ≤10% 且 ≤150ms（`performanceGate.degradedGates` 全 pass）；dead-helper / hang-helper 5 个记忆工具探针均明确返回 `Hindsight memory is unavailable`（`memoryToolsExplicitlyUnavailable` true）。hang-helper p99/max 来自 DeepSeek 单轮慢响应（3s 量级），client wall−total p50 约 205ms，无 2.5s 拖尾（p95 wall 964ms）。
- `performanceGate.allPass = true`；baselineErrorFree=true，healthyErrorFree=true。

### 3) 真实副本 auto-recall 200 次

- 脚本：[measure-recall.ts](measure-recall.ts)；原始：[raw/autorecall-200.json](raw/autorecall-200.json)。真实副本同 `source-copy-summary.json`；Hindsight 1.3.2 ONNX/64 max_concurrent=2，2 bank 并行，同 query 200 次。
- 结果：**200/200 非空且带 fence，0 错、0 超时**；p50 **40ms** / p95 **42ms** / p99 45ms / max 47ms / mean 40.35ms（修复前 #249 为 p50 55.10 / p95 56.07ms，未回退）；`memoryPrompt` p50 2ms / p95 3ms；runtime metrics `auto_recall:ok=203`（含 3 次 warmup）、errors=0、timeouts=0；导入 11 docs/178 facts + 6 docs/6 facts。单次 trace 相位：embedding 5.4ms、retrieval 2.8ms、ONNX rerank 22.3ms（9 candidates）。

## 回归测试与静态检查（原始输出见 raw/）

- `vitest run server/memory server/host/turn-memory-wait.test.ts server/host/turn-runner.test.ts server/hindsight/helper.test.ts server/message-db.test.ts server/message-search-unicode.test.ts server/message-search-worker.test.ts server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=dot`：**28 files / 227 tests passed**（32.77s），[raw/tests.txt](raw/tests.txt)。
- `tsc -p tsconfig.server.json --noEmit` 通过；`tsc -b` 通过（raw/typecheck.txt、typecheck-build.txt）。
- `oxlint --deny-warnings .`：0 warnings / 0 errors（raw/lint.txt）。
- `node --experimental-strip-types ai-docs/cli.ts check`：10 checks / 0 failing（raw/ai-docs-check.txt）。
- CI（PR #255，head `f63b7851`，run [49898082046](https://github.com/ShuJ0/plan-s/actions/runs/49898082046)）：aggregate `CI` **pass**；typecheck+build、vitest 8 shards、behavior evals、packaged server smoke、macOS smokes、package+smoke (Ubuntu)、renderer smoke、browser identity、policy/preflight 等 **全部 pass**，Windows CUA host smoke skip。唯一非绿为 advisory `browser driver S4 (ubuntu-latest)`：在 `docker build --target runtime` 的 `FROM node:24-bookworm-slim` 拉取阶段被 `auth.docker.io` 返回 `401 Unauthorized: incorrect username or password`（20:37Z 首跑、20:52Z 重跑同一外部 Docker 镜像认证错误，测试尚未开始；同 repo 19:52Z run 的该 job 为 success），与本次改动无关；终态以 PR checks 为准。

## 复跑命令

```bash
# 真实只读副本（脚本在 t-237 分支；测试后已删副本）
node ai-docs/evidence/237/stage-real-data.mjs "$HOME/.workbench" /tmp/omb-252-real-copy /tmp/omb-252-source-before.json
# auto-recall 200 次（真实副本 + Hindsight 1.3.2 ONNX/64，脚本内置 max_concurrent=2）
HINDSIGHT_API_BIN=<bundled hindsight wrapper> HINDSIGHT_HF_HOME=<dist-native/.../models> PG0_BIN=<.../pg0> \
  node --experimental-strip-types ai-docs/evidence/252/measure-recall.ts --real-copy /tmp/omb-252-real-copy --calls 200 > ai-docs/evidence/252/raw/autorecall-200.json
# 打包应用 600 轮：baseline(旧 tag 打包 app) vs healthy(修复后新 main 打包 app)，故障态各 50
HINDSIGHT_API_BIN=<...> HINDSIGHT_HF_HOME=<...> PG0_BIN=<...> \
  node --experimental-strip-types ai-docs/evidence/252/run-chat-perf.ts \
  --out ai-docs/evidence/252/raw/chat-perf.json --real-copy /tmp/omb-252-real-copy \
  --old-server-entry <old Workbench.app>/Contents/Resources/server/index.js \
  --new-server-entry <new Workbench.app>/Contents/Resources/server/index.js \
  --old-runtime-bin <old Workbench.app>/Contents/MacOS/Workbench \
  --runtime-bin <new Workbench.app>/Contents/MacOS/Workbench \
  --electron-run-as-node 1 --rounds 200 --dead-helper-rounds 50 --hang-helper-rounds 50 \
  --gateway-off-rounds 50 --hang-gateway-rounds 50
# 回归与静态检查
cd workbench && node_modules/.bin/vitest run server/memory server/host/turn-memory-wait.test.ts server/host/turn-runner.test.ts server/hindsight/helper.test.ts server/message-db.test.ts server/message-search-unicode.test.ts server/message-search-worker.test.ts server/system-prompt.test.ts server/shared-user-profile.e2e.test.ts server/bot-api.e2e.test.ts server/routes/table.inventory.test.ts --reporter=dot
node_modules/.bin/tsc -p tsconfig.server.json --noEmit && node_modules/.bin/tsc -b
node_modules/.bin/oxlint --deny-warnings .
cd .. && node --experimental-strip-types ai-docs/cli.ts check
```

## 未验项 / 限制 / 清理

- 未重跑 H9 #237 全量 §4.2 真实数据硬场景（本票为延迟红线修复；自动召回 200 次非空/0 错与核心回归 227 项通过；H9 最终报告按票面在合入后由 #237 用新 main 更新，当前 #249 保持 open）。
- 同机打包基线绝对耗时随 DeepSeek 服务时段波动；已用同轮配对交错、保留两次原始 JSON 并只按同轮 delta 判定。
- 失败条件已写入各修复点：注入预算截断/去重 24 轮窗口/rerank 并发上限；页面与 About me/Preferences 系统提示路径未变。
- 临时副本 `/tmp/omb-252-real-copy`、旧 tag 工作树与旧/新打包构建目录、临时探针 JSON/日志在采集完成后清理；保留本分支工作树与 `ai-docs/evidence/252/` 证据，不改 main、不合并、不发布。
