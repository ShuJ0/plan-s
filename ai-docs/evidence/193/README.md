# #193 引擎四断点适配：起手 / 首字 / 工具调用 / 收尾落盘

- 日期：2026-12-15（Asia/Shanghai）
- 票面：https://github.com/ShuJ0/plan-s/issues/193
- 基线：`main@7c8313a80e71a2a007e087215b7ffa0424589f8b`
- 分支：`ticket/193-engine-checkpoints`
- 环境：macOS 27.2.1 arm64，Node `v24.22.3`；DeepSeek Harness 桌面 App 自带 `dsh 0.3.0-rc.2`；本机已有 `~/.dsh` 登录凭据与 Vault 中已有 DeepSeek key（均未打印/未入库，逐轮复制的临时 `DSH_HOME` 与临时 `dataDir` 每轮删除）
- 原始读数：`deepseek-10.json`、`openai-compat.json`、`claude.json`、`codex.json`、`openai-compat-invalid-key.json`

## 结论

| 引擎类 | 真实冒烟/冷机结果 | 通过轮数 | 未验证/阻塞 |
|---|---|---:|---|
| DeepSeek ACP（`dsh 0.3.0-rc.2`） | **PASS**：冷机 10 轮 10/10 四断点全过（要求 ≥9/10） | 10/10 | 仅 macOS 本机；每轮是全新 Workbench 进程 + 全新 dataDir + 全新临时 `DSH_HOME` 副本 |
| OpenAI-compatible（用户自带 key） | **PASS**：1 轮真实冒烟四断点全过（DeepSeek OpenAI 兼容端点 `https://api.deepseek.com/v1`，模型 `deepseek-flash`） | 1/1 | 只验证了本机已有 key 指向的 DeepSeek 兼容端点；其他兼容服务未验 |
| Claude Agent | **BLOCKED**：本机没有已安装的 `claude` CLI（`engine_unavailable: \`claude\` CLI not found`），未伪造 pass | 0/1 | 缺已安装 CLI + 登录态，未实跑 |
| Codex | **BLOCKED**：本机没有已安装的 `codex` CLI（`engine_unavailable: \`codex\` CLI not found`），未伪造 pass | 0/1 | 缺已安装 CLI + 登录态，未实跑 |

没有修改现有驱动/适配逻辑：本机可实跑的两类适配器（DeepSeek ACP、OpenAI-compatible）四断点已全部通过，未发现需要改适配层的缺陷；其余 27 个内置驱动仍只走 #170 的五态探测，#170 的探测/排序代码未动。本 PR 新增可复跑的认证读数工具与单元测试，并提交证据。

## 四断点口径（本工具如何判读）

时间口径：**从发出用户消息前一刻（`POST /api/bots/:id/messages` 之前）到该断点被观测到的累计毫秒**；`wallTimeMs` 是到 `turn.completed` 的整轮墙钟。每个引擎跑的是真实 Workbench server（`server/index.ts`）+ 真实引擎，通过引擎自己的运行时事件与落盘读回判定，不用假引擎代跑验收轮。

| 断点 | 判定事件/落盘事实 |
|---|---|
| 起手（session 建立） | 运行时事件 `session.started`。OpenAI-compatible 无持久会话，它的 `session.started` 是驱动在首个请求入口发出的会话标记（`sessionId: null`），单独注记，不把它当作持久会话握手时间 |
| 首字（首个 token/工具调用） | 第一个非 `reasoning_text` 的 `content.delta`（非空 delta）或第一个 `item.started`（`itemType: "tool"`）；推理/思考 delta 不计 |
| 中途工具调用（至少 1 次） | 至少 1 个 `item.completed`（`itemType: "tool"`，`ok: true`）。本轮统一挂载确定性 stdio MCP 工具 `checkpoint_write_checkpoint_result`，工具被调用后会在临时目录写结果文件，避免把模型自称“完成了”当工具调用 |
| 收尾落盘（结果文件/消息落盘） | 临时结果文件存在且内容精确为 `CHECKPOINT_OK`（由上面的 MCP 工具写入），**并且**从 `GET /api/threads/:threadId/messages` 读回的 bot 文本消息非空且包含 `CHECKPOINT_DONE`；缺一即 fail。落盘时间取持久化消息的服务器 `at` 相对发送时刻 |

