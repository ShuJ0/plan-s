import { describe, expect, it } from "vitest";
import type { AppState, InstanceInfo } from "@/state/store";
import { hasUsableEngine } from "../../shared/engine-ready";
import { noUsableEngine } from "./engine-availability";

const instance = (over: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude",
  snapshot: { state: "unavailable" },
  models: { default: "", options: [] },
  ...over,
});

const state = (instances: InstanceInfo[], over: Partial<AppState> = {}): Pick<AppState, "instances" | "instancesLoaded" | "config"> => ({
  instances,
  instancesLoaded: true,
  config: {} as AppState["config"],
  ...over,
});

describe("an engine that can answer", () => {
  it("counts only an installed, signed-in engine that offers a model", () => {
    expect(hasUsableEngine([instance()])).toBe(false);
    expect(hasUsableEngine([instance({ snapshot: { state: "available", authenticated: false } })])).toBe(false);
    expect(hasUsableEngine([instance({ snapshot: { state: "available", authenticated: true } })])).toBe(false);
    expect(hasUsableEngine([instance({ snapshot: { state: "available", authenticated: true }, models: { default: "m", options: [] } })])).toBe(true);
    expect(hasUsableEngine([instance({ snapshot: { state: "available", authenticated: true, unverified: true }, models: { default: "m", options: [] } })])).toBe(false);
  });

  it("treats a custom endpoint as signed in, and keeps the gate quiet before the list loads", () => {
    const custom = instance({ access: "custom", snapshot: { state: "available" }, models: { default: "m", options: [] } });
    expect(hasUsableEngine([custom])).toBe(true);
    expect(noUsableEngine({ instances: [], instancesLoaded: false, config: {} as AppState["config"] })).toBe(false);
    expect(noUsableEngine(state([])), "an empty list is not a verdict").toBe(false);
    expect(noUsableEngine(state([instance()]))).toBe(true);
    expect(noUsableEngine(state([custom]))).toBe(false);
  });

  it("leaves a Cloud or a team to the engines the server lends", () => {
    expect(noUsableEngine(state([instance()], { config: { cloudHome: true } as AppState["config"] }))).toBe(false);
    expect(noUsableEngine(state([instance()], { config: { team: { id: "t" } } as unknown as AppState["config"] }))).toBe(false);
  });
});
