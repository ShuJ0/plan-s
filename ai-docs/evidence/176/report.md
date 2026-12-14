# #176 方法架：架子 / 存 / 叫 / 上次使用

- 日期：2026-12-15（Asia/Shanghai）
- 仓库：ShuJ0/plan-s
- 基线：`main@e601b63234e248ec09d394317f405b30159cf3db`
- 分支：`ticket/176-method-shelf`
- 口径：只开 PR，不合并、不改 main；不新建第七套 store；不做卡片形态/画布卡编辑器重设计。
- 范围：沿用 v3 修正口径，把旧的「方法卡闭环」收窄并改名为「方法架」。

## 改动

- `workbench/shared/methods.ts`：方法架 wire 类型。每条方法有稳定 `handle`（`skill:<name>` / `burger:<name>` / `saved-step:<id>` / `routine:<id>` / `published-app:<pageId>`）、`kind`、`source`（`made` / `imported` / `learned`）、`lastUsedAt`、`cold`；冷阈值 60 天（`COLD_AFTER_MS`）。
- `workbench/server/methods.ts`：只读聚合现有五套 store（skills 含导入来源、saved Skill Burgers、saved steps、automations、published apps），生成方法架与 bot 聊天提示里的方法清单；提供按 handle 调用、bot 先起名的草稿/确认/取消函数。**不新建 store 文件**：存成卡走现有 learned skill staging（`stageSkillWrite` / `applyStagedSkillWrite` / `rejectStagedSkillWrite`），启用后就是普通技能；`lastUsedAt` 只写回既有 manifest / library index / saved-steps / pages 记录。
- `workbench/server/routes/methods.ts`：`GET /api/bots/:id/methods`（含 `?cold=1`）、`POST /api/bots/:id/methods/:handle/invoke`、`POST /api/bots/:id/methods/draft`、`POST /api/bots/:id/methods/draft/:id/(confirm|cancel)`。草稿 body 是 strict schema，只收 `text`（可选 `title`），**传 `category` 直接 400**。
- `workbench/server/skills.ts` / `workbench/server/skill-last-used.ts` / `workbench/server/skill-library.ts` / `workbench/shared/skill-burger/saved.ts` / `workbench/server/skill-burger/store.ts` / `workbench/server/saved-steps/store.ts` / `workbench/server/pages/store.ts`：给既有记录加可选 `lastUsedAt`，技能/多步技能按 `/name` 调用时回写，published app 从架子打开时回写，saved steps 复用既有 `touch`。`server/skills.ts` 保持在 file-size ratchet 上限内（辅助函数拆到 `server/skill-last-used.ts`）。
- `workbench/server/saved-steps/store.ts`：去掉 60 天读取时的自动过期过滤（不再自动隐藏/删除旧 recipe），改为只读的 `list()` 供方法架使用；200 条上限与写入时按最近使用裁剪仍保留，方法架自身没有任何删除动作。
- `workbench/server/host/skills-library.ts` / `workbench/server/index.ts`：`/name` 调用更新上次使用；bot 系统提示的 `skills` 段追加 Method shelf 清单（技能 `/name`、多步技能 `run_workflow`、saved steps 原请求、automation `trigger action=run_now trigger_id`、published app 地址），并只收录该回合引擎实际能看到的技能名，避免与「Also use my Claude Code skills」重复暴露（回归：`server/setup-import.e2e.test.ts` 6 passed）；`/api/bots/:id/methods*` 路由接线。
- `workbench/src/components/bot-panel/MethodsPage.tsx` + `page-registry.ts` + `pages.tsx` + `DetailsTab.tsx`：Simple/Details「我有什么」新增 Methods / 方法架 入口，进入方法架页。卡片显示类型、来源、上次使用时间、冷标记；「Cold only / 只看冷的」筛选；点卡片通过 invoke 路由调用（聊天方法派发到当前会话，automation 启动运行，published app 打开链接），**不打开画布**；「存成卡」由服务端 bot 规则先起名，展示只读名字 + 预览，用户只有「保存 / 取消」两个按钮，没有分类选择器。
- `workbench/src/locales/en.json`、`zh.json`：新增 `botPanel.page.methods` 与 `botPanel.methods.*` 中英文案；已通过 #173 `normal-mode-vocabulary` 扫描。
- 测试：`server/methods.test.ts`（9）、`server/routes/methods.test.ts`（4）、`server/methods-api.test.ts`（1，隔离 HTTP fixture 写 `api-evidence.json`）、`src/components/bot-panel/MethodsPage.dom.test.ts`（4，happy-dom 无头 DOM）、`server/skill-command.test.ts` 新增 1 条上次使用断言（共 20）；更新 `server/saved-steps/store.test.ts` 与 `page-registry.test.ts` 对应断言。

