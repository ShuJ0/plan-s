# ComfyUI 参数化实测：widget、原始卡、convert-to-input 与执行语义

> **Status: historical research (2026-12-06), not maintained.** It answered a design question about ComfyUI's widget/input model; the live artifact is `workbench/src/components/bot-panel/canvas-proto/` (see `card-factory.ts`). Nothing loads this file automatically. Read the TL;DR below before the body.

> 调研对象（浅克隆，depth 1，只读源码、未装依赖、未跑 GUI）：
> - `comfyanonymous/ComfyUI` @ `8624999`（下称 **CU**）
> - `Comfy-Org/ComfyUI_frontend` @ `36bfac3`（下称 **FE**）
>
> 本文所有代码证据写作 `文件:行号`，路径相对各自仓库根。MausBot 侧事实引自已有的
> `research/openmausbot-architecture.md`（其路径相对 `reference/openmausbot/`）。
> 面向非程序员：每节先用大白话说结论，再给代码证据。

---

## 0. 一句话结论

ComfyUI 的"参数化"不是"参数能不能被连线替换"这一件开关的事，而是三件事凑起来的：
**（1）一个参数天生同时是"旋钮"和"插口"**（不是两种模式，不需要转换）；
**（2）专门有小卡片只输出一个值**（原始卡），用来把"我手写的字面量"变成"一根线"；
**（3）执行时从"输出卡"倒着往回拉，谁的结果没变就跳过谁**。

我们现在的 6 张卡之所以"感觉单一"，是因为它们每一张都是"一个大参数表 + 一个结果"，
形状完全一样；ComfyUI 的卡片形状是靠**端口类型不同、端口多少不同**分化出来的。

---

## 1. 节点声明：`INPUT_TYPES` 到底能写什么

### 1.1 三段结构：required / optional / hidden

一张卡能声明三类输入，后端有唯一的权威定义：

```python
# CU/comfy/comfy_types/node_typing.py:197-211
class InputTypeDict(TypedDict):
    required: NotRequired[dict[str, tuple[IO, InputTypeOptions]]]
    optional: NotRequired[dict[str, tuple[IO, InputTypeOptions]]]
    hidden:   NotRequired[HiddenInputTypeDict]
```

- `required`：必须有值（要么有默认值让人改，要么必须连线），否则不算能跑。
- `optional`：可以完全留空，函数里要有兜底默认值。
- `hidden`：**不出现在界面上**，由服务端在运行时塞进去。取值只有四个（`node_typing.py:182-194`）：
  `UNIQUE_ID`（这张卡自己的 id）、`PROMPT`（整张图的 prompt）、`EXTRA_PNGINFO`（存盘元数据）、`DYNPROMPT`（运行中会变的 prompt）。
  真实注入代码在 `CU/execution.py:215-234`。

> **对 MausBot 的意义**：hidden 这一档对我们很有用——"当前会话 id / 当前 bot id / 当前用户消息"
> 这类东西不该让用户连线，应该由运行时自动注入。我们现在的卡片把它们做成了可见参数，这是"单一感"的来源之一。

### 1.2 五种标量怎么写（含所有可调项）

所有选项键的权威定义在同一处 `CU/comfy/comfy_types/node_typing.py:96-179`。摘出我们需要的：

| 选项键 | 行号 | 作用 |
|---|---|---|
| `default` | `node_typing.py:104` | 旋钮初始值 |
| `min` / `max` | `node_typing.py:131,133` | 数字上下限（**不写就没有限**） |
| `step` | `node_typing.py:135` | 上下点一次走多少 |
| `round` | `node_typing.py:137` | 浮点显示/取值精度 |
| `multiline` | `node_typing.py:147` | 字符串用多行框 |
| `placeholder` | `node_typing.py:149` | 空值提示文字 |
| `label_on` / `label_off` | `node_typing.py:141,143` | 布尔开关两侧文字 |
| `control_after_generate` | `node_typing.py:165` | 加一个"跑完自动改值"的小下拉（见 §2.4） |
| `options` | `node_typing.py:167` | 下拉选项（COMBO 专用） |
| `forceInput` | `node_typing.py:112` | 强制只做插口、不做旋钮 |
| `lazy` | `node_typing.py:114` | 这个输入延迟求值（见 §3.3） |
| `rawLink` | `node_typing.py:116` | 不一求值，直接把线本身交给节点 |
| `socketless` | `node_typing.py:120` | 反过来：只做旋钮、不开口 |
| `advanced` | 见 `CU/nodes.py:1640` | 折叠进"高级"区，不占主界面 |

真实节点长这样——`KSampler` 是最典型的"一个功能卡"（`CU/nodes.py:1606-1622`）：

```python
"seed":   ("INT",   {"default": 0, "min": 0, "max": 0xffffffffffffffff, "control_after_generate": True}),
"steps":  ("INT",   {"default": 20, "min": 1, "max": 10000}),
"cfg":    ("FLOAT", {"default": 8.0, "min": 0.0, "max": 100.0, "step": 0.1, "round": 0.01}),
"denoise":("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.01}),
"positive": ("CONDITIONING", {}),   # 只能连线，没有旋钮
```

其余三种的最小写法：

- **STRING 多行**：`"text": ("STRING", {"multiline": True, "dynamicPrompts": True})` — `CU/nodes.py:63`
- **BOOLEAN**：`"noise_mask": ("BOOLEAN", {"default": True})` — `CU/nodes.py:466`
- **COMBO**：`"upscale_method": (s.upscale_methods,)` — `CU/nodes.py:1898`（直接给一个 Python 列表）

### 1.3 下拉选项从哪来

三种来源，真实代码里都能对上：

