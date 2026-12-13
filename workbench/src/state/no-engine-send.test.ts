import { describe, expect, it } from "vitest";
import { initialState, reducer, type AppState, type Bot, type InstanceInfo } from "./store";

const bot = (): Bot => ({
  id: "maus",
  threadId: "main",
  name: "Maus",
  title: "",
  description: "",
  color: "green",
  tasks: [],
  messages: [],
  modelSelection: { instanceId: "claude", model: "claude-sonnet-5" },
} as unknown as Bot);

const engine = (over: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude",
  snapshot: { state: "unavailable" },
  models: { default: "", options: [] },
  ...over,
});

const loaded = (instances: InstanceInfo[]): AppState => ({
  ...initialState,
  connected: true,
  hydrated: true,
  instancesLoaded: true,
  instances,
  bots: [bot()],
  selectedId: "maus",
});

describe("a Send with no engine to run on", () => {
  it("leaves no message and no working face behind", () => {
    const before = loaded([engine()]);
    const after = reducer(before, { type: "send", botId: "maus", threadId: "main", text: "Hello", sendId: "send-1" });
    expect(after).toBe(before);
    expect(after.bots[0]!.messages).toEqual([]);
  });

  it("still sends when one engine can answer", () => {
    const before = loaded([engine({ snapshot: { state: "available", authenticated: true }, models: { default: "m", options: [] } })]);
    const after = reducer(before, { type: "send", botId: "maus", threadId: "main", text: "Hello", sendId: "send-1" });
    expect(after.bots[0]!.messages).toHaveLength(1);
    expect(after.bots[0]!.messages[0]!.text).toBe("Hello");
  });
});
