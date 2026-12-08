import { expect, test } from "vitest";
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
  expect(outcome).toEqual({ ok: false, error: "no-output" });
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
  expect(outcome).toEqual({ ok: true, order: ["t1", "p1", "c1"] });
  expect(calls.map((c) => c.id)).toEqual(["t1", "p1", "c1"]);
  expect(calls[1].inputs).toEqual({ tone: "冷静", body: { out: "t1" } });
  expect(calls[2].inputs).toEqual({ model: "deepseek", persona: { out: "p1" } });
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
  expect(outcome).toEqual({ ok: false, error: "cycle" });
});
