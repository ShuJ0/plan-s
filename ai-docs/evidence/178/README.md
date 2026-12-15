# #178 B0-2 · golden corpus 与行为契约冻结

## 结论

- 交付了 HTTP 入口清单（`workbench/server/routes/http-contract.json`）和 `shared/wire.ts` 契约快照
  （`workbench/shared/wire-contract.json`）；`workbench/electron/bridge-contract.json` 沿用 main 上已有的 158 条路径。
- golden corpus 覆盖 **158/158 bridge + 50/50 HTTP = 208/208（100%）**，契约覆盖率验收线 ≥90% 通过。
- 同一 corpus 在基线 `dbae2e1d` 与本次分支逐字节比对：5 个产物全部 `identical: true`，无白名单差异
  （`whitelist.json` 为空，没有需要单独签字的项）。
- 本批只新增契约工具、golden、fixture、测试与文档（以及 `package.json` 的一条 `contract:golden` 命令），
  不修改产品代码与行为。

## 基线与环境

- 仓库：`ShuJ0/plan-s`
- 基线：`origin/main` = `dbae2e1dbd7c0564fa3ab8305c28044c293bba5f`（本票基线 `dbae2e1d`）
- 本机：macOS arm64（Darwin 27.2.0），Node `v24.22.3`
- 记录时间：2026-12-15（Asia/Shanghai）

## 交付物

| 路径 | 内容 |
| --- | --- |
| `workbench/electron/bridge-contract.json` | main 既有契约（158 paths、15 remoteSafe、releases 0.1.135/0.1.136），本票未改动 |
| `workbench/server/routes/http-contract.json` | 真实启动后读取的 `ROUTES` 表：461 行（449 个 entry + 12 个 legacy handler）、展开为 462 条 method+path 入口；含 top 50 客户端调用入口与排名样本 |
| `workbench/shared/wire-contract.json` | `shared/wire.ts` 文件 SHA-256 与 109 个导出声明（逐条声明哈希/行号） |
| `workbench/contracts/golden/bridge.json` | 158 条 bridge 路径各 1 条固定调用记录（130 function / 24 namespace / 4 value，0 个捕获错误） |
| `workbench/contracts/golden/http.json` | top 50 HTTP 入口的固定顺序请求与状态/Content-Type/规范化响应体（含 `bodySha256`） |
| `workbench/contracts/golden/wire.json` | `shared/wire.ts` 运行时导出值的 56 条行为用例 |
| `workbench/contracts/golden/coverage.json` | 覆盖率：bridge 158/158、HTTP 50/50、合计 208/208 = 100% |
| `workbench/contracts/http-fixture/` | HTTP golden 的固定数据目录（`bot-1` / `thread-1` / 固定 environment id） |
| `workbench/contracts/http-cases.json` | top 50 入口对应的 50 条规范化请求 |
| `workbench/contracts/whitelist.json` | 白名单（空；写入需单独签字） |
| `workbench/scripts/contract-golden.ts` + `workbench/scripts/contracts/` | 记录 / 复核 / 差异命令与三个契约记录器 |
| `workbench/contracts/README.md` | 交付物说明、命令、口径与限制 |

## 验收逐条

| 验收 | 实测 | 证据 |
| --- | --- | --- |
| 158 条 bridge 进 golden | 158/158（`bridge.json` entries = 158；contract paths 去重后 158） | `baseline/bridge.json`、`new/bridge.json`、`coverage.json` |
| top 50 HTTP 入口进 golden | 50/50（`http.json` cases = 50，顺序与 `server/routes/http-contract.json` top50 一致） | `baseline/http.json`、`new/http.json`、`coverage.json` |
| 旧/新输出 byte-diff | 5 个产物在基线 `dbae2e1d` 与分支完全一致 | `byte-diff.json`、`baseline/`、`new/`、`sha256sums.txt` |
| 白名单差异单独签字 | 0 条差异，白名单空数组 | `whitelist.json`、`byte-diff.json` |
| 契约覆盖率 ≥90% | 208/208 = 100% | `coverage.json`、`verify.txt` |
| 命令可复跑 | `verify` 退出码 0；vitest 5/5 通过；仓库守卫与 `ai-docs check` 通过 | `verify.txt`、`tests.txt` |

### byte-diff 摘要

