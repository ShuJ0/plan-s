import { describe, expect, it } from "vitest";

import { createTurnRunner, type TurnRunnerDeps } from "./turn-runner.ts";

/** The runner destructures its deps once; branches before dispatch read only the few a test names. */
function runnerWith(overrides: Record<string, unknown>) {
  const deps = new Proxy({ ...overrides }, {
    get: (target, key) => key in target ? target[key as string] : () => undefined,
  });
  return createTurnRunner(deps as unknown as TurnRunnerDeps);
}

const bot = { id: "ada", name: "Ada", threadId: "ada-chat", modelSelection: { instanceId: "claude", model: "sonnet" }, approvalGrant: false };

describe("the turn runner's admission branches", () => {
  it("refuses a paused bot before reading its task, provider, or usage", async () => {
    const runner = runnerWith({
      workspaceMaintenance: { assertAvailable() {} },
      moveFreeze: { assertTurns() {} },
      store: { bot: () => bot },
      botHolds: { text: () => "Ada is paused by the person.", held: () => true },
    });
    await expect(runner.beginTurn("ada", "hello")).rejects.toMatchObject({
      status: 409, code: "bot_held", message: "Ada is paused by the person.",
    });
  });

  it("refuses a bot whose approval level is still being confirmed, before its provider is read", async () => {
    const runner = runnerWith({
      workspaceMaintenance: { assertAvailable() {} },
      moveFreeze: { assertTurns() {} },
      store: { bot: () => bot, projectBotForTask: () => ({ ...bot, approvalGrant: true }) },
      botHolds: { text: () => null, held: () => false },
      starterCaps: { pausedText: () => null },
      healThreadModel: () => undefined,
      limitFailovers: { restore: () => false },
      registry: { get: () => undefined },
    });
    await expect(runner.beginTurn("ada", "hello")).rejects.toMatchObject({
      status: 409, code: "settling", message: "this bot's approval level is still being confirmed — try again",
    });
  });
});