冷机定义：每一轮重新 spawn 一个 Workbench server 进程，使用全新 `OMB_DATA_DIR`、全新端口、全新 `DSH_HOME`（从本机 `~/.dsh` 复制 `profiles/acp` 与 `.credentials.yaml`），不是复用热进程或缓存。模型选择走各实例默认模型；DeepSeek 冷 profile 首轮会按 #188 机制从静态默认 `deepseek-official/deepseek-flash` 自动回退到 dsh 实际提供的 `deepseek-account/deepseek-flash`（`turn.fallbackNotice` 已记录，不影响四断点）。

## 1. DeepSeek ACP 四断点表

汇总（10 个冷机轮次）：

| 断点 | 结果 | 通过轮次 | 中位数（ms，自发送累计） | 最大（ms） |
|---|---|---:|---:|---:|
| 起手（session 建立） | **pass** | 10/10 | 1050 | 1096 |
| 首字（首个 token/工具调用） | **pass** | 10/10 | 1706 | 1902 |
| 中途工具调用（≥1 次） | **pass** | 10/10 | 1708 | 1905 |
| 收尾落盘（结果文件 + 消息） | **pass** | 10/10 | 2143 | 2444 |
| **冷机 10 轮完成** | **pass（10/10 ≥ 9/10）** | 10/10 | — | — |

逐轮读数（`deepseek-10.json`；时间均为 ms，`cold` 为进程启动到 `/api/health` ready，`wall` 为发送到 `turn.completed`）：

| 轮次 | 结果 | cold | 起手 | 首字 | 工具 | 落盘 | wall | 结果文件 / 消息 |
|---:|---|---:|---:|---:|---:|---:|---:|---|
| 1 | pass | 991 | 1085 | 1858 | 1860 | 2204 | 2221 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 2 | pass | 986 | 1045 | 1668 | 1673 | 2088 | 2106 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 3 | pass | 984 | 1047 | 1528 | 1529 | 1889 | 1910 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 4 | pass | 981 | 1096 | 1719 | 1720 | 2171 | 2190 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 5 | pass | 982 | 1016 | 1578 | 1581 | 2076 | 2097 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 6 | pass | 982 | 1055 | 1693 | 1696 | 2311 | 2342 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 7 | pass | 981 | 964 | 1902 | 1905 | 2444 | 2474 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 8 | pass | 983 | 999 | 1774 | 1777 | 2115 | 2136 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 9 | pass | 983 | 1052 | 1673 | 1676 | 1938 | 1958 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |
| 10 | pass | 985 | 1056 | 1769 | 1771 | 2257 | 2287 | `CHECKPOINT_OK` / `CHECKPOINT_DONE` |

- 每轮 1 次成功工具调用、结果文件 13 bytes，持久化回复 15 chars 且 token 匹配；`turnSucceeded: true`。
- 10 轮失败数 0；无失败轮。

## 2. Claude Agent 四断点表

| 断点 | 结果 | 时间 |
|---|---|---:|
| 起手（session 建立） | **BLOCKED**（`claude` CLI not found） | — |
| 首字（首个 token/工具调用） | **BLOCKED**（`claude` CLI not found） | — |
| 中途工具调用（≥1 次） | **BLOCKED**（`claude` CLI not found） | — |
| 收尾落盘（结果文件 + 消息） | **BLOCKED**（`claude` CLI not found） | — |

真实读数（`claude.json`）：server 正常启动并完成探测，`/api/instances` 的 `claude` 实例快照为 `{ "state": "unavailable", "reason": "\`claude\` CLI not found" }`；没有伪造或替代 pass。复跑时本机装好并登录 `claude` 后，同一命令会自动尝试真实冒烟。

## 3. Codex 四断点表