1. **直接写在类里**：`CU/nodes.py:1893` 定义 `upscale_methods = [...]`，`:1898` 当类型用。
2. **从模块常量取**：`sampler_name: (comfy.samplers.KSampler.SAMPLERS, {})` — `CU/nodes.py:1615`。清单在别处维护，卡里只引用。
3. **远程/动态拉取**：`CU/nodes.py:1875-1883`

```python
"image": ("COMBO", {
    "image_upload": True,
    "image_folder": "output",
    "remote": {"route": "/internal/files/output", "refresh_button": True, "control_after_refresh": "first"},
})
```

第 3 种对我们最关键：**技能列表、知识库列表、MCP 服务列表、可用模型列表都是"会变的下拉"**，
必须走这个模式（一个 route + 一个刷新按钮 + 刷新后自动选第一项），而不是把清单硬编码进卡片。

### 1.4 类型串、通配 `*` 与 union

链路的合法性只看一个东西：**字符串**。没有结构类型，没有继承。

权威枚举在 `CU/comfy/comfy_types/node_typing.py:16-71`，其中三个"伪类型"是设计精髓：

```python
ANY       = "*"                            # node_typing.py:54  和任何类型都相容
NUMBER    = "FLOAT,INT"                    # node_typing.py:59  是浮点也可以是整数
PRIMITIVE = "STRING,FLOAT,INT,BOOLEAN"     # node_typing.py:61  任意标量
```

而且它重载了 `__ne__`，用"集合互相包含"来判定相等（`node_typing.py:64-71`）——这就是
"`FLOAT` 的线能插进 `FLOAT,INT` 的口"的底层实现。

真正的校验函数只有 54 行，逻辑极其简单（`CU/comfy_execution/validation.py:193-247`）：

```python
received_types = set(t.strip() for t in received_type.split(","))   # :235
input_types    = set(t.strip() for t in input_type.split(","))      # :236
if IO.AnyType.io_type in received_types or IO.AnyType.io_type in input_types:   # :239
    return True                                                      # '*' 通吃
if strict:
    return received_types.issubset(input_types)                      # :244 严格：全包含
else:
    return len(received_types.intersection(input_types)) > 0         # :247 松散：有交集即可
```

特殊处理：`MatchType` 直接放行，**因为"万能口"的最终判定交给前端**（`validation.py:222`）。
调用点在 `CU/execution.py:985`。

union 在声明侧就是逗号串；新版 API 里还有一种更可读的写法 `io.MultiType.Input("match", [io.Image, io.Mask])`
（`CU/comfy_extras/nodes_post_processing.py:483`）。

> **对 MausBot 的意义**：我们的端口类型就用字符串（`TEXT`/`INT`/`PERSONA`/`ENGINE`/`KB`/`CONTEXT`…），
> 兼容性 = 相等 + `*` 通吃 + 逗号 union 有交集。**不要引入结构化类型或类型继承**——ComfyUI
> 能靠后端一份 schema 驱动整个前端，靠的就是这个极简规则。
> 另外：`NUMBER`/`PRIMITIVE` 这种"合并类型"能救我们很多事——数字卡出来的线既能插"条数"也能插"温度"。

---

## 2. widget 与"万能口"

### 2.1 关键事实：一个参数同时是旋钮和插口（v1.16 之后）

这是本次调研**最重要、也最推翻我们现有设计**的一条。

前端建卡时，对每一个输入，会**同时**尝试两件事（`FE/src/services/litegraphService.ts:442-452`）：

```ts
function addInputs(node, inputs) {
  for (const inputSpec of orderedInputSpecs) {
    addInputSocket(node, inputSpec)     // 画插口
    addInputWidget(node, inputSpec)     // 画旋钮
  }
}
```

- `addInputSocket`（`litegraphService.ts:304-325`）：**如果这个类型有对应的旋钮实现，就不单独开插口**——因为旋钮会自己带一个出来。
- `addInputWidget`（`litegraphService.ts:371-437`）：先按类型查旋钮工厂 `widgetStore.widgets.get(type)`（`:393`），
  造完旋钮后，**只要没标 `socketless`，就马上调用 `node.addInput(...)` 把插口补上**（`:426-433`）：

```ts
if (!widget.options.socketless) {
  node.addInput(inputName, inputSpec.type, {
    shape: inputSpec.isOptional ? RenderShape.HollowCircle : undefined,
    widget: { name: inputName, [GET_CONFIG]: () => inputSpecV1 }   // ← 插口上挂着"我是哪个旋钮"
  })
}
```

也就是说：**一个 `INT` 参数，屏幕上既有数字框，左边也有一个小圆点可以拉线。**
没拉线时数字框的值就是字面量；拉了线时，线胜出。两者共存，不是互斥模式。

**类型 → 旋钮**的映射表在 `FE/src/scripts/widgets.ts:58-85`：
`INT / FLOAT / BOOLEAN / STRING / COMBO` 之外还有 `IMAGEUPLOAD / COLOR / RANGE / TEXTAREA` 等 20 多种，
外加一批"动态"旋钮（`:84` 的 `...dynamicWidgets`）。**这就是"卡片看起来不单一"的真正来源**：
不是参数多，而是同一个口能长出完全不同的控件（滑杆、色板、上传框、多行框）。

`forceInput: true` 是唯一的例外（`litegraphService.ts:394` 直接 return）：**只开插口、不画旋钮**。
它给"纯句柄类型"用——比如 `MODEL`、`CONDITIONING` 这种根本不可能是手填的。

### 2.2 "Convert widget to input" 已经被官方废弃

我们在上一轮做的"接线后参数变只读、由上游卡供给"——**正是 ComfyUI v1.16 之前的行为，而 ComfyUI 已经把它删了。**