| 文件 | 字节数（旧/新） | SHA-256（旧 = 新） | 结果 |
| --- | ---: | --- | --- |
| `bridge.json` | 60003 / 60003 | `21432ed14798e934edb73c8a4b862bd518d99610817081eb0dfe92bb737da276` | identical |
| `http.json` | 22672 / 22672 | `7f987155059d9a1008f08912ff8b7d5c72e7f9bc265492555a7b787a000a0950` | identical |
| `wire.json` | 9509 / 9509 | `a87c67415a73a4ab7b3f0b41aa45cd11c89d71f86eac274ca3bd02502ad6a9d6` | identical |
| `http-contract.json` | 179027 / 179027 | `3fca649b1cf56c6fb8c8adc36cda4b55b847e9e7da5d0db3fc85ac65163f3b6b` | identical |
| `wire-contract.json` | 22582 / 22582 | `7a07bb6b25aab006e8e96dfb3b89ba05ebdeeb0d618c8680bb5de75ddd8f6fe5` | identical |

## 复跑命令

在 `workbench/` 下：

```sh
# 1) 复核已入库 golden / 快照 / 覆盖率（真实启动一次隔离服务器）
node --experimental-strip-types scripts/contract-golden.ts verify

# 2) 从当前树重新记录
node --experimental-strip-types scripts/contract-golden.ts record --out contracts/golden

# 3) 旧/新逐字节差异（脚本用本分支的，--root 指向干净的 dbae2e1d checkout）
node --experimental-strip-types scripts/contract-golden.ts record \
  --root /path/to/main-dbae2e1d/workbench \
  --out /tmp/baseline-178
node --experimental-strip-types scripts/contract-golden.ts diff \
  --old /tmp/baseline-178 --new contracts/golden

# 4) 契约测试
pnpm exec vitest run scripts/contract-golden.test.ts
node --test electron/preload-contract.node-test.mjs
```

说明：第 3 步的基线 recording 用分支的 `scripts/contract-golden.ts` 与 `contracts/http-fixture/` 驱动干净
`dbae2e1d` checkout；基线工作树中没有本票新增的脚本。复跑记录需要对应 lockfile 的 `node_modules`。

## 口径与限制（未验项如实列出）

- **bridge golden 是 preload 行为特征**：在 Node 里用假 Electron `ipcRenderer`/`contextBridge`/`webUtils` 加载
  真实 `electron/preload.cjs`，覆盖 158 条契约路径的参数转发、返回值/拒绝文案、监听器注册/解绑与事件转发；
  不覆盖 Electron 主进程各 IPC handler 的内部实现。`platform` 归一为 `<platform>`，argv 固定为
  `--omb-app-version=0.1.196 --omb-company-desktop=1`。
- **HTTP 入口清单**：`routeTable` 是真实 boot 后读到的 461 行 `ROUTES`（449 个 entry + 12 个 legacy handler）；
  462 条 `endpoints` 由 entry 行按 method 展开。12 个 legacy handler 行只记录名称与源码哈希，没有展开成
  method+path 条目。
- **top 50 排名口径**：需求未给出流量口径；本票取 `src/` 非测试文件中 `api(...)` 静态调用点，按 method+path
  去重后匹配 462 条可枚举入口，调用点降序、path/method 升序取前 50。不是线上真实流量排名；未匹配到可枚举
  entry 的客户端调用（含 legacy handler 路由，如 `/api/themes/:p`）未进入这 50 条排名。
- **HTTP golden 请求**：每个入口一条固定规范化请求；写操作多为最小 `{}` body，因此记录的是对应校验/404/成功
  现有行为，不代表全部输入分支。响应体按 `contracts/README.md` 所列规则归一化临时数据目录、pid、端口、ISO
  时间、平台名与 local-computer 的 commands 对象；其余字节原样比较。
- **旧/新 diff 平台**：本机为 macOS arm64；CI Linux/Windows 上的 golden replay 由 PR CI 结果补充验证。若其他平台
  仍有未归一化的平台差异，replay 会直接报出差异文件而不是静默通过。
- **HTTP fixture** 使用固定数据目录；所有请求在隔离临时目录里串行执行，不接触本机 Workbench 数据，也不调用
  外部网络服务（引擎 PATH 被 `verificationServerEnvironment` 封闭为仅 node）。
