# ADR-0005 · 架构深化战役：行为不变的六个 seam 与七个阶段

- **Status**: Accepted
- **Date**: 2026-12-09
- **Parent**: #71
- **Scope**: `workbench/`（server、renderer、electron、shared）与相关测试
- **Supersedes**: 无

## Context

2026-12-09 的架构审查以最近 300 个提交的热点为起点，提出六个深化候选。它们不是功能需求，而是
"把已经存在的行为放进更小的 interface 后面"的 refactor：目标是 callers 的 leverage、维护者的 locality
和可测试性。审查同时确认仓库已经有两条同方向的既有约束：

1. `workbench/server/host/README.md` 的拆分程序：`server/index.ts` 正在被拆成 host 模块，规则包括
   "moves are moves"（函数体逐字节移动）、状态随代码移动、测试跟着代码、尺寸 ratchet。
2. `workbench/server/routes/README.md`：新路由必须是 `createXRoutes(deps)` 工厂，返回 `PASS` 表示
   不是自己的请求；`scripts/testing/index-route-ratchet.test.ts` 锁住 `index.ts` 不再增加 path guard。

审查得到的基线（`main@35e4c73`）：

| 指标 | 数值 |
| --- | --- |
| `server/index.ts` | 14,917 行，1 个 export，378 个顶层函数 |
| `handleRequest` / `beginTurn` | 约 2,530 行 / 1,088 行 |
| route 模块 / 手写 `return PASS` | 138 个 / 163 处 |
| `src/state/store.tsx` | 3,247 行；66 个 state 字段、123 个 action、129 个 reducer case |
| 整包 `useStore()` / selector | 88 处 / 375 处 |
| `window.ogb` 直读 | 414 处 / 192 个文件 |
| config API 直调 | 65 处 / 46 个文件 |
| 启动整个 server 的测试 | 100 个测试文件 spawn `server/index.ts`；`index.test.ts` 12,477 行 |

困难不在于"代码长"，而在于：请求级行为没有进程内 seam，只能启动整个进程验证；route 的 dependencies
是 50–75 项闭包，装配留在 15k 行文件里；renderer 的 store 把整个 `AppState` 当作公开 interface；
桌面 bridge 在主进程侧有 158 条路径的合同，renderer 侧却没有唯一 adapter。于是改一个概念要跨很多
文件，bug 藏在 wiring 里，测试被迫黑盒。

## Decision

### 1. 规格锁

本战役只改内部结构。以下对外可观察的行为与契约**不得改变**：

- **HTTP**：路径、方法、状态码、响应体、headers、错误文案、路由顺序、auth/所有权判定；
- **桌面 bridge**：`electron/bridge-contract.json` 的 158 条路径、58 个 IPC handler、深链、窗口行为；
- **wire/类型**：`shared/wire.ts` 的跨进程形状与精确性；
- **界面**：文案、布局、焦点/键盘行为、空状态、设置页可见项；
- **配置与数据**：`/api/config` 的 JSON 键、数据目录、文件格式、迁移行为；
- **ADR-0001 的禁用态**：`places-together` / `place-chat` 的类型化禁用态与 Cloud/手机兼容 stub；
- **构建/发布**：electron-builder、Docker、更新源、Linux 包名与安装流程。

内部模块的 interface 会变——这正是六个候选的目的——但只要不改变上述任一可观察结果，就不算改规格。
如果实施中发现必须改变其中一项，停止该 PR，单独开 issue 重新讨论规格；不得在 refactor PR 里顺手改。

### 2. 六个 seam，七个阶段

顺序按依赖和风险排：

| 阶段 | 候选 | 目标 | 大小 |
| --- | --- | --- | --- |
| 0 | — | 安全网：ADR、基线、ratchet、issue 树 | S |
| 1 | 06 | Config 写入收成一个模块 | S–M |
| 2 | 05 | Desktop adapter：renderer 唯一桌面接口 | M |
| 3 | 01 | HTTP request pipeline：进程内可测 | L |
| 4 | 03 | Route dep bags → 域服务 + 路由表 | M–L |
| 5 | 02 | Turn runner：`beginTurn` 搬出 index | L |
| 6 | 04 | Store 域接口 | L |

阶段 0–6 的验收标准与文件范围见父 issue #71 的子 issue #72–#78。依赖关系：3→4→5；1、2 是 6 的软依赖
（先把组件的桌面/config 入口收干净，再迁移 store）。单 agent 顺序执行；两名工程师/agent 可以
渲染器线（1→2→6）与 server 线（3→4→5）并行。

### 3. Moves are moves

移动代码的 PR 遵守 `server/host/README.md` 第 3 条：

- 函数体逐字节相同，审查用 `git diff --color-moved=dimmed-zebra`；
- 行为改动必须单独 PR，先于或后于移动 PR，不能混在一起；
- 注释、状态（module-scope `Map`/`Set`）随代码移动；顺序敏感的注册留在 `index.ts`；
- 测试跟着代码走：按源码文本切 `index.ts` 的测试改为导入新模块，或由既有 e2e 覆盖后删除；
- 新模块遵守 host 规则：显式 deps 的工厂、`index.ts` 仍是唯一 composition root、不反向 import。

### 4. Ratchet 只降不升

现有 `file-size` / `index-route` / `store-read` 三份 ratchet 继续生效。本战役新增两份：

- `scripts/testing/window-ogb-ratchet.test.ts`：`window.ogb` 在 adapter 外的直读数与文件数只降；
- `scripts/testing/config-api-ratchet.test.ts`：组件直接调 `/api/config` 的点数与文件数只降。

阶段 1、2 完成后，两个数应分别降到 1 个模块 / adapter 外 0。ratchet 的数字调整由阶段 PR 手动完成；
`scripts/tighten-ratchets.mjs` 在每个 release 收紧现有三份，新增两份在稳定后再接入该脚本。

### 5. 停止规则

任何测试、e2e 或人工对比揭示行为差异时：

1. 回滚该 PR（或该 commit）；
2. 单独开 issue 描述差异与证据；
3. 不在 refactor PR 里改规格、改测试期望或放宽断言。

这是本 ADR 唯一的"硬停"条件；其余技术选择（模块名、deps 形状、批次大小）由实施者在对应 phase
内决定，接口设计在阶段内用 design-it-twice 比较，不在本 ADR 预写。

### 6. 执行与合并

每个阶段一个分支、一个 PR（或一组小 PR），PR 挂到对应子 issue；不直接改 `main`。CI 全绿是合并门槛；
每个 PR 必须独立可 revert，不做数据迁移、不改发布流程。阶段结束写一页报告：搬了什么、什么没变、
测试结果、ratchet 数字、下一阶段。

## Consequences

- **正面**：`index.ts`、`store.tsx` 等大文件缩小；请求与 turn 有进程内测试面；route/renderer 的
  interface 变窄；ratchet 防止回涨；后续重构有可复用的 staging 顺序。
- **成本**：约 30 个 PR；中间态会有"一半搬家"的模块；turn 核心阶段风险最高；测试需要跟着代码移动，
  某些按源码文本切的测试会被删除或重写。
- **回滚**：每个 PR 单独 revert；无数据格式/迁移变化；不触碰 release、Docker、更新源、Linux 包。
- **不做**：不恢复 Cloud/手机功能；不删 ADR-0001 的禁用态；不顺手修 bug；不升级依赖；不改变任何
  用户可见行为。
