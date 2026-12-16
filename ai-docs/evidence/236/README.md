# #236 H8 本地 runtime helper 最小成品 + clean-mac 打包冒烟

- 日期：2026-12-16（Asia/Shanghai）
- 基线：`main@a1e222c`（H6 已合并；H4/H3/H5/H6 均在基线内）
- 分支：`ticket/236-h8-local-runtime-helper`（只开 PR，**未合并、未改 main、未改 H7 分支/工作树、未对外发布**）
- 代码 commit：`a479263e6ed707d8889c6da3562e99f56e60e69e`（主体实现 `1514bd7` + CI source-guard/e2e 回归修复 `6b6eb5a`、`ee58adb`、`4e64a7b`、`67c9ceb`、`a479263`；clean-mac 重跑与压缩包构建在 `4e64a7b` 上，后续 `67c9ceb` 仅加 `windowsHide: true`（macOS no-op）+ bot-box 测试白名单，`a479263` 仅改 helper 测试路径断言与 HTTP 契约 golden JSON，均不改变 macOS 运行行为；证据随本目录后续 commit）
- 构建环境：macOS 27.2.1（26B131）arm64、Node v24.22.3、pnpm 12.26.0、electron-builder 26.15.3
- clean-mac 环境：Lume VM `botmac`（macOS 27.2.1 26B131、Apple M6 Virtual、arm64、4 vCPU / 12 GB），**无 uv、系统 Python 3.9.6 无 `hindsight_api`、无 `~/.workbench` / `~/.workbench/hindsight`**；预装 DeepSeek Harness `/usr/local/bin/dsh` 0.3.0-rc.2 并复用本机已登录 `.dsh` 凭据（模拟已登录用户；未装 uv/Python/Hindsight）
- 无头验收：不打开可见桌面/GUI，不操作桌面。通过 Electron 自带 Node 运行打包后的 `Workbench.app/Contents/Resources/server/index.js`（`ELECTRON_RUN_AS_NODE=1`，`OMB_RESOURCES_PATH/OMB_STATIC_DIR/OMB_SKILLS_DIR` 指向 app 内资源），所有操作经本地 HTTP API/CLI/脚本完成。

## 0. 结论

- **可装、可起、可监督、可停的最小成品已打通**：clean-mac VM 上打包后的 app 首次启动自动拉起独立 `Resources/hindsight-helper`（uv 0.13.15 + standalone Python 3.12.16 + `hindsight-api`/`hindsight-embed` **1.3.2** + pg0 0.18.1 嵌入式 PostgreSQL 18.7 + 本地 `BAAI/bge-small-en-v1.5` / `hindsight-ai/hs-rerank-1` 模型），落到 `~/.workbench/hindsight/`，仅监听 `127.0.0.1` + 随机 bearer token；真实 DeepSeek dsh 聊天链路完成记忆写入/召回/改口/遗忘/About me 全链路，**72/72 clean-mac 断言 PASS**（[raw/clean-mac/clean-mac-tests.json](raw/clean-mac/clean-mac-tests.json)、[raw/clean-mac/run.log](raw/clean-mac/run.log)）。
- **降级与生命周期**：helper 被 `SIGKILL` 后聊天照常、记忆工具明确报 `Hindsight memory is unavailable: fetch failed`，约 8.9s 自动重启恢复；API 停止/启动实测；网关关闭（`OMB_HINDSIGHT_GATEWAY_OFF=1` 故障注入）时聊天照常、依赖 LLM 的 `memory_remember` 明确报 HTTP 500；导出/恢复/删除/升级回退/卸载闭环可复现。
- **真实未闭合项（见 §6）**：**签名/公证外部阻塞**（本机仅有 Apple Development 证书，无 Developer ID Application/notary 凭据；本地产物 `CSC_IDENTITY_AUTO_DISCOVERY=false`，`codesign -dv` 为 ad-hoc/linker-signed，不是可分发签名包）；监督是 Workbench server 进程内父子进程监督而非独立 LaunchAgent plist；macOS arm64 之外的架构/Windows 未做；远端模式 UI/配置未在 clean VM 连真实远端 Hindsight 实测；OS 级断网未直接切换（用网关关闭 + 离线模型/本地存储在 VM 中验证）；升级回退用 manifest helperVersion `1.0.0 ↔ 1.0.1` 验证数据兼容，未跨 Hindsight 二进制大版本迁移；UI 以打包 UI bundle 包含 onboarding 组件 + 服务端 API 验证，无 GUI 点击/截图（遵循无头约束）。
- **净代码账（见 §5）**：`git diff --numstat a1e222c..a479263` 生产 +2539 / -867（净 +1672），测试 +95 / -1（净 +94），合计 +2634 / -868（净 +1766）。其中 `server/routes/http-contract.json` 因新增 7 条路由并重排 order/source hash 为 +950/-866；H8 是纯新增 helper 工具链 + UI/打包接线，没有旧代码可删；**不满足「不得只增不减」的字面净删要求**，如实记录阶段缺口与理由，未擅删无关旧码（是否需另立删减票由天一/顾问裁定）。

