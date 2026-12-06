import type { CardDef } from "./cards.ts";

/**
 * A capability a plugin or external system declares, normalized to one shape.
 * Two sources feed it — a DSH plugin's declared skills/MCP servers and a
 * ComfyUI `/object_info` response — so `Capability` is a real seam, not a
 * hypothetical one.
 */
export type Capability =
  | { kind: "skill"; name: string; hint: string }
  | { kind: "mcp"; name: string; tools: string[] }
  | { kind: "media"; name: string; executor: string };

/**
 * The seam: turn one declared capability into the cards that expose it on the
 * canvas. The per-kind decomposition lives entirely behind this function.
 */
export function cardsFor(capability: Capability): CardDef[] {
  switch (capability.kind) {
    case "skill":
      return [skillCard(capability.name, capability.hint)];
    case "mcp":
      return [mcpSessionCard(capability.name), mcpCallCard(capability.name, capability.tools)];
    case "media":
      return [mediaEngineCard(capability.name, capability.executor), mediaGenerateCard(capability.name)];
  }
}

function skillCard(name: string, hint: string): CardDef {
  return {
    key: `skill:${name}`,
    group: "ability",
    label: `技能 · ${name}`,
    hint,
    colorVar: "--identity-orange",
    inputs: [["使用说明", "TEXT", "brief"]],
    outputs: [["技能", "SKILL"]],
    params: [
      { name: "skill", label: "技能", kind: "text", value: name },
      { name: "strength", label: "强度", kind: "number", value: 2, min: 1, max: 5 },
    ],
  };
}

function mcpSessionCard(name: string): CardDef {
  return {
    key: `mcp-session:${name}`,
    group: "resource",
    label: `MCP · ${name}`,
    hint: "连一个 MCP 服务",
    colorVar: "--identity-cyan",
    inputs: [],
    outputs: [["会话", "MCP_SESSION"]],
    params: [{ name: "server", label: "服务", kind: "text", value: name }],
  };
}

function mcpCallCard(name: string, tools: string[]): CardDef {
  return {
    key: `mcp-call:${name}`,
    group: "ability",
    label: `调用 · ${name}`,
    hint: "调一个工具",
    colorVar: "--identity-cyan",
    inputs: [["会话", "MCP_SESSION"]],
    outputs: [["结果", "TOOL_RESULT"]],
    params: [{ name: "tool", label: "工具", kind: "combo", value: tools[0] ?? "", options: tools }],
  };
}

function mediaEngineCard(name: string, executor: string): CardDef {
  return {
    key: `media-engine:${name}`,
    group: "resource",
    label: `图像引擎 · ${name}`,
    hint: "连哪台执行器",
    colorVar: "--identity-blue",
    inputs: [],
    outputs: [["引擎", "MEDIA_ENGINE"]],
    params: [{ name: "executor", label: "执行器", kind: "text", value: executor }],
  };
}

function mediaGenerateCard(name: string): CardDef {
  return {
    key: `media-generate:${name}`,
    group: "output",
    label: `生成 · ${name}`,
    hint: "提示词 → 图/视频，结果回会话",
    colorVar: "--identity-red",
    inputs: [["引擎", "MEDIA_ENGINE"]],
    outputs: [["结果", "IMAGE"]],
    params: [
      { name: "prompt", label: "提示词", kind: "longtext", value: "" },
      { name: "count", label: "张数", kind: "number", value: 1, min: 1, max: 9 },
    ],
    output: true,
  };
}
