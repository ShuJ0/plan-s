# Bug 账本：最近 61 个 fix 的三类归因与 12 个可属性化项（B0-4 / #180）

- 基线：`main@d18628aaae9da522c8f57c4edc9eb4b1a37810e1`
- 交付文档：`docs/bug-ledger.md`（本文件由 `ai-docs/evidence/180/ledger.ts` 生成）
- 机器可读：`ai-docs/evidence/180/fixes.json`（61 条主表）、`attributable.json`（12 项）、`older.json`（范围外 11 条备查）、`summary.json`（汇总）
- 实跑输出：`ai-docs/evidence/180/repro-run.txt`（`bash ai-docs/evidence/180/run-repro.sh`，含基线、工具版本与每条 PASS）
- 分类修改入口：`ai-docs/evidence/180/fixes.json`；改完跑 `ledger.ts write`，再跑 `ledger.ts verify`

## 1. 分类口径

### 1.1 样本集（可复跑）

- 取 `main@d18628aa` 上所有 **非 merge** 且 subject 以 `fix` 开头（`-i` 不区分大小写）的提交，按提交顺序倒序取前 61 个。
- 检索命令：

```sh
git log --no-merges --grep='^fix' -i -61 --format='%H%x09%ad%x09%s' --date=short d18628aa
```

- **为什么是 61 不是 72**：票面与来源文档写“最近 61 个 fix”（来源文档写于基线 `0fbac97`，当时该口径恰好 61 个）；施工时 `main@d18628aa` 已有 72 个。本报告按票面“最近”取最新 61 个固定样本，不把旧样本混进来；更早的 11 条（索引 62–72）列在附录并同样分类，方便与 `0fbac97` 时点的 61 条对照。全量计数：`git log --no-merges --grep='^fix' -i --oneline d18628aa | wc -l` = 72。
- **commit / PR**：commit 为完整 SHA；PR 号取 GitHub API `repos/ShuJ0/plan-s/commits/<sha>/pulls` 的 merged PR。`9987b94` 直接提交在 main 上、无 PR；一个 PR 可包含多个 fix（如 PR #67 含 4 条）。
- **证据边界**：只读仓库历史、提交 diff 与测试；不改产品代码、不删文件。行为类结论在 `d18628aa` 当前 checkout 实跑，见第 4 节。

### 1.2 三类判定（按优先级）

1. **env**：缺陷只在构建 / CI / 打包 / 发布 / 安装器 / Linux 发行版 / 外部 CI 数据 / 网络 URL / 工具版本或仓库级 lint 守卫中成立；换运行宿主、工具版本或网络才会复现，单靠给产品逻辑喂输入复现不了。仓库注释政策（comment-history 等）也归 env——触发点是仓库校验守卫，不改运行时行为。
2. **wiring**：把已有部件接对、改名、退役或对齐——UI 入口 / 菜单 / 设置页 / 路由注册、模块 / 导入路径、i18n 文案与源哈希、测试断言 / golden / fixture 跟随产品改名、文档注释引用、等价重构、死代码清理。它本身没有独立的输入→状态不变量。
3. **逻辑**：改变运行时决策规则或状态转移（解析、校验、路由分发、持久化、权限/隐私门禁、所有权/握手状态机、安装来源判定），存在有限输入或状态序列，使修复前返回错误结果、修复后满足可判定断言。

**边界约定**：i18n 文案/源哈希与 vitest golden/测试基线 → wiring；CI/打包/发布/OS 工具差异、仓库级注释 lint → env；同一 commit 以“恢复被删的注册/入口接线”为主（如 `1d5384a`）、行为修正为辅 → wiring，并在理由里写明行为成分。

### 1.3 “可属性化”判定

同时满足三条才标 `A01–A12`：

1. 属于**逻辑**类，修复改变一个可描述的运行时行为；
2. 有确定性 oracle：能离线或在本地 fake 环境（fake ACP CLI / fake Lume machine / happy-dom / turn-events world）用一条命令给出 PASS/FAIL；
3. oracle 断言修复的核心不变量（不是仅跑全量测试碰巧通过），且我们已在 `main@d18628aa` 实跑。

61 项中 **12 项**可属性化（19.7%，与来源文档 12/61 = 19.7% 同分母）。逻辑类其余 5 项未选入 12 的原因列在第 5 节；它们仍是逻辑类，只是未满足上述确定性 oracle/单一口径要求。

## 2. 汇总

| 类别 | 条数 | 占比 |
| --- | ---: | ---: |
| 逻辑 | 17 | 27.9% |
| wiring | 22 | 36.1% |
| env | 22 | 36.1% |
| **合计** | **61** | **100.0%** |

- 可属性化：**12/61**（19.7%）
- 可属性化项：A01 `566831d`、A02 `e545752`、A03 `eb25dc4`、A04 `4e46f40`、A05 `3ff2416`、A06 `9c47806`、A07 `01947c0`、A08 `69a78ad`、A09 `1b9f344`、A10 `5fc3a27`、A11 `7e98e68`、A12 `7062c7c`

## 3. 61 条逐条分类表

