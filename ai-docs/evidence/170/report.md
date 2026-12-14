# #170 证据：首屏五态 + 300ms/≤1s 分开实测 + 访问密钥路径

- 基线：`main@dd23b31a`（worktree `../t-170`，分支 `ticket/170-engine-states`）
- 日期：2026-12-14（Asia/Shanghai）
- 环境：本机 macOS、Node 24；每次实测新建空 `OMB_DATA_DIR`，启动前无 `providers/engine-status.json`。

## 1. 后端契约与五态

- `GET /api/instances` 增加顶层 `provisional: boolean`；启动读取未探测到的引擎返回 `snapshot.state: "unknown"`（不 await CLI），`readAtStart` 在后台继续探测，完成时标记 `changed` 并广播刷新。
- `authenticated: false` 只在真实登出/拒绝出现；`museCode` 未安装不再带 `authenticated: false`。缺失 `authenticated` 在前端按「正在确认」呈现，不落到「没登录」。
- 原有 60s `withinDeadline` 保留；单引擎超时仍是显式 `busy: true` 的 unavailable，不会静默挂起。
- 启动路径统一走后台 `readAtStart`（全新 profile 不再在监听前 await 探测）。

### 契约测试（实跑通过）

```bash
cd workbench
npx vitest run server/routes/instances.test.ts server/harness/registry-start-read.test.ts server/drivers/muse-code.test.ts
# 3 files passed, 60 tests passed
```

覆盖：
- 探测被 hold 时 `/api/instances` <300ms 返回 `{ provisional: true, snapshot.state: "unknown" }`，且不带 `authenticated`；探测完成后 `provisional: false`、`state: "available"`，`changed: true`。
- 无 status 文件的冷启动 `describe({ known: true })` 立即返回 `unknown`，不等待 1.5s/60s 探测。
- `museCode` 未安装快照为 `unavailable` 且没有 `authenticated` 字段；只有真实 `authenticated:false` 才输出 false。

## 2. 性能实测（10 次冷启动，分开口径）

原始数据：`measurements-170.json`。每组 10 次，33 个实例 / 29 种驱动，状态文件启动前 10/10 不存在。

### 打包服务端 `node dist-server/index.js`（产品实际启动路径）

| 指标 | p50 | p95 | max |
|---|---:|---:|---:|
| API 首包（服务 ready 后，请求→JSON 解析完） | 52ms | **57ms** | 57ms |
| spawn→服务 ready | 451ms | **461ms** | 461ms |
| spawn→首次列表 | 504ms | **512ms** | 512ms |
| spawn→探测全部完成 | 671ms | 790ms | 790ms |

- 验收：API 首包 p95 **57ms < 300ms**；spawn→首屏/列表 p95 **512ms ≤ 1s**（均通过）。
- 首次响应均为 `provisional: true`，状态分布 `{ available: 1, unavailable: 21, unknown: 11 }`；探测完成后 `provisional: false`、`{ available: 2, unavailable: 31 }`；响应里只有真实登出的 `grokBuild` 带 `authenticated: false`。

### 源码 `node --experimental-strip-types server/dev-server.ts`（开发直跑路径）

| 指标 | p50 | p95 | max |
|---|---:|---:|---:|
| API 首包（服务 ready 后） | 53ms | **59ms** | 59ms |
| spawn→服务 ready | 1063ms | 1352ms | 1352ms |
| spawn→首次列表 | 1113ms | 1405ms | 1405ms |
| spawn→探测全部完成 | 1281ms | 1557ms | 1557ms |

- API 首包 p95 59ms < 300ms（通过）；但源码 strip-types 路径 spawn→列表 **仍 >1s**（启动阶段约 845ms 花在 381 个 TS 模块的 strip-types 装载上，见 20:15 临时插桩：after-imports 845ms / after-botbox 883ms / after-registry-load 945ms / after-enterprise 1027ms）。
- 口径决定（2026-12-14 复核）：产品验收以打包服务端 `dist-server/index.js` 为准——API 首包 p95 57ms（<300ms）、spawn→首次列表 p95 512ms（≤1s）、探测完成 790ms，通过；源码 `dev-server.ts` 1405ms 是开发直跑口径，不作为发布门，不另改启动架构。

## 3. 首屏五态与空态 UI（`scripts/verify-onboarding-ui.ts` 实跑）

```bash
# 以隔离无头 fixture 运行；脚本会输出 PASS 全部段落并写入截图
node --experimental-strip-types scripts/verify-onboarding-ui.ts <ui.json>
```

结果：**全部 PASS**，包括既有首启/设置回放段落，以及新增：
```
PASS first screen five states, the empty state's one line + two paths, and 360px with no overflow
```

截图（同目录）：
- `first-states-usable-confirming-signed-out.png`：能用（Ready）/ 正在确认（Checking…）/ 装了没登录（Sign in required），最多 3 个选项，按状态排序。
- `first-states-usable-confirming-failed.png`：起不来（Can't start）给换一个入口，不显示 Ready/可用。
- `first-empty.png`：一句话「We don't provide models. Use an account you already have.」+ 两个按钮「Install one」「Use an access key」；无三品牌 logo、无 free 文案。
- `first-empty-access-key.png`：点击「Use an access key」进入自带访问密钥面板。
- `first-empty-360.png` / `first-empty-access-key-360.png`：360px 视口实测 `scrollWidth <= 360`，无横向溢出。

