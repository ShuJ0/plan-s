# #232 H4 第 1 步地基冒烟：Hindsight 1.3.2 + 最短 LLM 代理 + 契约测试

- 日期：2026-12-15 23:42 – 2026-12-16 00:27（Asia/Shanghai；含依赖安装/模型缓存，约 45 分钟，≤1 个工作日）
- 基线：`main@374cb57b4953175db381367ecffb510693ced67f`（H1 已合并）
- 分支：`ticket/232-hindsight-smoke`
- 代码 commit：`c4ed9a04540647e81f27917ec7c2b0cf9ba1926e`（证据随其后 commit 入库）
- 运行环境：macOS arm64、Node v24.22.3、Python 3.12.16、uv 0.13.15
- Hindsight 版本：`hindsight-api==1.3.2`、`hindsight-api-slim==1.3.2`、`hindsight-embed==1.3.2`（venv 安装 + `/version` 回读 `api_version: 1.3.2`）
- 本地模型：`BAAI/bge-small-en-v1.5`（127MB）、`hindsight-ai/hs-rerank-1`（217MB），缓存于工作区 `.hf-cache`
- 数据/存储：dev 临时目录；pg0-embedded 0.18.1 / PostgreSQL 18.7.0 / pgvector 0.8.5；测试 bank `mem-smoke-232` 仅含明确标注的「合成测试」文本，无真实记忆

## 1. 验收矩阵（命令 + commit sha + 原始输出）

