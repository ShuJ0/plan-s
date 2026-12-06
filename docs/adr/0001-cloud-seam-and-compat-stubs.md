# ADR-0001 · 云端 seam 与兼容 stub 的去留

- **Status**: Accepted
- **Date**: 2026-12-06
- **Ticket**: #26（承接 #13/#14「删云端实现、留接口」）

## Context

#1 决定把 OpenMausBot 里「云端 / 手机」相关实现整体删掉，#13/#14 把这些模块的引用逐处清理到
`pnpm typecheck` 与 `pnpm test` 全绿。清理过程中留下了一批 **stand-in / 兼容回执**：它们不是完整功能，
但仍有调用者，或仍被保留模块按原形状使用。这些代码没有主，谁也不敢动；同时 #14 顺手删掉的三处测试
留下了覆盖缺口，没人知道那算不算「有意接受」。

本 ADR 逐项给出结论，并把「以后什么条件会让它重新变成活代码」写下来，避免下一个人重新推理一遍。

一个贯穿全文的事实：本 fork 的 `server/index.ts` 里 `cloudHomeConfiguration()` 恒返回 `null`
（`CLOUD_SECRETS` 为空对象），所以 `CLOUD_HOME` **在任何构建里都是 null**。凡是「`CLOUD_HOME` 非空才走」的
云端分支，在本仓库都是不可达的；stand-in 是唯一会执行的实现。

| # | 项 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | `createCloudLendingTurns` 惰性实现 | **保留**（fail-open seam），提取并补测 | `server/host/cloud-lending-turns.ts` · 4 tests |
| 2 | `TeamSetupRequestService` 空壳 | **保留**（fail-closed 空壳），提取并补测 | `server/host/team-setup-requests.ts` · 3 tests |
| 3 | `secret-cards` 的 `/provide` 503 兼容回执 | **保留**，补测 | `server/routes/secret-cards.test.ts` · 3 tests |
| 4 | `src/lib/places-together.ts` 类型化禁用态 shim | **保留**，补测 | `src/lib/places-together.test.ts` · 4 tests |
| 5 | `src/lib/place-chat.ts` 类型化禁用态 shim | **保留**，补测 | `src/lib/place-chat.test.ts` · 4 tests |
| 6 | `electron/computer-sharing.mjs` 的 Cloud 半边 | **保留**（seam 留、生产不可达），补接线测试 | `electron/computer-sharing-cloud-wiring.node-test.mjs` · 3 tests |
| 7 | 覆盖缺口 `Sidebar.one-list.dom.test.ts` | **补测**（瘦身版） | `src/components/Sidebar.one-list.dom.test.ts` · 3 tests |
| 8 | 覆盖缺口 `MemberApps.dom.test.ts` | **补测**（恢复） | `src/components/MemberApps.dom.test.ts` · 4 tests |
| 9 | 覆盖缺口 `src/lib/e2e/*` | **接受并记录**（不补测） | 见下文「风险与触发条件」 |

## Decision

### 1. `createCloudLendingTurns` — 保留，fail-open

**它怎么 fail-open**：这是「本机没有 Cloud home，因此没有任何 Cloud 出借电脑」这一事实的纯函数表达。
每一道闸门都开：`cloudLendingRefusal*()` 三个都返回 `null`（不拒绝任何 turn）、`handsOnLending()` 与
`cloudBotOpened()`/`cloudLendingView()`/`cloudReportFromOthers()` 都返回 `false`（本轮没有 Cloud 的权威）、
`cloudThreadStarters()` 返回 `[]`、`cloudLendingTurn()` 返回 `{}`、`roomRun()`/`checkBackOwnerLine()` 返回
`undefined`、`handedInUnproven()`/`roomTurnStarted()`/`roomTurnEnded()` 是空操作。也就是说：一个 turn 既不会
因为没有 Cloud 被拦下、被降级、被挂起，也不会被记到某个 Cloud 名下。`deps` 被接收但不读取——测试用 spy 断言
它一次都没问过 store / routine / lending memory，这正是「stub 而不是半个实现」的可验证形式。

**什么条件下被真实实现顶替**：`CLOUD_HOME`（`server/index.ts` 用 `cloudHomeConfiguration(CLOUD_ENV)` 从
launcher 管道读出的 Cloud home 配置）非空时，同一个解构位置应改由云端自己的工厂提供。真正「跑在哪个机器上」
由另一个 seam 决定：`server/cloud-computer-provider.ts` 的 `CloudComputerProvider`
（`getCloudComputerProvider()` / `configureCloudComputerProvider()` / `registerCloudComputerProviderFactory()`），
默认实现 `localCloudComputerProvider` 不跑远端机器。本仓库要重新有 Cloud，需要先恢复 #1 删掉的
`server/cloud-home.ts` 一类模块并让它提供非 null 的配置。

**为什么不删**：删掉它意味着 `server/index.ts` 里 14 个调用点（`cloudLendingRefusalForBot`、`cloudThreadStarters`、
`handsOnLending`…）全部要改成分支判断或内联常量，是把「一个明确的云端边界」摊平成「几十处 if」。保留一个
纯函数 seam 更便宜，也更诚实地说明这里本来有云端。