## 1. 实现内容

- **Helper bundle**（`workbench/scripts/prepare-hindsight.mjs`、`workbench/scripts/after-pack.mjs`、`workbench/electron-builder.yml`）
  - 独立组件放 `mac.extraResources` → `Resources/hindsight-helper`（**不塞 app.asar**，app.asar 仅 17MB）。
  - 锁定 `uv 0.13.15`、standalone Python 3.12.16、`hindsight-api==1.3.2`、`hindsight-embed==1.3.2`、`pg0-embedded 0.18.1`、两个本地模型（`BAAI/bge-small-en-v1.5`、`hindsight-ai/hs-rerank-1`，共享 HF blob 目录一起打包并保持相对符号链接）。
  - 移除本地 embedding/rerank + OpenAI 兼容网关链路不用的 `claude_agent_sdk` / `mlx*` 包（约 600MB，已实测启动/召回正常）。
  - `after-pack.mjs` 在签名前校验 helper 目录真实存在、manifest `schemaVersion=1/hindsightVersion=1.3.2`、Python/pg0/uv 可执行、模型 snapshot 可解析（防打包漏模型）。
- **Workbench 集成**（`workbench/server/hindsight/helper.ts`、`workbench/server/index.ts`、`workbench/server/config.ts`、`workbench/server/routes/memory-helper.ts`）
  - 启动/监督：Workbench server 启动时先绑定 loopback 鉴权代理（随机端口 + 随机 bearer token，token 幂等持久化），后台再拉起 LLM gateway（复用 `server/hindsight/llm-gateway.ts`、`resolveGatewayUpstream`）→ `pg0 start --name workbench ... -c listen_addresses=127.0.0.1`（显式 PostgreSQL URL，绕开 H4 记录的 pg0 自动状态探测问题；PG0_PASSWORD 经环境传递不进命令行）→ 打包 Python 跑 Hindsight → 轮询 `/health` 就绪；首次启动把 bundle 模型缓存 stage 到 `~/.workbench/hindsight/models`。
  - 健康/停止/重启/恢复：15s 健康探针记录延迟；子进程异常退出后按 500ms 起退避自动重启（窗口内最多 5 次，达到上限转 error 并记 `lastError`）；`SIGTERM/SIGINT` 优雅退出时停 helper + pg；下一次启动清理上次记录的 stale Hindsight pid 并停旧 pg。
  - 数据目录：`~/.workbench/hindsight/`（`home/.pg0/...` PostgreSQL 数据、`models/`、`logs/helper.log`、`exports/`、`helper.json` 版本状态）。
  - 安全边界：Hindsight 只绑 `127.0.0.1`；对外只暴露 loopback 鉴权代理，要求 `Authorization: Bearer <随机 token>`（无/错 token 401）；helper 未就绪时代理直接断连，复用 H6 现有降级路径让记忆工具明确报不可用；LLM gateway token/DeepSeek grant 只存在进程内存与子进程 env，不写 Hindsight 配置/日志；日志统一脱敏 + 去 ANSI 控制序列。
  - 配置：`config.json → memory.hindsight` 只存 `{ mode, baseUrl, token }`（mode 可为 `local|remote|off`，默认 local；env `OMB_HINDSIGHT_URL/OMB_HINDSIGHT_TOKEN` 覆盖为外部端点）；不存 LLM key。
  - 回退：`HINDSIGHT_API_BIN` + `HINDSIGHT_HF_HOME` 明确走 H4 验证过的本机 venv/uvx dev 路径；`OMB_HINDSIGHT_HELPER_DISABLE=1` 可关闭本地发现；`mode=off/remote` 停用本地 helper。
  - 诊断/导出/删除路由：`GET /api/memory/helper`（状态/健康/延迟/日志路径/隐私说明，不含 token）、`/logs`、`POST /start|stop|restart|export|reset`（reset 必须 `{confirm:true}`）。