| 验收项 | 命令 / 测试 | 真实 / mock | commit sha | 原始输出 | 结果 |
|---|---|---|---|---|---|
| Hindsight 1.3.2 本地 daemon：`/health` 200、仅监听 127.0.0.1、bank config 读写回读 | `HINDSIGHT_API_BIN="$PWD/../.venv-hindsight/bin/hindsight-api" HINDSIGHT_HF_HOME="$PWD/../.hf-cache" node --experimental-strip-types workbench/scripts/hindsight-smoke.ts ai-docs/evidence/232/raw` | **真实调用**（DeepSeek 账号 grant + Hindsight 1.3.2 + 本地 embedding/rerank） | `c4ed9a0` | [summary.json](raw/summary.json)、[health.json](raw/health.json)、[bank-config.json](raw/bank-config.json)、[hindsight.log](raw/hindsight.log) | 通过：`health200=true`、`loopbackOnly=true`（lsof 仅 `127.0.0.1:62249`）、`bankConfigRoundTrip=true` |
| 代理 200 实测：deepseek-flash / deepseek-v4-pro × json_object / json_schema × stream / 非 stream | 同上（smoke 脚本内直接经本地网关调 DeepSeek） | **真实调用**（非 mock） | `c4ed9a0` | [gateway-probes.json](raw/gateway-probes.json)、[gateway.log](raw/gateway.log) | 16/16 HTTP 200 且 JSON 可解析；成功率均为 100% |
| 401 重读 grant 重试一次；鉴权/路径/方法/大小限制；OpenAI-compatible key 直转；日志无 token/正文 | `cd workbench && pnpm exec vitest run server/hindsight/llm-gateway.test.ts` | **mock transport**：本地假 HTTP upstream 验证协议与重试（非真实 DeepSeek；真实 200 见上行） | `c4ed9a0` | [unit-tests.txt](raw/unit-tests.txt) | 7/7 通过 |
| Hindsight 真实 retain / consolidation / reflect 经代理调 DeepSeek，`response_format` 成功率/时延 | smoke 脚本（真实 bank 操作） | **真实调用**（非 mock） | `c4ed9a0` | [consolidation-reflect.json](raw/consolidation-reflect.json)、[gateway.log](raw/gateway.log)、[summary.json](raw/summary.json) | 通过：Hindsight 真实网关调用 31 次全部 HTTP 200（json_object 15、json_schema 15、无 response_format 1） |
| `expires_at` / metadata 经 retain 落到 fact 字段实测 | smoke 脚本（metadata 与顶层字段两组探针） | **真实调用** | `c4ed9a0` | [retain-metadata-expires.json](raw/retain-metadata-expires.json) | 通过并记录字段偏差，见 §2 |
| 外部导入 schema（`transfer/import` mode=merge，schema_version 1 ZIP） | smoke 脚本上传 manifest + documents/000000.json（chunks+facts） | **真实调用**（非 mock，无 LLM 重新抽取） | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`externalImport`） | 通过：202 → 操作 completed，`documents_imported:1 / facts_imported:2`，tags/metadata/observation_scopes/日期落点一致 |
| `PATCH /memories/{id}` `{state:"invalidated"\|"valid"}` | smoke 脚本 | **真实调用** | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`memoryState`） | 通过：PATCH 200 读回 `invalidated`，再 PATCH `valid` 读回 `valid` |
| `DELETE /memories/{id}/observations` | smoke 脚本 | **真实调用** | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`deleteObservations`） | 通过：200，`deleted_count: 2` |
| Pages GET（POST /pages → 轮询 refresh → GET /pages/{id} + /pages/tree） | smoke 脚本 | **真实调用**（页面 refresh 经网关调 DeepSeek，`content_written`，正文 544 字节） | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`pages`） | 通过：201 → refresh completed → GET 200 markdown 746 字节且含正文、tree 包含 page id |
| `observation_scopes` `day:*` glob | smoke 脚本 retain `day:2026-12-15` / `day:2026-12-16` + obs scopes `[["scope:log","day:*"]]` → consolidate → `/observations/scopes` | **真实调用** | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`dayGlob`） | 通过：得到规范化 scope `["day:2026-12-15","scope:log"]`、`["day:2026-12-16","scope:log"]`（glob 按 facts 自身 tags 展开，不保留字面 `*`） |
| 带 `tag_groups` 的 recall 小样本 | smoke 脚本：A/B 线程隔离 + OR 合并查询 | **真实调用** | `c4ed9a0` | [contract-api-smoke.json](raw/contract-api-smoke.json)（`tagGroupsRecall`） | 通过：`tnote:A` 查询无「红狐」，`tnote:B` 查询无「蓝鲸」，OR 组返回 A/B |
| 代理冷启动、调用时延、Hindsight 冷启动、降级路径（网关/helper 挂掉聊天首字与回复） | smoke 脚本 + `DEAD_PORTS=62257,62249 node ai-docs/evidence/232/run-degradation-chat.mjs ai-docs/evidence/232/raw/degradation-chat.json` | smoke 为真实调用；降级探针为**真实 DeepSeek dsh 首轮**（网关/helper 端口已关） | `c4ed9a0` | [summary.json](raw/summary.json)、[degradation-chat.json](raw/degradation-chat.json) | 通过：见 §3、§4 |
| 代理日志/配置/证据无 token、无真实记忆正文 | smoke 脚本内 `noTokenLeak` 比对 + 外部脚本扫描 `raw/` | 真实运行 + 静态扫描 | `c4ed9a0` | [summary.json](raw/summary.json)（`checks.noTokenLeak: true`）、[gateway.log](raw/gateway.log)、[hindsight.log](raw/hindsight.log) | 通过：0 命中；证据只含合成测试文本 |
| 静态检查（typecheck / lint / ai-docs 策略） | `pnpm exec tsc -p tsconfig.server.json --noEmit`；`pnpm exec oxlint --deny-warnings server/hindsight scripts/hindsight-smoke.ts`；`node --experimental-strip-types ai-docs/cli.ts check` | 非模型检查 | `c4ed9a0` | [typecheck.txt](raw/typecheck.txt)、[lint.txt](raw/lint.txt)、[ai-docs-check.txt](raw/ai-docs-check.txt) | 通过（tsc 无输出 exit 0；oxlint 0 warnings；ai-docs 10 checks 0 failing） |
| 净代码账 | `git diff --numstat 374cb57..c4ed9a0 -- workbench/server workbench/src` | 静态 | `c4ed9a0` | [net-code-ledger.txt](raw/net-code-ledger.txt) | 见 §6（生产 +317/-0，测试 +289/-0；需说明项见该节） |