```ts
// FE/src/extensions/core/widgetInputs.ts:609-614
nodeType.prototype.convertWidgetToInput = function (this: LGraphNode) {
  console.warn(
    'Please remove call to convertWidgetToInput. Widget to socket conversion is no longer necessary, as they co-exist now.'
  )
  return false
}
```

后端类型定义里写得更清楚（`CU/comfy/comfy_types/node_typing.py:106-111`）：

```
defaultInput: @deprecated in v1.16 frontend. v1.16 frontend allows input socket and widget to co-exist.
- defaultInput on required inputs should be dropped.
- defaultInput on optional inputs should be replaced with forceInput.
```

迁移代码也还留着：老工作流里为 `forceInput` 输入存过的"假旋钮值"，加载时会被丢掉
（`FE/src/utils/litegraphUtil.ts:151-200`）。

> **对 MausBot 的意义（要改设计）**：不要做"只读态"。让每个参数默认就带一个插口。
> 接了线 → 线赢；把线拔掉 → 旋钮值回来。这样"参数化"就不是一个开关，而是随时可做的动作，
> 用户也不会因为"接错线"而失去手填的能力。

### 2.3 双击一个口，自动长出一张原始卡

`FE/src/extensions/core/widgetInputs.ts:652-691`：双击任意一个可以接字面量的插口，
前端会**自动新建一个 `PrimitiveNode`、连到那个口上**，位置算法还避开已有卡片（`:679-687`）。

这是"从字面量变成连线"的**零门槛入口**——用户不需要去菜单里找"文本卡"，
双击一下口就行。我们把文本卡/数字卡做好了，但没做这个入口，所以用户感觉不到它们的存在。

### 2.4 四张"工具卡"各解决什么

| 卡 | 类型 | 它解决什么 | 证据 |
|---|---|---|---|
| **PrimitiveNode** | 前端虚拟节点 | 把"手填的值"变成一根可复用的线。它自身**不会出现在执行请求里**，只是在提交前把值写进目标卡的旋钮 | 定义 `FE/src/extensions/core/widgetInputs.ts:53-66`（`isVirtualNode = true` 在 `:61`）；写值 `FE/src/extensions/core/widgetValuePropagation.ts:76-83`；提交时跳过虚拟节点 `FE/src/utils/executionUtil.ts:116-124` |
| **Reroute** | 走线用的"中继点" | 只整理连线走向，不做任何计算。新版里**已经不是节点**，而是连线网络上的点（`FE/src/lib/litegraph/src/Reroute.ts:77` `export class Reroute`，不继承 `LGraphNode`）；老工作流里的 Reroute 节点会被迁移掉（`FE/src/utils/migration/migrateReroute.ts:20-29`） | 同左 |
| **Note / MarkdownNote** | 纯注释 | 只有一个多行文本旋钮、**没有任何输出**，不参与执行（`FE/src/scripts/changeTracker.ts:238` 把 `Note`/`MarkdownNote` 列为非可执行类型）。定义在 `FE/src/stores/nodeDefStore.ts:46-76` | 同左 |
| **control_after_generate** | 不是卡，是旋钮旁边的小下拉 | 让"种子"这类值每次跑完自动变（`fixed`/`increment`/`decrement`/`randomize`，COMBO 还有 `increment-wrap`）。它自己**不进入执行请求** | 选项表 `FE/src/core/graph/widgets/controlWidget.ts:3-12`；实现 `FE/src/core/graph/widgets/valueControlWidgets.ts:109-124`（`serialize: false` 在 `:116`，注释就在 `:121-122`） |

三个"虚拟"系统卡的定义也在前端写死，用作占位 schema（`FE/src/stores/nodeDefStore.ts:21-77`）：

```
PrimitiveNode : 输出 ['*']                output_name ['connect to widget input']   (:22-33)
Reroute       : 输入 {'': ['*', {}]}      输出 ['*']                              (:34-45)
Note          : 输入 STRING multline      输出 []                                   (:46-60)
```

> **对 MausBot 的意义**：
> - **`PrimitiveNode` 的"万能"是靠 `*` 输出 + 前端自适应**（它连到谁，就变成谁的类型）。
>   我们不需要为"文本/数字/开关"各做一套卡片类型再让用户挑对——一张 `*` 卡 + 自动跟随类型更省事，
>   但代价是连线看不到类型。**折中：保留现有的文本卡/数字卡（类型明确），同时把它们的输出也标成 `*` 兼容，
>   这样既能插任何口、又能显示原类型。**
> - **`Note` 我们完全没有**——但"画布上要能写字"是非程序员用户的硬需求，建议照抄（无输入口、无输出口、不执行）。
> - **`control_after_generate` 对应的产品需求是"批量试参数"**：用户想让条数/温度连着跑 5 个值。
>   这个功能对 MausBot 比对 ComfyUI 更值钱（LLM 采样本来就是随机的），建议做成"数字卡上的小下拉"。

---

## 3. 序列化与执行

### 3.1 两套 JSON：保存用 vs 执行用

| | UI 工作流（保存/分享） | API prompt（提交执行） |
|---|---|---|
| 生成者 | `graph.serialize()` | `graphToPrompt()` |
| 节点键 | 数字 id | 数字 id（字符串） |
| 有没有布局/颜色/分组 | **有** | **没有** |
| 参数长什么样 | 旋钮值列表 + 连线表分开存 | 一个字典：字面量 **或** `[源节点, 输出槽]` |

`graphToPrompt` 一次返回两样东西（`FE/src/utils/executionUtil.ts:59-62`）：
`{ workflow, output }` —— 前者给人看/存盘，后者给后端跑。

### 3.2 一个参数什么时候是字面量、什么时候是 `[node_id, slot]`

