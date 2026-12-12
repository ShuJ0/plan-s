# 架构诊断摘要（2026-12-06）

> **Status: historical research (2026-12-06), not maintained.** Diagnosis that led to ADR-0006's deepening campaign; the ratchet and the seams live in code and `docs/adr/0006-deepening-campaign.md`.

> 工具：archify `code-analysis prepare --ir`（TypeScript 适配器，`--locale zh-CN`）。
> 完整工作台：`.archify/workbench-diagnosis-20261206-123044/analysis/repo.analysis.html`（126MB，超 GitHub 上限，只留本地）。

## 范围

- 4979 个 TS 文件，0 解析失败；4059 个文件因 generated/test 角色排除。
- 3045 条 findings：17 error / 1144 warning / 1884 info。

## 三条 error 级结构问题（均继承自 OpenMausBot，非画布引入）

1. `electron → electron/app-install → electron`：57 个模块的包级循环（牵连 4653 文件，最大一处）。
2. `server/message-db-goals.ts ↔ server/message-db.ts`：模块级 import 循环（在「保留」的会话持久化核心内）。
3. `companion/src ↔ companion/src/e2e`：2 模块循环（companion 属「删除」清单，删掉即消失）。

## 图 ↔ 码对齐结论

- 保留模块边界干净落位：`board/`、`bot-link/`、`decider/`、`drivers/acp/`、`browser/cdp/`、`local-apps/` 各归其位。
- 459 条 findings 落在图外，属于未映射区域（cloudflare / companion / connector / relay / enterprise / evals / scripts / shared / src …），大多正是 #1 里「删除」的部分。
- 已知歧义：`server/` 根下散文件（`env-path.ts`、`mcp-registry.ts`、`memory-store.ts`、`message-db.ts`）被多个组件同时认领——是「平铺目录 + 文件级引用」带来的归属噪声，不是证据错误；以后可用目录级映射或显式 `--map` 消除。

## 结论

架构图本身成立；需要动手修的地方都在 OpenMausBot 继承结构里（第 1、3 条大半随「删除」一起消失）。