复跑命令（从仓库根，需先完成 §0 依赖安装）：

```bash
HINDSIGHT_API_BIN="$PWD/../.venv-hindsight/bin/hindsight-api" \
HINDSIGHT_HF_HOME="$PWD/../.hf-cache" \
node --experimental-strip-types workbench/scripts/hindsight-smoke.ts ai-docs/evidence/232/raw

# 降级探针（端口取自 summary.json 的 meta.gatewayPort / meta.hindsightPort）
DEAD_PORTS=62257,62249 node ai-docs/evidence/232/run-degradation-chat.mjs \
  ai-docs/evidence/232/raw/degradation-chat.json
```

## 0. 依赖安装（Hindsight 1.3.2 锁定）

```bash
python3.12 -m venv .venv-hindsight
whl_uv/uv-0.13.15.data/scripts/uv pip install --python .venv-hindsight/bin/python \
  hindsight-api==1.3.2 hindsight-embed==1.3.2
.venv-hindsight/bin/pip show hindsight-api hindsight-api-slim hindsight-embed | grep -E '^(Name|Version):'
# hindsight-api 1.3.2 / hindsight-api-slim 1.3.2 / hindsight-embed 1.3.2
```

首次启动本地模型下载约 388MB 缓存（`.hf-cache`，发生在最初失败尝试中；该次因 §4 卡点 1 退出）。缓存就绪后第一次成功 smoke 的 Hindsight 冷启动为 **88.3s**，第二次（本仓库证据）为 **19.1s**，差异来自 HF 元数据网络检查抖动；首次干净机器需另加模型下载时间。代理作为 `server/hindsight/llm-gateway.ts` 模块在 smoke 进程内启动，监听绑定耗时 **<1ms**（Node 进程冷启动另计；H4 不打包独立 helper/CLI）。

## 2. 字段实测与偏差清单（回写 spec 注记）

1. **`expires_at` 只有 `metadata` 落点**：`RetainItem` 没有顶层 `expires_at` 字段。实测把 `metadata: {"expires_at":"2026-12-16", ...}` 传给 retain 后，2 条抽出的 fact 的 `metadata` 原样保留 `expires_at`、`origin`、`note`（回调 GET `/memories/{id}` 与 `/memories/list` 均可见）。另发顶层 `expires_at:"2026-12-16"`：HTTP 200 接受但**被静默忽略**，fact 上任何字段与 `metadata` 都没有该值（`topLevelFieldLanded=false`）。→ Spec 注记：`memory_remember(expires_at)` 必须写 `RetainItem.metadata.expires_at`（或 adapter 显式字段→metadata 映射），不能依赖顶层字段；每天到期扫描读取 fact `metadata.expires_at`。
2. **列表响应不返回 `observation_scopes`**：`GET /memories/list` 的 item 键里没有 `observation_scopes`，且类型字段名是 `fact_type`（不是 `type`）；`GET /memories/{id}` 才返回 `observation_scopes`（实测 `[["scope:bot"]]` / `[["scope:import","import:232"]]`）与 `type`。→ H2/H5 适配层验证 scopes 落点需用单条 GET 或依赖写入契约，不要从 list 读取；列表映射用 `fact_type`。
3. **`day:*` glob 展开为具体 tags**：retain 传 `observation_scopes: [["scope:log","day:*"]]`，`tags:["scope:log","day:2026-12-15"]` 与另一天分别 consolidation 后，`GET /observations/scopes` 返回 `["day:2026-12-15","scope:log"]` 和 `["day:2026-12-16","scope:log"]`（按各自 fact 的 tags 展开、tag 排序规范化；无字面 `*` scope）。→ H5/H6 召回按具体 `day:<date>` 或 glob 语义需按 Hindsight 的展开结果处理。
4. **外部导入 schema 1 落点**：ZIP `manifest.json` (`schema_version:1, archive_type:"documents"`) + `documents/000000.json`（`chunks[{chunk_index,chunk_text}]` + `facts[{text,fact_type,context,metadata,tags,observation_scopes,mentioned_at,occurred_start,occurred_end,chunk_index,entities}]`）在 `POST /transfer/import?mode=merge` 返回 202 + `operation_id`，操作 `import_documents` completed，`facts_imported:2 / documents_imported:1`，无 LLM 重新抽取；GET document 与逐条 GET memory 显示 tags、metadata、`observation_scopes`、日期、chunk_id 全部原样保留。文档级没有 metadata 字段（`document_metadata:null`）。
5. **Hindsight 真实调用同时使用两种 `response_format`**：经最短代理，Hindsight 1.3.2 的 retain/consolidation 软路径发 `json_object`，reflect/page 严格路径发 `json_schema`；31 次真实调用全部 200（各 15 次，另有启动验证 1 次无 response_format），未做任何 schema 重写。直接矩阵也证明 deepseek-flash / deepseek-v4-pro 都接受 `json_object` 与 `json_schema`（stream 与非 stream）。
6. **`reflect` 响应缺省不带 `based_on`**：未显式请求 `include.facts` 时响应无 `based_on` 明细（本次记录 `basedOnCount:0`），但正文回答正确引用合成事实；需要证据引用时调用方要传 `include.facts`。`/pages/{id}` 的 markdown 包含 frontmatter + 正文，body 正文 544 字节。
7. **Pages/空观察**：页面 refresh 结果 `content_written`；若先删 observations 再建页会得到 `content_preserved_no_new_facts / content_len=0`（本次已调整顺序为建页后再删 observations，确保页面有内容）。

