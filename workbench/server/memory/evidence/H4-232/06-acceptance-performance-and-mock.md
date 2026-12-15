# H4 (#232) 验收证据、性能读数、真实 vs mock

基线 `ShuJ0/plan-s @ 77a4c29`；本票只开 PR、未合并不改 main。原始输出见同目录文件。

## 1. 票面验收逐条

| 验收项 | 状态 | 证据 |
|---|---|---|
| `/health` 200、bank config 读写回读、只监听 127.0.0.1 | 通过 | `04-real-smoke.json`: `health` / `bank_config_roundtrip` / `listen_loopback_only`（lsof 仅 `127.0.0.1:<port>`）；`08-hindsight-startup-log-excerpt.txt`（v1.3.2、local embeddings/reranker、Uvicorn 127.0.0.1） |
| 代理 200：`deepseek-flash`/`deepseek-v4-pro` × `json_object`/`json_schema` × stream/非 stream | 通过 8/8 | `04-real-smoke.json`: `gateway_direct_matrix`（每个组合 HTTP 200 且返回 JSON 可解析） |
| 401 重读 grant 重试路径有单测 | 通过 | `01-gateway-unit-tests.txt`: 14 tests，含 401 reload 一次成功、第二次 401 不再重试、reload 失败保留原 401、无 grant 503、OpenAI-compatible 直转、token 不进日志/磁盘、非 127.0.0.1 拒绝 |
| 日志/配置文件无 token | 通过 | `04-real-smoke.json`: `tokens_absent_from_disk_and_logs`（扫描 dataDir 的 home+logs 3580 文件，grant token 命中 0、gateway token 命中 0）；`01` 单测断言 token 不落盘/不 console |
| Hindsight 真实 retain/consolidation/reflect 契约样本 | 通过（无失败样本） | `04-real-smoke.json`: `hindsight_real_retain`（3 次 HTTP 200，5 次网关 json_object 200，出现 `max_tokens=16000`）、`hindsight_real_consolidation`（op completed 2463ms，1 次 json_object 200，7 observations）、`hindsight_real_reflect`（HTTP 200，4 次 json_schema 200，回答提到 oolong/Chinese） |
| metadata/expires_at 落点有证据并回写 spec 注记 | 通过 | `04-real-smoke.json`: `retain_metadata_expires_at_landing`；`05-field-landing-and-spec-notes.md` §1（fact.metadata.expires_at + document.document_metadata.expires_at；无原生顶层 expires_at；归档 schema v1 无 document metadata） |
| 接口小样本冒烟逐项记录 | 通过（逐项见下） | `04-real-smoke.json` 的 7 个接口 checks + H2 client 真实回环 |
| 总耗时 ≤1 个工作日 | 通过（本机当日完成） | 2026-12-16 00:14 接单，00:44 完成实测与证据（约 30 分钟） |
| 只开 PR、不合并不改 main、CI 全绿 | 见 PR | PR 待开；CI 终态在 PR 上记录 |

接口冒烟明细：

- 外部导入 schema v1：通过（upload 202、operation completed、`facts_imported=20`、`documents_imported=1`、原文本精确保留、fact metadata/tags/dates 保留、文档 `document_metadata:null`）。
- `PATCH /memories/{id}` `{state:"invalidated"|"valid"}`：通过（200/200；invalidated 后 fact 召回不含、valid 后恢复含）。
- `DELETE /memories/{id}/observations`：通过（200，`deleted_count=1`，bot observation 召回 3→2）。
- Pages GET：通过（POST pages 201，refresh op completed，GET tree 200，GET page 200 body 1059 bytes）。
- `observation_scopes` `day:*` glob：通过（observation tags `["day:2026-12-15","scope:log"]`；day:2026-12-15 召回 2 条、day:2026-12-16 召回 0 条）。
- `tag_groups` recall：通过（bot/chat 作用域互不串；strict tag_groups 生效）。
- H2 `createHindsightClient` 真实读取回环：通过（listMemories=13 / listDocuments=3 / getDocument / pageTree=1 / getPage / recall=3 items）。

## 2. 性能 / 时延实测（本机 darwin-arm64，24.22.3 Node，DeepSeek Flash/Pro 实网）

| 读数 | 实测 | 口径 |
|---|---|---|
| LLM gateway 进程内冷启动 | **2 ms** | `startLlmGateway` 调用到 listen 返回 |
| 嵌入式 PostgreSQL（pg0）启动 | 148 ms（warm） / 2,229 ms（首次解压安装） | 直接启动 pg0 二进制 |
| Hindsight daemon 启动到 `/health` 200 | **10,612 ms**（模型已缓存，warm） | 本次最终实测 `hindsightStartupMs` |
| Hindsight 首次冷启动（含下载 BGE-small + hs-rerank-1） | **215,936 ms** | 2026-12-16 00:31 首次 smoke 同 dataDir（模型一次性下载约 3.5 分钟）；之后 warm 约 10s |
| 直连矩阵（8 次真实 DeepSeek 200） | min 81 / p50 143 / p95 1,327 / max 1,327 ms | 非 stream 首 token 整包耗时主导 p95；stream 单次 78–139ms |
| retain API（3 次） | min 1,022 / p50 1,218 / p95 1,562 ms | Hindsight sync retain，HTTP 客户端总耗时 |
| consolidation | 2,463 ms（operation 终态） | `/consolidate` submit 2ms + op poll |
| reflect | 3,415 ms（4 次 json_schema LLM 调用） | Hindsight `/reflect` 总耗时 |
| Hindsight 侧网关调用 | 27/27 成功（100%），min 72 / p50 86 / p95 181 ms | 最终 run（含 direct 8 次）；模型覆盖 deepseek-flash/deepseek-v4-pro，格式覆盖 json_object/json_schema/none |
| Hindsight `recall` API 合成语料 200 次 | 0 失败；min 51 / **p50 66 / p95 79** / max 84 ms | 20 facts 导入语料 + 4 条固定查询循环，串行 200 次，local embedding+rerank，无 LLM |
| **auto-recall p50/p95** | **未测** | H4 仅工具地基；turn 适配层 auto-recall 注入在 H5/H6 才接线，不伪造读数；上项 200 次为 Hindsight 侧首测点供 H6 同口径复核 |
| 降级路径（网关/helper 挂掉不影响聊天首字与回复） | **H4 未接线，未做动态首字实测** | H2 `policy-performance.test.ts` 断言现有 runtime 模块引用 memory adapter=0（`02-memory-and-dshhome-tests.txt` 有 `memory_adapter_importers=0`），所以当前聊天路径结构上不依赖 gateway/helper；真实首字/回复动态降级实测归 H5/H6 接线后必测 |

