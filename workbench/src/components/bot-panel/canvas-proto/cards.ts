export type ParamKind = "text" | "longtext" | "number" | "combo" | "toggle";
export type ParamValue = string | number | boolean;

export interface CardParam {
  name: string;
  label: string;
  kind: ParamKind;
  value: ParamValue;
  options?: string[];
  min?: number;
  max?: number;
}

/** input: values and notes · resource: handles the right panel owns · ability: actions · output: where the run ends. */
export type CardGroup = "input" | "resource" | "ability" | "output";

/** An input port: what it takes, and the parameter it drives when something is wired into it. */
export type CardPort = [name: string, type: string, param?: string];

export interface CardDef {
  key: string;
  group: CardGroup;
  label: string;
  hint: string;
  colorVar: string;
  inputs: CardPort[];
  outputs: Array<[name: string, type: string]>;
  params: CardParam[];
  /** Body height in px when the rows alone do not say it (a paragraph needs room). */
  bodyHeight?: number;
  /** The run ends here; a graph without one is not runnable. */
  output?: true;
  /** Canvas-only: no ports, nothing executes. */
  note?: true;
}

export const CARD_DEFS: CardDef[] = [
  {
    key: "text",
    group: "input",
    label: "文本卡",
    hint: "一段文字，接到任意文字口",
    colorVar: "--identity-yellow",
    inputs: [],
    outputs: [["文本", "TEXT"]],
    params: [{ name: "text", label: "文字", kind: "longtext", value: "你是一名编剧。先把这一场写成三句话。" }],
    bodyHeight: 150,
  },
  {
    key: "number",
    group: "input",
    label: "数字卡",
    hint: "一个可调数值",
    colorVar: "--identity-coral",
    inputs: [],
    outputs: [["数值", "INT"]],
    params: [{ name: "value", label: "数值", kind: "number", value: 3, min: 0, max: 100 }],
  },
  {
    key: "toggle",
    group: "input",
    label: "开关卡",
    hint: "开 / 关",
    colorVar: "--identity-silver",
    inputs: [],
    outputs: [["开关", "BOOL"]],
    params: [{ name: "on", label: "开关", kind: "toggle", value: true }],
  },
  {
    key: "choice",
    group: "input",
    label: "选项卡",
    hint: "几个选项里挑一个",
    colorVar: "--identity-green",
    inputs: [],
    outputs: [["选项", "COMBO"]],
    params: [
      { name: "options", label: "选项", kind: "text", value: "低；中；高" },
      { name: "value", label: "选中", kind: "text", value: "中" },
    ],
  },
  {
    key: "note",
    group: "input",
    label: "便签",
    hint: "画布上的说明，不参与运行",
    colorVar: "--identity-silver",
    inputs: [],
    outputs: [],
    params: [{ name: "text", label: "便签", kind: "longtext", value: "这一场：他推门进来，屋里只有一张桌子。" }],
    bodyHeight: 130,
    note: true,
  },
  {
    key: "persona",
    group: "resource",
    label: "人设卡",
    hint: "这个 bot 是谁、怎么说话",
    colorVar: "--identity-purple",
    inputs: [["人设正文", "TEXT", "body"]],
    outputs: [["人设", "PERSONA"]],
    params: [
      { name: "body", label: "人设", kind: "longtext", value: "你是 Workbench，我的参谋长。先听我说完，再动手。" },
      { name: "strict", label: "严格", kind: "toggle", value: false },
    ],
    bodyHeight: 150,
  },
  {
    key: "engine",
    group: "resource",
    label: "引擎卡",
    hint: "用哪个模型、多大力气",
    colorVar: "--identity-blue",
    inputs: [["模型", "TEXT", "model"]],
    outputs: [["引擎", "ENGINE"]],
    params: [
      { name: "model", label: "模型", kind: "combo", value: "DeepSeek", options: ["DeepSeek", "Claude", "GPT"] },
      { name: "effort", label: "推理", kind: "combo", value: "中", options: ["低", "中", "高"] },
      { name: "temperature", label: "温度", kind: "number", value: 7, min: 0, max: 20 },
      { name: "maxTurns", label: "轮次", kind: "number", value: 8, min: 1, max: 50 },
    ],
  },
  {
    key: "knowledge",
    group: "resource",
    label: "知识库卡",
    hint: "一本库，别人来查",
    colorVar: "--identity-cyan",
    inputs: [],
    outputs: [["知识库", "KB"]],
    params: [
      { name: "source", label: "来源", kind: "combo", value: "docs/", options: ["docs/", "wiki", "notes"] },
      { name: "chunk", label: "切块", kind: "number", value: 512, min: 64, max: 2048 },
      { name: "overlap", label: "重叠", kind: "number", value: 64, min: 0, max: 512 },
    ],
  },
  {
    key: "memory",
    group: "resource",
    label: "记忆卡",
    hint: "把什么记下来",
    colorVar: "--identity-pink",
    inputs: [["内容", "TEXT", "content"]],
    outputs: [["记忆", "MEMORY"]],
    params: [
      { name: "layer", label: "层", kind: "combo", value: "会话", options: ["会话", "长期"] },
      { name: "limit", label: "条数", kind: "number", value: 20, min: 1, max: 200 },
      { name: "write", label: "写入", kind: "toggle", value: true },
    ],
  },
  {
    key: "skill",
    group: "ability",
    label: "技能卡",
    hint: "挂一项能力，可串联",
    colorVar: "--identity-orange",
    inputs: [
      ["使用说明", "TEXT", "brief"],
      ["上游技能", "SKILL"],
    ],
    outputs: [["技能", "SKILL"]],
    params: [
      { name: "skill", label: "技能", kind: "text", value: "写作" },
      { name: "strength", label: "强度", kind: "number", value: 2, min: 1, max: 5 },
    ],
  },
  {
    key: "retrieval",
    group: "ability",
    label: "检索卡",
    hint: "拿库去查一段上下文",
    colorVar: "--identity-teal",
    inputs: [
      ["知识库", "KB"],
      ["查询", "TEXT", "query"],
    ],
    outputs: [["上下文", "CONTEXT"]],
    params: [
      { name: "topK", label: "取几条", kind: "number", value: 4, min: 1, max: 20 },
      { name: "minScore", label: "下限", kind: "number", value: 0, min: 0, max: 100 },
    ],
  },
  {
    key: "chat",
    group: "output",
    label: "对话卡",
    hint: "一次 bot 回合，结果回会话",
    colorVar: "--identity-red",
    inputs: [
      ["引擎", "ENGINE"],
      ["人设", "PERSONA"],
      ["技能", "SKILL"],
      ["上下文", "CONTEXT"],
      ["记忆", "MEMORY"],
      ["消息", "TEXT", "message"],
    ],
    outputs: [["回复", "TEXT"]],
    params: [
      { name: "timeout", label: "超时", kind: "number", value: 120, min: 10, max: 600 },
      { name: "stream", label: "流式", kind: "toggle", value: true },
    ],
    output: true,
  },
];

export const CARD_INDEX: Record<string, CardDef> = Object.fromEntries(CARD_DEFS.map((def) => [def.key, def]));

export const GROUPS: CardGroup[] = ["input", "resource", "ability", "output"];

export const GROUP_LABEL: Record<CardGroup, "botCanvas.group.input" | "botCanvas.group.resource" | "botCanvas.group.ability" | "botCanvas.group.output"> = {
  input: "botCanvas.group.input",
  resource: "botCanvas.group.resource",
  ability: "botCanvas.group.ability",
  output: "botCanvas.group.output",
};