| 断点 | 结果 | 时间 |
|---|---|---:|
| 起手（session 建立） | **BLOCKED**（`codex` CLI not found） | — |
| 首字（首个 token/工具调用） | **BLOCKED**（`codex` CLI not found） | — |
| 中途工具调用（≥1 次） | **BLOCKED**（`codex` CLI not found） | — |
| 收尾落盘（结果文件 + 消息） | **BLOCKED**（`codex` CLI not found） | — |

真实读数（`codex.json`）：`/api/instances` 的 `codex` 实例快照为 `{ "state": "unavailable", "reason": "\`codex\` CLI not found" }`；没有伪造或替代 pass。

## 4. OpenAI-compatible 四断点表

| 断点 | 结果 | 时间（ms，自发送累计） | 证据 |
|---|---|---:|---|
| 起手（session 建立） | **pass** | 86 | `session.started`（无持久会话的入口标记，`sessionId: null`） |
| 首字（首个 token/工具调用） | **pass** | 766 | 首个可见事件为 `item.started` tool（此前为 `reasoning_text` delta，不计） |
| 中途工具调用（≥1 次） | **pass** | 774 | `checkpoint_write_checkpoint_result` 成功 1 次，`ok: true` |
| 收尾落盘（结果文件 + 消息） | **pass** | 1245 | 结果文件 `CHECKPOINT_OK`（13 chars），持久化消息 `CHECKPOINT_DONE`（15 chars，token 匹配） |
| **冒烟 1 轮** | **pass（1/1）** | wall 1293 | `openai-compat.json` |

- 模型：`deepseek-flash`，端点 `https://api.deepseek.com/v1`；用本机已有 DeepSeek key（经 `--key-file` 读入，只写入临时 dataDir 的配置，日志/JSON 均不含 key；命令参数也不放 key）。
- 起手时间只是驱动在请求入口发出的 `session.started`（OpenAI-compatible 是每次请求无状态协议），不能解读为供应商网络握手延迟；首字/工具/落盘时间包含真实网络请求。

## 失败轮证据格式（含一次真实负向对照）

正向验收轮 0 失败；`verify-engine-checkpoints.ts` 在任何失败轮会写明 `failure.checkpoint`、`failure.errorCode`、`failure.errorMessage`、`failure.lastEvent`（最后一条引擎运行时事件）、`wallTimeMs`、`timeline` 与 `rerunCommand`，并把失败落到具体断点。

负向对照实跑（`openai-compat-invalid-key.json`，用一次性无效 key 指向同一端点，属于工具自测，不计入 4 引擎验收）：

| 字段 | 读数 |
|---|---|
| 断点 | `first_output`（起手已过：`session.started` 86ms；首字前收到 401） |
| 错误码 | `auth_401` |
| 错误原文摘要 | `upstream HTTP 401: Authentication Fails, Your api key: ****trol is invalid ... (authentication_error)`（key 为一次性无效样本，已删除） |
| 最后一条引擎事件 | `turn.completed` `{ ok: false, stopReason: "error" }`（`timeline` 同时保留 `runtime.error` 原文） |
| wall time | 417ms |
| 可复跑命令 | 见下（任何失败轮 JSON 自带对应的 `rerunCommand`） |

单元测试 `engine-checkpoints.test.ts`（10 条）覆盖：四断点全过、工具事件充当首字、推理 delta 不计首字、缺起手、工具失败未成功、缺结果文件/消息/二者都缺/消息 token 不匹配、超时、`runtime.error` 分类 `auth_401`、发送失败传输错误。

## 代码与测试

新增（只加认证工具与测试，未改现有引擎驱动、未改 #170 探测/排序）：

- `workbench/scripts/verify-engine-checkpoints.ts`：真实引擎四断点认证工具；支持 `deepseek` / `claude` / `codex` / `openai-compat` / `all`，每轮隔离临时 `OMB_DATA_DIR` 与 `DSH_HOME`；阻塞引擎明确记 blocked；失败轮自动写断点/错误码/最后事件/复跑命令。
- `workbench/scripts/testing/engine-checkpoints.ts`：纯函数打分与失败归因（可单测，不依赖引擎）。
- `workbench/scripts/testing/checkpoint-mcp-server.mjs`：确定性 stdio MCP 工具，写临时结果文件；用于验证中途工具调用与落盘。
- `workbench/scripts/testing/engine-checkpoints.test.ts`：10 条单测。

