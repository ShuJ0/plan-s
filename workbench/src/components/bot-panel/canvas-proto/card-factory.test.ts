import { expect, test } from "vitest";
import { cardsFor } from "./card-factory.ts";

test("技能 → 一张技能卡，技能名进参数", () => {
  const cards = cardsFor({ kind: "skill", name: "写周报", hint: "把要点排成周报" });
  expect(cards.length).toBe(1);
  expect(cards[0].group).toBe("ability");
  expect(cards[0].outputs[0][1]).toBe("SKILL");
  expect(cards[0].params.find((p) => p.name === "skill")?.value).toBe("写周报");
});

test("MCP 服务 → 会话卡 + 调用卡，工具进调用卡下拉", () => {
  const cards = cardsFor({ kind: "mcp", name: "github", tools: ["search", "read"] });
  expect(cards.length).toBe(2);
  expect(cards[0].outputs[0][1]).toBe("MCP_SESSION");
  expect(cards[1].outputs[0][1]).toBe("TOOL_RESULT");
  expect(cards[1].params.find((p) => p.name === "tool")?.options).toEqual(["search", "read"]);
});

test("媒体 → 引擎卡 + 生成卡，生成卡是输出卡", () => {
  const cards = cardsFor({ kind: "media", name: "ComfyUI", executor: "comfyui-local" });
  expect(cards.length).toBe(2);
  expect(cards[1].output).toBe(true);
  expect(cards[1].outputs[0][1]).toBe("IMAGE");
  expect(cards[0].params.find((p) => p.name === "executor")?.value).toBe("comfyui-local");
});