| # | Commit | PR | 日期 | Subject | 类别 | 理由 |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | [`08cc484`](https://github.com/ShuJ0/plan-s/commit/08cc4848a49dffaf0f47ae23a2054b04486eb898) | [#217](https://github.com/ShuJ0/plan-s/pull/217) | 2026-12-15 | fix(194): 去掉新源码注释里的 issue 编号（comment-history） | **env** | 仓库 comment-history 守卫：源码注释不得带 issue 编号；只改注释与证据文本，不改运行时行为。 |
| 2 | [`8f6b179`](https://github.com/ShuJ0/plan-s/commit/8f6b1798e21ea127de06c6dbdf8f57c450823fd8) | [#216](https://github.com/ShuJ0/plan-s/pull/216) | 2026-12-15 | fix(189): keep result card text body wide enough for mobile content | **wiring** | 结果卡移动端样式（文本宽度）修正；呈现层 CSS 接线，无数据/状态不变量。 |
| 3 | [`c21935a`](https://github.com/ShuJ0/plan-s/commit/c21935a504169841b61e2b8430ad3bbdfcb77b05) | [#216](https://github.com/ShuJ0/plan-s/pull/216) | 2026-12-15 | fix(189): keep result card context comment out of history lint | **env** | result-card-context 注释避开 history lint；仓库注释守卫修复，不改行为。 |
| 4 | [`7062c7c`](https://github.com/ShuJ0/plan-s/commit/7062c7c688cc9fb68257d68be0a22305d9ccbc02) | [#215](https://github.com/ShuJ0/plan-s/pull/215) | 2026-12-15 | fix(176): keep method shelf prompt to engine-visible skills | **逻辑** | 方法架 prompt 按引擎已可见技能集合过滤，避免重复提示引擎看不到的技能；集合过滤不变量。 |
| 5 | [`0fe009b`](https://github.com/ShuJ0/plan-s/commit/0fe009ba9bbe73b7a474b87311aca425a4f465fa) | [#211](https://github.com/ShuJ0/plan-s/pull/211) | 2026-12-15 | fix(173): 对齐服务端文案、菜单路径与 e2e 断言 | **wiring** | 服务端文案、菜单路径与 e2e 断言对齐统一词表；文案/菜单接线。 |
| 6 | [`566831d`](https://github.com/ShuJ0/plan-s/commit/566831decf0073033519afab7133c07a64ebfd9b) | [#203](https://github.com/ShuJ0/plan-s/pull/203) | 2026-12-14 | fix(acp): save a confirmed model fallback for the next turn | **逻辑** | ACP 驱动确认回退模型后把 picker id 写回任务或机器人选择；跨后续轮次与冷启动的状态不变量。 |
| 7 | [`3d04dd1`](https://github.com/ShuJ0/plan-s/commit/3d04dd11a592585263e00de019721474ca285730) | [#202](https://github.com/ShuJ0/plan-s/pull/202) | 2026-12-14 | fix(canvas): make the canvas an honest preview | **wiring** | 画布入口诚实化：Simple 不提供入口、Advanced 改名只读并阻止简单模式打开；UI 入口/文案接线。 |
| 8 | [`2b5fa49`](https://github.com/ShuJ0/plan-s/commit/2b5fa4986ddd204a3cb7169d88b5811bb793e484) | [#199](https://github.com/ShuJ0/plan-s/pull/199) | 2026-12-14 | fix(#167): follow the removed plan and settings pages in tests and text | **wiring** | 测试与文案跟随已删除的 Plan/Settings 页面更新；测试基线与引用对齐。 |
| 9 | [`20f1b60`](https://github.com/ShuJ0/plan-s/commit/20f1b60bad08bea3986c588583e0b1f6d4640c2c) | [#198](https://github.com/ShuJ0/plan-s/pull/198) | 2026-12-13 | fix(bench): sample only main push/schedule CI for the baseline | **env** | 基准采样只取 main push/schedule 的 CI run；依赖外部 CI 事件数据的采样口径修正。 |
| 10 | [`e545752`](https://github.com/ShuJ0/plan-s/commit/e545752d63c9fc12d7a3f2ebc434d317042f0d66) | [#197](https://github.com/ShuJ0/plan-s/pull/197) | 2026-12-13 | fix(chat): refuse saving pages that still need remote resources | **逻辑** | 生成页面仍引用远程资源时拒绝保存；外部依赖扫描 + 保存门禁不变量。 |
| 11 | [`eb25dc4`](https://github.com/ShuJ0/plan-s/commit/eb25dc479e6f9c4e8cfe7b2853d695e014ce2e17) | [#196](https://github.com/ShuJ0/plan-s/pull/196) | 2026-12-13 | fix(onboarding): split analytics and favicon consent | **逻辑** | 匿名统计与网站图标同意拆成两个开关并迁移旧选择；隐私状态机/迁移不变量。 |
| 12 | [`5bfbf15`](https://github.com/ShuJ0/plan-s/commit/5bfbf152ac2720a9665376b7a8e5682d2f253d59) | [#161](https://github.com/ShuJ0/plan-s/pull/161) | 2026-12-12 | fix(vm): 双轴 review：Lume 忽略旧 mode、空闲所有权与配置名 | **逻辑** | Lume 用有效 mode 判定 pool、已停 VM 失去空闲停机所有权、配置返回真实后端名；三处运行时判定修正，因单 commit 混合三项且需完整 mount 状态机复现而未列入 12。 |
| 13 | [`04d6060`](https://github.com/ShuJ0/plan-s/commit/04d6060919ebd05d8ce4f60d9e877329b1490449) | [#160](https://github.com/ShuJ0/plan-s/pull/160) | 2026-12-12 | fix(ui): Lume 预览原因本地化，hover 提示补触摸与焦点回退 (#154) | **wiring** | Lume 预览原因本地化，hover 提示补触摸/焦点回退；i18n 与交互呈现接线。 |
| 14 | [`abff872`](https://github.com/ShuJ0/plan-s/commit/abff872bea64119ecbda454e14ee78e4f9c95405) | [#159](https://github.com/ShuJ0/plan-s/pull/159) | 2026-12-12 | fix(ui): 注释去掉 issue 引用，并恢复 locale 源哈希 (#155) | **env** | 源码注释去掉 issue 引用并恢复 locale 源哈希；触发点是仓库注释守卫，locale 哈希随后同步。 |
| 15 | [`4e46f40`](https://github.com/ShuJ0/plan-s/commit/4e46f40e1b280f275cf0a2e1d91994ff0222f682) | [#157](https://github.com/ShuJ0/plan-s/pull/157) | 2026-12-12 | fix(vm): only claim a Lume VM this app saw running (#152) | **逻辑** | 只有本应用实际看到进入 running 的 Lume VM 才记为可空闲停机；所有权状态机不变量。 |
| 16 | [`a2fdea5`](https://github.com/ShuJ0/plan-s/commit/a2fdea5b4e54d1e4d19e7882f277f1de7d3658ea) | [#149](https://github.com/ShuJ0/plan-s/pull/149) | 2026-12-12 | fix(workbench): address review of the first-run UX pass | **逻辑** | 首轮 UX review：Simple 隐藏未渲染的 Team 入口、侧栏折叠状态诚实、校验 dsh v1 grant 形状；含行为判定但混合 UI 接线，未列入 12。 |
| 17 | [`abed11f`](https://github.com/ShuJ0/plan-s/commit/abed11f20f44bccf4f1ca969f365d26167b50266) | [#149](https://github.com/ShuJ0/plan-s/pull/149) | 2026-12-12 | fix(workbench): match installed DeepSeek Harness and simplify first-run controls | **逻辑** | 探测 DeepSeek Harness 自带 dsh CLI 与 OAuth 登录记录，简化首轮控件；环境探测/凭据判定逻辑，混合 UI 接线，未列入 12。 |
| 18 | [`70dfbe3`](https://github.com/ShuJ0/plan-s/commit/70dfbe382c9ac78823f41950440242301267db1f) | [#147](https://github.com/ShuJ0/plan-s/pull/147) | 2026-12-12 | fix(ai-docs): record.ts 的相对导入指向 ./lib/root.ts | **wiring** | ai-docs/record.ts 的相对导入改为 ./lib/root.ts；模块导入路径接线。 |
| 19 | [`a83a0ae`](https://github.com/ShuJ0/plan-s/commit/a83a0ae1339812d36f1abd0f25faded08d724ba6) | [#147](https://github.com/ShuJ0/plan-s/pull/147) | 2026-12-12 | fix(ai-docs): 跑在 workbench 下，遵守仓库的 CI workflow 契约 | **env** | ai-docs CI 在 workbench 目录下运行并遵守仓库 workflow 契约；CI 工作目录/根解析。 |
| 20 | [`9c47806`](https://github.com/ShuJ0/plan-s/commit/9c47806328069df27f0ec84c38b601c4b9b96e82) | [#148](https://github.com/ShuJ0/plan-s/pull/148) | 2026-12-12 | fix(turn): 停止握手窗口按 owner 结算并支持接管 (#137) | **逻辑** | 停止握手窗口按 owner 身份结算并允许不同 owner 接管；begin/settle/stop 状态机不变量。 |
| 21 | [`bddb6ae`](https://github.com/ShuJ0/plan-s/commit/bddb6aeb0e2d322da1b4d0a1efc45051388739c1) | [#146](https://github.com/ShuJ0/plan-s/pull/146) | 2026-12-12 | fix(turn): 房间握手窗口只由 handshake owner 决定 (#140) | **逻辑** | 房间成员 turn 的握手 owner 与 operation 分离（handshakeOwner 透传）；跨 runner 参数接线与窗口所有权规则，完整复现需 room runner 集成，未列入 12。 |
| 22 | [`3ff2416`](https://github.com/ShuJ0/plan-s/commit/3ff241649bd586e6987435c78af9cf10eff38e22) | [#136](https://github.com/ShuJ0/plan-s/pull/136) | 2026-12-12 | fix(turn): 恢复评审指出的行为差异并收敛共享规则 (#129) | **逻辑** | 恢复 assistant_image 私有 gate（不进 routine/广播）、VPS direct 拒绝 hook、autoPin 共用谓词；行为不变量。 |
| 23 | [`01947c0`](https://github.com/ShuJ0/plan-s/commit/01947c03a61491cbaaa8e38320cbb25458515952) | [#81](https://github.com/ShuJ0/plan-s/pull/81) | 2026-12-10 | fix(server): beforeAuth 异步接管时立即结束管线 (#106) | **逻辑** | beforeAuth 返回 true（异步接管）时立即结束请求管线，不再进入鉴权/路由；控制流不变量。 |
| 24 | [`69a78ad`](https://github.com/ShuJ0/plan-s/commit/69a78ad1e49b8a82dd10b568ce77d06df85f7d84) | [#81](https://github.com/ShuJ0/plan-s/pull/81) | 2026-12-09 | fix(routes): 模式不匹配时跳过该 entry，不把 null 交给 handler (#97) | **逻辑** | RegExp 路由不匹配时跳过该 entry，不把 null match 交给 handler；路由分发不变量。 |
| 25 | [`66b0912`](https://github.com/ShuJ0/plan-s/commit/66b091227270bd991a2d34e2bc2bc9f8e66d82c1) | [#81](https://github.com/ShuJ0/plan-s/pull/81) | 2026-12-09 | fix(local-computer): read cloudHome without a second binding (#96) | **wiring** | 合并 settings-store 解构以守住 1438 行上限；等价重构，行为不变。 |
| 26 | [`82c4bde`](https://github.com/ShuJ0/plan-s/commit/82c4bde27bcd8b3ba9e65a765204853214a9fdcb) | [#70](https://github.com/ShuJ0/plan-s/pull/70) | 2026-12-09 | fix(release): 无 Apple 凭据时只发布 Windows 与 Linux (#39) | **env** | 无 Apple 凭据时 release 只发布 Windows/Linux；发布工作流环境条件。 |
| 27 | [`b2176a3`](https://github.com/ShuJ0/plan-s/commit/b2176a39f0a53dd9e94be447035504af384f9a59) | [#68](https://github.com/ShuJ0/plan-s/pull/68) | 2026-12-09 | fix(i18n): restore pt-br native connect copy for the retired Devices paths (#50) | **wiring** | pt-br 补齐已退役 Devices 路径的 native 连接文案；i18n 接线。 |
| 28 | [`2e08cba`](https://github.com/ShuJ0/plan-s/commit/2e08cba827c1c67cd915456696eef798b6abe27f) | [#68](https://github.com/ShuJ0/plan-s/pull/68) | 2026-12-09 | fix(settings): refresh agent tool goldens and pt-br native copy after retiring other-computers (#50) | **wiring** | 刷新 agent tool goldens 与 pt-br 文案跟随已退役 other-computers；测试/文案基线。 |
| 29 | [`cf19c44`](https://github.com/ShuJ0/plan-s/commit/cf19c441ce516e846efd68e0be6919ac8d893452) | [#67](https://github.com/ShuJ0/plan-s/pull/67) | 2026-12-09 | fix(linux): install the synthetic RPM upgrade fixture with --nodeps (#43) | **env** | 合成 RPM 升级 fixture 用 --nodeps 安装；Ubuntu rpm 无法解析 dpkg 文件依赖的环境限制。 |
| 30 | [`6dc44ad`](https://github.com/ShuJ0/plan-s/commit/6dc44ad8937ec7d8cd55e830b15ac2b18bb75616) | [#67](https://github.com/ShuJ0/plan-s/pull/67) | 2026-12-08 | fix(linux): pin one rpmdb for every RPM transaction (#43) | **env** | 所有 RPM 事务固定同一个 rpmdb；Debian 补丁把默认库移到 ~/.rpmdb 的宿主环境差异。 |
| 31 | [`30998b5`](https://github.com/ShuJ0/plan-s/commit/30998b50b22c47699182e78f850ce0f15cee3999) | [#68](https://github.com/ShuJ0/plan-s/pull/68) | 2026-12-08 | fix(review): update docs and remove dead settings/devices UI (#39 #40 #41 #42 #50) | **wiring** | 更新文档并删除死 Settings/Devices UI 与 locale 条目；退役界面/引用清理。 |
| 32 | [`1b9f344`](https://github.com/ShuJ0/plan-s/commit/1b9f344cdb7b9ccda2d2c9b8322d585998991ede) | [#67](https://github.com/ShuJ0/plan-s/pull/67) | 2026-12-08 | fix(linux): count t64 Provides as installed dependencies (#43) | **逻辑** | 从 dpkg-query 的 Provides 统计已安装虚拟包名（Ubuntu 24.04 t64 过渡）并去掉 :any 后缀；依赖判定不变量。 |
| 33 | [`9987b94`](https://github.com/ShuJ0/plan-s/commit/9987b9433a94ef144b10194fffad8f03a8e297fd) | —（直接提交 main） | 2026-12-08 | fix(ui): 侧栏菜单的裁剪 stub 改为函数声明，消除循环导入下的 TDZ | **逻辑** | 侧栏裁剪 stub 由 const 箭头函数改为函数声明，消除循环导入下的 TDZ；初始化顺序 bug 但只在特定导入环/时序偶发，未列入 12。 |
| 34 | [`335866c`](https://github.com/ShuJ0/plan-s/commit/335866c7ebe9a5940d95405ae2e8af91e15e2ab9) | [#66](https://github.com/ShuJ0/plan-s/pull/66) | 2026-12-08 | fix(settings): retire dead Settings pages and stale menu copy (#50) | **wiring** | 退役不在 SETTINGS_PAGES 的设置页与过期菜单文案；界面注册/引用清理。 |
| 35 | [`d340068`](https://github.com/ShuJ0/plan-s/commit/d340068715577c981f31cbac357b7cab146699a0) | [#63](https://github.com/ShuJ0/plan-s/pull/63) | 2026-12-08 | fix(ci): Windows 打包 tree 校验先解析绝对路径 (#42) | **env** | Windows 打包 tree 校验先 path.resolve 再 require；CI Windows 路径/模块解析。 |
| 36 | [`7a37489`](https://github.com/ShuJ0/plan-s/commit/7a37489618f9606e6fbcbdf30de953804dbf2566) | [#65](https://github.com/ShuJ0/plan-s/pull/65) | 2026-12-08 | fix(release): retire the Cloud home image and fix the tenant stack smoke (#40) | **env** | 退役 Cloud home 镜像并修 tenant stack smoke；发布/安装器 CI 环境。 |
| 37 | [`fbc728c`](https://github.com/ShuJ0/plan-s/commit/fbc728c32c6f4c8e465a19ad0f0ba17f024068e0) | [#63](https://github.com/ShuJ0/plan-s/pull/63) | 2026-12-08 | fix(browser): Windows 引擎二进制改为自有公开资产 (#42) | **env** | Windows 浏览器引擎二进制改为本仓库公开 prerelease 资产；外部下载/发布环境。 |
| 38 | [`0b9561f`](https://github.com/ShuJ0/plan-s/commit/0b9561f5b822e7047f9c28bd0a9fe5cd04c337b2) | [#62](https://github.com/ShuJ0/plan-s/pull/62) | 2026-12-08 | fix(model-manifest): download from the public workbench/ raw path (#41) | **env** | 模型 manifest 下载地址补 workbench/ 公开 raw 路径；网络/发布路径。 |
| 39 | [`7900564`](https://github.com/ShuJ0/plan-s/commit/7900564be1550a4985cf9d52a70ce8aae2580d89) | [#61](https://github.com/ShuJ0/plan-s/pull/61) | 2026-12-08 | fix(i18n): pt-br 补齐连接对话框文案 | **wiring** | pt-br 补齐连接对话框 native 文案；i18n 覆盖率对齐。 |
| 40 | [`7a646a3`](https://github.com/ShuJ0/plan-s/commit/7a646a3f0bc71522912b73f68d2fe157653d24ee) | [#61](https://github.com/ShuJ0/plan-s/pull/61) | 2026-12-08 | fix(i18n): 补回连接 server 的对话框文案 | **wiring** | 恢复 electron 仍在使用的 native.dialog.connect* 英文键；i18n 接线。 |
| 41 | [`8acea6f`](https://github.com/ShuJ0/plan-s/commit/8acea6f843c8f0e2a4731b2df0731da63fe7d857) | [#61](https://github.com/ShuJ0/plan-s/pull/61) | 2026-12-08 | fix(electron): 恢复 #12 清理后遗留的未定义引用 | **wiring** | 恢复 electron/main.mjs 被清理删除但仍被调用函数的定义；模块绑定接线。 |
| 42 | [`11915b6`](https://github.com/ShuJ0/plan-s/commit/11915b6e28509351dde10adfe8d5fdf8055081aa) | [#61](https://github.com/ShuJ0/plan-s/pull/61) | 2026-12-08 | fix(build): Linux 打包配置适配 electron-builder 26 (#52) | **env** | electron-builder 26 移除 linux.packageName，迁移到 deb/rpm 各自配置；打包工具版本环境。 |
| 43 | [`631dd76`](https://github.com/ShuJ0/plan-s/commit/631dd76ae117a2f2ae869bd6b089a2c2674bffd1) | [#51](https://github.com/ShuJ0/plan-s/pull/51) | 2026-12-07 | fix: 恢复 VPS 沙箱文档并收口 review 注释 (#49 #45) | **wiring** | 恢复 VPS 沙箱文档并统一 review 注释/测试文案；文档与测试引用对齐。 |
| 44 | [`5fc3a27`](https://github.com/ShuJ0/plan-s/commit/5fc3a279691d50b154bf41b4d0cf225eba8e45a9) | [#51](https://github.com/ShuJ0/plan-s/pull/51) | 2026-12-07 | fix: 恢复 Workbench 标记识别与本地 routine 授权 (#49) | **逻辑** | 恢复 Workbench 标记识别（防伪造 note/records）、本地 routine 视为本人所写、agents blocked detail 透传；解析/授权不变量。 |
| 45 | [`1d5384a`](https://github.com/ShuJ0/plan-s/commit/1d5384abbb45f7d9d8eaaa55ba5de010cca365f9) | [#51](https://github.com/ShuJ0/plan-s/pull/51) | 2026-12-07 | fix: restore cloud computer harness kind and fail closed team CLI (#49) | **wiring** | 恢复 harness MCP proxy 的 computer kind 注册与 team CLI 缺 handler 时的明确拒绝；被删除代理接线与错误出口。 |
| 46 | [`2e0aa6a`](https://github.com/ShuJ0/plan-s/commit/2e0aa6a5376aedaec7d94d750d8543f0a8774bd9) | [#51](https://github.com/ShuJ0/plan-s/pull/51) | 2026-12-07 | fix(ci): 提高 package-linux heap 并修正 renderer 冒烟选择器 (#49) | **env** | 提高 package-linux heap 并修正 renderer 冒烟选择器；CI 资源/选择器环境。 |
| 47 | [`42c0191`](https://github.com/ShuJ0/plan-s/commit/42c0191757c6e5b447b0f5c58be217acfe8495c4) | [#48](https://github.com/ShuJ0/plan-s/pull/48) | 2026-12-07 | fix: 同步 judge prompt manifest 的 sha256 | **wiring** | 同步 judge prompt manifest 的 sha256 与 prompt 文本；资产哈希/断言对齐。 |
| 48 | [`4147caa`](https://github.com/ShuJ0/plan-s/commit/4147caa0144b36eb296d3262126b2fb6eb5bbbc7) | [#48](https://github.com/ShuJ0/plan-s/pull/48) | 2026-12-07 | fix: 删除 Dockerfile 中已删目录的 COPY | **env** | 删除 Dockerfile 中已删目录的 COPY；容器构建环境。 |
| 49 | [`0b05504`](https://github.com/ShuJ0/plan-s/commit/0b055041c3030d33a11d5ea8e01ff0862c96d104) | [#48](https://github.com/ShuJ0/plan-s/pull/48) | 2026-12-07 | fix: 处理 #45/#46 评审 findings | **env** | 处理 CI/部署脚本评审 findings（ci-scope/workflow/install）；CI 与安装环境。 |
| 50 | [`1d28040`](https://github.com/ShuJ0/plan-s/commit/1d28040c0ea37809c7d6b8cd307e4ed33487c96d) | [#48](https://github.com/ShuJ0/plan-s/pull/48) | 2026-12-07 | fix: 将 workflows 移到仓库根并修正 workbench 工作目录 (#45) | **env** | workflows 移到仓库根并修正 workbench 工作目录；CI 布局/工作目录。 |
| 51 | [`2d8d15b`](https://github.com/ShuJ0/plan-s/commit/2d8d15b289f2fa01ea5becd17388817f02e06883) | [#48](https://github.com/ShuJ0/plan-s/pull/48) | 2026-12-07 | fix: 修复自托管安装缺失的沙箱 profile 与仓库前缀 (#46) | **env** | 自托管安装补沙箱 profile 与仓库前缀；部署/安装环境。 |
| 52 | [`8155c08`](https://github.com/ShuJ0/plan-s/commit/8155c08f74ec7368e00ae11327a0cdc7495ab2b2) | [#47](https://github.com/ShuJ0/plan-s/pull/47) | 2026-12-07 | fix: 处理 #38/#43/#44 评审问题 | **env** | Linux 安装验收脚本/文档与 dry-run 对齐并补 request-auth 断言；安装验收环境。 |
| 53 | [`958749c`](https://github.com/ShuJ0/plan-s/commit/958749c32c05f0928a5a1635bd93addac9529f8a) | [#47](https://github.com/ShuJ0/plan-s/pull/47) | 2026-12-07 | fix: 移除用户可见的上游运营入口 (#44) | **wiring** | 移除用户可见的上游运营入口（菜单/文案/组件）；界面接线与文案清理。 |
| 54 | [`06d95df`](https://github.com/ShuJ0/plan-s/commit/06d95dfa54d8c7d667747e4678755062638116b6) | [#47](https://github.com/ShuJ0/plan-s/pull/47) | 2026-12-07 | fix(workbench): 修正 4 条预存在 vitest 基线失败 (#38) | **wiring** | 修正 4 条预存在 vitest 基线失败（删除失效用例/更新断言）；测试基线对齐。 |
| 55 | [`408b31a`](https://github.com/ShuJ0/plan-s/commit/408b31a59dfd051cbe18526d9ef0bd68310a3c5f) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: Linux 打包烟测断言窗口标题为 Workbench | **env** | Linux 打包烟测断言窗口标题为 Workbench；打包/桌面环境验收。 |
| 56 | [`2df2716`](https://github.com/ShuJ0/plan-s/commit/2df27168f1676fbc25b8c77ad3145e4c7cc9e21f) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 去掉租约迁移重构后不再使用的 removePath | **wiring** | 删除租约迁移重构后不用的 removePath；死代码清理。 |
| 57 | [`eb69381`](https://github.com/ShuJ0/plan-s/commit/eb693813134b72c6345b8a41d98c4e19c3eb38a7) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 图标回退基线，恢复 retired 品牌词条并对齐白名单计数 | **wiring** | 图标回退基线、恢复 retired 品牌词条并对齐白名单计数；测试/文案基线。 |
| 58 | [`c0bc556`](https://github.com/ShuJ0/plan-s/commit/c0bc556f3b8a364096bc41b2af6e6e0171b9bd9b) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 恢复上游 issue 链接，修正 CONTRIBUTING 路径与发布注释 | **wiring** | 恢复上游 issue 链接、修正 CONTRIBUTING 路径与发布注释；文档/注释引用对齐。 |
| 59 | [`7e98e68`](https://github.com/ShuJ0/plan-s/commit/7e98e68adc75e0da9c56676c10f22645fac8d41f) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 旧 npx openmausbot 服务单元仍识别为 npx 安装 | **逻辑** | 旧 npx openmausbot 服务单元的 OMB_CLI_PREFIX 仍判为 npx 安装；安装来源判定不变量。 |
| 60 | [`6e1d2c3`](https://github.com/ShuJ0/plan-s/commit/6e1d2c30aca5afdb72c619c4d99c4cc6cb213ec1) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: GHCR 发布镜像改为 <owner>/workbench 并与安装器对齐 | **env** | GHCR 发布镜像改名 <owner>/workbench 并与安装器对齐；镜像发布/部署环境。 |
| 61 | [`63333ba`](https://github.com/ShuJ0/plan-s/commit/63333ba3a90a0c53a7a6a16eab4f9d07d0813ee5) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: legacy 发布命令仅在 LEGACY_RELEASES_REPO 配置时执行 | **env** | legacy 发布命令只在 LEGACY_RELEASES_REPO 配置时执行；发布工作流环境变量条件。 |

## 4. 12 个可属性化项（复现步骤 + 当前结果）

以下结果均为 `bash ai-docs/evidence/180/run-repro.sh` 在 `main@d18628aa` 的实跑输出（详见 `repro-run.txt`：Node harness 9/9 通过，定向 vitest 6/6 通过，合计 12/12 项（15 个检查点））。

### A01 · [`566831d`](https://github.com/ShuJ0/plan-s/commit/566831decf0073033519afab7133c07a64ebfd9b) · fix(acp): save a confirmed model fallback for the next turn

- 类别：**逻辑** · PR：[#203](https://github.com/ShuJ0/plan-s/pull/203) · 日期：2026-12-14
- 不变量／属性：当会话不再提供已保存的 picker 模型、驱动回退并确认 wire 模型时，session.started.modelFallback 给出 {from,to}；事件折叠把确认后的 picker id 写回任务或机器人选择。之后每轮及冷启动都不再发送已退役模型，也不重复报 fallback notice。
- 修复前失效表现：旧实现只让回退生效一轮；bots.json 仍保留已退役 picker id，下一轮继续发送它并再次回退/提示。
- 复现步骤：1) 用 fake ACP CLI 写入只提供 deepseek-account/deepseek-flash 的 models 文件；2) 首轮发送已退役的 deepseek-official/deepseek-v4-flash；3) 用 session.started.modelFallback 经 persistModelFallback 写回 store；4) 同进程再发一轮，并冷启动后再发两轮；5) 检查 rpc.jsonl 无 session/set_config_option、共有 4 次 session/prompt 与 2 次 session/new，且没有 runtime.notice/runtime.error。
- 复现命令：

  ```sh
  cd workbench && pnpm exec vitest run server/drivers/acp/deepseek.test.ts -t "saves the fallback picker id"
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A01
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：完整驱动测试 1 passed / 69 skipped（4 轮含两次冷启动）；repro.ts A01 纯函数断言 PASS。

### A02 · [`e545752`](https://github.com/ShuJ0/plan-s/commit/e545752d63c9fc12d7a3f2ebc434d317042f0d66) · fix(chat): refuse saving pages that still need remote resources

- 类别：**逻辑** · PR：[#197](https://github.com/ShuJ0/plan-s/pull/197) · 日期：2026-12-13
- 不变量／属性：externalDependencies(html) 抽取页面中仍依赖远程资源的 src/href/CSS url；忽略 data:、#锚点与 SVG xmlns 命名空间。依赖非空时保存单文件被拒绝并提示，而不是假装页面可离线。
- 修复前失效表现：仍引用 CDN 脚本、远程样式/字体或图片的页面可被当作自包含页面保存，离线打开缺资源。
- 复现步骤：运行新增的属性用例：验证 SVG xmlns 被忽略；script src、link href、CSS @import url()/background url() 被列出；data: 图片与 #锚点不列出；保存按钮在依赖非空时禁用/拒绝。
- 复现命令：

  ```sh
  cd workbench && pnpm exec vitest run src/components/app/PageTools.test.ts -t "a page's remote dependencies"
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：1 passed / 16 skipped；externalDependencies 对 5 组输入断言全部通过。

### A03 · [`eb25dc4`](https://github.com/ShuJ0/plan-s/commit/eb25dc479e6f9c4e8cfe7b2853d695e014ce2e17) · fix(onboarding): split analytics and favicon consent

- 类别：**逻辑** · PR：[#196](https://github.com/ShuJ0/plan-s/pull/196) · 日期：2026-12-13
- 不变量／属性：旧合并开关 usageData 迁移为两个独立开关：已有明确选择时 usageData/favicon 继承旧值；新安装默认 usageData=false、favicon=true；已拆分的配置不迁移。faviconOn 独立受 favicon 控制，usageData 不影响网站图标请求。
- 修复前失效表现：匿名统计与网站图标共用一个 usageData 开关，无法只关统计而保留图标，或新装默认全开。
- 复现步骤：1) 用 splitPrivacyChoice 覆盖 {}、已完成 onboarding 无 privacy、旧 usageData=true/false、已拆分配置；2) 用 privacyStatus 与 bindPrivacy+faviconOn 覆盖 usageData=true,favicon=false 与 usageData=false,favicon=true，确认两开关独立。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A03
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：5 组迁移断言 + 2 组独立门禁断言全部通过。

### A04 · [`4e46f40`](https://github.com/ShuJ0/plan-s/commit/4e46f40e1b280f275cf0a2e1d91994ff0222f682) · fix(vm): only claim a Lume VM this app saw running (#152)

- 类别：**逻辑** · PR：[#157](https://github.com/ShuJ0/plan-s/pull/157) · 日期：2026-12-12
- 不变量／属性：只有本应用启动并实际观察到 Lume VM 进入 running 状态后才把它记入 startedByUs；lume run 后仍未 running 的 VM 在返回前从集合删除。之后即使别人启动该 VM，mayStopWhenIdle 也返回 false。
- 修复前失效表现：lume run 一返回就把 VM 记为 startedByUs，即使轮询超时/VM 仍 stopped；之后别人启动该 VM 会被空闲停机误杀。
- 复现步骤：用 fake machine 设置 vm=STOPPED 且 afterRun=STOPPED、waitMs=2000、pollMs=2000 调用 backend.act("start")；断言返回 container=stopped，并且把返回状态改成 running 后 backend.mayStopWhenIdle(...) === false。
- 复现命令：

  ```sh
  cd workbench && pnpm exec vitest run server/local-vm-lume.test.ts -t "does not claim a VM whose run never produced a running machine"
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：1 passed / 31 skipped。

### A05 · [`3ff2416`](https://github.com/ShuJ0/plan-s/commit/3ff241649bd586e6987435c78af9cf10eff38e22) · fix(turn): 恢复评审指出的行为差异并收敛共享规则 (#129)

- 类别：**逻辑** · PR：[#136](https://github.com/ShuJ0/plan-s/pull/136) · 日期：2026-12-12
- 不变量／属性：assistant_image 事件被私有 gate 拦住：不交给 routinesHandle、不广播；紧随其后的 assistant_text 仍各处理一次。sink 与广播共用同一谓词；VPS direct 拒绝 hook 与 autoPin 共用谓词也同批恢复。
- 修复前失效表现：评审收敛时丢了 assistant_image 私有 gate，生成图片被交给 routine run/广播；VPS direct 拒绝 hook 与 autoPin 条件也出现差异。
- 复现步骤：构造 createTurnEvents 的最小 world，依次投递 item.completed(assistant_image) 与 item.completed(assistant_text)；断言图片事件后 routinesHandle/broadcast 未调用，文本事件后各调用一次且广播带 assistant_text。相关 turn-place 用例另覆盖 VPS hook 与 rejected 策略。
- 复现命令：

  ```sh
  cd workbench && pnpm exec vitest run server/host/turn-events.test.ts -t "keeps a generated image away from the routines"
  cd workbench && pnpm exec vitest run server/host/turn-place-edge.test.ts -t "hands the VPS its own rejection hook"
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：turn-events.test.ts 1 passed / 10 skipped；turn-place-edge.test.ts 另条用例 1 passed / 29 skipped（见 repro-run.txt）。

### A06 · [`9c47806`](https://github.com/ShuJ0/plan-s/commit/9c47806328069df27f0ec84c38b601c4b9b96e82) · fix(turn): 停止握手窗口按 owner 结算并支持接管 (#137)

- 类别：**逻辑** · PR：[#148](https://github.com/ShuJ0/plan-s/pull/148) · 日期：2026-12-12
- 不变量／属性：每条线程至多一个 dispatch window，owner 由 kind+threadId+id 完整标识：不同 owner 调 begin 会接管窗口；同一 owner 重复 begin 保留窗口；只有当前 owner 能 stop 标记或 settle 关闭并清理 pending；被替换 owner 的 stop/settle 均为 no-op。
- 修复前失效表现：begin 对已存在窗口直接 return（新 owner 无法接管）；settle 只按 threadId 关闭，旧 owner 可结算新窗口；stop 用 Set 累计多个伪 owner 标记。
- 复现步骤：创建 PendingTurnCancellations(30000) 与 createDispatchHandshake；begin(direct) 后 begin(group) 接管；用 direct 调 stop/settle 断言 pending 未标记/窗口仍在；再用 group 调 stop/settle 断言 pending 被标记后清空、dispatching=false、watchdog 只收到一次事件。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A06
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：接管、旧 owner no-op、新 owner settle 清理、watchdog 计数全部通过。

### A07 · [`01947c0`](https://github.com/ShuJ0/plan-s/commit/01947c03a61491cbaaa8e38320cbb25458515952) · fix(server): beforeAuth 异步接管时立即结束管线 (#106)

- 类别：**逻辑** · PR：[#81](https://github.com/ShuJ0/plan-s/pull/81) · 日期：2026-12-10
- 不变量／属性：beforeAuth 返回 true 表示该 hook 已接管请求，即使响应头稍后才写，createRequestPipeline 也必须立即 return：不调用 resolveAuth、不进入 router、不自动写 404。
- 修复前失效表现：beforeAuth 的 Promise 完成但尚未写头时，管线继续走鉴权与路由，导致异步接管后重复处理/覆盖响应。
- 复现步骤：注入 beforeAuth: async () => true 且不写响应；观察 resolveAuth 与 router.handle 是否被调用，并断言 res.headersSent/writableEnded 仍为 false（管线直接结束而非继续到 404）。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A07
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：gateRan=false、routerRan=false、headersSent=false、writableEnded=false。

### A08 · [`69a78ad`](https://github.com/ShuJ0/plan-s/commit/69a78ad1e49b8a82dd10b568ce77d06df85f7d84) · fix(routes): 模式不匹配时跳过该 entry，不把 null 交给 handler (#97)

- 类别：**逻辑** · PR：[#81](https://github.com/ShuJ0/plan-s/pull/81) · 日期：2026-12-09
- 不变量／属性：dispatchRoutes 对 RegExp entry 先 exec：不匹配就 continue 跳过该 entry，绝不把 null match 交给 handler；匹配时 handler 收到 RegExpExecArray（含捕获组）；字面量路径匹配时 handler 收到 null。
- 修复前失效表现：RegExp.exec 返回 null 后仍调用 handler(ctx, null)，handler 读取 match[1] 崩溃或误匹配第一个入口。
- 复现步骤：构造 [/^\/orders\/(\d+)$/, /^\/users\/(\d+)$/] 两个 GET entry，请求 /users/42；断言第一个 handler 不被调用，第二个 handler 收到数组且有 match[1]="42"；再用 /exact 字面量 entry 断言 match 为 null。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A08
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：不匹配 entry 跳过、匹配捕获数组正确、字面路径 null 正确。

### A09 · [`1b9f344`](https://github.com/ShuJ0/plan-s/commit/1b9f344cdb7b9ccda2d2c9b8322d585998991ede) · fix(linux): count t64 Provides as installed dependencies (#43)

- 类别：**逻辑** · PR：[#67](https://github.com/ShuJ0/plan-s/pull/67) · 日期：2026-12-08
- 不变量／属性：dpkgInstalledNames 从 dpkg-query 每行的 Package/Status-Abbrev/Provides 解析：仅 status 以 ii 开头计入；Package 本身与 Provides 中每个虚拟名都计入，去掉版本约束和 :any 后缀；非 ii 的 Provides 不计。missingDependencies 因此不会把 Ubuntu 24.04 t64 提供者误判为缺失。
- 修复前失效表现：smoke-linux-install 仅按声明的依赖名运行 dpkg-query -W；Ubuntu 24.04 把 libgtk-3-0/libatspi2.0-0 改名为 *t64 并由其 Provides 旧名，于是已安装仍被报缺失。
- 复现步骤：构造含 libgtk-3-0t64(ii, Provides libgtk-3-0)、libatspi2.0-0t64(ii, Provides libatspi2.0-0)、libnotify4(ii)、libsecret-1-0(rc) 的 dpkg 输出；断言 Provide 名与 :any 名被识别、rc 的 Provides 不识别、缺失依赖为空。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A09
  cd workbench && pnpm exec vitest run scripts/linux-install-acceptance.test.ts -t "counts an installed t64 package"
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：repro.ts A09 全部断言通过；linux-install-acceptance.test.ts 目标用例通过。

### A10 · [`5fc3a27`](https://github.com/ShuJ0/plan-s/commit/5fc3a279691d50b154bf41b4d0cf225eba8e45a9) · fix: 恢复 Workbench 标记识别与本地 routine 授权 (#49)

- 类别：**逻辑** · PR：[#51](https://github.com/ShuJ0/plan-s/pull/51) · 日期：2026-12-07
- 不变量／属性：Workbench 自有的 note/records 标记可被识别并防伪：escapeNotes 改写 "[Workbench assignment|report ...]" 仿冒头，defuse 拆掉伪造的 [Workbench:...] 与 [end of records]；agents blocked 的 detail 原文进入模型文本；单 owner 本地服务器 createLocalRoutineAuthors().authored() 返回 true（routine 视为本人所写）。
- 修复前失效表现：改名后 HEADER_WORDS/FORGED_START 仍只认 openmausbot/omb，Workbench 标记可被页面/消息仿造；本地 routine authored=false 导致 lent PC 拒绝授权；agents 失败只给笼统错误丢掉 detail。
- 复现步骤：1) 调 dedicated 模块：escapeNotes("[Workbench assignment ...]") 不含未转义仿冒头；defuse 去掉 "[Workbench:" 与 "[end of records]"；2) completedProposalResult({state:"blocked",detail:"team setup is unavailable..."}) 文本包含 detail 且 isError=true；3) createLocalRoutineAuthors().authored(...) === true。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A10
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：4 项子断言（标记转义、records defuse、blocked detail、本地 routine authored）全部通过。

### A11 · [`7e98e68`](https://github.com/ShuJ0/plan-s/commit/7e98e68adc75e0da9c56676c10f22645fac8d41f) · fix: 旧 npx openmausbot 服务单元仍识别为 npx 安装

- 类别：**逻辑** · PR：[#37](https://github.com/ShuJ0/plan-s/pull/37) · 日期：2026-12-07
- 不变量／属性：OMB_CLI_PREFIX 为 "npx openmausbot" 或 "npx @shuj0/workbench" 时 serverInstall 均返回 "npx"；docker/pnpm 源检出/global 判定保持不变。
- 修复前失效表现：serverInstall 仅认 "npx @shuj0/workbench"；升级后旧 service unit 仍写 "npx openmausbot"，被误判为 global 安装，更新/诊断路径错误。
- 复现步骤：调用 serverInstall(env, script, docker=()=>false)：分别传 OMB_CLI_PREFIX="npx openmausbot"、"npx @shuj0/workbench"、"docker compose ..."、script=*.ts、global npm 前缀；断言安装类型分别为 npx/npx/docker/source/global。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A11
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：5 组安装来源判定全部符合预期。

### A12 · [`7062c7c`](https://github.com/ShuJ0/plan-s/commit/7062c7c688cc9fb68257d68be0a22305d9ccbc02) · fix(176): keep method shelf prompt to engine-visible skills

- 类别：**逻辑** · PR：[#215](https://github.com/ShuJ0/plan-s/pull/215) · 日期：2026-12-15
- 不变量／属性：createMethodShelf.prompt(botId, onlySkills) 在传入引擎可见技能集合时，只保留集合内的技能条目；未传入时维持完整 prompt；burger/routine 等其他来源仍保留，不重复提示引擎看不到或已原生注入的技能。
- 修复前失效表现：methodsPrompt 接收不到本次 turn 的可见技能集合，方法架 prompt 重复列出引擎看不到/已由库注入的技能；skills-library 侧也未汇总 promptSkills 传入。
- 复现步骤：用两类技能（standup、order-audit）+ 一个 burger + 一个 routine 构造 createMethodShelf；调 prompt("b1", new Set(["standup"])) 断言含 standup/burger/routine、不含 order-audit；再调 prompt("b1") 断言未过滤时含 order-audit。
- 复现命令：

  ```sh
  cd workbench && node --experimental-strip-types ../ai-docs/evidence/180/repro.ts A12
  ```

- 当前结果（`d18628aa`，2026-12-15 Asia/Shanghai）：PASS：过滤与未过滤两组 prompt 断言全部通过。

## 5. 逻辑类但未列入 12 的项

| # | Commit | Subject | 未列入 12 的原因 |
| ---: | --- | --- | --- |
| 12 | [`5bfbf15`](https://github.com/ShuJ0/plan-s/commit/5bfbf152ac2720a9665376b7a8e5682d2f253d59) | fix(vm): 双轴 review：Lume 忽略旧 mode、空闲所有权与配置名 | Lume 用有效 mode 判定 pool、已停 VM 失去空闲停机所有权、配置返回真实后端名；三处运行时判定修正，因单 commit 混合三项且需完整 mount 状态机复现而未列入 12。 |
| 16 | [`a2fdea5`](https://github.com/ShuJ0/plan-s/commit/a2fdea5b4e54d1e4d19e7882f277f1de7d3658ea) | fix(workbench): address review of the first-run UX pass | 首轮 UX review：Simple 隐藏未渲染的 Team 入口、侧栏折叠状态诚实、校验 dsh v1 grant 形状；含行为判定但混合 UI 接线，未列入 12。 |
| 17 | [`abed11f`](https://github.com/ShuJ0/plan-s/commit/abed11f20f44bccf4f1ca969f365d26167b50266) | fix(workbench): match installed DeepSeek Harness and simplify first-run controls | 探测 DeepSeek Harness 自带 dsh CLI 与 OAuth 登录记录，简化首轮控件；环境探测/凭据判定逻辑，混合 UI 接线，未列入 12。 |
| 21 | [`bddb6ae`](https://github.com/ShuJ0/plan-s/commit/bddb6aeb0e2d322da1b4d0a1efc45051388739c1) | fix(turn): 房间握手窗口只由 handshake owner 决定 (#140) | 房间成员 turn 的握手 owner 与 operation 分离（handshakeOwner 透传）；跨 runner 参数接线与窗口所有权规则，完整复现需 room runner 集成，未列入 12。 |
| 33 | [`9987b94`](https://github.com/ShuJ0/plan-s/commit/9987b9433a94ef144b10194fffad8f03a8e297fd) | fix(ui): 侧栏菜单的裁剪 stub 改为函数声明，消除循环导入下的 TDZ | 侧栏裁剪 stub 由 const 箭头函数改为函数声明，消除循环导入下的 TDZ；初始化顺序 bug 但只在特定导入环/时序偶发，未列入 12。 |

## 6. 复跑与校验命令

```sh
# 0) 干净 clone 首次需要依赖（已装可跳过）
cd workbench && pnpm install --frozen-lockfile --ignore-scripts && cd ..

# 1) 实跑全部 12 项（Node 属性 harness + 定向 vitest）
bash ai-docs/evidence/180/run-repro.sh

# 2) 校验 61 条清单 = git 最近 61 个非 merge fix，且 docs/bug-ledger.md 与清单一致
node --experimental-strip-types ai-docs/evidence/180/ledger.ts verify

# 3) 重新生成文档与 summary.json（改清单后）
node --experimental-strip-types ai-docs/evidence/180/ledger.ts write

# 4) 手工核对样本数
git log --no-merges --grep='^fix' -i --format='%H' d18628aa | wc -l   # 72
git log --no-merges --grep='^fix' -i -61 --format='%H' d18628aa | wc -l # 61
```

## 7. 失效条件与未验证边界

- **样本会漂移**：清单锚定 `d18628aa`；main 再进 fix 后需重新采样并改 `ledger.ts` 的 `BASELINE`，不能直接复用本表。
- **PR 关联是快照**：GitHub API 的 commit→PR 关联可能随仓库改写变化；本地可复核的是 commit 与 subject。
- **仅证当前行为**：12 条 oracle 在 `d18628aa` 当前源码实跑通过；修复前失效表现来自 fix commit diff 与提交内测试，本证据包没有逐个 checkout 修复父提交跑旧代码。
- **环境替身**：A01 用 fake ACP CLI（不连真实 DeepSeek 账号）；A02 用 happy-dom（不开真实浏览器）；A04 用 fake `lume` 命令（不启真实 Lume VM）；A05 用 turn-events world。未验证真实网络/真实 VM/真实账号路径。
- **分类是审稿判断**：边界项理由已逐条写出，第三方可按 §1.2 口径复判；12 项不是“全部 bug”也不是“所有不变量”，只声称本报告列出的这 12 条可属性化。

## 附录 A：范围外更早的 11 个 fix（索引 62–72）

这些提交早于最新 61 个样本，列出以便对照 `0fbac97` 时点的 61 个 fix 计数；不计入主表汇总。检索：`git log --no-merges --grep='^fix' -i --format='%H%x09%ad%x09%s' --date=short d18628aa | tail -11`。

| # | Commit | PR | 日期 | Subject | 类别 | 理由 |
| ---: | --- | --- | --- | --- | --- | --- |
| 62 | [`e9e5b7a`](https://github.com/ShuJ0/plan-s/commit/e9e5b7a940815ea56e12431ebdad577270c6f35d) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 恢复 CODEOWNERS 的 enterprise/cloud/licensing 条目 | **wiring** | 恢复 CODEOWNERS 的 enterprise/cloud/licensing 条目；仓库元数据/评审路由接线。 |
| 63 | [`072ed76`](https://github.com/ShuJ0/plan-s/commit/072ed7631573d74eefa01d0a0b401d8395c9ea71) | [#37](https://github.com/ShuJ0/plan-s/pull/37) | 2026-12-07 | fix: 数据目录迁移改为复制并保留旧目录，显式 OMB_DATA_DIR 不迁移 | **逻辑** | 数据目录迁移改为复制并保留旧目录，显式 OMB_DATA_DIR 不迁移；迁移状态与路径不变量。 |
| 64 | [`d21759b`](https://github.com/ShuJ0/plan-s/commit/d21759bdff138e55d3f86dbcf397b4305355488c) | [#36](https://github.com/ShuJ0/plan-s/pull/36) | 2026-12-07 | fix: 显式 OMB_DATA_DIR 不触发旧目录迁移，README 记录真实测试与镜像状态 (#34) | **逻辑** | 显式 OMB_DATA_DIR 不触发旧目录迁移；数据目录选择判定（同批文档与镜像记录）。 |
| 65 | [`853e770`](https://github.com/ShuJ0/plan-s/commit/853e770bc5e185ab2f8f386cbb60e1870c567ec8) | [#36](https://github.com/ShuJ0/plan-s/pull/36) | 2026-12-07 | fix: 数据目录迁移不空启动，Linux 包名与文档对齐 (#34) | **逻辑** | 数据目录迁移不空启动；迁移失败/回滚路径保证旧数据仍可用（同批包名文档对齐）。 |
| 66 | [`4bc3165`](https://github.com/ShuJ0/plan-s/commit/4bc3165c11d58979055d13c58e25164e9346b391) | [#36](https://github.com/ShuJ0/plan-s/pull/36) | 2026-12-07 | fix: 修复品牌替换截断的译文与冠词 (#34) | **wiring** | 修复品牌替换截断的译文与冠词；i18n 文案对齐。 |
| 67 | [`d9647ed`](https://github.com/ShuJ0/plan-s/commit/d9647ed6ced5aadc4498b3418a211644cc6ea250) | [#36](https://github.com/ShuJ0/plan-s/pull/36) | 2026-12-07 | fix: 数据目录改名后的保存路径、资料目录与移动修复 (#34) | **逻辑** | 数据目录改名后的保存路径、资料目录与移动修复；路径持久化/迁移逻辑。 |
| 68 | [`665862d`](https://github.com/ShuJ0/plan-s/commit/665862dc10bdf93a4d348c84f6f81d673587470b) | [#21](https://github.com/ShuJ0/plan-s/pull/21) | 2026-12-06 | fix(shared,scripts): 内联 phone-apps/announcements/cloud-setup/cloud-send-fixture 断引用 (#13) | **wiring** | 内联恢复 phone-apps/announcements/cloud-setup/cloud-send-fixture 断引用；批量清理后的模块接线。 |
| 69 | [`e29514a`](https://github.com/ShuJ0/plan-s/commit/e29514a988043b177e7b74f9e76d7e3b4bb4962b) | [#21](https://github.com/ShuJ0/plan-s/pull/21) | 2026-12-06 | fix(shared): 在 wire.ts 内联恢复 HandoffCardFields/SignInRequestCardData/ComputerHelpRef (#13) | **wiring** | 在 wire.ts 内联恢复 HandoffCardFields/SignInRequestCardData/ComputerHelpRef；共享类型接线。 |
| 70 | [`d0672f5`](https://github.com/ShuJ0/plan-s/commit/d0672f50ebd1f93c796527ea45c00b235166c45c) | [#21](https://github.com/ShuJ0/plan-s/pull/21) | 2026-12-06 | fix(src): 恢复误删的密码库(logins/LoginForm/Bitwarden/OnePassword) live 模块 (#13) | **wiring** | 恢复误删的密码库 live 模块；模块/导入接线恢复。 |
| 71 | [`42a5e18`](https://github.com/ShuJ0/plan-s/commit/42a5e185b070790afe69fb6143e0cce5875eed9f) | [#19](https://github.com/ShuJ0/plan-s/pull/19) | 2026-12-06 | fix(server): 修复批量删除留下的括号残留（index.ts 现通过 TS 语法解析）(#11) | **wiring** | 修复批量删除遗留的括号残留，使 index.ts 通过 TS 语法解析；源码损坏修复。 |
| 72 | [`77706c6`](https://github.com/ShuJ0/plan-s/commit/77706c69fa461eb597817123a482f34abfa72f0d) | [#21](https://github.com/ShuJ0/plan-s/pull/21) | 2026-12-06 | fix(shared): 将 phone-protocol 核心协议 re-home 进 shared/ 并修复断引用 (#13) | **wiring** | 将 phone-protocol 核心协议 re-home 进 shared/ 并修复断引用；目录迁移与导入接线。 |