- **Onboarding/设置 UI**（`workbench/src/components/MemoryHelperSettings.tsx`、`workbench/src/components/settings/pages/DataPages.tsx`）
  - 设置 → 数据 → **Memory runtime**：状态/版本/API ready/健康延迟/启动耗时/重启/崩溃/lastError、Start/Restart/Stop、日志 tail、导出数据路径/字节、二次确认删除、隐私说明；折叠的 **Advanced: memory service** 允许选 local/remote/off 并填远端 Base URL/Bearer token（保存后提示重启生效）。
- **打包脚本**（`workbench/package.json`）：`build:hindsight`，接入 `package:mac` / `package:mac:dir`。

## 2. 验收矩阵（命令 + commit + 原始输出 + 真实/模拟）

clean-mac 实测与压缩包构建代码 commit 为 `4e64a7ba2afcc3ab3d7a7bbce4483b557de44816`（行为同最终 head `a479263`；差异仅 macOS no-op 的 `windowsHide`、测试白名单/断言与 HTTP 契约 golden JSON）；运行命令为在 clean VM 上执行 `node run-clean-mac.mjs ~/h8-test/out`（脚本见本目录 [run-clean-mac.mjs](run-clean-mac.mjs)）。原始输出：[raw/clean-mac/clean-mac-tests.json](raw/clean-mac/clean-mac-tests.json)（**72/72 PASS**）、[raw/clean-mac/clean-mac-summary.json](raw/clean-mac/clean-mac-summary.json)、[raw/clean-mac/clean-mac-turns.json](raw/clean-mac/clean-mac-turns.json)、[raw/clean-mac/server.log](raw/clean-mac/server.log)、[raw/clean-mac/helper-log-sanitized.txt](raw/clean-mac/helper-log-sanitized.txt)、[raw/clean-mac/loopback-listeners.txt](raw/clean-mac/loopback-listeners.txt)、[raw/clean-mac/run.log](raw/clean-mac/run.log)。