**这是 issue 里问的核心，答案在前端 40 行代码里**（`FE/src/utils/executionUtil.ts:126-166`）：

```ts
// ① 先把这张卡上所有旋钮的值，一律当字面量塞进去
for (const [i, widget] of widgets.entries()) {
  if (!widget.name || widget.options.serialize === false) continue      // :134
  const widgetValue = widget.serializeValue ? await widget.serializeValue(node, i) : widget.value
  inputs[widget.name] =
    Array.isArray(widgetValue) ? { __value__: widgetValue } : widgetValue   // :147-149
}

// ② 再看每一个插口：有线就是链接，没线就用旋钮值
for (const [i, input] of node.inputs.entries()) {
  const resolvedInput = node.resolveInput(i)
  if (!resolvedInput) continue                                          // :156
  if (resolvedInput.widgetInfo) {                                       // :159
    inputs[input.name] = resolvedInput.widgetInfo.value                 // :161 → 字面量
    continue
  }
  inputs[input.name] = [resolvedInput.origin_id, resolvedInput.origin_slot]  // :165 → 链接
}
```

三个细节值得抄：

1. **`[a, b]` 这个形状本身就是"链接"的暗号**，所以数组值得用 `{__value__: [...]}` 包一层
   （`:139-148`，注释原文："By default, Array values are reserved to represent node connections"）。
   后端 `is_link()` 就是照这个形状认的（`CU/comfy_execution/graph_utils.py:1-10`：长度 2、`[0]` 是字符串、`[1]` 是数字）。
2. **被静音的卡根本不进 prompt**（`:118-124`），虚拟卡也不进（`:119`）。
3. **指向不存在节点的链接会被清掉**（`:194-201`）。

后端一侧，链接的解析只有一句（`CU/execution.py:179-193`）：
拿到 `[src, slot]` → 去"已执行缓存"里取 `src` 的输出 → 取第 `slot` 个。

### 3.3 执行器：从输出卡倒着拉 + 内容签名缓存 + 拓扑

**（a）先定"要跑哪些卡"——只从"输出卡"出发往回走。**
提交时 `server.py:1204` 调 `validate_prompt`，它扫全图只认 `OUTPUT_NODE = True` 的卡：

```python
if hasattr(class_, 'OUTPUT_NODE') and class_.OUTPUT_NODE is True:   # CU/execution.py:1217
    if partial_execution_list is None or x in partial_execution_list:
        outputs.add(x)                                              # :1219
...
if len(outputs) == 0:
    return (False, {"type": "prompt_no_outputs", "message": "Prompt has no outputs"}, [], {})  # :1221-1228
```

**没有输出卡 = 直接报错拒绝执行。** 这是 ComfyUI 的硬规则：图不是"被运行"的，是"为了产出某个输出而被拉动的"。
例子：`SaveImage.OUTPUT_NODE = True`（`CU/nodes.py:1695`）、`SaveLatent` 同（`:527`）。

**（b）拓扑序：每个卡数"还有几个上游没跑"。**
`TopologicalSort` 用 `blockCount` 记这个数（`CU/comfy_execution/graph.py:117-125`）；
`add_node` 扫这张卡的每个输入，凡是链接就登记一条强依赖，**但 `lazy` 输入默认不算**（`graph.py:174-176`）；
就绪判定就是 `blockCount == 0`（`graph.py:204-205`）：

```python
def get_ready_nodes(self):
    return [node_id for node_id in self.pendingNodes if self.blockCount[node_id] == 0]
```

主循环 `while not execution_list.is_empty()` 在 `CU/execution.py:820-836`。

**（c）缓存：算过一次且输入没变，就不算第二次。**
命中缓存的卡**直接返回上次的结果**，连前置输入都不去解析（`CU/execution.py:466-472`）。
开局还会广播一份"哪些卡是缓存命中的"（`execution.py:806-815`，`execution_cached` 消息）。

缓存的键是什么？——**内容签名**，包含三样（`CU/comfy_execution/caching.py:110-128`）：

```python
signature = [class_type, await self.is_changed_cache.get(node_id)]   # :117
for key in sorted(inputs.keys()):
    if is_link(inputs[key]):
        signature.append((key, ("ANCESTOR", ancestor_index, ancestor_socket)))   # :125
    else:
        signature.append((key, inputs[key]))                                     # :127
```

翻译成人话：**"这张卡是什么类型" + "它自己报不报'我变了'" + "每个上游是谁" + "每个字面量是多少"**。
改了任意一个字面量 → 这张卡和它所有下游的签名都变 → 重跑；没改 → 复用。
`IS_CHANGED` / `fingerprint_inputs` 是节点自报"我变了"的钩子（`CU/execution.py:65-106`）。

**（d）惰性求值**：如果一张卡实现了 `check_lazy_status`，它可以只把"这次真正需要的输入"
补成强依赖，其余上游先不跑（`CU/execution.py:524-545`）。这是"条件分支"的官方做法。

**（e）输出卡**：`OUTPUT_NODE` 不是"最后一张卡"，而是"这个结果要交出去"的标记——
`SaveImage` 本身还返回 `IMAGE`（`nodes.py:1691`），下游可以继续接。
`--force-output-rerun` 模式下输出卡会被强制重跑一次以重新落盘，但它的输入仍然吃缓存（`execution.py:439-447`）。