实测命令与结果：

```bash
cd workbench
./node_modules/.bin/vitest run scripts/testing/engine-checkpoints.test.ts server/drivers/acp/deepseek.test.ts server/drivers/openai-compat.test.ts --maxWorkers=4
# 3 files passed, 143 tests passed

# Codex 适配器单测（本会话 shell 带 NO_PROXY/HTTPS_PROXY 会影响 2 条代理字符串断言，去掉这些环境变量后跑）
env -u NO_PROXY -u no_proxy -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy -u NODE_USE_ENV_PROXY \
  ./node_modules/.bin/vitest run server/drivers/codex.test.ts --maxWorkers=2
# 1 file passed, 355 tests passed

pnpm lint                                    # 0 warnings / 0 errors
npx tsc -p tsconfig.server.json --noEmit      # exit 0
cd .. && node ai-docs/cli.ts check            # 10 checks, 0 failing
```

输出存档：`targeted-tests.txt`、`adapter-unit-tests.txt`、`lint.txt`、`typecheck.txt`、`ai-docs-check.txt`。

## 复跑命令

```bash
cd workbench
# DeepSeek 冷机 10 轮（本机 ~/.dsh 已有登录凭据；每轮自动复制到全新临时 DSH_HOME）
node --experimental-strip-types scripts/verify-engine-checkpoints.ts \
  --engine deepseek --rounds 10 --out ../ai-docs/evidence/193/deepseek-10.json

# OpenAI-compatible 真实冒烟（用你已有的 key 文件；不要把 key 写进命令行/仓库）
OMB_193_OPENAI_KEY_FILE=/path/to/key \
  node --experimental-strip-types scripts/verify-engine-checkpoints.ts \
  --engine openai-compat --rounds 1 --key-file "$OMB_193_OPENAI_KEY_FILE" \
  --openai-url https://api.deepseek.com/v1 --openai-model deepseek-flash \
  --out ../ai-docs/evidence/193/openai-compat.json

# Claude Agent / Codex：本机缺 CLI 时如实输出 blocked；装好并登录后同一命令会真实跑 1 轮
node --experimental-strip-types scripts/verify-engine-checkpoints.ts --engine claude --rounds 1 --out ../ai-docs/evidence/193/claude.json
node --experimental-strip-types scripts/verify-engine-checkpoints.ts --engine codex  --rounds 1 --out ../ai-docs/evidence/193/codex.json
```

## 失效条件 / 边界

- DeepSeek 轮依赖本机 `~/.dsh/profiles/acp` 与 `~/.dsh/.credentials.yaml`（或显式 `--dsh-home`）；缺失凭据时会输出 blocked，不会伪造 pass。
- OpenAI-compatible 轮依赖 `--key-file` / `OMB_193_OPENAI_KEY_FILE` 指向一个可用的用户 key；默认 URL/模型指向本次实测的 DeepSeek 兼容端点，其他兼容服务的模型名、工具调用支持与限流未验。
- Claude Agent / Codex 本机 `claude`/`codex` CLI 未安装（也无登录态），本轮真实冒烟未跑，如实记为 blocked；现有驱动单测只作适配层单测，不替代真实冒烟，也不冒充通过。等安装并登录后需重跑上面命令补真表。
- 首字判定要求适配器发出非推理 `content.delta` 或 `item.started(tool)`；只发最终 `assistant_text` 而不发 delta/工具开始的适配器会被判 `missing_first_output`，这是有意收紧的读数口径。
- 时间包含本机进程调度/网络波动；冷机是“新 Workbench 进程 + 新 dataDir + 新临时 DSH_HOME”，不是操作系统重启。DeepSeek 首轮存在 #188 的静态默认模型回退到 `deepseek-account/deepseek-flash` 的 notice，属于当前冷 profile 行为，不计为失败。
- 其余 27 个内置驱动按票面不做四断点认证；#170 的五态探测/排序逻辑未被本 PR 触碰。