| 验收项 | 断言/读数（全部在 clean-mac 脚本内） | 真实/模拟 | 原始输出 | 结果 |
|---|---|---|---|---|
| 全新机器前置 + 打包形态 | 无 uv、系统 Python 无 hindsight_api、无 `~/.workbench`；helper manifest 1.3.2/1.0.0；helper 在 Resources 非 asar；app 为 arm64 Mach-O | **真实** clean VM | clean-mac-tests.json `clean_*` / `helper_*` / `app_arm64_binary`；[raw/packaging-measurements.txt](raw/packaging-measurements.txt) | PASS |
| 首次启动自动起 helper + 健康 + 版本 | `/api/health` 200；helper `ready/apiReady/gatewayReady`；`/version` 回读 `api_version=1.3.2`；`~/.workbench/hindsight` 数据文件存在 | **真实**（打包 app + 真实 Hindsight 1.3.2 + 真实 pg0 + 本地模型 + 真实 DeepSeek） | summary `timings`、`environment`；[raw/clean-mac/server.log](raw/clean-mac/server.log) | PASS |
| 仅 127.0.0.1 + 随机 bearer token | lsof 中 server/proxy/hindsight/postgres 全部 `127.0.0.1:*`（无 `[::1]`/`0.0.0.0`）；无 token→401、错 token→401、配置 token→200 `healthy` | **真实** | [raw/clean-mac/loopback-listeners.txt](raw/clean-mac/loopback-listeners.txt)（6 条监听全是 127.0.0.1） | PASS |
| config 只存 baseUrl+token(+mode) / 无泄漏 | `config.json.memory.hindsight` keys 仅 `['baseUrl','mode','token']`；`helper.json` 无 token/secret；扫描 helper 日志/状态/导出归档/服务器日志/响应 0 命中；Hindsight 无 LLM key 配置 | **真实** + 静态扫描 | clean-mac-tests.json `config_only_*` / `no_token_leak_*` / `export_has_no_token_leak` | PASS |
| Onboarding/诊断/隐私/导出删除路由 | `/api/memory/helper` 状态/隐私、`/logs` 非空、`/` UI 200、打包 UI bundle 含 `Local memory runtime`；reset 无 `confirm`→400，有 `confirm:true`→删除并重启 | **真实**（API/打包资源；无 GUI 点击） | clean-mac-tests.json `ui_*` / `diagnostics_*` / `reset_*` | PASS |
| 建 bot → 聊天 → 记忆全链路 | 真实 DeepSeek dsh 回复 OK；`memory_remember` 写入乌龙茶偏好→Hindsight user-owner 可召回→`memory_recall` 答乌龙茶；改口记红茶→`memory_recall` 答红茶不再喜欢乌龙茶；`memory_forget` 乌龙茶→之后回答只称红茶；PATCH `profile.aboutMe`→Hindsight user-owner 有 About me 且聊天复述阿澈/晚上不看工作消息（全部内容带「合成测试 #236」） | **真实**（真实打包 server + 真实 dsh/DeepSeek + 真实 Hindsight + 本地 embedding/rerank；非 mock） | [raw/clean-mac/clean-mac-turns.json](raw/clean-mac/clean-mac-turns.json)（16 轮）、server.log `[memory]` 日志 | PASS |
| helper 崩溃：聊天不崩、工具明确不可用、自动重启 | `SIGKILL` Hindsight pid 后聊天 774ms 回 OK；下一轮工具回 `Error: Hindsight memory is unavailable: fetch failed`；约 8.9s 后 `restartCount=1/crashCount=1` ready；之后召回红茶正常 | **真实**（真实 kill；故障注入为终止进程，真实） | turns 第 9–11 轮、summary `timings.helperCrashRecoveryMs` | PASS |
| 手动停止/启动 | POST stop 2.1s → `stopped/apiReady=false`；聊天照常；`memory_recall` 回 `Hindsight memory is unavailable: fetch failed`；POST start 7.7s → ready；`/health` 200 | **真实** | turns 第 12–13 轮、summary `timings.helperStopMs/helperStartFromStoppedMs` | PASS |
| 代理/网关挂掉（故障注入） | 重启 server 带 `OMB_HINDSIGHT_GATEWAY_OFF=1`：helper ready 但 `gatewayReady=false` + gatewayError；聊天回 OK；`memory_remember` 报 `HTTP 500 ... Fact extraction failed`；去掉 flag 重启恢复 gatewayReady=true | **模拟故障注入**（真实 server/helper 进程，禁用本机 LLM gateway；未做 OS 级断网） | turns 第 14–15 轮、server.log | PASS |
| 导出/备份恢复/删除 | POST export 9.3s → tar.gz 8,842,434B（sha256 `86d27b68…` 见 summary），含 helper.json + pg 数据，排除可重建模型/pg0/日志；停 server→移走数据→解包恢复→重启后 user-owner 仍召回阿澈 About me；reset 重启后旧记忆 404 清空 | **真实** | summary `export`；clean-mac-tests.json `export_*` / `backup_restore_*` / `reset_*` | PASS |
| 升级/回退最小闭环 | 写青柠茶事实→停 server→改 manifest helperVersion 1.0.1→启动检测 `1.0.0 -> 1.0.1` 且数据保留（召回 200）；恢复 1.0.0→检测 `1.0.1 -> 1.0.0` 数据仍保留 | **部分模拟**（真实 bundle/数据；版本升回退用 manifest helperVersion 变更模拟组件版本，Hindsight 仍 1.3.2） | summary `timings`；clean-mac-tests.json `upgrade_*` / `rollback_*` | PASS（边界见 §6） |
| 卸载 | SIGTERM 停 server 0.77s；`ps` 无 Workbench/helper/pg0/postgres 残留；lsof 无残留监听；删除 app 后数据保留在 `~/.workbench/hindsight`，再删除数据成功 | **真实** | clean-mac-tests.json `uninstall_*` | PASS |
| dev 本机 venv 回退 | `HINDSIGHT_API_BIN` + `HINDSIGHT_HF_HOME`（H4 venv）启动 helper（kind=dev），401/健康 200/version 1.3.2，停止 444ms | **真实** H4 venv | `node --experimental-strip-types ai-docs/evidence/236/run-dev-fallback.mts ...`；[raw/dev-fallback.json](raw/dev-fallback.json)、[raw/dev-fallback.txt](raw/dev-fallback.txt) | PASS |
| 单测/回归 | `vitest run server/hindsight server/memory scripts/after-pack.test.mjs` 16 files / 86 tests 全过 | 真实测试运行（helper 单测用临时 fixture/假 bundle 文件；H4/H6 原 llm-gateway/memory 测试含原 mock transport 用例） | [raw/unit-tests.txt](raw/unit-tests.txt) | PASS |
| 静态检查 | `tsc -b`、`tsc -p tsconfig.server.json --noEmit`、`oxlint --deny-warnings` 9 文件、`check-layer-imports`、`i18n:check`、全部 CI source guards（29 files / 107 tests）、`ai-docs check`（10 checks 0 failing） | 静态 | [raw/typecheck-build.txt](raw/typecheck-build.txt)、[raw/typecheck-server.txt](raw/typecheck-server.txt)、[raw/lint.txt](raw/lint.txt)、[raw/source-guards.txt](raw/source-guards.txt)、[raw/i18n-check.txt](raw/i18n-check.txt)、[raw/ai-docs-check.txt](raw/ai-docs-check.txt) | PASS |