## 3. 真实 vs mock 清单

**真实调用（非 mock）**：

- Hindsight 1.3.2 daemon（`hindsight-api==1.3.2`、`hindsight-embed==1.3.2` 锁定）；pg0 嵌入式 PostgreSQL + pgvector；local embedding `BAAI/bge-small-en-v1.5`（384 维 CPU）；local rerank `hindsight-ai/hs-rerank-1`。
- DeepSeek 账号 grant：通过 `dshHome(env)` 解析 `.credentials.yaml` 的 `deepseek-account-platform/default`，真实 HTTP 转发到 `https://api.deepseek.com/v1/chat/completions`（注入 `x-dsh-auth-token` + `x-client-platform` + `x-client-version`）。
- 真实 Hindsight retain（3 次）、consolidate（1 op）、reflect（1 次）、Page 创建/刷新（1 次）、recall 隔离/200 次时延、PATCH/DELETE、Pages GET、transfer/import、H2 HTTP client 回环。
- 真实网关直连矩阵 8 次（两模型 × 两 response_format × stream/非 stream）。

**仅单测 / 本地 fixture（不属于真实外部验证）**：

- `server/memory/llm-gateway.test.ts`（14 tests）用本地 loopback HTTP upstream fixture 验证：bearer 鉴权、路径/方法限制、raw body 原样转发、x-dsh 头注入、SSE 不分块缓冲、`dshHome`/`DSH_HOME`/engine-home `dataDir` 解析、401 重读 grant 重试一次/二次 401 停止/reload 失败、无 grant 503、OpenAI-compatible 直转（key+自定义头）、上游不可达 502、token 不进日志/响应/磁盘。
- OpenAI-compatible 引擎/key 直转分支仅有单测（用户本机只配置了 DeepSeek；未另找真实 OpenAI-compatible 上游做联网验证）——如实标注**未做真实外部验证**。
- 未做真实 UI/auto-recall 聊天首字降级（H4 未接线）。

## 4. 复现命令

```bash
cd workbench

# 锁定版本环境（uv 路径按机器；沙箱里 uv 在 ../../tools/bin/uv）
UV_CACHE_DIR=../../tools/uv-cache UV_PYTHON_INSTALL_DIR=../../tools/uv-python \
  node --experimental-strip-types scripts/hindsight-dev.ts setup \
  --data-dir ../../runtime/hindsight-h4 --uv ../../tools/bin/uv

# 真实冒烟（会真实调用 DeepSeek + 启动 Hindsight 1.3.2；输出已脱敏）
node --experimental-strip-types scripts/hindsight-smoke.ts \
  --data-dir ../../runtime/hindsight-h4 --recall-samples 200 \
  --output ../../runtime/h4-final-smoke.json

# dev 常驻启动（已实测 ready 并 SIGTERM 干净退出）
node --experimental-strip-types scripts/hindsight-dev.ts start --data-dir ../../runtime/hindsight-h4

# 单测 / 回归 / 静态检查
node_modules/.bin/vitest run server/memory/llm-gateway.test.ts --reporter=verbose
node_modules/.bin/vitest run server/memory server/drivers/acp/deepseek.test.ts --reporter=dot
node_modules/.bin/tsc -p tsconfig.server.json --noEmit
node_modules/.bin/oxlint --deny-warnings .
node --experimental-strip-types ../ai-docs/cli.ts check
```

`server/env-path.test.ts` 在本机沙箱有 1 条既有环境失败（login-shell probe，stash 我们的改动回 main 同样失败，详见 `02b-env-path-baseline-note.txt`）；不是本票回归。

## 5. 交付文件

- 生产：`server/memory/llm-gateway.ts`（loopback header 注入代理，支持 DeepSeek grant 与 OpenAI-compatible 直转、401 重读一次、raw 转发 SSE/非 SSE、token 仅内存）；`server/env-path.ts` + `server/drivers/acp/deepseek.ts`（`dshHome` 提取到公共 env-path 并复用）；`server/memory/hindsight/requirements.txt`（1.3.2 锁定）；`scripts/hindsight-harness.ts` / `hindsight-dev.ts` / `hindsight-smoke.ts` / `hindsight-smoke-support.ts`（dev 启停、setup、真实契约冒烟）；`package.json` 三个 `hindsight:*` 脚本。
- 测试：`server/memory/llm-gateway.test.ts`（14 tests）。
- 证据：本目录 `01`–`08`。