> **对 MausBot 的意义（三条硬结论）**：
> 1. **必须有"输出卡"概念**。我们的画布现在没有终点，用户不知道"跑到哪算完"。建议"对话卡/结果卡"就是输出卡，
>    且没有它时**拒绝运行并给出提示**。
> 2. **LLM 调用是花钱且非确定性的**，所以缓存要更保守：给对话卡标 `NOT_IDEMPOTENT`
>    （`caching.py:118` 已经支持这个标记，带了它就一定重跑），只缓存"稳定的中间产物"（知识库句柄、引擎配置、人设）。
> 3. **惰性求值正好是"条件分支"**：Playbook 里的 if/else 不用新造卡，用 `check_lazy_status` 的机制让没走到的分支不执行。

---

## 4. ComfyUI 的"原始卡"清单

严格说，ComfyUI 的纯输入/工具型卡片只有三小类，但每一类都精准对应一个产品需求。

**（1）标量原始卡（5 张，后端真实节点）** — `CU/comfy_extras/nodes_primitive.py`

| 卡 | node_id | 参数 | 输出 | 行号 |
|---|---|---|---|---|
| Text | `PrimitiveString` | 字符串 | `STRING` | `:7-21` |
| Text (Multiline) | `PrimitiveStringMultiline` | 字符串，`multiline=True` | `STRING` | `:24-39` |
| Int | `PrimitiveInt` | `min/max = ±sys.maxsize`，`control_after_generate=fixed` | `INT` | `:42-57` |
| Float | `PrimitiveFloat` | `min/max = ±sys.maxsize`，`step=0.1` | `FLOAT` | `:60-75` |
| Boolean | `PrimitiveBoolean` | 布尔 | `BOOLEAN` | `:78-93` |

注意 **Int / Float 是分开的两张卡**，不是一张"数字卡"。原因是端口类型是兼容性的唯一键（§1.4），
`INT` 的线插不进 `FLOAT` 的口——分开才能让类型检查有用。

还有一张同构的变体：`SeedNode`（`CU/comfy_extras/nodes_seed.py:7-23`），
就是把 `INT + control_after_generate=fixed` 抽成独立卡，专门给种子用。

**（2）虚拟工具卡（3 张，前端写死）**
`PrimitiveNode`（`*` 输出、自适应）、`Reroute`（整理走线）、`Note`/`MarkdownNote`（纯注释，不执行）。
定义见 `FE/src/stores/nodeDefStore.ts:21-77`，行为见 §2.4。

**（3）结构化工具卡（少量，`utilities` 分类）**

| 卡 | node_id | 作用 | 证据 |
|---|---|---|---|
| Create List | `CreateList` | 把若干个任意类型的输入打成一个列表（输入个数可自动增长） | `CU/comfy_extras/nodes_toolkit.py:5-32`（`io.Autogrow.TemplatePrefix` + `io.AnyType.Input`） |
| Get Item From List | `GetItemFromList` | 从列表取第 N 个 | `CU/comfy_extras/nodes_toolkit.py:35-52` |
| 逻辑：Not / And / Or | `ComfyNotNode` / `ComfyAndNode` / `ComfyOrNode` | 布尔运算，接受任意类型（`*` 输入） | `CU/comfy_extras/nodes_logic.py:14-90` |
| 分支 / 开关 | `BranchNode` / `ComfySwitchNode` | 按条件选一路 | `CU/comfy_extras/nodes_logic.py:93-160` |
| 自定义下拉 | `CustomCombo` / `ConvertStringToComboNode` | 让用户现场填选项 / 把字符串变下拉 | `CU/comfy_extras/nodes_logic.py:218,346` |
| 字符串运算 | `StringFormat` / `StringConcatenate` / `StringSubstring` / `StringLength` / `CaseConverter` | 文本加工，输入多为 `*` | `CU/comfy_extras/nodes_string.py:13-110` |

**对我们最有参考价值的一张是 `CreateList`**：它用 `io.Autogrow` 让输入口的**数量可以长**。
MausBot 里"多知识库 / 多技能 / 多 MCP 工具"正是这种形状——**不要为"接几个"造 3 张卡，让口能长**。

---

## 5. 映射表：ComfyUI 概念 → MausBot 基础能力

### 5.1 概念级映射

| ComfyUI | 本质 | MausBot 上对应什么 | 备注 |
|---|---|---|---|
| `MODEL` / `CLIP` / `VAE` 句柄 | 加载出来、可被多处复用的**资源** | `ENGINE`（引擎/模型/推理强度/凭证）、`PERSONA`（人设）、`KB`（知识库句柄） | 资源卡**只产出句柄，不做动作** |
| `KSampler` | **跑一次**的动作 | `CHAT`（对话卡，一次 bot 回合） | 唯一会产生随机性/花费的卡 |
| `CLIPTextEncode` | 把文本**编码**成可用的东西 | `RETRIEVE`（检索：query → CONTEXT）、`SKILL`（把技能说明注入上下文） | 文字"变成上下文"的两步 |
| `LoraLoader`（选一个 + 强度） | 挂载一个可调强度的**外挂能力** | 技能卡（技能 + 强度） | 形状几乎 1:1，还能像 LoRA 一样串联 |
| `LoadImage`（远程下拉） | **会变的清单** | 知识库来源、MCP 服务、技能列表、模型列表 | 走 §1.3 的 `remote` 模式 |
| `PrimitiveNode` / 5 张原始卡 | 把手填值变成线 | 文本卡 / 数字卡 / 开关卡 / 选项卡 | 已有 |
| `Note` | 画布上的便签 | **缺**，建议补 | 非程序员会用 |
| `control_after_generate` | 批量试值 | 数字卡上的"跑完自动变" | 建议补 |
| `OUTPUT_NODE`（SaveImage） | 结果的终点 | `CHAT` 卡（或单独的"结果卡"） | **必须有** |
| 缓存签名 | 没变就复用 | 只缓存稳定中间产物；对话卡标 `NOT_IDEMPOTENT` | LLM 场景要更保守 |
| `Subgraph` / Group Node | 把一段图折叠复用 | **Playbook** | Playbook 不该是"一个步骤列表参数"，而是子图 |
| `Autogrow`（CreateList） | 口能长 | 多技能/多知识库/多工具 | 避免造 N 张卡 |
| `lazy` / `check_lazy_status` | 条件执行 | Playbook 的 if/else、MCP 工具是否调用 | 不用新造控制端口 |
| `*` 通配口 | 万能口 | 文本卡/数字卡的输出兼容任意口 | 见 §2.4 |