## 验收逐条

| 验收项 | 机器断言 / 无头证据 | 复跑命令（在 `workbench/` 下） |
|---|---|---|
| 架子只读现有五套 store，标来源（你做的 / 导入的 / 电脑学的）与上次使用 | `server/methods.test.ts` 断言 5 类来源全部列出：skill（`learn:`→made，GitHub/本地导入→imported）、burger→made、saved-step→learned、routine→made、published-app→made；每张卡有 `source`、`lastUsedAt`、`cold`；disabled skill 与重复 burger 不重复列出。`api-evidence.json` 的 `shelf lists saved card` 记录 fixture 真实返回 `kind:"skill", source:"made", lastUsedAt:<number>`。 | `./node_modules/.bin/vitest run server/methods.test.ts server/methods-api.test.ts` |
| 「存成卡」由 bot 先起名，用户只确认；不选分类 | `server/methods.test.ts` 断言 `proposeMethodName` 从回复生成 `weekly-report-checklist`（冲突加 `-2`，中文回退 `method-<8hex>`）；`server/routes/methods.test.ts` 断言带 `category` 的草稿请求 400；`server/methods-api.test.ts` 真实 fixture：`draft rejects category`=400、`bot names the card` 返回 `name:"weekly-report-checklist", status:"pending"`、`user confirms only` 201 且写入现有 skill store；`MethodsPage.dom.test.ts` 断言草稿面板只有两个按钮、无 `select`/radio，确认后卡片出现在架子。 | `./node_modules/.bin/vitest run server/methods.test.ts server/routes/methods.test.ts server/methods-api.test.ts src/components/bot-panel/MethodsPage.dom.test.ts` |
| 聊天里说名字可调用；从架子点可调用；不打开画布 | 聊天侧：`server/skill-command.test.ts` 新增用例断言 `/shelf-use` 更新 `lastUsedAt`；`server/methods.test.ts` 断言方法架 prompt 列出每种方法的名称与调用方式（技能 `/name`、burger `run_workflow`、saved-step 原请求、automation `trigger action=run_now trigger_id=...`、published app 地址）；`api-evidence.json` 的 `chat-by-name prompt` 证明真实 `/system-prompt` 的 skills 段含 `Method shelf` 与 `weekly-report-checklist (skill, /weekly-report-checklist)`。架子侧：`MethodsPage.dom.test.ts` 点击 skill 卡触发 invoke 并派发 `{type:"send", text:"/standup"}`、点击 published app 调用 page opener、点击 automation 显示 Started；断言 `document` 中没有 `data-panel-canvas` 且 skill 调用未打开任何页面。`server/routes/methods.test.ts` 断言 invoke 路由直接按 handle 返回 chat/routine/page 动作。 | `./node_modules/.bin/vitest run server/skill-command.test.ts server/methods.test.ts server/routes/methods.test.ts server/methods-api.test.ts src/components/bot-panel/MethodsPage.dom.test.ts` |
| 卡上显示上次使用时间；「冷」筛选可用；不做自动删除 | `MethodsPage.dom.test.ts` 断言每张卡渲染 `Last used ...` 与 `data-method-last-used` 数值，冷卡有 `data-method-cold="1"` 与冷 badge；点击 `冷` 筛选只剩冷卡，再点恢复全部；`server/methods.test.ts` 断言 `coldOnly` 只返回超过 60 天或从未使用的卡，重复读取不删除任何条目；`server/saved-steps/store.test.ts` 改为断言 60 天未用 recipe 仍保留并可 `list()`（仍保留 200 条上限），方法架无 delete 路由/调用。 | `./node_modules/.bin/vitest run src/components/bot-panel/MethodsPage.dom.test.ts server/methods.test.ts server/saved-steps/store.test.ts` |
| 不新建第七套 store；代码用 `handle` 或扩现有 skill | `shared/methods.ts` 定义 `handle` 与解析；`server/methods.ts` 从现有 store 读取、从现有 learned skill staging 保存；未新增数据文件/数据库表；`lastUsedAt` 扩展既有 `SkillManifestEntry`、`SkillLibraryEntry`、`PublishedPageRecord`，saved steps 复用既有 `lastUsedAt`，automations 复用既有 run 记录。`server/methods-api.test.ts` 验证保存后通过现有 `/api/bots/:id/skills` 同一份 skill store 可见（confirm 返回且清单列出 `skill:weekly-report-checklist`）。 | `./node_modules/.bin/vitest run server/methods.test.ts server/methods-api.test.ts`；`git diff --stat` 核对无新 store 文件 |
| 3 人冷跑只记「谁卡在同一个动作」，不作为合并门 | `ai-docs/evidence/176/cold-run.md` 如实记录：**未做（0/3 真人）**，没有招募/安排真人的条件，不编造数字。 | 见 `ai-docs/evidence/176/cold-run.md` |

