# H4 (#232) 字段落点与契约实测注记

- 日期：2026-12-16（Asia/Shanghai）
- 基线：`ShuJ0/plan-s @ 77a4c29`，Hindsight `hindsight-api==1.3.2` + `hindsight-embed==1.3.2`（Python 3.12.16，Node 24.22.3，darwin-arm64）
- 原始实测：`04-real-smoke.json`（run `2026-12-15T16:43:11Z`，bank `mem-h4-smoke-mxoxkc67` / import bank `mem-h4-smoke-import-mxoxkc67`，19 checks：18 pass + 1 deviation「auto-recall adapter 未接线，未测」）

## 1. retain 的 `expires_at` / `metadata` 实际落点

请求（`POST /v1/default/banks/{bank}/memories`，`async:false`）：

```json
{"items":[{
  "content":"H4 smoke profile: ...",
  "document_id":"h4-bot-mxoxkc67",
  "timestamp":"2026-12-15T10:00:00Z",
  "metadata":{"expires_at":"2026-12-20","origin":"h4-smoke","title":"H4 smoke profile"},
  "tags":["scope:bot"],
  "observation_scopes":[["scope:bot"]]
}]}
```

实测（`GET /memories/list` 与 `GET /documents/{id}`）：

- 抽取出的每条 fact 顶层字段为 `chunk_id, consolidated_at, consolidation_failed_at, context, date, document_id, edited_at, entities, fact_type, id, invalidated_at, invalidation_reason, mentioned_at, metadata, occurred_end, occurred_start, proof_count, source_memory_ids, state, tags, text, updated_at`。
- **没有顶层 `expires_at` 字段**；`expires_at`、`origin`、`title` 原样落在 **`fact.metadata`**（每条 fact 都是 `{"title":"H4 smoke profile","origin":"h4-smoke","expires_at":"2026-12-20"}`）。
- `timestamp` 落到 fact 的 `mentioned_at`（`2026-12-15T10:00:00+00:00`）；未传 `occurred_start/end` 时为 `null`；`state="valid"`；`tags=["scope:bot"]`。
- `GET /documents/{id}` 返回 `document_metadata`（保留请求的同一 metadata 映射），没有名为 `metadata` 的字段；文档级 `tags=["scope:bot"]`，`retain_params` 存在。
- `observation_scopes:[["scope:bot"]]` 的 consolidation 产物（observation）`tags=["scope:bot"]`，`metadata={}`。

**回写 spec #228 §2.3 / §4.1 的注记**：

- 适配层的 `expires_at` 唯一权威落点是 `fact.metadata.expires_at`（retain 时同时出现在 `document.document_metadata.expires_at`）；Hindsight 1.3.2 没有原生 expiry 字段或自动过期行为。到期仍需由适配层按 `metadata.expires_at` + `PATCH /memories/{id}` `{state:"invalidated"}` 调度，且清理/刷新派生 observation/Page（H2 的 expiry/forget 实现方向与实测一致）。
- 外部归档 schema v1 的 `TransferDocument` 无 metadata 字段：实测归档导入后 `GET /documents/{id}` 的 `document_metadata` 为 `null`；所有 title/origin/legacy/expires_at 必须写在每条 `TransferFact.metadata`（确认 v4 A2）。

## 2. 外部归档导入 schema v1

- 归档 ZIP：`manifest.json` + `documents/000000.json`（schema_version 1，`archive_type:"documents"`，1 doc / 20 facts）。
- 上传：`POST /v1/default/banks/{bank}/transfer/import?mode=merge&document_conflict=replace`，multipart 字段 `file` → HTTP 202 `{operation_id,status:"pending"}`；轮询 `GET /operations/{id}` 终态 `completed`（本次约 0.6s）。
- `result_metadata`：`documents_imported:1, facts_imported:20, documents_skipped:0, observations_imported:0`；逐 fact 列表 = 20/20；精确原文本保留（未改写）。
- `TransferFact` 的 `text/fact_type/metadata/tags/observation_scopes/mentioned_at/occurred_start` 全部落库；`GET /documents/legacy-import-smoke` 返回 `document_metadata:null`、`observation_scopes:null`（文档级无 metadata/obs scopes）。
- 注：最终实跑 import 窗口内网关调用数 = 0（上一次预跑窗口曾观察到 1 个并发背景网关调用）；判定以 `facts_imported=20`、精确文本保留与 Hindsight 导入不调用 LLM 的结果元数据为准，不依赖全局调用计数为 0。

## 3. 真实 prompt 的 `response_format` / `max_tokens`

