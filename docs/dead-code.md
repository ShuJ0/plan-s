# 死码报告：318 个零引用 export 判定（B0-3 / #179）

- 基线：`main@dbae2e1dbd7c0564fa3ab8305c28044c293bba5f`
- 脚本：`workbench/scripts/reachability.ts`
- 机器可读：`ai-docs/evidence/179/exports.json`、`ai-docs/evidence/179/summary.json`
- 口径：零引用 = 标识符文本在扫描源码中总出现次数 ≤ 1（含注释/字符串，偏保守）；匿名 default function/class 计为一个 export；`.d.mts` 声明文件不在 export/引用扫描内；不改产品代码、不删文件（B2 才删）。

## 复跑命令

```sh
cd workbench
node --experimental-strip-types scripts/reachability.ts --out ../ai-docs/evidence/179 --doc ../docs/dead-code.md
```

## 口径与失效条件

- 统计范围：`workbench/{server,shared,src,electron,scripts,evals,cloudflare,deploy,skills,build}` 下的 `.ts/.tsx/.mjs/.js/.cjs`；排除 `node_modules`、`dist`、`.git`、`third_party`；测试/fixture 不产生 export 定义，但其文本参与引用计数。
- 失效条件：若在扫描范围之外（`.d.mts`、根配置、外部消费者、运行时动态拼名）存在按名引用，或新增入口/动态 import/registry/locale 映射，零引用与判定需要重跑；本报告不替代 B2 删除时的回归测试与逐文件审查。
- 四类覆盖：入口 57 个（package scripts / main / index.html / vite / wrangler）；动态 import 已扫描 1559 个调用点（生产 283 个）；registry 覆盖 `server/proxy-paths.ts` 的 `resolveProxy` 表、package scripts、wrangler main；locale key 覆盖 19 个语言包、13246 个 key（精确匹配 0）。
- 不把未证成死码：契约/模式导出、vendored 上游导出、兼容别名、初始化式含调用的 const、`.d.mts` 跨边界 re-export 与编译期类型断言记入「待证」。

## 汇总

- 扫描文件：7558（生产文件 3848），导出声明 23498，零引用 export **318**
- 判定：死 289 / 待证 28 / 可达 1
- 类型：function 163 / const 66 / type 79 / class 1 / reexport 2 / default 1 / interface 6
- 模块状态：动态目标（仅测试/脚本） 1 / 入口闭包内 238 / 孤儿模块（无入边） 52 / 仅类型引用（生产 7 个文件） 5 / 入口/注册表 1 / 仅测试引用模块（1 个测试文件） 6 / 仅测试引用模块（2 个测试文件） 2 / 入口闭包外（有生产入边但未从入口到达） 13

## 四类可达性证据

### 1. 入口（57 个）

- `scripts/clean.mjs` — package.json scripts.clean
- `scripts/install-git-hooks.mjs` — package.json scripts.prepare
- `scripts/check-skin-contrast.mjs` — package.json scripts.check:contrast
- `scripts/check-layer-imports.mjs` — package.json scripts.check:layers
- `scripts/doctor.mjs` — package.json scripts.dev:doctor
- `scripts/generate-locale.mjs` — package.json scripts.i18n:check
- `server/openmausbot.ts` — package.json scripts.pair
- `server/dev-server.ts` — package.json scripts.dev:server
- `scripts/mcp-server.ts` — package.json scripts.mcp
- `scripts/control-omb.ts` — package.json scripts.control:omb
- `scripts/shots.ts` — package.json scripts.shots
- `evals/runners/run-evals.ts` — package.json scripts.eval
- `scripts/prepare-cloudflared.mjs` — package.json scripts.build:cloudflared
- `scripts/bench-observation.ts` — package.json scripts.bench:observation
- `scripts/bench-persistence.ts` — package.json scripts.bench:persistence
- `scripts/bench-registry.ts` — package.json scripts.bench:registry
- `scripts/bench-runtime-reads.ts` — package.json scripts.bench:runtime-reads
- `scripts/bench-today.ts` — package.json scripts.bench:today
- `scripts/bench-browser-stream.ts` — package.json scripts.bench:browser-stream
- `scripts/bench-desktop.ts` — package.json scripts.bench:desktop
- `scripts/smoke-cua.mjs` — package.json scripts.test:cua
- `scripts/smoke-cua-container.mjs` — package.json scripts.test:cua-container
- `scripts/check-electron.mjs` — package.json scripts.check:electron
- `scripts/bundle-server.mjs` — package.json scripts.build:server
- `electron/build-speech-helper.mjs` — package.json scripts.build:speech
- `scripts/prepare-cua.mjs` — package.json scripts.build:cua
- `scripts/prepare-cua-win.mjs` — package.json scripts.build:cua:win
- `scripts/smoke-cua-win-embedded.mjs` — package.json scripts.smoke:cua-win
- `scripts/smoke-cua-win-lend.mjs` — package.json scripts.smoke:cua-win-lend
- `scripts/prepare-android-tools.mjs` — package.json scripts.build:android-tools
- `scripts/prepare-browser.mjs` — package.json scripts.build:browser
- `scripts/prepare-duckdb.mjs` — package.json scripts.build:duckdb
- `scripts/smoke-browser-bundle.mjs` — package.json scripts.smoke:browser
- `scripts/prepare-cua-linux.mjs` — package.json scripts.build:cua:linux:offline
- `scripts/bundle-updater.mjs` — package.json scripts.build:updater
- `scripts/smoke-deb-command.mjs` — package.json scripts.smoke:deb-command
- `scripts/smoke-linux-install.mjs` — package.json scripts.smoke:linux-install
- `scripts/smoke-linux-update.mjs` — package.json scripts.smoke:linux-update
- `scripts/run-linux-package-smoke.mjs` — package.json scripts.smoke:linux-package
- `scripts/smoke-cua-x11-input.mjs` — package.json scripts.smoke:cua-x11-input
- `scripts/smoke-packaged-server.mjs` — package.json scripts.test:packaged-server
- `electron/boot.mjs` — package.json main
- `src/main.tsx` — index.html
- `vite.config.ts` — vite build config
- `cloudflare/composio-broker/src/index.ts` — wrangler.jsonc main
- `server/harness-mcp-proxy.ts` — resolveProxy registry
- `server/local-computer-proxy.ts` — resolveProxy registry
- `server/container-mcp.ts` — resolveProxy registry
- `server/vps-container-mcp.ts` — resolveProxy registry
- `server/drivers/agents-proxy.ts` — resolveProxy registry
- `server/drivers/dweb-proxy.ts` — resolveProxy registry
- `server/connector-proxy.ts` — resolveProxy registry
- `server/mcp-gate.ts` — resolveProxy registry
- `server/mcp-remote-proxy.ts` — resolveProxy registry
- `server/drivers/chatgpt-plan-token-command.ts` — resolveProxy registry
- `server/hooks/omb-hook.ts` — resolveProxy registry
- `server/drivers/pi-mcp-extension.ts` — resolveProxy registry

