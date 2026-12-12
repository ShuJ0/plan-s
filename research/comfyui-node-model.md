# ComfyUI / LiteGraph 节点图模型调研

> **Status: historical research (2026-12-06), not maintained.** Node/edge model behind the canvas cards; the live artifact is `workbench/src/components/bot-panel/canvas-proto/`. Nothing loads this file automatically; the TL;DR is the durable part.

> 目标：为「能力卡片标准化通用化」提供节点模型参考。所有结论以 ComfyUI / LiteGraph 一手来源（仓库源码 + 官方文档）为准，逐条标注 source。

## TL;DR 结论

1. **节点 schema**：节点 = `输入端口` + `输出端口` + `widget 参数` + `隐藏参数`。用一个大写 **type 字符串** 作为端口类型键（如 `IMAGE`、`MODEL`、`INT`），连线合法性 = type 字符串相等（叠加 `*` 通配符、逗号分隔 union 做「松散匹配」）。
2. **连线双语义**：ComfyUI / LiteGraph **没有独立的「控制端口」**——执行顺序完全由数据依赖图的**拓扑排序**导出。一条连线同时表达「传值 + 顺序约束（源先于目标执行）」。只有当需要「不传值、只排序」时才考虑额外控制边，标准模型不需要。
3. **工作流 JSON**：存在两套格式——前端保存格式（含 `version`/`nodes`/`links`/`groups`/布局信息）与后端 API/prompt 格式（`{node_id: {class_type, inputs}}`，输入值为字面量或 `[源节点id, 输出槽]` 链接）。复用靠 **group / node template / subgraph**。
4. **自定义节点注册**：后端 `NODE_CLASS_MAPPINGS`（唯一名 → Python 类）+ 前端 `WEB_DIRECTORY` 下 `.js` 里 `app.registerExtension(...)`，**两者靠同一个 `class_type` 字符串配对**；前端从 `/object_info` 拿到完整 schema 驱动编辑器。
5. **库选型**：推荐 **React Flow（`@xyflow/react`）** 作为嵌入 Electron 聊天窗口的编辑器；用 ComfyUI/LiteGraph 的 schema + 拓扑执行模型作为**自己的数据模型**（自建执行引擎），用边 `kind`/多 handle 表达双语义。LiteGraph 是参考实现（自带执行引擎但 Canvas2D、非 React、维护弱）；Rete.js 自带 Dataflow+Controlflow 双引擎但生态小。

---

## 1. 节点 schema：端口 / widget / 隐藏参数 / 类型系统

### 1.1 输入端口 / 输出端口 / widget / 隐藏参数

