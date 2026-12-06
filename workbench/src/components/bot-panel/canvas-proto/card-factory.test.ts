import { test } from "node:test";
import assert from "node:assert/strict";
import { cardsFor } from "./card-factory.ts";

test("技能 → 一张技能卡，技能名进参数", () => {
  const cards = cardsFor({ kind: "skill", name: "写周报", hint: "把要点排成周报" });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].group, "ability");
  assert.equal(cards[0].outputs[0][1], "SKILL");
  assert.equal(cards[0].params.find((p) => p.name === "skill")?.value, "写周报");
});

test("MCP 服务 → 会话卡 + 调用卡，工具进调用卡下拉", () => {
  const cards = cardsFor({ kind: "mcp", name: "github", tools: ["search", "read"] });
  assert.equal(cards.length, 2);
  assert.equal(cards[0].outputs[0][1], "MCP_SESSION");
  assert.equal(cards[1].outputs[0][1], "TOOL_RESULT");
  assert.deepEqual(cards[1].params.find((p) => p.name === "tool")?.options, ["search", "read"]);
});

test("媒体 → 引擎卡 + 生成卡，生成卡是输出卡", () => {
  const cards = cardsFor({ kind: "media", name: "ComfyUI", executor: "comfyui-local" });
  assert.equal(cards.length, 2);
  assert.equal(cards[1].output, true);
  assert.equal(cards[1].outputs[0][1], "IMAGE");
  assert.equal(cards[0].params.find((p) => p.name === "executor")?.value, "comfyui-local");
});
