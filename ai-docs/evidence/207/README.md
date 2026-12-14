# #207 适配 dsh 0.3.0-rc.2 证据

- 日期：2026-12-14（Asia/Shanghai）
- 基线：`main@dd23b31a`
- 环境：macOS arm64，Node `v24.22.3`，DeepSeek Harness 桌面 App 自带 runtime `0.3.0-rc.2`（`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`）；PATH 上仍有一个旧的 `dsh 0.2.2-rc.1`。
- 证据文件：`results.json`（由 `smoke-dsh-0.3.mjs` 生成，脚本只复制到临时 `DSH_HOME`，不打印、不落盘账号/key，结束后删除临时目录）。

## 实测结果

| 项目 | 结果 | 关键读数 |
|---|---|---|
| CLI 发现（默认 `dsh`） | PASS | 忽略 PATH 旧的 `0.2.2-rc.1`，选中桌面 App 的 `0.3.0-rc.2`，`source: desktop`；`snapshot` 为 `available`、`authenticated: true` |
| 真实 catalog（复制登录态 profile） | PASS | 冷启动首次返回 `deepseek-account/deepseek-flash`；第二次（dsh 自身模型元数据变热后）返回 `deepseek-account/deepseek-flash`（`DeepSeek-V4.1-Flash`, variants off/low/high/max）和 `deepseek-account/deepseek-v4-pro`（`DeepSeek-V4-Pro`, 同 variants），默认 `deepseek-account/deepseek-flash` |
| 审批 preset patch | PASS | `spawnArgs` 为 `--profile acp --patch <dataDir>/engines/dsh/approval-review.patch.yml`；plugin id 存在；initialize protocolVersion 1、`session/new` 返回 `model` + `reasoning_effort`、`session/close` 成功 |
| 真实 prompt | PASS | `用一句话回答：2+2 等于几？` → `2+2 等于 4。`，`stopReason: end_turn`，394ms |
| #188 旧 model 回退（0.3 真实 dsh） | PASS | 旧 model `deepseek-official/deepseek-v4-flash` 第 1 轮自动回退到 `deepseek-account/deepseek-flash`，`modelFallback` 事件 1 次、`runtime.notice` 1 次、`runtime.error` 0 次；`persistModelFallback` 落盘为 `deepseek-account/deepseek-flash`；第 2 轮无回退、无提示、0 错误；冷启动后 2 轮均直接用新 model，0 回退、0 提示、0 错误 |
| #192 桌面图标 0 终端复验 | 未重跑 | 本轮只改 CLI 发现/模型/Node 门槛，没有重新打包 macOS App；当前执行环境禁止打开或操作图形桌面，故未重放「双击图标 + 录屏」流程。已有 `#192` 证据仍是 `main@dd23b31a` 的旧包，不等价于本次改动后的 App。 |

## 代码改动对照

1. **Node 门槛**：`server/drivers/acp/deepseek.ts` 的 `minNodeVersion` 改为 `24.22.3`，注释改为 dsh 0.3 的 `engines.node "^24.22.3 || >=26.13.1"`；`chat.notice.acpNodeTooOld` 的 `{needed}` 会自动显示 24.22.3。`ENGINE_VERSIONS.deepseekAgent` 的 target/minimum 同步到 `0.3.0-rc.2`，Workbench 自己的 Install/更新也会装 0.3。
2. **CLI 发现**：新增 `server/drivers/acp/deepseek-cli.ts`，默认 `dsh` 的发现顺序：
   - macOS：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`，然后 `~/Applications/...`；
   - Windows：`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`，再查 `%LOCALAPPDATA%`、`%APPDATA%`、`%ProgramFiles%`、`%ProgramFiles(x86)%` 下的同名目录；`env-path.ts` 的 Windows 已知目录同步登记；
   - 上面找不到可用（>= `0.3.0-rc.2`）副本时，回退到 PATH 上所有 `dsh` 候选；仍不行就返回明确提示（带旧版本号、路径、需要 `0.3.0-rc.2`，优先让用户更新桌面 App，也给出 `npm install -g @deepseek-ai/dsh@0.3.0-rc.2`）；
   - 显式自定义 `cli` 路径保持用户指定，不强行替换；审批 patch 仍按 >= `0.2.2-rc.2` 挂载。
3. **静态默认模型/旧缓存**：`DEEPSEEK_MODELS` 默认改为 `deepseek-official/deepseek-flash`（`DeepSeek-V4.1-Flash`），保留 `DeepSeek-V4-Pro`；旧 build 保存的 catalog 或带旧 `DeepSeek-V4-Flash`/旧 provider 标记的 catalog 在读取时迁移为 `deepseek-flash` 别名（保留动态 catalog 覆盖，不会被静态表改写）。

## 复跑

```bash
cd workbench
node --experimental-strip-types ../ai-docs/evidence/207/smoke-dsh-0.3.mjs ../ai-docs/evidence/207/results.json
```

## 失效条件 / 边界

- 证据用的临时 `DSH_HOME` 是复制当前 `~/.dsh` 的 `profiles/acp` + `.credentials.yaml` 得到的；若本机没有 DeepSeek 账号登录态，真实 account catalog/prompt 会失败（脚本会报错，不会伪造结果）。
- dsh 0.3 在全新临时 `DSH_HOME` 上第一次 catalog 只返回一项 `deepseek-account/deepseek-flash`（label 还是 `deepseek-flash`），第二次才返回完整 V4.1/Pro 列表；这是 dsh 自身元数据变热造成的，`results.json` 同时保留 cold/warm 两次读数。
- Windows 桌面路径只在单测里验证了路径生成与全流程候选选择逻辑，未在真实 Windows 机器上跑 dsh；macOS 路径为实机验证。
- Node 门槛目前仍是下界比较（`24.22.3`），未对 dsh engines 里 `^24.22.3 || >=26.13.1` 的 Node 25/26 早段做专门拒绝；这些版本由 dsh 自己拒绝。
- `#192` 桌面双击 0 终端证据未在 0.3 上重跑，原因见上表；需要重新打包并允许图形桌面操作后再补。