ComfyUI V1 schema 下，一个节点是 Python 类，核心属性（[Custom Node Properties](https://docs.comfy.org/custom-nodes/backend/server_overview)）：

| 属性 | 作用 |
| --- | --- |
| `INPUT_TYPES()` | classmethod，返回 `{"required": {...}, "optional": {...}, "hidden": {...}}` |
| `RETURN_TYPES` | 输出类型 tuple，如 `("IMAGE",)`；无输出时 `()` |
| `RETURN_NAMES` | 可选的输出槽标签 |
| `CATEGORY` | 菜单路径，可用 `a/b` 表示子菜单 |
| `FUNCTION` | 被调用的执行方法名，输入以 kwargs 传入，返回 tuple 对应 `RETURN_TYPES` |

- `required` 输入必须连接（或有 widget 默认值）；`optional` 输入可以留空不连，函数里要给它默认值或用 `**kwargs` 兜底。
- 每个输入是 `名字: (TYPE, {选项})` 或 `名字: (TYPE,)` 的 tuple。
- **widget 参数**：`INT`/`FLOAT`/`STRING`/`BOOLEAN` 等标量类型对应前端 widget，选项 dict 控制它（`default` 必需；`INT/FLOAT` 可选 `min`/`max`/`step`；`STRING` 可选 `multiline`）。`forceInput: true` 能把一个标量强制渲染成「输入端口」而非 widget（自定义数据类型必须用它）。来源：[datatypes](https://docs.comfy.org/custom-nodes/backend/datatypes)、[more_on_inputs](https://docs.comfy.org/custom-nodes/backend/more_on_inputs)。
- **隐藏参数**：`hidden` 段的值是 `名字: "UNIQUE_ID" | "PROMPT" | "EXTRA_PNGINFO" | "DYNPROMPT"`，由服务端注入、**不出现在 UI**，用于让节点拿到节点 id、完整 prompt、PNG 元数据等上下文。来源：[Hidden and Flexible inputs](https://docs.comfy.org/custom-nodes/backend/more_on_inputs)。
- 新版 V3 schema 用 `io.ComfyNode` + `define_schema()` 把上述字段合并成 `io.Schema`（`io.Image.Input(...)`、`io.Int.Input(...)`、`hidden=[...]`），V1 仍被完整支持。来源：[V3 Migration](https://docs.comfy.org/custom-nodes/v3_migration)。

### 1.2 端口类型系统：type 字符串 / comfy dtype / 松散匹配

关键点：**链路合法性键是 type 字符串**，不是结构化类型。官方原话是「Type matching is deliberately simple, equality of strings，没有结构类型、没有子类型，MODEL 就是 MODEL」（[Stanley Jacob ComfyUI walkthrough](https://www.stanleyjacob.dev/oss/comfyui)）。

- **type 字符串**：内建数据/张量类型如 `IMAGE`（图像 batch）、`LATENT`、`MASK`、`MODEL`、`CONDITIONING`、`CLIP`、`VAE`、`CONTROL_NET`；标量 `INT`/`FLOAT`/`STRING`/`BOOLEAN`；`COMBO` 用 `list[str]` 表达下拉选项（不是 str）。自定义类型 = 唯一大写字符串（如 `CHEESE`）。
- **松散匹配**，后端实现在 [`comfy_execution/validation.py` 的 `validate_node_input`](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/validation.py)：
  - 类型可写成逗号分隔 union，形如 `"STRING,INT"`；
  - 非 strict 模式：只要「收到类型集合」与「期望类型集合」**有交集**即合法；
  - `*` 是 Any 通配符，与任何类型匹配；
  - `MatchType` 交给前端处理（reroute 等）。
- **comfy dtype**：前端在 type 字符串之上另有一层**展示 dtype**（用于边标签、连线颜色、张量精度展示如 F32/BF16），它不参与后端连线校验；前端同样按 type 字符串校验连线（`isValidConnection`），并在 reroute 等原始类型上「沿用所连接端口的类型」。来源：前端 [`src/lib/litegraph/src/utils/type.ts` 的 `commonType`](https://github.com/Comfy-Org/ComfyUI_frontend/blob/8854fbde/src/lib/litegraph/src/utils/type.ts)、[datatypes 文档](https://docs.comfy.org/custom-nodes/backend/datatypes)。

> 落到我们的卡片：端口类型用**字符串**即可，不必搞结构化类型；兼容性语义 = 「字符串相等 + `*` 通配 + union 交集」。这是 ComfyUI 能被 `object_info` 驱动、前端零硬编码的关键。

---

## 2. 连线双语义：数据流 + 执行顺序

### 2.1 ComfyUI 如何由数据依赖导出执行顺序

后端核心在 [`comfy_execution/graph.py`](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/graph.py)：

- `TopologicalSort` 类对 prompt 建图：遍历每个节点的 `inputs`，凡值是一条链接（`is_link` = 形如 `[from_node_id, from_socket]` 的列表）就登记一条 `add_strong_link(from → to)`，并把目标节点的 `blockCount += 1`。
- 一个节点 `blockCount == 0`（所有上游都已执行完）即「就绪」；`get_ready_nodes()` 取就绪集，`pop_node()` 执行后把被它阻塞的节点 `blockCount -= 1`。`ExecutionList(TopologicalSort)` 就是一次「拓扑溶解」。
- 例外：`lazy` 输入默认**不**建立强依赖（`include_lazy or not is_lazy`），用于惰性求值。

**结论：执行顺序 = 数据依赖图的拓扑排序。没有独立控制端口。** 每条链接同时是两个语义：
1. **数据流**：目标输入从源输出的第 N 槽取回值；
2. **执行顺序**：源节点必须先于目标节点执行（强链接）。

LiteGraph 同理，且更直白：`graph.runStep()` 按「图的形态」计算执行顺序——「无输入的节点是 level 0，连到 level 0 的节点是 level 1，以此类推」（`computeExecutionOrder` / `updateExecutionOrder`），只有形态变化时才重算。来源：[LiteGraph README「Execution Flow」](https://github.com/jagenjo/litegraph.js)。

### 2.2 是否需要额外「控制」端口？

- **标准模型不需要**。ComfyUI / LiteGraph 都没有控制端口；需要「强制执行顺序」的场合，惯例是传一个 dummy 值（或 `*` 类型）造一条数据依赖。
- **唯一需要控制边的场景**：想表达「不传值、只排序」（例如显式编排有副作用、无数据关系的卡片）。这时给边加一个 `kind: "control"`，或加一个 `CONTROL` 端口类型即可——但把它建模为「一个无负载的数据边」，而不是第二套独立语义系统，保持与 ComfyUI 参考模型一致。
- 对照：Rete.js 明确提供 `DataflowEngine`（数据从左到右）与 `ControlFlowEngine`（从 start 节点沿 'exec' 端口传递控制权），并支持 hybrid——`exec` 端口走控制流、其余端口走数据流。来源：[Rete.js Engine](https://retejs.org/docs/concepts/engine/)。这是我们如果想「显式控制端口」时可借鉴的现成范式。

> 推荐方案：**默认走 ComfyUI 式（单一数据边 + 拓扑排序导出顺序）**，在 schema 里预留 `kind: "data" | "control"` 字段用于将来显式排序，而不引入独立控制语义。

---

## 3. 工作流 JSON 保存/加载格式

ComfyUI 有两套格式，官方对照表见 [Workflow API Format](https://docs.comfy.org/development/api-development/workflow-api-format)：

| | 保存格式（UI） | API/prompt 格式（后端） |
| --- | --- | --- |
| 触发 | File → Save / Ctrl+S | Export Workflow (API) |
| 节点键 | 标题/标签 | 数字节点 id |
| 布局/颜色/分组 | 包含 | 不含 |
| 用途 | 前端重新打开编辑 | 提交 `/prompt` 执行 |

### 3.1 保存格式（前端）

官方 JSON Schema（version 1.0）见 [Workflow JSON spec](https://docs.comfy.org/specs/workflow_json)，对应实现 [comfyWorkflowSchema.ts](https://github.com/Comfy-Org/ComfyUI_frontend/blob/6bc03a624ecbc0439501d0c7c2b073ca90e9a742/src/schemas/comfyWorkflowSchema.ts)：

```
{
  "version": 1,
  "config": { "links_ontop": bool, "align_to_grid": bool },
  "state": { "lastNodeId": n, "lastLinkId": n, "lastRerouteId": n, "lastGroupid": n },
  "nodes": [
    { "id": n, "type": "KSampler", "pos": [x,y], "size": [w,h],
      "flags": {"collapsed": bool}, "order": n, "mode": n,
      "inputs":  [ { "name": "model", "type": "MODEL", "link": 3 } ],
      "outputs": [ { "name": "MODEL", "type": "MODEL", "links": [4] } ],
      "properties": {...}, "widgets_values": [...] }
  ],
  "links": [
    { "id": 3, "origin_id": 1, "origin_slot": 0, "target_id": 2, "target_slot": 0, "type": "MODEL" }
  ],
  "groups": [ { "title": "t", "bounding": [x,y,w,h], "color": "#3f789e", "locked": bool } ],
  "reroutes": [ { "id": n, "pos": [x,y], "linkIds": [...] } ],
  "extra": {...}
}
```

- `required: version, state, nodes`；`links`/`groups`/`reroutes` 可选。
- 连接模型：link 是**顶层表**，节点端通过 `link` id（输入）或 `links` 数组（输出，可 fan-out）引用它。LiteGraph 的原生 `serialize` 同构：node 记 `{id,type,pos,size,flags,mode,inputs,outputs,properties,widgets_values}`，links 打包成 `[id, origin_id, origin_slot, target_id, target_slot, type]`。来源：[LiteGraph `LGraph.serialize`](https://github.com/jagenjo/litegraph.js/blob/master/doc/files/.._src_litegraph.js.html)。

### 3.2 API/prompt 格式（后端）

由 [`graph_utils.py`](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/graph_utils.py) 的 `GraphBuilder` / `Node.serialize` 生成：

```json
{
  "4": { "class_type": "KSampler", "inputs": {
      "model": ["1", 0],        // 链接 = [源节点id(str), 输出槽index]
      "seed": 42                // 字面量 = widget 值
  }}
}
```

- `is_link(v)` 判定：`v` 是长度 2 的 list、`v[0]` 是 str、`v[1]` 是 int/float。
- 这是「可执行的最小图」：只有 class_type + inputs，不含任何 UI 元数据。我们的后端执行引擎应认这一格式。

### 3.3 版本号

- 前端格式 `version` 字段：历史 `0.4`（[workflow_json_0.4](https://docs.comfy.org/specs/workflow_json_0.4)）→ 当前 `1.0`；schema 里还带可选的 `id`/`revision`。
- 版本变化在 rfcs repo 讨论（spec 页注明）。

### 3.4 子图 / 分组 / 模板复用

- **Group（分组）**：纯视觉，用 bounding box 圈住节点，存在 `groups` 数组里。属于工作流内部。
- **Group Node / Subgraph**：把一段工作流折叠成一个可复用节点。LiteGraph 原生支持「Subgraphs（nodes that contain graphs themselves）」（[LiteGraph README Features](https://github.com/jagenjo/litegraph.js)）。ComfyUI 前端有 group node，且支持保存 subgraph 为可复用节点。
- **Node Template（模板）**：选中多个节点「Save Selected as Template」→ 存成 `comfy.templates.json`，跨工作流复用。实现见前端 [`nodeTemplates.ts`](https://github.com/Comfy-Org/ComfyUI_frontend/blob/6b62d9cf/src/extensions/core/nodeTemplates.ts)。官方澄清三者的区别（[Discussion #3537](https://github.com/Comfy-Org/ComfyUI/discussions/3537)）：Template = 跨工作流复用片段；Group Node = 同一工作流内复用；Component = 非官方（ComfyUI-Manager 把 group node 落盘复用）。

---

## 4. 自定义节点注册机制（后端 + 前端配对）

### 4.1 后端

- ComfyUI 启动时扫描 `custom_nodes/`，导入导出 `NODE_CLASS_MAPPINGS` 的 Python 模块（`__init__.py` + `__all__`）。来源：[Custom Node Lifecycle](https://docs.comfy.org/custom-nodes/backend/lifecycle)。

```python
# __init__.py
from .nodes import MyNode
NODE_CLASS_MAPPINGS = { "MyNode": MyNode }              # 唯一名 -> 类
NODE_DISPLAY_NAME_MAPPINGS = { "MyNode": "My Node" }    # 可选显示名
WEB_DIRECTORY = "./js"                                   # 前端 JS 目录
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
```

- 运行时通过 `nodes.NODE_CLASS_MAPPINGS[class_type]` 查找类（execution.py / graph.py 中多处 `NODE_CLASS_MAPPINGS[node["class_type"]]`）。
- V3 改用 `ComfyExtension.get_node_list()` + `comfy_entrypoint()` 注册 `io.ComfyNode` 列表。

### 4.2 前端配对

- `WEB_DIRECTORY` 下所有 `.js` 自动被加载；`import { app } from "../../scripts/app.js"` 后 `app.registerExtension({ name, setup(){...} })` 注册钩子（自定义 widget、自定义渲染、监听服务端消息）。来源：[JavaScript extensions](https://docs.comfy.org/custom-nodes/js/javascript_overview)、[walkthrough](https://docs.comfy.org/custom-nodes/walkthrough)。
- **配对靠同一个 class_type 字符串**：页面加载时前端调 `GET /object_info`，后端返回所有已注册节点的完整 schema（inputs/types/outputs/widget 元数据），编辑器据此画节点、校验连线，前端无需硬编码任何节点知识。自定义节点若要自定义 UI，再用 extension 按同名 class_type 挂接。
- LiteGraph 侧注册原语是 `LiteGraph.registerNodeType("category/name", Class)`（[LiteGraph README](https://github.com/jagenjo/litegraph.js)）。

> 落到我们：后端注册 `CardType -> 执行器`，前端以同一 `CardType` 注册卡片组件（自定义渲染 + widget），其余 schema 由后端一次性下发，避免双端重复维护。

---

## 5. 库选型：嵌入 Electron 聊天窗口的 Web 节点图库

| 库 | 双语义表达 | 自定义节点 | 保存/加载 | 技术栈 & 维护 | 适配性 |
| --- | --- | --- | --- | --- | --- |
| **LiteGraph.js** | 仅数据流，执行顺序由形态拓扑导出 | ✅ `registerNodeType` | ✅ 原生 `serialize`/`configure` | Canvas2D、经典 JS、单文件；维护弱（ComfyUI 维护自己的 fork） | 参考模型，但不适合直接嵌 React 聊天窗口 |
| **React Flow (`@xyflow/react`)** | 需自建：多 handle + 自定义边 `edgeTypes`（可加 `kind` 区分 data/control） | ✅ 自定义节点即 React 组件 | ✅ `toObject()` → `{nodes,edges,viewport}`（[ReactFlowJsonObject](https://reactflow.dev/api-reference/types/react-flow-json-object)）、[Save & Restore 示例](https://reactflow.dev/examples/interaction/save-and-restore) | React、TypeScript 一等、活跃维护 | **最佳** |
| **Rete.js** | ✅ 内置 `DataflowEngine` + `ControlFlowEngine` + hybrid（'exec' 端口走控制流） | ✅ 插件化 | ✅ 节点/连接可序列化 | 渲染器覆盖 React/Vue/Angular/Svelte；v2 生态偏小 | 双语义开箱即用，但生态/心智成本高 |
| **NodeGraph** | 同 LiteGraph（其 TS fork） | ✅ | ✅ | TypeScript，小众 | 无必要 |

### 5.1 推荐：React Flow + 自建 ComfyUI 式执行模型

推荐 **React Flow**，理由：

1. **嵌入 Electron 聊天窗口最顺**：它就是 React 组件，而 Electron 聊天 UI 几乎必然是 Web 前端（React/Preact 栈）。LiteGraph 是 Canvas2D 单文件、非 React，塞进 React 应用要自己封装，交互/主题/style 全不搭。
2. **自定义节点能力即我们的「能力卡片」**：`nodeTypes` 把 type 字符串映射到 React 组件，卡片内可放任意表单、多个 source/target handle（[Custom Nodes](https://reactflow.dev/learn/customization/custom-nodes)）。多个 handle 直接支撑「数据端口」与「控制端口」分区。
3. **双语义可表达**：`edgeTypes` 支持自定义边组件，给边加 `kind: "data" | "control"` 字段，数据边画实线/控制边画虚线；执行顺序用自建拓扑排序（复刻 ComfyUI `TopologicalSort`）。
4. **保存/加载自由**：`toObject()` 输出 `{nodes, edges, viewport}`，我们把它映射成自己的 workflow JSON（前端保存格式 + 后端 prompt 格式），完全掌控版本号与 schema。
5. **代价（可接受）**：React Flow 是「图 UI 库」，不带数据流/执行引擎。但我们的标准化参考本来就是 ComfyUI/LiteGraph 的 schema + 执行模型，执行引擎必须与自己的后端配对，本来就要自建拓扑排序——这不是额外成本，而是设计的一部分。

备选：如果希望「双引擎（数据流 + 控制流）」开箱即用、不想自己写执行语义，选 **Rete.js**；如果想原样照搬 ComfyUI 的编辑体验、并接受 Canvas2D 与非 React 集成成本，选 **LiteGraph**。NodeGraph 无必要。

---

## 附 A：推荐节点 schema 草稿（能力卡片）

以 ComfyUI V1 为标准化参考，落到我们自己的 TypeScript 数据模型：

```ts
// 端口类型：字符串（兼容性键），数组 = union（松散匹配：有交集即合法）
type PortType = string | string[];

interface PortSpec {
  name: string;
  type: PortType;
  // ---- widget 参数（仅标量类型有）----
  widget?: "int" | "float" | "string" | "boolean" | "combo";
  default?: unknown;
  min?: number; max?: number; step?: number;
  multiline?: boolean;
  forceInput?: boolean;          // 强制渲染为输入端口而非 widget
}

// 卡片 schema（= ComfyUI INPUT_TYPES + RETURN_TYPES + CATEGORY + FUNCTION）
interface CardSchema {
  type: string;                  // 唯一 class_type，与后端注册键一致
  displayName?: string;
  category?: string;             // 菜单路径
  inputs: {
    required?: PortSpec[];
    optional?: PortSpec[];
    hidden?: ("UNIQUE_ID" | "PROMPT" | ...)[];
  };
  outputs: { name: string; type: PortType }[];
  run: string;                   // 对应 FUNCTION
}
```

## 附 B：连线双语义建模方案

- **执行格式（后端 prompt）**：`Record<nodeId, { class_type, inputs: Record<string, value | [srcId, slot]> }>`——值要么是字面量，要么是 `[源节点, 输出槽]` 链接。
- **执行顺序**：对链接建 `blocking/blockCount`，拓扑排序，`blockCount==0` 即执行（复刻 `TopologicalSort`）。
- **双语义**：一条边 = 传值 + 顺序。默认无需控制端口；预留 `kind: "control"` 用于将来「只排序不传值」的边，建模为无负载数据边。

## 附 C：库选型结论

- **编辑器 UI**：React Flow（`@xyflow/react`）。
- **数据模型 + 执行引擎**：自建，遵循 ComfyUI/LiteGraph schema（附 A/B）。
- **备选**：需要开箱即用双引擎 → Rete.js；需要原样照搬 ComfyUI 编辑体验且接受 Canvas2D → LiteGraph。

---

## 来源索引（一手）

- ComfyUI 官方文档
  - [Custom Node Properties（INPUT_TYPES/RETURN_TYPES/CATEGORY/FUNCTION）](https://docs.comfy.org/custom-nodes/backend/server_overview)
  - [Hidden and Flexible inputs（hidden/自定义类型/wildcard/forceInput）](https://docs.comfy.org/custom-nodes/backend/more_on_inputs)
  - [Datatypes（INT/FLOAT/STRING/BOOLEAN/COMBO）](https://docs.comfy.org/custom-nodes/backend/datatypes)
  - [Custom Node Lifecycle（NODE_CLASS_MAPPINGS/WEB_DIRECTORY）](https://docs.comfy.org/custom-nodes/backend/lifecycle)
  - [JavaScript extensions（app.registerExtension）](https://docs.comfy.org/custom-nodes/js/javascript_overview)
  - [Creating Custom Nodes walkthrough（注册 + 前后端配对）](https://docs.comfy.org/custom-nodes/walkthrough)
  - [V3 Migration（io.Schema / ComfyNode）](https://docs.comfy.org/custom-nodes/v3_migration)
  - [Workflow JSON spec（version 1.0 schema）](https://docs.comfy.org/specs/workflow_json)
  - [Workflow API Format（保存格式 vs API 格式）](https://docs.comfy.org/development/api-development/workflow-api-format)
- ComfyUI 源码
  - [comfy_execution/graph.py（TopologicalSort / ExecutionList）](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/graph.py)
  - [comfy_execution/graph_utils.py（is_link / Node.serialize）](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/graph_utils.py)
  - [comfy_execution/validation.py（validate_node_input 类型匹配）](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_execution/validation.py)
- ComfyUI 前端
  - [comfyWorkflowSchema.ts](https://github.com/Comfy-Org/ComfyUI_frontend/blob/6bc03a624ecbc0439501d0c7c2b073ca90e9a742/src/schemas/comfyWorkflowSchema.ts)
  - [nodeTemplates.ts（模板复用）](https://github.com/Comfy-Org/ComfyUI_frontend/blob/6b62d9cf/src/extensions/core/nodeTemplates.ts)
  - [utils/type.ts（commonType 前端类型合并）](https://github.com/Comfy-Org/ComfyUI_frontend/blob/8854fbde/src/lib/litegraph/src/utils/type.ts)
- LiteGraph
  - [jagenjo/litegraph.js README（Execution Flow / registerNodeType / serialize / Subgraph）](https://github.com/jagenjo/litegraph.js)
- 库文档
  - [React Flow: Custom Nodes](https://reactflow.dev/learn/customization/custom-nodes)、[Save and Restore](https://reactflow.dev/examples/interaction/save-and-restore)、[ReactFlowJsonObject](https://reactflow.dev/api-reference/types/react-flow-json-object)
  - [Rete.js: Engine（Dataflow + Control flow + hybrid）](https://retejs.org/docs/concepts/engine/)
