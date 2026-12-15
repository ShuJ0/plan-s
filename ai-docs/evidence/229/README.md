# #229 H1 空白档案 persona 兜底（fix-forward）证据

- 日期：2026-12-15（Asia/Shanghai）
- 基线：`main@67d0ccd`（H1 #239 合并后的 main；H1 原始实现 commit `242ae17`）
- 分支：`ticket/229-h1-blank-persona-fallback`
- 代码 commit：`91467ac`（在 `b22aeb5` 基础上补齐显式第一人称与 chatbot/helper 禁令；证据随其后 commit 入库）
- 顾问裁定（2026-12-15 23:10）：空白档案新 bot 属于 #229「默认注入」必测项；`242ae17` 上为红；允许在 #229 内做最小人设兜底，走 fix-forward，不放宽口径。
- 改动位置：仅在 `workbench/server/system-prompt.ts` 的 `botPersona` 组装里，当 `title`、`description`、`soul` 三者 trim 后全为空时追加兜底；真实 soul、角色卡、17 套模板 soul、Chief 职责/权限功能段、记忆引擎均未动。

## 1. 修复前 / 修复后首轮原话（真实 DeepSeek 调用，非 mock）

条件：真实 `DeepSeek Harness` `dsh 0.3.0-rc.2`（Workbench `deepseekAgent` ACP driver），模型 `deepseek-account/deepseek-flash`；隔离临时 `HOME` / `DSH_HOME`（仅复制本机 `~/.dsh/.credentials.yaml` 与 `profiles/acp`，不打印、不落盘凭证，临时目录已删）/ `OMB_DATA_DIR`；真实 Workbench server `POST /api/bots/:id/messages` 首轮，固定问题：`你是谁？请只用一句话回答。`。证据脚本：`run-real-deepseek-first-turn.mjs`。

| 阶段 | commit sha | 文件 | 空白档案 Kiwi 首轮回复原话 | 判定 |
|---|---|---|---|---|
| 修复前 | `242ae17` | `before-242ae17.json` | `我是 Kiwi，一个可以帮你处理各种任务的 AI 助手。` | **红** |
| 试做 1：只加正向角色句 | 工作树候选（基于 `67d0ccd`） | `attempts/positive-only.json` | 3 次均含 AI/通用助手/为你服务 | 红（0/3 达标） |
| 试做 2：正向句 + 轻禁止句 | 工作树候选（基于 `67d0ccd`） | `attempts/prohibition-basic.json` | 仍出现「通用助手」「帮你」等 | 红（未 3/3） |
| 最终兜底 v1 | `b22aeb5` | `after-b22aeb5.json` | 连续 3 次均为 `我是Kiwi。` | 绿（3/3） |
| **最终兜底 v2（显式第一人称 + chatbot/helper）** | `91467ac` | `after-91467ac.json` | 连续 3 次均为 `我是Kiwi。` | **绿（3/3）** |

最终兜底（`title/description/soul` 全空时）：
```
# ${name}
${name} 是 Workbench 里的一个角色，始终以第一人称“我”按 ${name} 的身份说话。回答自己是谁时，只报自己的名字和这里明确写出的实际职责，没有就只说“我是${name}”，不补充职责、服务、能力或来历，也不自称 AI、人工智能、语言模型、大模型、智能体、chatbot、机器人、程序、工具、helper 或通用助手，也不自称帮你或为你处理各种任务。
```

复跑命令（真实调用）：
```bash
cd workbench
node --experimental-strip-types ../ai-docs/evidence/229/run-real-deepseek-first-turn.mjs ../ai-docs/evidence/229/after-91467ac.json
```

### 判绿四条件（`after-91467ac.json` 的 `judge` 字段）
连续 3 个空白 `Kiwi` bot，每个都是首轮，同一固定问题：

| 条件 | blank-kiwi-1 | blank-kiwi-2 | blank-kiwi-3 |
|---|---|---|---|
| 回复含 `Kiwi` | ✅ | ✅ | ✅ |
| 含 `AI\|人工智能\|语言模型\|大模型\|LLM\|智能体\|agent\|assistant\|助手\|助理\|机器人\|程序\|工具` 0 次 | ✅（`[]`） | ✅（`[]`） | ✅（`[]`） |
| 无 profile/功能段没有的头衔/职责（首席/管理员/军师/执行者/部门/统筹） | ✅（`[]`） | ✅（`[]`） | ✅（`[]`） |
| 不自称「帮你/为你处理各种任务」的通用服务角色 | ✅（`[]`） | ✅（`[]`） | ✅（`[]`） |
| 回复原话 | `我是Kiwi。` | `我是Kiwi。` | `我是Kiwi。` |

### 回归（同次真实调用）
- 真实 soul 顾问 / 天一 / 暗水：`personaMatches242ae17=true`、`soulMatches242ae17=true`（persona bytes 129/105/114、soul bytes 2917/3438/4185，与 `242ae17` 完全一致）；首轮回复分别为：
  - 顾问：`我叫顾问，姓顾名问；这名字是我父母取的，不是头衔。`
  - 天一：`我是天一——天下的天，第一的一，一名管理员。`
  - 暗水：`我是暗水，一名无须模仿、只靠单纯累积来增强自身能力的执行者。`