## 3. 性能读数

- 代理冷启动（模块 listen 绑定）：`gatewayColdStartMs = 0ms`（<1ms 粒度）
- Hindsight 冷启动（spawn → `/health` 200，本地模型已缓存）：本次 **19,066ms**（第一次成功运行为 88,261ms；模型缓存下载 388MB 另计）
- 真实直连 DeepSeek 经代理（Hindsight 风格合成 prompt）：
  - `deepseek-flash` json_object：成功率 3/3，p50 472ms / p95 942ms；stream 200/解析成功 427ms
  - `deepseek-flash` json_schema：成功率 3/3，p50 461ms / p95 913ms；stream 200/解析成功 293ms
  - `deepseek-v4-pro` json_object：成功率 3/3，p50 1278ms / p95 1737ms；stream 200/解析成功 1495ms
  - `deepseek-v4-pro` json_schema：成功率 3/3，p50 1304ms / p95 1772ms；stream 200/解析成功 1364ms
- Hindsight 真实网关调用（经代理）：31 次中 30 次带 response_format（json_object 15 / json_schema 15）全部 200 可解析；`json_object` p50 878ms / p95 2556ms，`json_schema` p50 668ms / p95 2670ms
- Hindsight 真实操作：retain metadata 探针 1,888ms；consolidation 总计 8,140ms；reflect 5,104ms（usage total_tokens 20,033，cached 16,381）；page 创建+refresh 13,437ms；import 14,529ms（含 202 轮询）
- Hindsight recall HTTP 基线（固定合成语料、本地 embedding/rerank、顺序 200 次、带 `tag_groups`、`prefer_observations:true`、`max_tokens:1400`）：**min 30 / p50 38 / p95 40 / p99 47 / max 48 / avg 36.2 ms**，错误 0（这是 Hindsight recall API 首测点，**不是 auto-recall 端到端**；H6 接流后需用同口径语料/隔离 fixture 复测 p50/p95）
- 降级探针（真实 DeepSeek dsh 首轮，端口 62257 网关/62249 Hindsight 均已关闭、4 个探针 `fetch failed`）：
  - run1 冷进程：prompt to first update **1,440ms**，total 2,478ms，回复 `OK`
  - run2 热进程：first update **411ms**，total 539ms，回复 `OK`
  - run3 热进程：first update **490ms**，total 623ms，回复 `OK`
  → 网关/helper 全挂时聊天首字与回复不受影响（旧引擎仍是唯一写者）