DOM 单测补充（`WelcomeFlow.test.ts`、`onboarding.test.ts`、`ConfigureAi.test.ts`、`AccessKeyPanel.test.ts`）覆盖：
- `state:"unknown"`、`busy`、`unverified`、`authenticated:undefined` 均为「正在确认」，不落到「没登录」。
- `firstScreenOptions` 排序 + ≤3 + 同 driverKind 去重；空态仅在所有检查明确 unavailable 时出现。
- 现有 `WelcomeFlow.test.ts` 22 条 + 新增 4 条；总相关测试 68 条通过。
- 修复脚本过时的设置入口（Advanced 模式 / `Replay` 按钮名 / 重载前清 localStorage），属于测试脚本维护，不改产品行为。
- e2e 夹具对齐新契约：`launchVerificationServer`、`launchRestartableServer` 及自定义重启夹具在 `/api/health` 后等待 `/api/instances` 的 `provisional:false` 再断言最终引擎状态/默认模型；`boot-readiness` / `engine-status-reads` 在正常启动点等待稳定，同时保留 held probe 时 health 不等待的验证。产品 `/api/instances` 本身仍立即返回 unknown/provisional。此前因此失败的 e2e 测试已本地复跑通过（control-omb、independent-threads、routine-cron/results/same-conversation、digest-control、custom-acp-models、onboarding-model-default、boot-readiness、engine-status-reads、chatgpt-plan-api、create-bot-model、memory-routes、verification-fixture、browser-live-routes、routine-continuity、tool-results、load-working-folder、temporary-tables、attachments-startup、thread-search-short-terms、antigravity-auth-blip、grok-handoff、proactive-routines、copilot-engine）。

## 4. #169 空态「用访问密钥」处置

采用「改造成明确的自带 key 面板」而不是先隐藏按钮：

- 点击 `用访问密钥` 打开 `AccessKeyPanel`（首屏弹窗 / 配置面板内嵌），DeepSeek 预设直连 `openaiCompat`：
  - 固定 `url=https://api.deepseek.com/v1`，界面统一用「访问密钥」。
  - 提交时先 `POST /api/keys/test`（provider `openaiCompat`, key, url）：
    - 被拒绝（401/403）→ `reason: "rejected"`，面板显示错误，**不创建实例**，不会出现 available 的无效 key。
    - 成功 → 取 `/models` 返回的模型列表，再 `POST /api/instances/openai-compat`，把发现到的模型作为 `models` 保存，默认模型即 `deepseek-flash` 等发现值。
  - 面板完成添加后，`ConfigureAiPanel` 的 `useWelcomeAi` 会用发现模型发一条最小测试消息；测试通过 `onVerified` 关闭/清除配置卡（对应 `ConfigureAi.test.ts` 现有断言）。测试失败保留面板并显示原因，不落回 Llama 示例模型。
- 实机探针（打包服务端 + 本地 OpenAI 兼容 mock，`probe-169-result.json`）：
  - 无效 key `/api/keys/test` → `401 { ok:false, reason:"rejected" }`。
  - 有效 key → `200 { ok:true, models:["deepseek-flash","deepseek-v4-pro"] }`。
  - `POST /api/instances/openai-compat` → `201`，实例 `defaultModel: "deepseek-flash"`，`options: ["deepseek-flash","deepseek-v4-pro"]`，`snapshot: { state:"available", authenticated:true }`。
  - `POST /api/instances/<id>/check` → `200 { ok:true }`；provider 记录唯一聊天请求 `model:"deepseek-flash", stream:false`，`placeholderLlamaUsed:false`。

### 真实 DeepSeek key UI 重测（PR #206 补证，`real-key-206/report.md`）

- 在 #206 分支 `c12daec` 的全新隔离 UI fixture 上用 Vault 中同一真实 DeepSeek key 走 `AccessKeyPanel`，无头 Chrome 真实点击/输入，key 仅经 stdin 注入、不落日志/证据/命令参数。
- 无效 key：4 步、704ms；`/api/keys/test` HTTP 200 `{ ok:false, reason:"rejected", status:401 }`；UI 显示 `That access key was rejected. Check it and try again.`；实例数 28→28、未创建任何实例，配置卡/面板仍在（`real-key-206/invalid.json`、`invalid-result.png`）。
- 有效 key：记录 7 步（4 步面板操作 + 切换 Pepper 模型 + 输入/发送消息）、从第 1 步到回复 2283ms；`/api/keys/test` → `{ ok:true, models:["deepseek-flash","deepseek-v4-pro"] }`；新增实例 HTTP 201，默认 `deepseek-flash`、`options` 两个模型、`snapshot:{state:"available",authenticated:true,billing:"metered"}`；`/check` HTTP 200 `{ok:true}`；配置卡/面板 655ms 清空；发送 `只回复两个字：成功` → 真实回复 **`成功`**（1324ms，`turnSucceeded:true`），回复后仍无配置卡（`real-key-206/valid.json`、`valid-card-cleared.png`、`valid-reply.png`）。
- 清卡时序：配置卡在 `/check` 的真实最小测试消息通过后清空（先于随后的用户聊天消息）；真实聊天回复成功后保持无卡。

## 5. 失效条件 / 未验证

- 若任何代码把列表读取改回 await 未探测引擎，300ms 立即失效；契约测试会失败。
- 口径已定：发布门用打包 `dist-server/index.js`（达标）；源码 `server/dev-server.ts` spawn→列表 p95 1405ms 为开发直跑口径，不作为发布门。
- #169 本轮只提供 DeepSeek 预设的访问密钥路径，其他 provider 未做预设；真实 DeepSeek key 的 AccessKeyPanel 有效/无效两条路径已实跑通过（见 §4「真实 DeepSeek key UI 重测」与 `real-key-206/report.md`）。
- `ConfigureAiPanel` 清卡依赖最小测试消息通过（`useWelcomeAi`）；有效路径实测卡在 `/check` 通过后清空，随后真实聊天回复成功且保持无卡；若要求保留到第一条用户聊天回复后清，需要另行调整。
