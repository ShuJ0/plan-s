import { test } from "node:test";
import assert from "node:assert/strict";
import { createRunner, type Engine, type WorkflowNode } from "./runner.ts";

function fakeEngine(): { engine: Engine; calls: { id: string; inputs: Record<string, unknown> }[] } {
  const calls: { id: string; inputs: Record<string, unknown> }[] = [];
  const engine: Engine = {
    async run(node: WorkflowNode, inputs: Record<string, unknown>) {
      calls.push({ id: node.id, inputs });
      return { out: node.id };
    },
  };
  return { engine, calls };
}

const outputChat = { outputCards: new Set(["chat"]) };

test("没有输出卡就拒绝运行", async () => {
  const { engine } = fakeEngine();
  const runner = createRunner(engine, outputChat);
  const outcome = await runner.run({
    nodes: [{ id: "t1", card: "text", params: { value: "你好" } }],
    links: [],
  });
  assert.deepEqual(outcome, { ok: false, error: "no-output" });
});

test("按拓扑序执行，被连线的参数以线上游为准", async () => {
  const { engine, calls } = fakeEngine();
  const runner = createRunner(engine, outputChat);
  const outcome = await runner.run({
    nodes: [
      { id: "t1", card: "text", params: { value: "你好" } },
      { id: "p1", card: "persona", params: { tone: "冷静" } },
      { id: "c1", card: "chat", params: { model: "deepseek" } },
    ],
    links: [
      { from: "t1", to: "p1", toInput: "body" },
      { from: "p1", to: "c1", toInput: "persona" },
    ],
  });
  assert.deepEqual(outcome, { ok: true, order: ["t1", "p1", "c1"] });
  assert.deepEqual(calls.map((c) => c.id), ["t1", "p1", "c1"]);
  assert.deepEqual(calls[1].inputs, { tone: "冷静", body: { out: "t1" } });
  assert.deepEqual(calls[2].inputs, { model: "deepseek", persona: { out: "p1" } });
});

test("成环会被拒绝", async () => {
  const { engine } = fakeEngine();
  const runner = createRunner(engine, outputChat);
  const outcome = await runner.run({
    nodes: [
      { id: "a", card: "text", params: {} },
      { id: "c1", card: "chat", params: {} },
    ],
    links: [
      { from: "a", to: "c1", toInput: "message" },
      { from: "c1", to: "a", toInput: "value" },
    ],
  });
  assert.deepEqual(outcome, { ok: false, error: "cycle" });
});