## 4. 耗时与卡点

- 总耗时：约 45 分钟（23:42 开始，00:27 证据收尾；其中 uv 下载 Hindsight 全量依赖约 10 分钟、HF 模型下载约 5 分钟，后续 smoke 64.4s + 降级探针约 15s）。远低于 1 个工作日止损线。
- **卡点 1（已绕过并如实记录）**：本机 sandbox 下 `/bin/ps` 被拒绝（`Operation not permitted`）。`pg0` CLI 0.18.1 的 `info`/`Pg0.start()` 状态探测因此认为刚拉起的 PostgreSQL 未运行（`running=false, uri=null`），Hindsight 默认 `HINDSIGHT_API_DATABASE_URL=pg0` 路径报 `pg0 reported a start but returned no connection URI` 并失败（重试 5 次后退出码 3）。绕过：同一套 pg0-embedded 18.7.0 + pgvector 由 `pg0 start --port <free> ...` 拉起后，Hindsight 用显式 `HINDSIGHT_API_DATABASE_URL=postgresql://hindsight:hindsight@127.0.0.1:<port>/hindsight` 连接；数据/引擎仍是 pg0 嵌入式 PostgreSQL，仅跳过 pg0 的坏状态探测。非 sandbox 环境是否复现未验证（H8 打包 helper 时需注意）。
- 卡点 2（已修正）：初版 smoke 用 `/memories/list` 检查 `observation_scopes`（该字段只在单条 GET 返回）导致外部导入误报红；改为逐条 GET 后通过，并把字段差异写入 §2。
- 未验证/留待后续：
  - auto-recall 端到端 p50/p95 基线尚未接流（H4 只测 Hindsight recall API）；H6 必须按 spec §7.1 用同口径 200 次实测。
  - H4 未打包签名 helper（H8），未把代理接入 Workbench server 进程生命周期（H5 接线）；OpenAI-compatible 直转仅单测（本地假 upstream）未做真实第三方 key 调用。
  - `pg0` CLI 状态探测在非 sandbox 宿主的行为未验证。

## 5. 真实 vs mock 标注

- **真实**：`hindsight-smoke.ts` 全部 Hindsight 1.3.2 操作（health/config/retain/consolidation/reflect/import/patch/delete/pages/recall）、真实 DeepSeek 账号 grant 经本地代理的 16 次直接探针 + 31 次 Hindsight 内部调用、`run-degradation-chat.mjs` 的 3 次真实 DeepSeek dsh 聊天轮次。
- **mock transport**：`server/hindsight/llm-gateway.test.ts` 7 条单测用本地假 HTTP upstream 验证鉴权、401 重读 grant 一次、OpenAI-compatible 直转、日志脱敏、大小/路径限制；不替代真实调用证据。
- 证据中所有记忆文本均为合成测试内容（前缀「合成测试 #232」），无真实用户记忆正文；token 仅存在于进程内存/子进程环境，日志与输出已脱敏（脚本内核对 `noTokenLeak=true` + 外部扫描 0 命中）。

## 6. 净代码账（`git diff --numstat`）

原始命令输出见 [raw/net-code-ledger.txt](raw/net-code-ledger.txt)：

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 核心生产（`workbench/server`，非测试） | 1 | +317 | -0 | **+317** |
| 核心测试（`*.test.*`） | 1 | +289 | -0 | **+289** |
| 工具脚本（`workbench/scripts/hindsight-smoke.ts` + 证据脚本） | 2 | +1100 | -0 | **+1100** |

- H4 是新增的独立 Hindsight 网关 + 冒烟工具，票面禁止改旧记忆写路径，因此没有旧生产/测试代码可删（删除 0 行，无双层逻辑复活/双写双读）。与「不得只增不减」的字面净删要求存在差距，如实上报给天一/顾问裁定；若要求本票必须有净删，需要明确允许删减的范围（当前未擅自删无关旧代码）。