### 2. `TeamSetupRequestService` — 保留，fail-closed

**它怎么 fail-closed**：`submit()` / `submitDeletion()` 一律返回
`{ state: "blocked", detail: "Team setup is not available on this server." }`；`undo()` 返回
`{ claimed: false, state: "invalid", error: <同一句话>, status: 409 }`（没有卡可认领，不假装撤销）；
`resolve()` 返回 `null`（没有卡可发）。`constructor` 接收 deps 但不用。

**为什么保留而不是删**：内部工具 `POST /api/internal/team-setup-requests` 与 `.../bot-deletion-requests`
仍然存在（`server/drivers/agents-call.ts` 会调），路由拿到 blocked 后按 201 把原话交给调用方。
这是「Chief 让 bot 建 bot」在本构建里唯一正确的答案：**明确告知不可用**，而不是 500、也不是静默成功。
副作用要写清楚：`create_bot` / `set_up_team` 工具在本构建里永远不会成功。

**遗留**：工具目录里仍向模型广告 `create_bot` / `set_up_team`，模型每次都只能撞到 blocked。见「后续票据」。

### 3. `secret-cards` 的 `/provide` 503 — 保留，补测

**行为**：`POST /api/bots/<bot>/secret-cards/<card>/provide` 不来自配对手机
（缺 `x-openmausbot-companion: 1`）→ `403 { error: "Secure phone entry must come from a paired phone" }`，
且不读卡；来自配对手机但卡/对话不存在 → 与其它 secret 路由一致的 `404`（`errorKey: serverError.secret.missing`）；
存在 → `503 { error: "Secure phone entry is unavailable in this build." }`。密封信封从不回显、不落日志。

**为什么保留**：手机配对已删（#1），但**已经配对过的旧手机**仍会调这个路由。直接 404 会被读成 bug，
503 + 一句话是准确的「功能不在这个构建里」。成本 3 行，且现在有测试钉住「永远不接收」。

### 4. `src/lib/places-together.ts` — 保留（类型化禁用态）

**行为**：`usePlacesTogether()` 恒 `null`、`usePlacesTogetherPart(select)` 恒 `select(null)`、
`useTogetherNoticeDue()` 恒 `false`、`setPlacesTogether(true)` / `setTogetherCommands(true)` /
`togetherNoticeShown()` / `togetherSlideShown()` / `togetherNoticeDone()` 全是空操作且不发请求、
`newBotDifference()` 与 `readNewBotChoice()` 恒「没有另一个地方」。
纯的部分照旧可用：`placedKey`、`matchingRows`、`arrangeOneList`、`aiLabel`。

**为什么保留**：`Sidebar.tsx`、`one-list-sidebar.ts`、`place-rows.ts`、`OtherPlaceBots`、`BotPlaceMark`
仍按这些类型与导出编写。删掉它等于把「一个地方的 UI 形状」从这些保留组件里连根拔掉——那是重写，不是收口。
保留 + 测试的含义是：**行为被钉住**——它现在不可能被打开，每一处读都返回「没有另一个地方」；接线本身由
review 与源码 guard 把关，改回 bridge 前应先改这份 ADR。

### 5. `src/lib/place-chat.ts` — 保留（类型化禁用态）

**行为**：`bridge()` 恒 `undefined`（`electron/places-together.mjs` 已随 #1 删除），于是
`openPlaceBot()` 一律走兜底：`openOtherPlaceBot()` 后返回 `"there"`——即「在 My Cloud 自己的页面打开」，
**不写本页 store、不请求本页服务器**。`keptPlaceBots()` / `placeBot()` / `placeOwnId()` 照旧可用，
`keepLive()`（流式重连状态机）本身是完整的并有独立测试（`src/lib/place-chat-live.test.ts`）。

**为什么保留**：`keepLive` 与 place id 前缀（`shared/place-ids.ts`）是保留模块在用的活代码；删整个文件会
连带删掉 `keptPlaceBots` 等仍被引用的纯函数。测试钉住的关键行为是「点了也只会去 My Cloud 的页面」——这正是
#14 之后用户能得到的唯一结果。

### 6. `electron/computer-sharing.mjs` 的 Cloud 半边 — 保留 seam，生产不可达

**现状**：`main.mjs` 的 `sharingController()` 已不再向 `createComputerSharing()` 传 `cloud`，
于是它用默认值 `cloud = () => null`。后果是**fail-closed**：一条已存的 Cloud 出借授权永远读不到
「已验证的登录」，`cloudLendingVerdict(binding, null, env)` 只会给出 `{ pause: "unverified" }`，
永远不会 `{ allow: true }`。测试同时钉住接线（`main.mjs` 里没有 `cloud:` / `ownClouds:`）与后果。