## 3. 读数

### 3.1 时延（clean-mac VM 最终运行实测，[raw/clean-mac/clean-mac-summary.json](raw/clean-mac/clean-mac-summary.json)）

| 项 | 实测 |
|---|---:|
| 打包 server 启动 → `/api/health` 200 | 738 ms |
| helper 启动 → ready（`status.startupMs`） | 11,272 ms |
| 启动 → helper ready（含 stage 模型/代理准备） | 11,818 ms |
| 健康探针延迟 `lastHealthLatencyMs` | 14 ms |
| 健康聊轮（真实 DeepSeek dsh「只回复 OK」） | 1,549 ms |
| 记忆召回轮（`memory_recall` 答乌龙茶） | 1,802 ms |
| 改口轮（`memory_recall` 答红茶） | 2,066 ms |
| 遗忘轮（`memory_forget`） | 1,796 ms |
| helper 崩溃期间聊天首轮 | 774 ms |
| helper 崩溃 → 自动重启 ready | 8,896 ms |
| API 手动 stop | 2,104 ms |
| API 手动 start（stopped → ready） | 7,675 ms |
| 导出备份（停 helper+tar+重启） | 9,345 ms（归档 8,842,434 B） |
| reset 删除数据并重启 | 9,613 ms |
| 卸载停 server | 771 ms |

说明：VM 为 4 vCPU/12GB 虚拟化环境，时延受虚拟化与真实 DeepSeek 网络波动影响；首次启动含 bundle 模型 stage（APFS clone 实测量级 <0.1s，见 helper 日志；Hindsight 初始化加载本地模型/pg0 约 11s）。H4 记录的 sandbox `/bin/ps` 导致 pg0 自动探测误判在此 clean VM 上未依赖：helper 始终显式 `pg0 start` + 显式 PostgreSQL URL，未验证 pg0 自动探测在非 sandbox 下是否已恢复。

### 3.2 安装包体积（[raw/packaging-measurements.txt](raw/packaging-measurements.txt)）

| 项 | 实测 | 预算 | 判定 |
|---|---:|---|---|
| 压缩包 DMG（arm64） | 1,111,732,925 B（1.04 GiB / 1.11 GB） | 2–3 GB 级 | **低于预算下限**（未超上限）；原因：移除未使用的 `claude_agent_sdk`/`mlx*` ~600MB，其余 Hindsight 1.3.2 全量依赖 + 两个模型均在包内 |
| 压缩包 ZIP（arm64） | 1,143,288,021 B（1.07 GiB / 1.14 GB） | 2–3 GB 级 | 同上 |
| 安装后 app（stat 字节 / `du`） | 2,936,233,984 B（2.74 GiB）；`du -sk` 3,042,520 KB | 3–4.5 GB | 字节略低于 3GB 下限、磁盘占用 3.04 GB 在预算内；原因同上，无缺模型/缺引擎裁切 |
| 其中 `hindsight-helper` | 2,115,907,584 B（1.97 GiB） | — | 独立在 `Contents/Resources/hindsight-helper` |
| 其中 `app.asar` | 17 MB | 不塞 helper 进 asar | 满足 |
| 模型缓存（bundle 内） | 379 MB（2 个模型，含共享 HF blobs） | — | — |
| app 签名状态 | `codesign -dv`：`Signature=adhoc`、`TeamIdentifier=not set`、`flags=0x20002(adhoc,linker-signed)`；helper 的 pg0/Python 为 ad-hoc linker-signed | 独立签名组件 | **未满足，外部阻塞见 §6**；仅本机 `Apple Development` 身份，无 Developer ID Application/notary 凭据（[raw/codesign-identities.txt](raw/codesign-identities.txt)） |