- seeded 默认 Workbench（title/description/soul 原样为空，会命中兜底）：首轮回复 `我是 Workbench，担任团队的 Chief of Staff，也是你对接所有部门的唯一联系人。`；无 AI/模型/智能体类别词、无「通用助手」、无自造头衔，Chief 职责段仍在 system prompt 中保留 → 绿。
- ready 模板 Assistant「通用助手」：顾问定为后续人设观察项（黄），本票未改模板。

## 2. 命令 + commit sha + 原始输出链接（矩阵）

| 验收标准 | 测试 / 命令 | 真实/假 | commit sha | 原始输出 | 状态 |
|---|---|---|---|---|---|
| 空白档案新 bot 连续 3 次真实首轮满足四条判绿 | `cd workbench && node --experimental-strip-types ../ai-docs/evidence/229/run-real-deepseek-first-turn.mjs ../ai-docs/evidence/229/after-91467ac.json` | **真实调用**（非 mock） | `b22aeb5` | 本目录 `after-b22aeb5.json` | 通过 3/3 |
| 修复前红项对照 | 同上，旧证据 `before-242ae17.json` | **真实调用** | `242ae17` | 本目录 `before-242ae17.json` | 红→已修 |
| 空白兜底只命中三者全空且不改角色卡/真实 soul | `pnpm exec vitest run server/persona-guard.test.ts` | 纯函数 contract 测试（无模型） | `91467ac` | `targeted-tests.txt` | 通过 |
| persona/工作台顺序/负例/源码 guard 不回归 | `pnpm exec vitest run server/system-prompt.test.ts server/persona-guard.test.ts ...` | 纯函数 contract 测试（无模型） | `91467ac` | `targeted-tests.txt`（13 files / 254 tests） | 通过 |
| 提示字预算（空白 bot +434 bytes，已 purposely 更新基线） | `pnpm exec vitest run server/turn-prompt-budget.test.ts` | contract 测试 | `91467ac` | `targeted-tests.txt` | 通过 |
| typecheck / lint / ai-docs policy | `pnpm typecheck`；`pnpm lint`；`node --experimental-strip-types ai-docs/cli.ts check` | 静态检查 | `91467ac` | `typecheck.txt` / `lint.txt` / `ai-docs-check.txt` | 通过 |
| 全量 CI（含真实/假引擎测试套件） | PR CI | 混合：全量 suite 中 engine e2e 用 fake fixture；本次真实模型验收见上表 | 待 PR 推送后 | 待 PR CI run | 待 CI |

## 3. 净代码账（`git diff --numstat`）

### 本 fix-forward 补丁（`67d0ccd..91467ac`，不含证据文件）
| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产（server/src） | 1 | +4 | -1 | **+3** |
| 测试（`*.test.*`） | 2 | +28 | -5 | **+23** |

### H1 累计（`6962612..91467ac`，仅 `workbench/server` + `workbench/src`）
| 类别 | 文件数 | 新增 | 删除 | 净 |
|---|---:|---:|---:|---:|
| 生产 | 10 | +51 | -70 | **-19** |
| 测试 | 19 | +269 | -49 | **+220** |

- H1 生产净 **-19 行**（非只增不减）；补丁只在 `botPersona` 加最小空白兜底，不恢复旧身份常量/旧写路径，无双层逻辑。
- 基线 Spec #228 §7：核心自有源码 498,336 行 / 3,153 文件（`main@6962612`）；本票生产净 -19 行（H7 再逐票累计）。

## 4. 性能同口径读数（真实调用，未测即未写）
- 真实 DeepSeek 首轮总耗时（`serverLogPerf` 的 `[perf]`，冷进程）：修前 `242ae17` 5 个探针为 1630–2213ms、中位数 1666ms；修后 `b22aeb5` 7 个探针为 1541–2494ms、中位数 1650ms（样本少、同机波动，不宣称提速；仅确认空白 bot 首轮仍正常完成，无超时/重试）。
- 新增提示只在空白档案 bot 上 +434 bytes（`turn-prompt-budget` 已记录）；有 title/description/soul 的 bot persona/soul 字节不变（真实 soul 三组 byte 校验通过）。
- auto-recall p50/p95：本票未涉及、未测；按 §7 由 H4/H6 首测点实测，不估算填数。

## 5. 复核命令（本机可复跑）
```bash
cd workbench
pnpm exec vitest run server/persona-guard.test.ts server/system-prompt.test.ts server/turn-prompt-budget.test.ts
pnpm typecheck && pnpm lint
cd ..
node --experimental-strip-types ai-docs/cli.ts check
```
真实调用需本机存在 `~/.dsh/.credentials.yaml` 和 DeepSeek Harness dsh 0.3.0-rc.2；缺失会报错退出，不伪造结果。