**为什么不在本票删**：Cloud 半边的分支（`records[env.id]?.cloud`、`ownHomeId`、`sleepsHere`、`signedIn`、
`cloudLendingVerdict`、`CloudAsking`/`cloudPower`、`lendingToCloud()`…）贯穿这份 1000+ 行控制器的授权、
摘要、暂停、唤醒与登录逻辑，`computer-sharing-races.node-test.mjs` 还在用一个「有云」的 fixture 跑它。
删除是**较大重写**，按 ticket 的约束另开票。保留一个默认关闭的 seam，比删一半留下残缺分支更好。

### 7–8. 两个 DOM 覆盖缺口 — 补测

- `Sidebar.one-list.dom.test.ts`：原 558 行测试依赖真实 together bridge（`page.state()` 返回非空 state），
  那套 bridge 已不存在，无法原地恢复。补的是**瘦身版**：bridge 缺席时 `useOneList` 为 `null`，侧栏就是
  普通侧栏——自己的 bot 各在各的部门、没有别处的部门、没有 place 标记、重绘不重复。这正好钉住 shim 的
  UI 契约；接回 bridge 的接线不在测试覆盖内，靠 review 与源码 guard 把关。
- `MemberApps.dom.test.ts`：组件仍由 `src/components/lazy-views.tsx` 懒加载，`/api/team/my-connections`
  三个路由仍在（`server/routes/team-connections.ts`），所以这是**活功能**的覆盖缺口，恢复成本低（4 条）。
  原测试里「GitHub 登录置顶」一条已不适用（`githubHidden` 现在恒为 `true`），故不恢复。

### 9. `src/lib/e2e/*` — 接受并记录

**事实**：`src/lib/e2e/` 是手机 relay 的传输/加密实现（Noise 握手 `noise.ts`、yamux 多路复用、HTTP 报文
解析与 WebSocket 帧）。生产代码对它的唯一引用是 `src/lib/relay-server.ts` **只 import `./e2e/relay-link`
的类型**；而 `setRelayLink()` 在**生产代码里零调用点**（只有测试调用它）。#13 删掉了
`relay-link.e2e.test.ts` / `relay-server.e2e.test.ts`，#14 删掉了 `http.test.ts` / `interop.test.ts` /
`session.test.ts` / `websocket.test.ts`；保留下来的是 `relay-link.test.ts`、`session-handshake.test.ts`、
`vectors.test.ts`、`yamux.test.ts`。

**结论**：不补测。理由有两条，都很具体：

1. 这些模块的**消费者**已经测过且状态良好：`relay-server.test.ts` 覆盖 `serverFetch` / `relayEventSource` /
   server-sent events 解析，`live-events.test.ts` 覆盖经 relay 的实时流，`bot-patch-unload.test.ts` 覆盖
   经 relay 的批量写入。真正没有测试的是「握手与复用层」，而那一层只有在真的构造一条 relay 连接时才会执行到。
2. 为不可达代码补 Noise/yamux 会话桩，成本高却给出「这条路径还活着」的错觉。按 ticket 的指引，宁可接受并写清
   触发条件，也不为了覆盖去重写 e2e 框架。

**风险与触发条件**：若有人（a）重新调用 `setRelayLink()`、（b）让 `relay-server.ts` 真的构造 `RelayLink`、
或（c）恢复「手机浏览器远程访问」，那么 `e2e/` 的 Noise 握手、yamux 帧边界与 HTTP 头解析将**没有回归网**，
`relay-link.e2e.test.ts` 一类的端到端测试也需随之恢复。届时请先恢复 #13/#14 删掉的那六份测试，而不是先加新功能。

## Consequences

- 每个 stand-in / 兼容回执现在都有一份**可执行的结论**，而不是一段注释：9 个项、28 条测试。
- 原先内联在 `server/index.ts` 的两个 stub（`createCloudLendingTurns`、`TeamSetupRequestService`）搬到了
  `server/host/`，各自带测试。`server/index.ts` 净少约 2.3k 字符，后续票在这个文件上的冲突面也小了一点。
- 保留的 seam 都有一个「什么时候会重新活过来」的明确条件：`CLOUD_HOME` 非空（1）、工具目录继续广告
  `create_bot`（2）、旧手机仍在调 `/provide`（3）、together bridge 被接回（4/5）、`main.mjs` 重新传 `cloud`（6）、
  `setRelayLink()` 被调用（9）。
- 代价：本构建里「Cloud 出借」「团队建 bot」「手机安全录入」「两处合并列表」「手机远程访问」**全都不可用**，
  且其中四项会**明确告知用户不可用**（1 静默 fail-open 是因为它本来就不该拦 turn；6 是暂停而非报错）。
- **已知未解决**（留给后续票，不在本 ADR 展开）：
  1. 工具目录仍向模型广告 `create_bot` / `set_up_team`，而它们只会返回 blocked（#2 的遗留）。
  2. `src/lib/e2e/` 的握手/复用层无回归网；彻底的做法是删掉整个目录，把 `RelayLink` / `RelayRequest`
     类型内联进 `relay-server.ts`（#9 的遗留）。
  3. `electron/computer-sharing.mjs` 的 Cloud 半边只被一个「有云」的 fixture 覆盖，生产不可达；彻底的做法是
     删掉 Cloud 授权记录与 `cloudLendingVerdict` 系列分支（#6 的遗留，属较大重写）。
