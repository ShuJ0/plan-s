import { describe, expect, it, vi } from "vitest";

import type { ModelSelection } from "../contracts.ts";
import { persistModelFallback } from "./model-fallback.ts";

const selection = (model: string): ModelSelection => ({ instanceId: "deepseek", model });

function world(bot: ModelSelection, own?: ModelSelection) {
  const state = { bot, own };
  const store = {
    bot: () => ({ get modelSelection() { return state.bot; } }),
    taskByThread: () => ({ get modelSelection() { return state.own; } }),
    switchTaskModel: vi.fn((_botId: string, _threadId: string, next: ModelSelection, updateBotDefault: boolean) => {
      if (updateBotDefault) state.bot = next; else state.own = next;
    }),
  };
  return { store, state };
}

describe("persisting a session model fallback", () => {
  it("writes the fallback to the bot when the thread follows it", () => {
    const w = world(selection("deepseek-official/deepseek-v4-flash"));
    expect(persistModelFallback(w.store, "bot", "thread", {
      from: "deepseek-official/deepseek-v4-flash", to: "deepseek-account/deepseek-flash", instanceId: "deepseek",
    })).toBe(true);
    expect(w.store.switchTaskModel).toHaveBeenCalledWith("bot", "thread", selection("deepseek-account/deepseek-flash"), true, false);
    expect(w.state.bot.model).toBe("deepseek-account/deepseek-flash");
  });

  it("writes a thread's own selection without touching the bot's", () => {
    const w = world(selection("deepseek-v4-pro"), selection("deepseek-official/deepseek-v4-flash"));
    expect(persistModelFallback(w.store, "bot", "thread", {
      from: "deepseek-official/deepseek-v4-flash", to: "deepseek-account/deepseek-flash", instanceId: "deepseek",
    })).toBe(true);
    expect(w.store.switchTaskModel).toHaveBeenCalledWith("bot", "thread", selection("deepseek-account/deepseek-flash"), false, false);
    expect(w.state.own?.model).toBe("deepseek-account/deepseek-flash");
    expect(w.state.bot.model).toBe("deepseek-v4-pro");
  });

  it("leaves a newer pick or another engine alone", () => {
    for (const [bot, own, change] of [
      [selection("deepseek-account/deepseek-flash"), undefined, { from: "deepseek-official/deepseek-v4-flash", to: "deepseek-account/deepseek-flash" }],
      [selection("deepseek-official/deepseek-v4-flash"), undefined, { from: "deepseek-official/deepseek-v4-flash", to: "deepseek-account/deepseek-flash", instanceId: "another" }],
      [selection("deepseek-account/deepseek-flash"), undefined, { from: "deepseek-account/deepseek-flash", to: "deepseek-account/deepseek-flash" }],
    ] as const) {
      const w = world(bot, own);
      expect(persistModelFallback(w.store, "bot", "thread", change)).toBe(false);
      expect(w.store.switchTaskModel).not.toHaveBeenCalled();
    }
  });
});