## 测试与守卫结果

- 新增/相关测试：`server/methods.test.ts` 9 passed、`server/routes/methods.test.ts` 4 passed、`server/methods-api.test.ts` 1 passed、`src/components/bot-panel/MethodsPage.dom.test.ts` 4 passed、`server/skill-command.test.ts` 20 passed；连同既有回归共 **11 files / 214 tests passed**（见 `targeted-tests.txt`）；另复跑 CI 失败项 `server/setup-import.e2e.test.ts` 6 passed。
- `./node_modules/.bin/tsc -b` 与 `./node_modules/.bin/tsc -p tsconfig.server.json`：通过。
- `./node_modules/.bin/oxlint --deny-warnings .`：0 warnings / 0 errors（7591 files）。
- `node scripts/generate-locale.mjs --check`：19 languages valid（13217 English strings）。
- `node scripts/check-layer-imports.mjs`：Layer import boundaries OK（server->src=37/40, server->electron=29/53, src->electron=42/178）。
- 守卫：`file-size-ratchet`、`index-route-ratchet`、`store-read-ratchet`、`layer-import-ratchet`、`tighten-ratchets` 全部 passed。
- fixture 证据：`ai-docs/evidence/176/api-evidence.json`（运行 `server/methods-api.test.ts` 自动重写）。

## 未验项与边界（如实记录）

- **3 人冷跑未做**：见 `cold-run.md`；0/3 真人，不作合并门。
- **未在可见桌面/真实浏览器里跑 UI**：本机约束禁止操作可见桌面/GUI；无头证据口径是 happy-dom DOM 测试 + 隔离 HTTP fixture，不是真实浏览器截图或录屏。未跑 Windows。
- **bot 起名口径**：方法架「存成卡」路径由服务端确定性规则代表 bot 先起名（取回复首行至多 5 个英文词生成合法 skill 名，重名追加 `-2`；中文/无法 slug 时回落为 `method-<8位哈希>`），不调用真实模型起名；bot 自身也可继续用既有 `skill_manage create` 先起名并走既有确认卡。未在真实 DeepSeek 回合上验证模型起名文案。
- **聊天自然语言说名字**：技能/多步技能的确定性入口是既有 `/name` 与 `run_workflow`；saved steps / automations / published app 在聊天里靠系统提示中的 Method shelf 清单交给模型选择现有工具/地址执行，未做假模型真实对话冒烟。架子点击调用是确定性 HTTP invoke 路径。
- **旧记录的上次使用回退**：既有 skill 记录没有 lastUsedAt 时回退显示既有 `importedAt`，burger 回退 `savedAt`，published app 回退 `updatedAt`，routine 取最近一次 run 时间（没有 run 则为空/从未使用），saved steps 用既有 `lastUsedAt`；从架子调用后会写回精确 `lastUsedAt`（routine 通过新 run 时间体现）。这是为不造新 store 而定的读数口径。
- **自动删除边界**：saved steps 不再按 60 天过期；但既有上限（saved steps 200 条、published pages 5000 条等）仍由各自 store 在写入时执行，不属于方法架自动删除。方法架本身没有任何 delete 操作。
- **词表**：只新增 en/zh 文案并通过禁词扫描；其余 17 个语言包仍回退英文，未逐语言重译；未改 #173 词表唯一来源文件。
