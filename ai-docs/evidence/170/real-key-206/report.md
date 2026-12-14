# #206 真实 DeepSeek key 重测：AccessKeyPanel 有效 / 无效两条路径

- 分支 / head：`ticket/170-engine-states` @ `c12daec`（PR #206，基于 main `dd23b31a`，未合并）。
- 环境：本机 macOS、Node 24；`control-omb ui launch` 全新隔离 `OMB_DATA_DIR`，无头 Chrome 访问 preview 页面。
- 测试 key：使用 Vault 中同一真实 DeepSeek key（#169 测试 key）；无效路径使用明确合成的 `sk-invalid-206-…` 假 key。
- 安全：真实 key 只在脚本进程内读取，通过 `agent-browser eval --stdin` 注入 DOM 输入事件，不进入命令行参数、日志、截图或证据文件；生成后已校验全部证据/日志/脚本均不含 key 明文（JSON 仅记录 `keyLength: 35`）。
- Fixture 准备（不计入步骤）：启动全新 fixture 后，把 fixture Claude CLI 指到不存在的路径并刷新页面，使没有可用引擎、聊天页出现「Set up an AI」配置卡（无可用引擎的真实空态前置；fixture 自带的 Pepper bot 仍保留）。
- 每一步都是无头浏览器真实点击/输入；另用页面内 fetch 响应摘要记录接口状态/模型（只记录非密钥字段）。

## 无效 key（`invalid.json`、`invalid-result.png`）

- 用户步骤 4 步：点击配置卡 → 点击「Use an access key」→ 输入无效 key → 点击「Connect」。
- 墙钟：从第 1 步到错误呈现 **704ms**（步骤本身：31 / 13 / 20 / 16ms）。
- `POST /api/keys/test`：HTTP 200，响应摘要 `{ ok:false, reason:"rejected", status:401, models:null }`（上游拒绝）。
- UI 错误原文：`That access key was rejected. Check it and try again.`
- `GET /api/instances`：操作前 28 个实例 → 操作后仍 **28** 个；`addedIds: []`；`anyOpenAiCompatAdded: false`；没有创建 openai-compat 实例，也没有可用（available）的新引擎。
- 配置卡与面板仍在（`cardStillVisible: true`, `panelStillVisible: true`）；无可用状态泄露。

## 有效 key（`valid.json`、`valid-card-cleared.png`、`valid-reply.png`）

- 用户/界面步骤记录 7 步（前 4 步与无效路径相同；第 5 步是为了让 fixture 的 Pepper 从已不可用的 Claude 切到新建 DeepSeek 实例，以在新实例上真实聊天；第 6/7 步输入并发送消息）：
  1. 点击配置卡（30ms）
  2. 点击「Use an access key」（10ms）
  3. 输入真实 key（13ms）
  4. 点击「Connect」（11ms）
  5. 将 Pepper 默认模型设为 `deepseek-flash`（通过 bot PATCH；9ms）
  6. 在「Message Pepper」输入 `只回复两个字：成功`（37ms）
  7. 按 Enter 发送（24ms）
- 墙钟：从第 1 步到收到真实回复 **2283ms**；配置卡/面板在 `/check` 通过后 **655ms** 清空；Enter 发送到真实回复 **1324ms**。
- `POST /api/keys/test`：HTTP 200，`{ ok:true, models:["deepseek-flash","deepseek-v4-pro"] }`（真实 DeepSeek `/models` 返回）。
- `POST /api/instances/openai-compat`：HTTP **201**；新实例 `openai-compat-f97a5b6c-2cd3-4a3d-993b-a6d3596b5e93`，`displayName:"DeepSeek"`，`driverKind:"openai-compat"`，`url:"https://api.deepseek.com/v1"`，`models.default:"deepseek-flash"`，`models.options:["deepseek-flash","deepseek-v4-pro"]`，快照 `{ state:"available", authenticated:true, billing:"metered" }`。
- `POST /api/instances/<id>/check`：HTTP **200**，`{ ok:true }`（DeepSeek 真实最小测试消息通过）。
- Pepper 最终模型：`{ instanceId:"openai-compat-f97a5b6c-2cd3-4a3d-993b-a6d3596b5e93", model:"deepseek-flash" }`。
- 真实聊天：发送 `只回复两个字：成功`，收到 bot 文本回复 **`成功`**，`turnSucceeded:true`（截图里模型胶囊为 `deepseek-flash`）。
- 清卡证据：`/check` 200 后配置卡与面板都已消失（655ms）；发送消息拿到真实回复后仍无配置卡（`cardStillAbsentAfterReply:true`），见 `valid-card-cleared.png` 与 `valid-reply.png`。

## 结论

- 有效 key：通过；模型发现、默认 `deepseek-flash`、`/check` 200、真实聊天回复与清卡均有实跑证据。
- 无效 key：通过；拒绝错误展示清楚、没有创建实例、没有可用引擎出现。
- 说明：配置卡是在 `/check` 的真实最小测试消息通过后清掉（先于用户随后发送的聊天消息）；随后真实 chat 回复成功且卡保持清空。若产品要求「卡必须保留到第一条用户聊天回复才对清」，需要另行调整，本轮未改产品代码。