### 5.2 能力级映射（6 张现有卡 vs MausBot 模块）

MausBot 侧证据路径相对 `reference/openmausbot/`（见 `research/openmausbot-architecture.md`）。

| MausBot 能力 | 现有卡片 | 实际是什么 | 应该拆成 | 必须能"从字面量变连线"的参数 |
|---|---|---|---|---|
| DSH 引擎（`server/drivers/acp/deepseek.ts:376-377` spawn `--profile acp`；`server/drivers/acp/core.ts:529`） | 角色卡里的"引擎" | 一份**连接+模型配置** | **引擎卡** → `ENGINE` | 模型、推理强度（要能被上游"路由决策"卡决定） |
| 人设（`server/bot-profile.ts` 一族） | 角色卡里的"人设" | 一段**文本资源** | **人设卡** → `PERSONA` | 人设正文（要能接文本卡/检索结果） |
| 记忆（`server/memory-*.ts`、`server/bot-memory-cap.ts`） | 角色卡里的"记忆" | 读+写两个动作 + 一份配置 | **记忆卡** → `MEMORY` | 条数上限（要能接数字卡扫参） |
| 技能（`server/skill-burger/*`、`skills/`） | 技能卡 | 一个**可挂载、可调强度**的资源 | **技能卡** → `SKILL`（可串联） | 技能名（要能被条件卡选出）、强度 |
| 知识库（来源/召回） | 知识库卡 | **句柄 + 检索动作**混在一起 | **知识库卡** → `KB` ＋ **检索卡** → `CONTEXT` | top_k、查询词（查询必须能从上游来） |
| Playbook（`server/saved-steps/*`） | Playbook 卡 | 一段**可复用的图** | **子图**（不是卡） | 子图暴露出来的每个 widget |
| MCP（`server/mcp-*.ts`、`server/harness-mcp-proxy.ts`） | MCP 服务卡 | **连接** + **调用**混在一起 | **MCP 服务卡** → `MCP_SESSION` ＋ **MCP 调用卡** → `TOOL_RESULT` | 工具名、参数（参数要 Autogrow 长口） |
| 浏览器/VM（`server/browser/*`、`server/browser/cdp/*`、`server/local-apps/*`、`src/components/DesktopViewer.tsx`） | VM/浏览器卡 | **会话** + **一堆动作**混在一起 | **会话卡** → `PAGE` ＋**动作卡**（打开/点击/截图）→ `SNAPSHOT` | 目标 URL、选择器、超时 |
| bot 互聊（`server/bot-link/*`、`server/board/*`） | 无 | 一条**消息通道** | **互聊卡** → `MESSAGE` 或作为 `CHAT` 的一个输入口 | peer id |
| 路由决策（`server/decider/*`：room-routing / inbox-triage / turn-effort） | 无 | 一个**选路动作** | 复用**条件/开关卡**，输出喂给引擎卡的 `ENGINE` | 无（它是产出者） |

### 5.3 为什么"必须能变连线"要按这个标准划

一条判据就够了：**这个参数的取值，是不是"另一张卡的产出"？**

- 是 → 必须能连线。否则用户只能手动抄一个数字/一段文字过来，链就断了。
- 否（它是"身份/连接信息"，比如 MCP 的命令行、浏览器的 profile 路径）→ 可以只做旋钮。
  连线收益低，且连了反而看不清"到底连了哪个服务"。

按此，**内容类参数（人设正文、查询词、技能选择）和每次跑要调的数值（top_k、强度、温度、条数、超时）必须可连线；
连接类参数（地址、授权、文件路径）不强制。**

---

## 6. 判据：6 张"能力包卡"该不该拆

### 6.1 结论

**该拆。但不是拆成"一个参数一张卡"，而是沿着"类型化产物"的边界拆。**

### 6.2 四条判据（按顺序问，命中即拆）

1. **这张卡里有 ≥2 个"别人可能想单独复用的中间产物"吗？**
   例：角色卡同时产出"人设"和"引擎配置"——两个 bot 想共用一套人设、各自用不同引擎，现在做不到。
   → 拆。
2. **这张卡里有某个参数，其实是"另一个动作的结果"吗？**
   例：知识库卡的"召回条数"要生效必须先"检索"，而检索需要查询词——查询词却不在卡上。
   → 拆（把检索拆成独立卡）。
3. **这张卡里有没有"参数表分属不同生命周期"？**
   例：MCP 卡里"服务怎么连"（配一次）和"调哪个工具、传什么参"（每次变）混在一张表里。
   → 拆。
4. **拆完之后，用户能不能在原本被锁死的两步之间插入一个新动作？**
   例：拆出"检索卡"后，用户能在检索结果和对话之间插一个"摘要/过滤"。
   → 能插才值得拆；不能插说明这个边界没意义，别拆。

**反向判据（不该拆）**：一张卡内部是**一次不可分割的计算**，参数只是这次计算的旋钮。
`KSampler` 有 9 个参数但不该拆——它们是同一次采样的不同侧面。技能卡（技能 + 强度）同理，
它就是 `LoraLoader` 的形状，不该拆。

### 6.3 逐张裁定