- Hindsight 真实 retain：5 次网关尝试全部 HTTP 200，`response_format=json_object`；其中 3 次 `max_tokens=16000`（`HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS=16000` 生效；另 2 次请求未带 max_tokens 参数）。
- Hindsight 真实 consolidation：`POST /consolidate` 终态 completed（本次 926ms），1 次网关调用 HTTP 200、`json_object`，生成 5 条 observation（scope:bot/chat/log 各自隔离）。
- Hindsight 真实 reflect：HTTP 200（8126ms，含 6 次网关调用，全部 `json_schema` HTTP 200），回答正确提到 oolong/Chinese。
- Hindsight Pages 创建/刷新（`POST /pages` → `refresh_mental_model` completed，GET tree 200、GET page 200；4 次 `json_schema` 200）生成 1642 字节正文。
- 代理直连矩阵（经同一 gateway 转发真实 `https://api.deepseek.com/v1/chat/completions`）：`deepseek-flash` / `deepseek-v4-pro` × `json_object` / `json_schema` × `stream` / 非 stream = **8/8 HTTP 200 且 JSON 可解析**（见 `04-real-smoke.json` `gateway_direct_matrix`）。
- 网关汇总：29 次尝试全部 200（含 Hindsight 调用与直连矩阵，成功率 100%），p50 95ms / p95 138ms。

## 4. 接口冒烟逐项结论

| 接口 / 行为 | 结果 | 实测证据（04-real-smoke.json） |
|---|---|---|
| `GET /health` | 通过 200 `"healthy"`，仅 127.0.0.1 监听 | `health`、`listen_loopback_only`、`08-...log-excerpt.txt` |
| bank config PATCH/GET 回读 | 通过：`reflect_mission`/`retain_mission` overrides 与 resolved config 一致 | `bank_config_roundtrip` |
| `tag_groups` recall 隔离 | 通过：bot 召回有 oolong 且无 chat codeword；chat 召回有 codeword 且无 oolong；bot scope 跨查询不泄露 chat | `tag_groups_recall_isolation` |
| `observation_scopes` `day:*` glob | 通过：`[["scope:log","day:*"]]` 生成 observation tags `["day:2026-12-15","scope:log"]`；day:2026-12-15 tag_groups 召回 1 条 observation；day:2026-12-16 召回 0 条 | `observation_scopes_day_glob` |
| `DELETE /memories/{id}/observations` | 通过：HTTP 200 `deleted_count=1`；bot observation 召回 3 → 2 | `delete_memory_observations` |
| `PATCH /memories/{id}` `{state:"invalidated"\|"valid"}` | 通过：两次均 200；invalidated 后 fact types 召回不含该 fact；valid 后当天恢复并召回含该 fact | `patch_memory_state_invalidated_valid` |
| Pages GET | 通过：POST /pages 201；refresh op completed；GET `/pages/tree` 200；GET `/pages/{id}` 200（markdown body 1642 字节） | `pages_get` |
| 外部导入 schema v1 | 通过：见 §2 | `external_import_schema_v1` |
| H2 `createHindsightClient` 真实回环 | 通过：listMemories/listDocuments/getDocument/pageTree/getPage/recall 均成功 | `adapter_http_client_real_roundtrip` |
| token 不进日志/配置/磁盘 | 通过：扫描 data dir 的 home/logs 共 3564 文件，grant token 命中 0、gateway local token 命中 0 | `tokens_absent_from_disk_and_logs` |

## 5. 其他发现 / 留待后续

- 本机沙箱禁止 `/bin/ps`：pg0 Python wrapper 的 `info()` 在 postgres 已启动时仍报 `running:false`，导致 Hindsight 直接用默认 `pg0` URL 时启动失败。`scripts/hindsight-harness.ts` 改为直接调用 pg0 二进制启动嵌入式 PostgreSQL，再把显式 `postgresql://hindsight:hindsight@127.0.0.1:<port>/hindsight` 交给 Hindsight（仍为 pg0 嵌入式 PostgreSQL + pgvector）。H8 打包/普通主机需复核 pg0 默路径。
- Hindsight API 进程本身在本 dev harness 只绑定 127.0.0.1，未配置 Hindsight 自带 bearer/tenant 鉴权；gateway 已强制本机随机 bearer token。Hindsight API 自身 bearer token 属 H8/H5 的 helper 配置范围，本票未验证。
- Hindsight 1.3.2 的 `openai_compatible_llm.py` 注释称 DeepSeek 拒绝 strict json_schema，但在本机通过 gateway 直调时 DeepSeek 实际对 `json_object` 与 `json_schema` 都返回 200 且内容可解析；Hindsight 实际 reflect/Pages 发送的正是 `json_schema`（6/4 次全部 200）。此实测覆盖该注释，但保留在证据中供复核。
