// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { InstanceInfo } from "@/state/store";

const f = vi.hoisted(() => ({
  instances: [] as InstanceInfo[],
  dispatch: vi.fn(),
  checks: [] as string[],
  answer: { ok: true } as { ok?: boolean; error?: string; reason?: string },
}));

vi.mock("@/state/store", () => ({
  api: async (path: string) => {
    if (!path.endsWith("/check")) return { instances: f.instances };
    f.checks.push(path);
    return f.answer;
  },
  useStore: () => ({ state: { instances: f.instances, instancesLoaded: true, config: {} }, dispatch: f.dispatch }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), emailGateDone: () => true }));
vi.mock("@/components/onboarding/ConnectAi", async () => {
  const { createElement } = await import("react");
  return {
    ConnectAi: ({ tested, onChoose }: { tested: { state?: string } | null; onChoose?: (id: string) => void }) =>
      createElement("div", { "data-connect-ai": "" },
        createElement("span", null, tested?.state ?? "none"),
        createElement("button", { type: "button", "data-choose": "", onClick: () => onChoose?.("claude") }, "Choose")),
  };
});

const { ConfigureAiCard, ConfigureAiPanel } = await import("./ConfigureAi");

const engine = (ready: boolean, installed: boolean): InstanceInfo => ({
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude",
  snapshot: installed ? { state: "available", ...(ready ? { authenticated: true } : { authenticated: false }) } : { state: "unavailable" },
  models: { default: ready ? "claude-sonnet-5" : "", options: [] },
  install: { docsUrl: "https://example.test" },
} as InstanceInfo);

let host: HTMLDivElement;
let root: Root;
const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? "");

beforeEach(() => {
  setLocale("en");
  f.instances = [];
  f.checks = [];
  f.dispatch.mockReset();
  f.answer = { ok: true };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the setup card", () => {
  it("opens the panel with one click", async () => {
    const onOpen = vi.fn();
    await act(async () => root.render(createElement(ConfigureAiCard, { onOpen })));
    expect(text()).toContain("Set up an AI");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
  });
});

describe("the setup panel", () => {
  it("gives an empty machine the one line and the two paths, without an API-key or free-model word in a button", async () => {
    f.instances = [engine(false, false)];
    await act(async () => root.render(createElement(ConfigureAiPanel, { onClose: vi.fn(), onVerified: vi.fn() })));
    expect(text()).toContain("We don't provide models. Use an account you already have.");
    expect(buttons()).toEqual(expect.arrayContaining(["Install one", "Use an access key"]));
    expect(buttons().join(" ")).not.toMatch(/API key/i);
    expect(text()).not.toMatch(/free/i);
    expect(host.querySelector("[data-connect-ai]")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-configure-ai-install]")!.click());
    expect(host.querySelector("[data-connect-ai]")).not.toBeNull();
  });

  it("lists the engines already on this computer instead of the empty state", async () => {
    f.instances = [engine(false, true)];
    await act(async () => root.render(createElement(ConfigureAiPanel, { onClose: vi.fn(), onVerified: vi.fn() })));
    expect(host.querySelector("[data-configure-ai-empty]")).toBeNull();
    expect(host.querySelector("[data-connect-ai]")).not.toBeNull();
  });

  it("opens the direct access-key panel from Use an access key, and goes back to the two paths", async () => {
    f.instances = [engine(false, false)];
    await act(async () => root.render(createElement(ConfigureAiPanel, { onClose: vi.fn(), onVerified: vi.fn() })));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-configure-ai-key]")!.click());
    expect(host.querySelector("[data-access-key-panel]")).not.toBeNull();
    const back = [...host.querySelectorAll<HTMLButtonElement>("[data-access-key-panel] button")].find((node) => node.textContent?.trim() === "Back");
    expect(back).toBeDefined();
    await act(async () => back!.click());
    expect(host.querySelector("[data-configure-ai-empty]")).not.toBeNull();
  });

  it("hands over once the engine answered one tiny test message", async () => {
    const onVerified = vi.fn();
    f.instances = [engine(true, true)];
    await act(async () => root.render(createElement(ConfigureAiPanel, { onClose: vi.fn(), onVerified })));
    await vi.waitFor(() => expect(onVerified).toHaveBeenCalledOnce());
    expect(onVerified.mock.calls[0]![0].instanceId).toBe("claude");
    expect(f.checks).toHaveLength(1);
  });
});