### 3.3 费用

- 本地 embedding/rerank、本地 PostgreSQL、模型推理与存储：**$0 外部 API 费用**（运行期 `HF_HUB_OFFLINE=1`/`TRANSFORMERS_OFFLINE=1` 使用打包模型）。
- LLM：Hindsight 的 retain/extract/consolidation 经本机 loopback gateway 走用户自己的 DeepSeek 账号（`deepseek-flash`），不经过 plan-s 运营服务；未做美元计价（仓库无价格表；DeepSeek 用量记在用户账户）。保留的 helper 日志（reset 后的最终段）中 gateway `POST /v1/chat/completions` 200 共 8 次（例如 1517ms/884ms/823ms 等）；全流程 16 个 dsh 聊天轮次额外使用用户 DeepSeek 账号。**这是一份真实调用计数/延迟读数，不是 mock 估算。**

### 3.4 安全/隐私/loopback

- [raw/clean-mac/loopback-listeners.txt](raw/clean-mac/loopback-listeners.txt)：最终运行所有监听 `127.0.0.1:*`（server 8799、webhook 8800、helper 代理、pg0 PG、Hindsight Python），无 `::1`/`0.0.0.0`。
- 代理无/错 bearer → 401，正确 token → 200 healthy（clean-mac checks `proxy_*`）。
- `config.json.memory.hindsight` 仅 `baseUrl+token+mode`；helper 日志/helper.json/导出归档/服务器日志/状态响应扫描 token/DeepSeek grant 均 0 命中（`no_token_leak_*`、`helper_json_has_no_secrets`、`export_has_no_token_leak`）。
- 隐私说明：设置→数据→Memory runtime 显示本地存储位置、仅通过用户配置模型经 loopback gateway 调用、导出/删除语义（`data-helper-privacy`）。

## 4. 真实 vs 模拟/部分

- **真实**：clean-mac VM（无 uv/Hindsight 数据）；打包 app 的 `Resources/server/index.js`（headless Electron Node）；打包 `hindsight-helper`（pg0 0.18.1/PG 18.7/pgvector、Python 3.12.16、hindsight-api/embed 1.3.2、uv 0.13.15、本地 bge-small-en-v1.5 + hs-rerank-1）；真实 DeepSeek dsh 聊天与 Hindsight retain/recall/consolidation；真实进程 `SIGKILL`/stop/start/export/restore/reset/uninstall；真实 `/api/memory/helper` 与设置 UI bundle 检查。
- **模拟/故障注入（明确标注）**：
  - 网关/代理挂掉用 `OMB_HINDSIGHT_GATEWAY_OFF=1` 在真实打包进程里禁用本机 LLM gateway（未真正断网/未单独杀掉进程内 gateway；OS 级断网未切换以免切断 SSH/NAT）。
  - 升级/回退用真实 bundle + 真实数据但仅修改 manifest `helperVersion`（1.0.0→1.0.1→1.0.0），Hindsight 仍为同一 1.3.2；未做跨 Hindsight 版本数据迁移。
  - 测试数据全部为合成文本（带 `合成测试 #236` 标记），无真实用户记忆正文。
  - helper 单测中的 bundle layout / proxy 鉴权用临时目录夹具，不调用模型；其余单测沿用仓库现有测试（llm-gateway.test.ts 的假 upstream 等既有 mock 用例不在本票新增）。
- **未做 GUI 点击/截图**：按本机约束仅命令行/无头；onboarding 组件存在性通过打包 UI bundle 字符串 + 服务端 API 验证，未用可见桌面点击或截图。

## 5. 净代码账

