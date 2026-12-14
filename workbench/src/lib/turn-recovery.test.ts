import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, InstanceInfo, ModelSelection } from "@/state/store";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/api", () => ({ api, ApiError: Error }));

const { ENGINE_SWITCH_SETTLE_MS, nextEngineSelection, switchEngineForTurn, switchEngineFromSilence } = await import("./turn-recovery");

const instance = (instanceId: string, options: string[], state: InstanceInfo["snapshot"]["state"] = "available", extra: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId, driverKind: instanceId, displayName: instanceId, snapshot: { state },
  models: { default: options[0] ?? "", options: options.map((id) => ({ id, label: id })) }, ...extra,
} as InstanceInfo);
const claude: ModelSelection = { instanceId: "claude", model: "sonnet" };
const codex: ModelSelection = { instanceId: "codex", model: "gpt" };
const busy = () => Object.assign(new Error("the bot is working — stop it before changing models"), {
  status: 409, body: { errorKey: "serverError.model.botBusy" },
});

beforeEach(() => { api.mockReset(); });

describe("choosing the next AI", () => {
  it("prefers the bot's chosen backup, then another ready AI, then another model on the same AI", () => {
    const instances = [instance("claude", ["sonnet", "opus"]), instance("codex", ["gpt"]), instance("gemini", ["pro"], "unavailable")];
    expect(nextEngineSelection({ current: claude, instances })).toEqual(codex);
    expect(nextEngineSelection({ current: claude, instances, fallback: [{ instanceId: "claude", model: "opus" }] }))
      .toEqual({ instanceId: "claude", model: "opus" });
    expect(nextEngineSelection({ current: claude, instances: [instance("claude", ["sonnet", "opus"])] }))
      .toEqual({ instanceId: "claude", model: "opus" });
    expect(nextEngineSelection({ current: claude, instances: [instance("claude", ["sonnet"]), instance("signed-out", ["x"], "available", { snapshot: { state: "available", authenticated: false } })] }))
      .toBeNull();
  });
});

describe("switch after silence", () => {
  it("stops the running turn first, then saves the new AI and patches the bot", async () => {
    const dispatch = vi.fn<(action: Action) => void>();
    api.mockImplementation((path: string) => Promise.resolve(path.endsWith("/interrupt") ? { ok: true } : { bot: { id: "bot", modelSelection: codex } }));
    expect(await switchEngineForTurn({ botId: "bot", threadId: "thread", turnId: "turn-1", target: codex, dispatch })).toBe(true);
    expect(api.mock.calls).toEqual([
      ["/api/bots/bot/interrupt", { method: "POST", body: JSON.stringify({ threadId: "thread", turnId: "turn-1" }) }],
      ["/api/bots/bot/tasks/thread", { method: "PATCH", body: JSON.stringify({ modelSelection: codex }) }],
    ]);
    expect(dispatch).toHaveBeenCalledWith({ type: "botPatched", bot: { id: "bot", modelSelection: codex } });
  });

  it("stops again and retries when checkedTaskModelSwitch refuses the switch as busy with 409", async () => {
    vi.useFakeTimers();
    try {
      const dispatch = vi.fn<(action: Action) => void>();
      let patches = 0;
      api.mockImplementation((path: string) => {
        if (path.endsWith("/interrupt")) return Promise.resolve({ ok: true });
        patches += 1;
        return patches === 1 ? Promise.reject(busy()) : Promise.resolve({ bot: { id: "bot", modelSelection: codex } });
      });
      const pending = switchEngineForTurn({ botId: "bot", threadId: "thread", turnId: "turn-1", target: codex, dispatch });
      await vi.advanceTimersByTimeAsync(ENGINE_SWITCH_SETTLE_MS);
      expect(await pending).toBe(true);
      const interrupts = api.mock.calls.filter(([path]) => path === "/api/bots/bot/interrupt");
      expect(interrupts).toEqual([
        ["/api/bots/bot/interrupt", { method: "POST", body: JSON.stringify({ threadId: "thread", turnId: "turn-1" }) }],
        ["/api/bots/bot/interrupt", { method: "POST", body: JSON.stringify({ threadId: "thread" }) }],
      ]);
      expect(patches).toBe(2);
      expect(dispatch).toHaveBeenCalledWith({ type: "botPatched", bot: { id: "bot", modelSelection: codex } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why when no other AI is ready", async () => {
    const dispatch = vi.fn<(action: Action) => void>();
    expect(await switchEngineFromSilence({ botId: "bot", threadId: "thread", current: claude, instances: [instance("claude", ["sonnet"])], dispatch })).toBe(false);
    expect(api).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: "error", message: "No other AI is ready to switch to." });
  });

  it("reports a non-busy refusal without retrying", async () => {
    const dispatch = vi.fn<(action: Action) => void>();
    const refusal = Object.assign(new Error("Wait for the approval change to finish before switching models"), { status: 409 });
    api.mockImplementation((path: string) => path.endsWith("/interrupt") ? Promise.resolve({ ok: true }) : Promise.reject(refusal));
    expect(await switchEngineForTurn({ botId: "bot", threadId: "thread", target: codex, dispatch })).toBe(false);
    expect(api.mock.calls.filter(([path]) => path.includes("/tasks/"))).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledWith({ type: "error", message: refusal.message });
  });
});