| 现有卡 | 命中判据 | 裁定 | 理由（一句话） |
|---|---|---|---|
| Bot 角色卡（人设/引擎/记忆） | 1、3 | **拆成 3 张** | 三个独立资源，生命周期和复用方式完全不同；它现在是"上帝卡" |
| 技能卡（技能/强度） | — | **保留 1 张** | 一次挂载动作 + 一个强度旋钮，就是 `LoraLoader` |
| 知识库卡（来源/召回条数） | 2 | **拆成 2 张** | "是哪本库"是资源，"查什么、取几条"是动作 |
| Playbook 卡（步骤） | 1、3 | **改成子图** | 步骤列表是"一段图"，不是"一个参数"；塞进 widget 等于把图压成文本 |
| MCP 服务卡 | 3 | **拆成 2 张** | "怎么连"配一次；"调哪个工具、传什么参"每次都变 |
| VM/浏览器工具卡 | 1、3 | **拆成 2 张** | "会话"是一个产物，"动作"是很多个不同的动作 |

**"感觉太单一"的诊断（这才是用户反馈的真问题）**：
6 张卡的形状全是"一堆参数 + 一个结果"，区别只在参数字段名。ComfyUI 的卡片形状之所以丰富，
是因为**端口的类型和数量在分化**：有 0 个输入的（原始卡）、0 个输出的（Note）、
只有 1 个 `*` 口的（Reroute/Primitive）、多个类型化句柄的（KSampler 要 MODEL+CONDITIONING×2+LATENT）、
只有参数没有口的（纯配置卡）。**解法不是加参数，是让端口分化。**

---

## 7. v1 建议保留的卡片清单（具体到口和参数）

端口类型建议（字符串，遵循 §1.4 的极简规则）：
`TEXT`｜`INT`｜`FLOAT`｜`BOOL`｜`COMBO`｜`PERSONA`｜`ENGINE`｜`SKILL`｜`MEMORY`｜`KB`｜`CONTEXT`｜`MCP_SESSION`｜`TOOL_RESULT`｜`PAGE`｜`SNAPSHOT`｜`MESSAGE`｜`*`（通配）

图例：**口** = 可连线；**旋钮** = 参数，且**默认同时带一个插口**（§2.1）；**必须可连线**标 ⚡。

### 第一梯队：v1 必须有的 9 张

| # | 卡 | 输出 | 口（输入） | 旋钮（参数） |
|---|---|---|---|---|
| 1 | **文本卡** | `TEXT`（标注兼容 `*`） | 无 | 文本（多行）、是否做变量替换（`BOOL`） |
| 2 | **数字卡** | `INT`（兼容 `*`） | 无 | 数值、最小、最大、步长、跑完自动变（`fixed/increment/decrement/randomize`） |
| 3 | **开关卡** | `BOOL` | 无 | 开/关、开时文字、关时文字 |
| 4 | **人设卡** | `PERSONA` | `TEXT` 人设正文 ⚡ | 追加默认约束（`BOOL`）、语气说明（`TEXT` 多行） |
| 5 | **引擎卡** | `ENGINE` | 无（凭证走 hidden 注入） | 模型（`COMBO`，远程清单）⚡、推理强度（`COMBO`）⚡、温度（`FLOAT` 0–2 step .1）⚡、最大轮次（`INT`）⚡ |
| 6 | **技能卡** | `SKILL` | `TEXT` 使用说明（可选）⚡；`SKILL` 上游（可串联，可选） | 技能（`COMBO`，来源=磁盘技能目录，需刷新）⚡、强度（`FLOAT` 0–1 step .05）⚡ |
| 7 | **知识库卡** | `KB` | 无 | 来源（`COMBO`，远程清单）、切块大小（`INT`）、重叠（`INT`） |
| 8 | **检索卡** | `CONTEXT` | `KB` ⚡、`TEXT` 查询词 ⚡ | 取几条 top-k（`INT` 1–20）⚡、相似度下限（`FLOAT` 0–1）⚡ |
| 9 | **对话卡（输出卡）** | `TEXT`（回复） | `ENGINE` ⚡、`PERSONA` ⚡、`SKILL`（可多个，Autogrow）⚡、`CONTEXT`（可多个）⚡、`MEMORY` ⚡、`TEXT` 用户消息 ⚡ | 超时（`INT`）⚡、是否流式（`BOOL`）；**这张卡标 `OUTPUT_NODE`，没有它就禁止运行** |

### 第二梯队：v1 建议带上（形状决定"不单一"的观感）

| # | 卡 | 输出 | 口 | 旋钮 |
|---|---|---|---|---|
| 10 | **记忆卡** | `MEMORY` | `TEXT` 要固化的内容（可选）⚡ | 层（`COMBO` 会话/长期）、条数上限（`INT`）⚡、写入开关（`BOOL`） |
| 11 | **选项卡** | `COMBO` | 无 | 选项列表、默认项（给"算法/策略"这类小集合用） |
| 12 | **便签卡（Note）** | 无（不执行） | 无 | 文本（多行）；照抄 `FE/src/stores/nodeDefStore.ts:46-60` |

### 第三梯队：v2（这轮不做，但要知道它们是怎么被拆出来的）

| 卡 | 输出 | 为什么 v2 |
|---|---|---|
| MCP 服务卡 | `MCP_SESSION` | 连接配一次、会话可复用；先确认 v1 的对话卡跑通再接工具 |
| MCP 调用卡 | `TOOL_RESULT` | 参数需要 Autogrow（口会变多），实现成本高 |
| 浏览器/VM 会话卡 | `PAGE` | 同上 |
| 浏览器动作卡（打开/点击/截图） | `SNAPSHOT` / `TEXT` | 每个动作一张卡，数量多，先做"打开+截图"两张验证 |
| Playbook 子图 | 看子图暴露了什么 | 需要先有子图能力（折叠/展开、暴露内部 widget） |
| bot 互聊卡 | `MESSAGE` | 依赖会话基础设施 |
| 条件/开关卡 | 任意 | 用 `lazy` 机制实现，不用新造控制端口（§3.3d） |