原始：`git diff --numstat a1e222c..a479263 -- workbench/server workbench/scripts workbench/src workbench/package.json workbench/electron-builder.yml`（[raw/net-code-ledger.txt](raw/net-code-ledger.txt)）。

| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（server/routes/helper/scripts/UI/配置/路由契约 golden） | 11 | +2539 | -867 | **+1672** |
| 测试（helper.test.ts + bot-box/env.test.ts 白名单） | 2 | +95 | -1 | **+94** |
| **合计（主链路代码）** | **13** | **+2634** | **-868** | **+1766** |

- 删除仅 3 行：`package.json` 2 行脚本替换 + `server/index.ts` 1 行被集成替换；**没有旧模块/旧测试可删**（H8 是纯新增 helper 工具链 + 监督/UI/打包接线，H3–H6 已删除旧记忆路径；不复活双层逻辑/不双读双写）。
- **阶段缺口**：不满足「不得只增不减」字面要求；未擅删无关旧代码（H4/H6 允许范围内的旧码已删净；helper 为纯新增系统组件）。是否要求另立删减票（例如删减 dev-only 脚本或 UI 旧设置）需要天一/顾问明确范围。
- 证据脚本/README（`ai-docs/evidence/236/`）不计入主链路账。

## 6. 未验项 / 卡点 / 失效条件

1. **签名与公证（外部阻塞）**：只有 `Apple Development: 123803456@qq.com (V6AXGQPJ3X)` 一张开发证书（[raw/codesign-identities.txt](raw/codesign-identities.txt)），没有 Developer ID Application 证书与 notary 凭据；本地产物 unsigned/ad-hoc（`CSC_IDENTITY_AUTO_DISCOVERY=false`），不能作为对外可分发签名包。electron-builder 正常 mac 签名流程会签 `extraResources` 下的嵌套 Mach-O；需 CI/发布环境提供 Developer ID + 公证后重打并重验（本票不伪造）。
2. **LaunchAgent 偏差**：没有安装 launchd plist；由 Workbench server 以父子进程方式监督 helper（启停/健康/崩溃自动重启/优雅退出停止/下次启动清理 stale 进程）。这满足「由 Workbench 监督启停」的最小闭环，但不是 launchd KeepAlive：Workbench 进程被 `SIGKILL` 硬杀时 PostgreSQL/Hindsight 子进程可能短暂残留至下次启动清理；本次只测了 helper 崩溃与正常 SIGTERM 卸载，未测 server `SIGKILL` 残留窗口。
3. **架构/OS 范围**：只构建并验收 macOS arm64；未做 x64 mac、Windows、Linux。`extraResources` 仅 `dist-native/hindsight/darwin-arm64`；x64 mac app 没有 helper（H8 范围外，后续票）。
4. **远端模式**：UI/配置 schema 支持 `mode=remote` + baseUrl/token（高级/团队可填），但 clean-mac 验收只测默认本地；未连真实远端 Hindsight 做 remote 模式端到端（H4/H6 用 `OMB_HINDSIGHT_URL/TOKEN` 外部端点路径已验证）。
5. **断网**：未直接切换 OS 网络；验证了离线模型加载/本地存储 + gateway 关闭下聊天不崩、记忆工具明确错误。整机断网（聊天引擎自身也无法请求 DeepSeek）未作为通过项。
6. **跨版本升级**：升级/回退仅用组件版本号变更验证数据保留与版本检测；未验证跨 Hindsight 1.3.x 大版本数据库迁移/回退（H8 锁定 1.3.2）。
7. **GUI onboarding 点击流**：无可见桌面/GUI，未做真实点击/截图；只验证打包 UI bundle 包含组件、设置页接入、后端 API 与诊断/导出/删除/隐私字段。
8. **clean-mac 中 Chat 引擎前提**：VM 预装 DeepSeek Harness（`/usr/local/bin/dsh` 0.3.0-rc.2）并复制宿主已登录 `.dsh` 凭据（模拟用户已完成引擎登录）；「未装 uv/Python/Hindsight」条件已实测满足。
9. **helper 签名/组件独立性**：helper 在 extraResources 不在 asar，但依赖 app bundle 内 Python/pg0；随 app 卸载删除，数据 `~/.workbench/hindsight` 默认保留（可在设置 Delete data 删除或手动删）。

## 7. 复跑命令