入口类命中候选 export：server/drivers/pi-mcp-extension.ts#default。

### 2. 动态 import

扫描到 1559 个动态 import 调用点（生产 283 个）：字面量指向仓库文件 1304 个（生产 170 个，唯一目标 560 个），外部包字面量 171 个，非字面量表达式 84 个（生产 26 个）。

- 字面量仓库目标（生产）：170 处；完整列表见 `ai-docs/evidence/179/summary.json` 的 `channels.dynamicImport.productionTargets`。
- 生产非字面量表达式：`electron/cua.mjs:229` `pathToFileURL(path.join(process.resourcesPath, "cua-sdk", "cua-sdk.mjs"`；`scripts/bench-bots-serialize.ts:11` `join(repo, "server/store.ts"`；`scripts/bench-bots-serialize.ts:12` `join(repo, "server/save-batch.ts"`；`scripts/bench-start-scans.ts:43` `join(ROOT, "server", "message-db.bench-baseline.ts"`；`scripts/bench-start-scans.ts:104` `join(ROOT, "server", "procs.bench-baseline.ts"`；`scripts/smoke-approval-modes.cjs:73` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-acp-cli.ts"`；`scripts/smoke-cua-win-lend.electron.cjs:13` `pathToFileURL(join(code, file`；`scripts/smoke-cua.mjs:17` `sdk`；`scripts/smoke-linux-package.mjs:420` `new URL("../dist-server/local-computer.js", import.meta.url`；`scripts/smoke-linux-package.mjs:504` `new URL("../dist-server/local-computer.js", import.meta.url`；`scripts/verify-chat-polish.ts:41` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts"`；`scripts/verify-claude-account.ts:36` `${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../server/testing/fake-claude-cli.ts", import.meta.url`；`scripts/verify-codex-account.ts:33` `${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../server/testing/fake-codex-login-cli.ts", import.meta.url`；`scripts/verify-codex-helpers.ts:17` `${JSON.stringify(pathToFileURL(join(process.cwd(`；`scripts/verify-computer-files.ts:33` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts"`；`scripts/verify-kimi-models.ts:29` `${JSON.stringify(fake`；`scripts/verify-qwen-models.ts:36` `${JSON.stringify(fake`；`scripts/verify-rich-tables.ts:34` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts"`；`scripts/verify-routines.ts:44` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts"`；`scripts/verify-server-recovery.mjs:163` `pathToFileURL(join(output, "server/mcp-server.js"`；`scripts/verify-sidebar.ts:29` `${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../server/testing/fake-claude-cli.ts", import.meta.url`；`scripts/verify-threads.ts:49` `${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../server/testing/fake-claude-cli.ts", import.meta.url`；`server/network-connector-script.ts:15` `esbuild`；`shared/app-frame/jsx-page.ts:278` `name`；`shared/app-frame/jsx-page.ts:283` `name`；`shared/app-frame/jsx-page.ts:299` `name`
- 非字面量表达式采样（前 20）：`electron/cua.mjs:229` `pathToFileURL(path.join(process.resourcesPath, "cua-sdk", "cua-sdk.mjs"`；`electron/data-dir-lease-host.node-test.mjs:47` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:78` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:115` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:147` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:168` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:185` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:199` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:219` `${JSON.stringify(MODULE_URL`；`electron/data-dir-lease.node-test.mjs:868` `${JSON.stringify(MODULE_URL`；`electron/vendor-updater.node-test.mjs:264` `${JSON.stringify(leaseModule`；`electron/vendor-updater.node-test.mjs:280` `${JSON.stringify(leaseModule`；`scripts/bench-bots-serialize.ts:11` `join(repo, "server/store.ts"`；`scripts/bench-bots-serialize.ts:12` `join(repo, "server/save-batch.ts"`；`scripts/bench-start-scans.ts:43` `join(ROOT, "server", "message-db.bench-baseline.ts"`；`scripts/bench-start-scans.ts:104` `join(ROOT, "server", "procs.bench-baseline.ts"`；`scripts/smoke-approval-modes.cjs:73` `${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-acp-cli.ts"`；`scripts/smoke-cua-win-lend.electron.cjs:13` `pathToFileURL(join(code, file`；`scripts/smoke-cua.mjs:17` `sdk`；`scripts/smoke-linux-package.mjs:420` `new URL("../dist-server/local-computer.js", import.meta.url`
- 结论：动态 import 目标模块中的候选 export 均未被 import 消费者按名读取；动态 import 类命中候选 export 为 **0**。

### 3. registry

proxy 注册表（`resolveProxy`）12 条：

- `server/harness-mcp-proxy.ts` ← `server/proxy-paths.ts:14`
- `server/local-computer-proxy.ts` ← `server/proxy-paths.ts:15`
- `server/container-mcp.ts` ← `server/proxy-paths.ts:16`
- `server/vps-container-mcp.ts` ← `server/proxy-paths.ts:17`
- `server/drivers/agents-proxy.ts` ← `server/proxy-paths.ts:18`
- `server/drivers/dweb-proxy.ts` ← `server/proxy-paths.ts:19`
- `server/connector-proxy.ts` ← `server/proxy-paths.ts:20`
- `server/mcp-gate.ts` ← `server/proxy-paths.ts:21`
- `server/mcp-remote-proxy.ts` ← `server/proxy-paths.ts:22`
- `server/drivers/chatgpt-plan-token-command.ts` ← `server/proxy-paths.ts:23`
- `server/hooks/omb-hook.ts` ← `server/proxy-paths.ts:24`
- `server/drivers/pi-mcp-extension.ts` ← `server/proxy-paths.ts:25`

命中候选 export：server/drivers/pi-mcp-extension.ts#default。

### 4. locale key

语言包 19 个，key 总数 13246；候选名与 key 精确匹配 0 个；仅单词段巧合 1 个（privateNetwork，不是 key 引用）。locale key 类命中候选 export 为 **0**。

## 318 条逐项判定

| ID | 文件:行 | 符号 | 类型 | 判定 | 通道 | 模块状态 | 证据 |
|---|---|---|---|---|---|---|---|
| E001 | `cloudflare/composio-broker/src/test-harness.ts:302` | `streamedBody` | function | 死 | 无 | 动态目标（仅测试/脚本） | zero-ref=1 (declaration only); inbound=0; dynamic-import-target=server/testing/broker-fake.ts:9 (new URL); registry/locale hit=0; declaration has no side-effect initializer |
| E002 | `cloudflare/composio-broker/src/triggers.ts:118` | `forgetTriggerTypes` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E003 | `electron/always-on-home.mjs:8` | `ALWAYS_ON_FILE` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E004 | `electron/browser-pane-identity.mjs:7` | `PANE_IDENTITY_MODES` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E005 | `electron/companion-e2e.mjs:6` | `LEGACY_DEVICE_WINDOW_MS` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E006 | `electron/companion.mjs:70` | `companionKeepAwakeAtRest` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=electron/companion-browser.node-test.mjs:30 (new URL),electron/companion-revoke.node-test.mjs:9 (new URL); registry/locale hit=0; declaration has no side-effect initializer |
| E007 | `electron/companion.mjs:104` | `dismissCompanionNotice` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=electron/companion-browser.node-test.mjs:30 (new URL),electron/companion-revoke.node-test.mjs:9 (new URL); registry/locale hit=0; declaration has no side-effect initializer |
| E008 | `electron/own-home-main.mjs:13` | `OWNER_KNOWN_MS` | const | 待证 | 无（契约/边界） | 入口闭包内 | Also declared in the matching electron/*.d.mts ambient contract (outside the export/ref scan). Zero runtime refs in scanned source; declaration boundary keeps it pending. \| zero-ref=1 \| module=入口闭包内 |
| E009 | `electron/own-home-main.mjs:15` | `OWNER_RETRY_MS` | const | 待证 | 无（契约/边界） | 入口闭包内 | Also declared in the matching electron/*.d.mts ambient contract (outside the export/ref scan). Zero runtime refs in scanned source; declaration boundary keeps it pending. \| zero-ref=1 \| module=入口闭包内 |
| E010 | `electron/own-home-main.mjs:61` | `openServerSession` | function | 待证 | 无（契约/边界） | 入口闭包内 | Also declared in the matching electron/*.d.mts ambient contract (outside the export/ref scan). Zero runtime refs in scanned source; declaration boundary keeps it pending. \| zero-ref=1 \| module=入口闭包内 |
| E011 | `electron/own-places.mjs:21` | `PLACES_SEEN_FILE` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E012 | `electron/own-places.mjs:104` | `createOwnPlaces` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E013 | `electron/own-places.mjs:332` | `placesSeenFile` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E014 | `electron/place-look.mjs:62` | `railPaint` | const | 待证 | 无（契约/边界） | 入口闭包内 | Also declared in the matching electron/*.d.mts ambient contract (outside the export/ref scan). Zero runtime refs in scanned source; declaration boundary keeps it pending. \| zero-ref=1 \| module=入口闭包内 |
| E015 | `electron/start-place.mjs:22` | `openStartPlace` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E016 | `electron/updater.mjs:144` | `sendUpdaterState` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=electron/fixtures/updater-handoff.cjs:23; registry/locale hit=0; declaration has no side-effect initializer |
| E017 | `evals/types.ts:162` | `ScriptedTurn` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E018 | `evals/types.ts:163` | `FixtureSkill` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E019 | `evals/types.ts:164` | `ScenarioBot` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E020 | `scripts/linux-install-acceptance.mjs:18` | `LEGACY_DATA_FOLDER` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E021 | `scripts/mascot-bodies/diwali.ts:124` | `DIWALI` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E022 | `scripts/mascot-bodies/halloween.ts:79` | `HALLOWEEN` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E023 | `scripts/mascot-bodies/solve.ts:38` | `buildClouds` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E024 | `scripts/mascot-bodies/solve.ts:108` | `maxScaleAt` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E025 | `server/ask-routing.ts:59` | `AskRouting` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E026 | `server/auto-vm-claims.ts:93` | `reclaimAutoVm` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E027 | `server/automation-reports.ts:415` | `AutomationReports` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E028 | `server/board/dispatcher.ts:235` | `BoardDispatcher` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E029 | `server/board/wiring.ts:217` | `TeamBoard` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E030 | `server/bot-api-fence.ts:23` | `BOT_API_ENGINE_REFUSAL` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E031 | `server/bot-link/far-side.ts:160` | `LinkLimits` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E032 | `server/bot-package.ts:39` | `isBotPackage` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E033 | `server/browser-engine.ts:728` | `agentBrowserBinaryExists` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=17; dynamic-import-target=scripts/smoke-browser-bundle.mjs:269,server/cli.ts:573; registry/locale hit=0; declaration has no side-effect initializer |
| E034 | `server/browser-sites.ts:232` | `writeSignIns` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=7; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E035 | `server/browser/backends.ts:254` | `ConnectedBackend` | class | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E036 | `server/browser/chrome/host-setup.ts:67` | `DEBIAN_PACKAGES` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E037 | `server/browser/memory-ceiling.ts:261` | `BrowserCeiling` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E038 | `server/cli-phone-setup.ts:34` | `runPhoneSetup` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E039 | `server/cli-phone-setup.ts:115` | `phonePairingInstructions` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E040 | `server/cloud-backend.ts:51` | `boatAccountResourceChangeError` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E041 | `server/cloud-computer-provider.ts:340` | `getCloudComputerProvider` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=10; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E042 | `server/cloud-computer-provider.ts:352` | `configureCloudComputerProvider` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=10; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E043 | `server/cloud-team-admin.ts:8` | `CLOUD_TEAM_ADMIN_PATH` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E044 | `server/cloud-team-admin.ts:70` | `teamAdminSummary` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E045 | `server/cloud-team.ts:46` | `teamMemberEmail` | function | 死 | 无 | 仅类型引用（生产 7 个文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E046 | `server/cloud-team.ts:50` | `parseMemberClaim` | function | 死 | 无 | 仅类型引用（生产 7 个文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E047 | `server/cloud-team.ts:65` | `personalConnectionRefusal` | function | 死 | 无 | 仅类型引用（生产 7 个文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E048 | `server/cloud-team.ts:70` | `personalMoveRefusal` | function | 死 | 无 | 仅类型引用（生产 7 个文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E049 | `server/cloud-team.ts:75` | `memberLoginRefusal` | function | 死 | 无 | 仅类型引用（生产 7 个文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E050 | `server/composio-share.ts:75` | `composioIdentity` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E051 | `server/composio-share.ts:88` | `composioShareCode` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E052 | `server/composio-share.ts:98` | `adoptComposioShare` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E053 | `server/composio-share.ts:108` | `adoptOwnComposio` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E054 | `server/connected-reads.ts:101` | `isAddress` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E055 | `server/connection-health.ts:171` | `ConnectionHealth` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E056 | `server/data-dir-lease.ts:13` | `DelegatedDataDirLease` | reexport | 待证 | 无（契约/边界） | 入口闭包内 | Re-export of a type declared in electron/data-dir-lease.d.mts (declaration file boundary; .d.mts is outside the export scan). No in-repo consumer of this alias; cannot prove dead without checking ambient type contract. \| zero-ref=1 \| module=入口闭包内 |
| E057 | `server/data-dir-lease.ts:13` | `OwnedDataDirLease` | reexport | 待证 | 无（契约/边界） | 入口闭包内 | Re-export of a type declared in electron/data-dir-lease.d.mts (declaration file boundary; .d.mts is outside the export scan). No in-repo consumer of this alias; cannot prove dead without checking ambient type contract. \| zero-ref=1 \| module=入口闭包内 |
| E058 | `server/data-format.ts:46` | `folderDataFormat` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E059 | `server/data/sheet.ts:11` | `sheetFile` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E060 | `server/decider/inbox-triage.ts:12` | `InboxVerdict` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E061 | `server/decider/index.ts:182` | `DECIDER_KEY_REJECTED` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=7; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E062 | `server/default-bot.ts:71` | `forgetDefaultBot` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E063 | `server/default-bot.ts:156` | `takeArrivingDefaultBot` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E064 | `server/desktop-updates.ts:227` | `LocalVmUpdater` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E065 | `server/devs-report-send.ts:77` | `devsReportSender` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E066 | `server/done-notice.ts:38` | `DoneNotice` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E067 | `server/drivers/acp/opencode-go.ts:359` | `resetOpenCodeGoModelCache` | const | 待证 | 无（契约/边界） | 入口闭包内 | Compatibility alias of a live OpenCode export; zero in-repo refs, but alias export may exist for an external/older caller. \| zero-ref=1 \| module=入口闭包内 |
| E068 | `server/drivers/acp/opencode-go.ts:880` | `classifyOpenCodeGoError` | const | 待证 | 无（契约/边界） | 入口闭包内 | Compatibility alias of a live OpenCode export; zero in-repo refs, but alias export may exist for an external/older caller. \| zero-ref=1 \| module=入口闭包内 |
| E069 | `server/drivers/acp/opencode-go.ts:917` | `createOpenCodeGoDriver` | const | 待证 | 无（契约/边界） | 入口闭包内 | Compatibility alias of a live OpenCode export; zero in-repo refs, but alias export may exist for an external/older caller. \| zero-ref=1 \| module=入口闭包内 |
| E070 | `server/drivers/acp/opencode-go.ts:919` | `OpenCodeGoDriver` | const | 待证 | 无（契约/边界） | 入口闭包内 | Compatibility alias of a live OpenCode export; zero in-repo refs, but alias export may exist for an external/older caller. \| zero-ref=1 \| module=入口闭包内 |
| E071 | `server/drivers/grok-build/account.ts:78` | `readGrokBuildEmail` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E072 | `server/drivers/pi-mcp-extension.ts:613` | `default` | default | 可达 | 入口+registry | 入口/注册表 | SPAWNED_PROXIES.piMcpExtension = resolveProxy("drivers/pi-mcp-extension") (server/proxy-paths.ts:25) → PiDriver passes it as `-e` (server/drivers/pi.ts:409); scripts/bundle-server.mjs:215 bundles it as a plugin entry. The default export is Pi's extension entry contract. |
| E073 | `server/drivers/session-idle.ts:22` | `IdleScope` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E074 | `server/email/host.ts:241` | `EmailHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E075 | `server/engine-prestart.ts:229` | `EnginePrestart` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E076 | `server/event-loop-stalls.ts:70` | `eventLoopStalls` | const | 死 | 无 | 仅测试引用模块（1 个测试文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E077 | `server/host/acting-person.ts:179` | `ActingPeople` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E078 | `server/host/bitwarden-vault.ts:407` | `isBitwardenLoginId` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E079 | `server/host/bot-link-rooms.ts:347` | `LinkedRooms` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E080 | `server/host/browser-daemons.ts:96` | `BrowserDaemons` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E081 | `server/host/check-work.ts:360` | `CheckWorkHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E082 | `server/host/chief-rooms.ts:63` | `ChiefRooms` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E083 | `server/host/cloud-team-host.ts:241` | `CloudTeamHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E084 | `server/host/connection-health-host.ts:293` | `ConnectionHealthHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E085 | `server/host/connector-cards.ts:92` | `ConnectorCards` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E086 | `server/host/default-watch.ts:13` | `watchAsMade` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E087 | `server/host/first-hour.ts:681` | `FirstHour` | type | 死 | 无 | 仅测试引用模块（1 个测试文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E088 | `server/host/handoff-requests.ts:12` | `HandoffTarget` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E089 | `server/host/helper-suggestion.ts:96` | `HelperSuggestion` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E090 | `server/host/linked-roster.ts:205` | `LinkedRoster` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E091 | `server/host/mcp-sign-in-cards.ts:302` | `McpSignInCards` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E092 | `server/host/mcp-url-checks.ts:198` | `McpUrlChecks` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E093 | `server/host/member-own-bot.ts:20` | `createMemberOwnBot` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E094 | `server/host/no-terminal.ts:143` | `NoTerminal` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E095 | `server/host/person-first.ts:181` | `PersonFirst` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E096 | `server/host/person-languages.ts:86` | `PersonLanguages` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E097 | `server/host/person-preference.ts:40` | `PersonPreference` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E098 | `server/host/person-waits.ts:191` | `PersonWaits` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E099 | `server/host/proactive.ts:306` | `Proactive` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E100 | `server/host/refused-handoffs.ts:109` | `RefusedHandoffs` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E101 | `server/host/refused-lending.ts:87` | `RefusedLending` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E102 | `server/host/room-limit-takeover.ts:52` | `RoomLimitTakeover` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E103 | `server/host/routine-holds-host.ts:127` | `RoutineHoldsHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E104 | `server/host/setup-recovered.ts:50` | `SetupRecovery` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E105 | `server/host/share-github-access.ts:39` | `ShareGithubAccess` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E106 | `server/host/sign-in-resume.ts:263` | `SignInResume` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E107 | `server/host/team-files.ts:89` | `teamFileName` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E108 | `server/host/team-files.ts:439` | `TeamFiles` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E109 | `server/host/team-messages.ts:590` | `TeamMessages` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E110 | `server/host/team-owners.ts:71` | `TeamOwners` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E111 | `server/host/team-presence-host.ts:134` | `TeamPresenceHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E112 | `server/host/vault-readers.ts:27` | `VaultReaders` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E113 | `server/host/warm-summary-host.ts:249` | `WarmSummaryHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E114 | `server/hosted-contract.ts:10` | `HOSTED_CONTRACT_ERROR` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E115 | `server/hosted-contract.ts:13` | `hostedContractCompatible` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E116 | `server/image-generation.ts:335` | `primaryImageSlot` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E117 | `server/lent-clone.ts:127` | `LentClones` | type | 死 | 无 | 仅测试引用模块（2 个测试文件） | zero-ref=1 (declaration only); test-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E118 | `server/mcp-health.ts:194` | `McpHealth` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E119 | `server/mcp-oauth-store.ts:46` | `parseMcpOAuthRecord` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E120 | `server/meetings/routes.ts:157` | `MEETING_ROUTES` | const | 待证 | 无（初始化式含调用） | 入口闭包内 | Const initializer contains a call/new (module-evaluation side effect not proven safe) \| zero-ref=1 \| module=入口闭包内 |
| E121 | `server/memory-journal.ts:235` | `adoptMemoryJournal` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=10; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E122 | `server/message-db.ts:455` | `threadHeads` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=30; dynamic-import-target=scripts/bench-persistence.ts:19,scripts/bench-start-scans.ts:82; registry/locale hit=0; declaration has no side-effect initializer |
| E123 | `server/message-db.ts:462` | `threadRowsFrom` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=30; dynamic-import-target=scripts/bench-persistence.ts:19,scripts/bench-start-scans.ts:82; registry/locale hit=0; declaration has no side-effect initializer |
| E124 | `server/message-db.ts:470` | `threadRowNumbers` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=30; dynamic-import-target=scripts/bench-persistence.ts:19,scripts/bench-start-scans.ts:82; registry/locale hit=0; declaration has no side-effect initializer |
| E125 | `server/model-manifest/schema.ts:103` | `ManifestModel` | type | 待证 | 无（契约/边界） | 入口闭包内 | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=入口闭包内 |
| E126 | `server/new-bot-sharing.ts:27` | `sharedAsMaker` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E127 | `server/onepassword.ts:183` | `isOnePasswordLoginId` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E128 | `server/package-export.ts:758` | `PRESET_TOO_LARGE_MESSAGE` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic-import-target=server/package-import.test.ts:117,server/presets.test.ts:27; registry/locale hit=0; declaration has no side-effect initializer |
| E129 | `server/page-files.ts:204` | `PageFiles` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E130 | `server/pages/owner-links.ts:233` | `OwnerPageLinks` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E131 | `server/peer-roster.ts:233` | `reachesInAudience` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=38; dynamic-import-target=server/peer-roster.test.ts:633,server/peer-roster.test.ts:642; registry/locale hit=0; declaration has no side-effect initializer |
| E132 | `server/perf/day-ledger.ts:138` | `DayLedger` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E133 | `server/perf/diagnose-walk.ts:63` | `diagnoseWalk` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E134 | `server/perf/launch-report.ts:59` | `LaunchHealth` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E135 | `server/perf/perf-host.ts:194` | `PerfHost` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E136 | `server/perf/storage-history.ts:66` | `StorageHistory` | type | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E137 | `server/perf/storage-history.ts:67` | `DIAGNOSE_GROWTH_WINDOWS` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E138 | `server/perf/storage-measure.ts:58` | `StorageMeasure` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E139 | `server/profile-learned.ts:145` | `learnedState` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E140 | `server/profile-learned.ts:152` | `adoptLearned` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E141 | `server/published-teams.ts:43` | `readPublishedTeam` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E142 | `server/published-teams.ts:47` | `writePublishedTeam` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E143 | `server/read-and-draft.ts:188` | `ReadAndDraft` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E144 | `server/research.ts:203` | `ResearchAvailability` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E145 | `server/room-turn-level.ts:4` | `RoomTurnLevels` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E146 | `server/routes/update-check.ts:65` | `serverUpdateChecker` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E147 | `server/section-context.ts:166` | `sectionMemoryKey` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic-import-target=server/org-library.test.ts:84,server/package-import.test.ts:21; registry/locale hit=0; declaration has no side-effect initializer |
| E148 | `server/section-context.ts:171` | `ensureSectionMemoryKey` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic-import-target=server/org-library.test.ts:84,server/package-import.test.ts:21; registry/locale hit=0; declaration has no side-effect initializer |
| E149 | `server/setup-import.ts:424` | `claudeCodeSkillInputs` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E150 | `server/share-github.ts:108` | `fetchGithubFolder` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E151 | `server/sign-in-mail.ts:56` | `createSignInMail` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E152 | `server/skill-burger/edit.ts:150` | `EditUndo` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E153 | `server/skill-burger/run-state.ts:73` | `RunStates` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E154 | `server/skill-burger/runs.ts:166` | `SkillBurgerRuns` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E155 | `server/skills-for-all-bots.ts:120` | `readAllBotsSkill` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=server/skills-for-all-bots.test.ts:13; registry/locale hit=0; declaration has no side-effect initializer |
| E156 | `server/store.ts:100` | `taskWireProjectionIsExact` | const | 待证 | 无（契约/边界） | 入口闭包内 | Compile-time exact-projection witness (TaskWireProjectionIsExact = AssertExact & AssertSameKeys); zero runtime refs, but deleting it drops the compile-time wire contract assertion. \| zero-ref=1 \| module=入口闭包内 |
| E157 | `server/tailscale.ts:144` | `tailscaleNetwork` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E158 | `server/team-manifest.ts:248` | `createTeamManifest` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=server/package-import.test.ts:248; registry/locale hit=0; declaration has no side-effect initializer |
| E159 | `server/team-presence-types.ts:10` | `PresenceHereBody` | interface | 待证 | 无（契约/边界） | 入口闭包内 | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=入口闭包内 |
| E160 | `server/team-presence.ts:200` | `TeamPresence` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E161 | `server/team-setup.ts:69` | `teamSetupDecisionText` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E162 | `server/team-tiers.ts:18` | `setTeamTiers` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E163 | `server/tested-ai.ts:346` | `TestedAi` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E164 | `server/thread-notes.ts:21` | `MemoryScopeChoice` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E165 | `server/tool-budgets.ts:18` | `forgetToolBudgets` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E166 | `server/usage-trace/service.ts:83` | `TraceService` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E167 | `server/warm-summary.ts:256` | `WarmSummaries` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E168 | `server/workspace-backup.ts:661` | `stagedWorkspaceData` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic-import-target=scripts/bench-workspace-maintenance.ts:16; registry/locale hit=0; declaration has no side-effect initializer |
| E169 | `server/workspace.ts:497` | `writeMemoryLog` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=28; dynamic-import-target=scripts/bench-workspace-maintenance.ts:15,server/grok-move.test.ts:19; registry/locale hit=0; declaration has no side-effect initializer |
| E170 | `server/your-computer-consent.ts:40` | `yourComputerDeclined` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E171 | `shared/app-settings.ts:69` | `WINDOW_PREF_IDS` | const | 待证 | 无（初始化式含调用） | 入口闭包内 | Const initializer contains a call/new (module-evaluation side effect not proven safe) \| zero-ref=1 \| module=入口闭包内 |
| E172 | `shared/app-triggers.ts:157` | `GMAIL_NEW_MESSAGE` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E173 | `shared/board.ts:9` | `BOARD_SETTLED_STATES` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E174 | `shared/board.ts:101` | `BoardItemCreateBody` | interface | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E175 | `shared/board.ts:112` | `BoardItemPatchBody` | interface | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E176 | `shared/board.ts:128` | `BoardItemResponse` | interface | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E177 | `shared/bot-access.ts:8` | `GRANTED_LEVELS` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=12; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E178 | `shared/bot-access.ts:37` | `isAccessLevel` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=12; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E179 | `shared/bot-access.ts:78` | `ACCESS_REQUEST_OPTIONS` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=12; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E180 | `shared/carved-bodies.ts:14` | `HalloweenBodyId` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E181 | `shared/carved-bodies.ts:19` | `DiwaliBodyId` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E182 | `shared/data-surface.ts:6` | `DataToolName` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=13; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E183 | `shared/data-surface.ts:254` | `DATA_PANEL_VIEW` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=13; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E184 | `shared/department-reach.ts:57` | `teamRuleWall` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E185 | `shared/department-reach.ts:68` | `worksAlsoWith` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E186 | `shared/grok-link.ts:60` | `ToDesktop` | type | 待证 | 无（契约/边界） | 入口闭包内 | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=入口闭包内 |
| E187 | `shared/open-bot-avatar/color.ts:55` | `autoEyeColor` | function | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E188 | `shared/open-bot-avatar/examples.ts:110` | `getExample` | function | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E189 | `shared/open-bot-avatar/render.ts:248` | `projectPoint` | function | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E190 | `shared/open-bot-avatar/validate.ts:58` | `RECESS_MAX_AREA` | const | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E191 | `shared/open-bot-avatar/volume.ts:132` | `insideDistance` | function | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E192 | `shared/open-bot-avatar/volume.ts:137` | `erosionAt` | function | 待证 | 无（契约/边界） | 入口闭包内 | Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven. \| zero-ref=1 \| module=入口闭包内 |
| E193 | `shared/package-format.ts:493` | `PackageAvatar` | type | 待证 | 无（契约/边界） | 入口闭包内 | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=入口闭包内 |
| E194 | `shared/provider-icon.ts:14` | `PROVIDER_ICON_MEDIA_TYPES` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E195 | `shared/release-notes.ts:21` | `RELEASES_SCHEMA_FILE` | const | 待证 | 无（契约/边界） | 仅测试引用模块（1 个测试文件） | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=仅测试引用模块（1 个测试文件） |
| E196 | `shared/release-notes.ts:142` | `releasesJsonSchema` | function | 待证 | 无（契约/边界） | 仅测试引用模块（1 个测试文件） | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=仅测试引用模块（1 个测试文件） |
| E197 | `shared/routine-schedule-schema.ts:39` | `storedLimitResetAtSchema` | const | 待证 | 无（初始化式含调用） | 入口闭包内 | Const initializer contains a call/new (module-evaluation side effect not proven safe) \| zero-ref=1 \| module=入口闭包内 |
| E198 | `shared/share-card.ts:101` | `TEMPLATE_SHARE_MESSAGE` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E199 | `shared/widget.ts:10` | `WIDGET_VERSION` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=17; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E200 | `shared/widget.ts:66` | `isThreadAction` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=17; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E201 | `shared/wire.ts:964` | `BotAssignedSkillsWire` | interface | 待证 | 无（契约/边界） | 入口闭包内 | Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically. \| zero-ref=1 \| module=入口闭包内 |
| E202 | `src/components/AccountMenu.tsx:42` | `useSheetOffered` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E203 | `src/components/AppSettingsRows.tsx:142` | `NewBotDefaultsRow` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E204 | `src/components/AppSettingsRows.tsx:271` | `AdvancedModeRow` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E205 | `src/components/avatar-editing.tsx:25` | `CROP_LABEL` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=src/components/BotSettingsDialog.simple.test.ts:150; registry/locale hit=0; declaration has no side-effect initializer |
| E206 | `src/components/Avatar.tsx:26` | `EYE_SCALE` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=69; dynamic-import-target=src/components/ProfileSettings.test.ts:17; registry/locale hit=0; declaration has no side-effect initializer |
| E207 | `src/components/Avatar.tsx:27` | `MOUTH_WEIGHT` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=69; dynamic-import-target=src/components/ProfileSettings.test.ts:17; registry/locale hit=0; declaration has no side-effect initializer |
| E208 | `src/components/bot-panel/rows.tsx:24` | `chipCls` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=27; dynamic-import-target=src/components/BotSettingsDialog.simple.test.ts:139; registry/locale hit=0; declaration has no side-effect initializer |
| E209 | `src/components/bot-panel/rows.tsx:39` | `LabelAction` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=27; dynamic-import-target=src/components/BotSettingsDialog.simple.test.ts:139; registry/locale hit=0; declaration has no side-effect initializer |
| E210 | `src/components/bot-settings/ManagedTeamsSettings.tsx:4` | `ManagedTeamsSettings` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E211 | `src/components/DepartmentDefaultsDialog.tsx:14` | `DepartmentDefaultsDialog` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E212 | `src/components/devices/AccessList.tsx:26` | `AccessList` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E213 | `src/components/devices/CodeCard.tsx:65` | `PhoneCodeInline` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E214 | `src/components/devices/device-parts.tsx:32` | `needsFirst` | const | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E215 | `src/components/devices/device-words.ts:66` | `sshAliasOfAnchor` | const | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E216 | `src/components/devices/device-words.ts:72` | `networkLine` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E217 | `src/components/devices/DeviceMap.tsx:16` | `overrideDeviceMap` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E218 | `src/components/devices/DeviceMap.tsx:19` | `deviceMapShown` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E219 | `src/components/devices/DeviceMap.tsx:99` | `DeviceMap` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E220 | `src/components/devices/DeviceRows.tsx:138` | `HereSection` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E221 | `src/components/devices/DeviceRows.tsx:162` | `DevicesAttention` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E222 | `src/components/devices/DeviceRows.tsx:198` | `DevicesNotice` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E223 | `src/components/devices/DeviceRows.tsx:212` | `GroupSection` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E224 | `src/components/devices/PairCodePanel.tsx:24` | `SERVER_COMMANDS` | const | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E225 | `src/components/devices/UpdateAll.tsx:111` | `useUpdateAllOnPage` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E226 | `src/components/DeviceSignIn.tsx:114` | `codexDeviceLink` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E227 | `src/components/DiscordIcon.tsx:1` | `DiscordIcon` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E228 | `src/components/EngineLiveCheck.tsx:15` | `useEngineLiveCheck` | function | 死 | 无 | 仅测试引用模块（1 个测试文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E229 | `src/components/EngineSetup.tsx:279` | `runsAntigravityCli` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=12; dynamic-import-target=src/components/ModelPicker.simple.test.ts:59; registry/locale hit=0; declaration has no side-effect initializer |
| E230 | `src/components/GrokMovePopup.tsx:16` | `reportGrokMovePopup` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E231 | `src/components/inbox/inbox-view.ts:53` | `inboxFixes` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E232 | `src/components/MapComposer.tsx:19` | `MapComposer` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E233 | `src/components/ModelgoOffer.tsx:16` | `ModelgoOfferCard` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E234 | `src/components/MoveToMyCloud.tsx:35` | `MoveChooser` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E235 | `src/components/MoveToMyCloud.tsx:183` | `BotMoveLine` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E236 | `src/components/onboarding/beats/shared.tsx:5` | `BeatProps` | interface | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E237 | `src/components/onboarding/beats/shared.tsx:15` | `staggerIndex` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E238 | `src/components/onboarding/beats/shared.tsx:19` | `PrimaryButton` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E239 | `src/components/onboarding/beats/shared.tsx:38` | `QuietButton` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E240 | `src/components/onboarding/view-transition.ts:4` | `withViewTransition` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E241 | `src/components/OpenClawMark.tsx:9` | `OpenClawMark` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E242 | `src/components/OpenFilesButton.tsx:4` | `OpenFilesButton` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E243 | `src/components/ProfileSettings.tsx:224` | `ProfileSummaryRow` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic-import-target=src/components/ProfileSettings.test.ts:16; registry/locale hit=0; declaration has no side-effect initializer |
| E244 | `src/components/RoutineCalendarPage.tsx:86` | `RoutinesLayout` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=src/components/RoutineCalendarPage.dialogs.test.ts:26,src/components/RoutineCalendarPage.simple.test.ts:43; registry/locale hit=0; declaration has no side-effect initializer |
| E245 | `src/components/settings/account-summary.ts:23` | `useYou` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E246 | `src/components/settings/plan-parts.tsx:9` | `SpentRow` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E247 | `src/components/SidebarProfileMenu.tsx:272` | `useCloudPhoneDestination` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E248 | `src/components/SidebarProfileMenu.tsx:276` | `selectPhoneDestination` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E249 | `src/components/SignInRequestCard.tsx:204` | `SignInBanner` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic-import-target=src/components/HandoffCard.dom.test.ts:9,src/components/bot-buttons.test.ts:25; registry/locale hit=0; declaration has no side-effect initializer |
| E250 | `src/components/unread-notice.ts:40` | `useUnreadHold` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E251 | `src/components/widget/WidgetControls.tsx:131` | `WidgetFieldControl` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E252 | `src/lib/app-links.ts:18` | `teamAdminPage` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=38; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E253 | `src/lib/bot-computers.ts:12` | `botComputerFor` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E254 | `src/lib/bot-limit.ts:29` | `useBotLimitOpen` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=8; dynamic-import-target=src/components/ReadyBotGallery.test.ts:101,src/state/bot-limit-actions.test.ts:27; registry/locale hit=0; declaration has no side-effect initializer |
| E255 | `src/lib/browser-stream-client.ts:83` | `previewStreamControlLabel` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic-import-target=server/browser/chrome/host-setup.test.ts:29 (new URL); registry/locale hit=0; declaration has no side-effect initializer |
| E256 | `src/lib/company-models.ts:4` | `CompanyProviderId` | type | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E257 | `src/lib/composer-attachments.ts:718` | `splitAttachedImages` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=31; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E258 | `src/lib/computer-control.ts:31` | `transitionBrowserControlLease` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E259 | `src/lib/computer-control.ts:52` | `heldComputerControlBotIds` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E260 | `src/lib/corner-popup.ts:6` | `cornerPopupWaits` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E261 | `src/lib/department-api.ts:5` | `fetchDepartmentMeta` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E262 | `src/lib/devices.ts:345` | `privateNetwork` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E263 | `src/lib/drafts.ts:331` | `leadComposerDraft` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=11; dynamic-import-target=src/components/ChatView.render-count.test.ts:12,src/components/MediaCard.dom.test.ts:69; registry/locale hit=0; declaration has no side-effect initializer |
| E264 | `src/lib/e2e/relay-link.ts:68` | `pairThroughRelay` | function | 死 | 无 | 仅测试引用模块（2 个测试文件） | zero-ref=1 (declaration only); test-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E265 | `src/lib/e2e/websocket.ts:279` | `streamWebSocket` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E266 | `src/lib/local-app-install.ts:73` | `isOnDesktop` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=src/components/published-apps/LocalApps.test.ts:31; registry/locale hit=0; declaration has no side-effect initializer |
| E267 | `src/lib/logins.ts:12` | `listLogins` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=5; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E268 | `src/lib/map-browsing.ts:45` | `useMapBrowsing` | function | 死 | 无 | 仅测试引用模块（1 个测试文件） | zero-ref=1 (declaration only); test-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E269 | `src/lib/map-computers.ts:24` | `teamComputersFor` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E270 | `src/lib/map-computers.ts:53` | `useMapComputers` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E271 | `src/lib/map-computers.ts:147` | `useShowComputers` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E272 | `src/lib/new-look.ts:99` | `useNewLookDue` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=src/components/Sidebar.advanced-back.test.ts:21,src/lib/new-look.test.ts:16; registry/locale hit=0; declaration has no side-effect initializer |
| E273 | `src/lib/new-look.ts:103` | `useAdvancedBackDue` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic-import-target=src/components/Sidebar.advanced-back.test.ts:21,src/lib/new-look.test.ts:16; registry/locale hit=0; declaration has no side-effect initializer |
| E274 | `src/lib/notices.ts:32` | `PRODUCT_HUNT_URL` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E275 | `src/lib/notices.ts:33` | `PRODUCT_HUNT_UNTIL` | const | 待证 | 无（初始化式含调用） | 入口闭包内 | Const initializer contains a call/new (module-evaluation side effect not proven safe) \| zero-ref=1 \| module=入口闭包内 |
| E276 | `src/lib/onboarding.ts:53` | `setsUpCloud` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=21; dynamic-import-target=src/App.engine-status.test.ts:16; registry/locale hit=0; declaration has no side-effect initializer |
| E277 | `src/lib/place-rows.ts:164` | `NO_MENU` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic-import-target=src/components/Sidebar.one-list.dom.test.ts:28; registry/locale hit=0; declaration has no side-effect initializer |
| E278 | `src/lib/places-together.ts:107` | `newBotInOtherPlace` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=7; dynamic-import-target=src/components/Sidebar.one-list.dom.test.ts:27; registry/locale hit=0; declaration has no side-effect initializer |
| E279 | `src/lib/privacy-switches.ts:12` | `useUsageDataOn` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E280 | `src/lib/privacy-switches.ts:15` | `useFaviconOn` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E281 | `src/lib/privacy-switches.ts:38` | `saveDailyCheckin` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E282 | `src/lib/privacy-switches.ts:41` | `saveOffTheGrid` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=4; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E283 | `src/lib/room-card.ts:49` | `roomCardBusy` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E284 | `src/lib/room-card.ts:56` | `roomCardView` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E285 | `src/lib/room-card.ts:73` | `readRoomCardHidden` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E286 | `src/lib/room-card.ts:76` | `rememberRoomCardHidden` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E287 | `src/lib/room-thread-close.ts:7` | `isClosed` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E288 | `src/lib/room-thread-owner.ts:6` | `useThreadOwnerChoices` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E289 | `src/lib/server-setup-request.ts:11` | `takeServerSetup` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E290 | `src/lib/server-setup-request.ts:17` | `onServerSetupAsked` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E291 | `src/lib/session-ended.ts:5` | `SESSION_ENDED_REASON` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=src/lib/session-ended.test.ts:11; registry/locale hit=0; declaration has no side-effect initializer |
| E292 | `src/lib/session-ended.ts:33` | `useSessionEnded` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=src/lib/session-ended.test.ts:11; registry/locale hit=0; declaration has no side-effect initializer |
| E293 | `src/lib/session-ended.ts:41` | `endedBeforeReload` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=src/lib/session-ended.test.ts:11; registry/locale hit=0; declaration has no side-effect initializer |
| E294 | `src/lib/session-ended.ts:45` | `forgetEndedSession` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=src/lib/session-ended.test.ts:11; registry/locale hit=0; declaration has no side-effect initializer |
| E295 | `src/lib/session.ts:41` | `rememberTeamSignIn` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=9; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E296 | `src/lib/share-addresses.ts:39` | `shareOptions` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E297 | `src/lib/share-addresses.ts:50` | `optionKey` | const | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E298 | `src/lib/share-addresses.ts:73` | `customProblem` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E299 | `src/lib/simple-mode-prompt.ts:45` | `useSimpleModePromptSeen` | function | 死 | 无 | 入口闭包外（有生产入边但未从入口到达） | zero-ref=1 (declaration only); prod-inbound=2; dynamic-import-target=src/lib/simple-mode-prompt.test.ts:7; registry/locale hit=0; declaration has no side-effect initializer |
| E300 | `src/lib/skill-burger.ts:16` | `burgerStartsFolded` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=7; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E301 | `src/lib/two-places.ts:10` | `useTwoPlaces` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E302 | `src/lib/updater.ts:42` | `installUpdate` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=6; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E303 | `src/lib/usage-meter.ts:27` | `includedUsePercent` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E304 | `src/lib/usage-meter.ts:48` | `upgradePath` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E305 | `src/lib/usage-meter.ts:53` | `usageCardView` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E306 | `src/lib/usage-meter.ts:66` | `readUsageCardDismissed` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E307 | `src/lib/usage-meter.ts:69` | `rememberUsageCardDismissed` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E308 | `src/lib/usage-meter.ts:77` | `meterLabel` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E309 | `src/lib/usage-meter.ts:80` | `meterAmounts` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E310 | `src/lib/usage-meter.ts:97` | `upgradeLabel` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E311 | `src/lib/usage-meter.ts:108` | `upgradeConfirmBody` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=3; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E312 | `src/lib/usage-trace.ts:260` | `isStep` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=7; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E313 | `src/lib/use-connect-link.ts:10` | `useConnectLink` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E314 | `src/lib/use-devices.ts:29` | `useDevices` | function | 死 | 无 | 孤儿模块（无入边） | zero-ref=1 (declaration only); inbound=0; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E315 | `src/lib/use-storage-report.ts:128` | `markStorageNoticeShown` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E316 | `src/lib/use-storage-report.ts:133` | `storageNoticeShownThisLaunch` | const | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E317 | `src/lib/verify-steps.ts:15` | `VerifyStep` | type | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=1; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
| E318 | `src/lib/whats-new.ts:130` | `reportWhatsNew` | function | 死 | 无 | 入口闭包内 | zero-ref=1 (declaration only); prod-inbound=2; dynamic=0; registry/locale hit=0; declaration has no side-effect initializer |