### 拆解前后对比

- **拆前**：6 张卡，每张 8–12 个参数，1 个输出。用户面对的是 6 个"黑盒"。
- **拆后 v1**：12 张卡，其中 3 张是"零输入"的原始卡、1 张是"零输出"的便签、
  1 张是"多类型入口"的对话卡、7 张是"少量口 + 少量参数"的配置/算子卡。
  **形状分化了，用户才看得出"这是一条流水线"。**

---

## 8. 对我们现有设计的 3 个修正（优先级从高到低）

1. **删掉"接线后参数只读"的模式。**
   改成 ComfyUI v1.16 的做法：旋钮和插口共存（`FE/src/services/litegraphService.ts:426-433`），
   连线时线赢、拔线时旋钮值回来。`convertWidgetToInput` 在官方已经是空实现（`FE/src/extensions/core/widgetInputs.ts:609-614`）。
   这一条会直接消掉用户的"我接完线就不会改了"的挫败感。

2. **补三个"零成本高收益"的小东西**：
   ① 双击插口自动生成原始卡（照抄 `widgetInputs.ts:652-691`）；
   ② 便签卡（`nodeDefStore.ts:46-60`）；
   ③ 数字卡的"跑完自动变"下拉（`controlWidget.ts:3-12` + `valueControlWidgets.ts:109-124`）。
   这三样都不改动执行引擎，但会让画布立刻"像个工具"。

3. **引入"输出卡"和缓存签名。**
   没有 `OUTPUT_NODE` 就不许跑（`CU/execution.py:1217-1228`）；缓存按"类型 + 自报变更 + 上游身份 + 字面量值"算签名
   （`CU/comfy_execution/caching.py:110-128`）。但**对话卡必须标 `NOT_IDEMPOTENT`**（`caching.py:118`），
   否则用户点两次"运行"会拿到同一个回复。

---

## 9. 证据索引（按仓库）

**ComfyUI @ `8624999`**
- 输入声明：`comfy/comfy_types/node_typing.py:96-211`（选项键）、`:16-71`（类型枚举）、`:182-194`（hidden）
- 真实节点：`nodes.py:1606-1634`（KSampler）、`:1893-1900`（下拉）、`:1875-1883`（远程下拉）、`:63`（多行）、`:466`（布尔）、`:527`、`:1695`（OUTPUT_NODE）
- 校验：`comfy_execution/validation.py:193-247`、`execution.py:985`
- 链接形状：`comfy_execution/graph_utils.py:1-10`
- 执行：`execution.py:466-472`（缓存命中）、`:514`、`:179-195`（链接解析）、`:1182-1228`（输出卡）、`:753-836`（主循环）
- 惰性：`execution.py:524-545`
- 拓扑：`comfy_execution/graph.py:117-205`
- 缓存签名：`comfy_execution/caching.py:110-128`、`execution.py:65-106`
- 原始/工具卡：`comfy_extras/nodes_primitive.py:7-108`、`nodes_seed.py:7-33`、`nodes_toolkit.py:5-60`、`nodes_logic.py:14-163`、`nodes_string.py:13-110`
- schema 下发：`server.py:892-911`

**ComfyUI_frontend @ `36bfac3`**
- 建卡：`src/services/litegraphService.ts:304-325`、`:371-437`、`:442-452`
- 旋钮工厂：`src/scripts/widgets.ts:58-91`
- 共存与双击：`src/services/litegraphService.ts:426-433`（插口挂在旋钮上）、`src/extensions/core/widgetInputs.ts:609-614`、`:652-691`
- Primitive 写值：`src/extensions/core/widgetValuePropagation.ts:18-84`
- 系统卡定义：`src/stores/nodeDefStore.ts:21-77`
- 序列化：`src/utils/executionUtil.ts:59-62`、`:116-124`、`:126-151`、`:154-166`、`:194-201`
- 链接解析：`src/lib/litegraph/src/subgraph/ExecutableNodeDTO.ts:208-263`
- 控制旋钮：`src/core/graph/widgets/controlWidget.ts:3-12`、`valueControlWidgets.ts:109-124`
- Reroute：`src/lib/litegraph/src/Reroute.ts:77`、`src/utils/migration/migrateReroute.ts:20-29`

**MausBot**：见 `research/openmausbot-architecture.md`（§4 引擎、§5 卡片候选、§5 映射表）。

## 10. 这份调研的局限

- 只读源码，**没有实际运行 ComfyUI**；凡是"用户可以怎样操作"的描述，都来自代码路径推导，不是实测截图。
- 前端有两套渲染（Canvas 与 Vue Nodes，`src/renderer/extensions/vueNodes/`），本文只追了主路径 `litegraphService`；
  Vue 那套的参数控件在 `src/renderer/extensions/vueNodes/widgets/composables/`，行为应等价但未逐行核对。
- 版本敏感：`convertWidgetToInput` 的废弃、`defaultInput` 的弃用都是 **frontend v1.16** 的分界（`node_typing.py:106-111` 注释）。
  如果参考的是更老的 ComfyUI 教程，会看到完全不同的"转换"流程。
- MausBot 侧的"知识库"在 `openmausbot-architecture.md` 里没有独立条目（只有 memory 一族），
  本文按"检索式知识库"这一常识理解来映射；若实际实现不同，§5.2 对应行需要修正。