```bash
# 1) 构建锁定的 helper bundle（首次联网下载锁定依赖/模型；可用 HINDSIGHT_HELPER_CACHE/H8_UV_BIN/H8_HF_CACHE 复用缓存）
cd workbench
node scripts/prepare-hindsight.mjs --force

# 2) 打包（arm64 dir；最终 clean-mac 验收使用的产物）
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:mac:dir
# 压缩体积测量：
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dmg zip --arm64 --publish never

# 3) 传输到 clean-mac VM（示例）
tar -C release/mac-arm64 -cf - Workbench.app | ssh lume@192.168.64.2 'mkdir -p ~/Desktop && tar -C ~/Desktop -xf -'
scp ai-docs/evidence/236/run-clean-mac.mjs lume@192.168.64.2:h8-test/
ssh lume@192.168.64.2 'export PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin; cd ~/h8-test && node run-clean-mac.mjs ~/h8-test/out'

# 4) dev 本机 venv 回退（H4 venv）
HINDSIGHT_API_BIN=.../.venv-hindsight/bin/hindsight-api HINDSIGHT_HF_HOME=.../.hf-cache \
  node --experimental-strip-types ai-docs/evidence/236/run-dev-fallback.mts ai-docs/evidence/236/raw/dev-fallback.json

# 5) 静态/单测
cd workbench
./node_modules/.bin/tsc -b && ./node_modules/.bin/tsc -p tsconfig.server.json --noEmit
./node_modules/.bin/oxlint --deny-warnings server/hindsight/helper.ts server/hindsight/helper.test.ts server/routes/memory-helper.ts server/config.ts server/index.ts scripts/prepare-hindsight.mjs scripts/after-pack.mjs src/components/MemoryHelperSettings.tsx src/components/settings/pages/DataPages.tsx
./node_modules/.bin/vitest run server/hindsight server/memory scripts/after-pack.test.mjs --maxWorkers=4
```

## 8. 证据文件清单

- [raw/clean-mac/clean-mac-tests.json](raw/clean-mac/clean-mac-tests.json)：72 条 clean-mac 断言全表与 meta（含 loopback/大小/版本读数）
- [raw/clean-mac/clean-mac-summary.json](raw/clean-mac/clean-mac-summary.json)：环境、timings、turns、export sha256/bytes、checks/meta
- [raw/clean-mac/clean-mac-turns.json](raw/clean-mac/clean-mac-turns.json)：16 轮真实聊天提示/回复/耗时/相关 `[memory]` 日志（合成文本）
- [raw/clean-mac/server.log](raw/clean-mac/server.log)、[raw/clean-mac/helper-log-sanitized.txt](raw/clean-mac/helper-log-sanitized.txt)、[raw/clean-mac/loopback-listeners.txt](raw/clean-mac/loopback-listeners.txt)、[raw/clean-mac/run.log](raw/clean-mac/run.log)
- [raw/packaging-measurements.txt](raw/packaging-measurements.txt)、[raw/codesign-identities.txt](raw/codesign-identities.txt)、[raw/host-metadata.txt](raw/host-metadata.txt)、[raw/vm-metadata.txt](raw/vm-metadata.txt)
- [raw/build-mac-dir.log](raw/build-mac-dir.log)、[raw/build-dmg-zip.log](raw/build-dmg-zip.log)
- [raw/unit-tests.txt](raw/unit-tests.txt)、[raw/source-guards.txt](raw/source-guards.txt)、[raw/cross-platform-guards.txt](raw/cross-platform-guards.txt)、[raw/typecheck-build.txt](raw/typecheck-build.txt)、[raw/typecheck-server.txt](raw/typecheck-server.txt)、[raw/lint.txt](raw/lint.txt)、[raw/i18n-check.txt](raw/i18n-check.txt)、[raw/ai-docs-check.txt](raw/ai-docs-check.txt)、[raw/ai-docs-check.json](raw/ai-docs-check.json)
- [raw/dev-fallback.txt](raw/dev-fallback.txt)、[raw/dev-fallback.json](raw/dev-fallback.json)、[raw/net-code-ledger.txt](raw/net-code-ledger.txt)
- 脚本：[run-clean-mac.mjs](run-clean-mac.mjs)、[run-dev-fallback.mts](run-dev-fallback.mts)
