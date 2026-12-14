// @vitest-environment happy-dom
// The direct access-key path: test the key and read the model list first; an invalid key never adds an engine, and a
// valid one is saved as an OpenAI-compatible instance with the discovered models.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";

const f = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method?: string; body?: string }>,
  dispatch: vi.fn(),
  check: { ok: true, check: "models", models: ["deepseek-flash", "deepseek-v4-pro"] } as Record<string, unknown>,
}));

vi.mock("@/state/store", () => ({
  api: async (path: string, init?: { method?: string; body?: string; timeoutMs?: number }) => {
    f.calls.push({ path, method: init?.method, body: init?.body });
    if (path === "/api/keys/test") return f.check;
    if (path === "/api/instances/openai-compat") {
      return {
        instanceId: "openai-compat-1",
        instances: [{
          instanceId: "openai-compat-1", driverKind: "openai-compat", displayName: "DeepSeek",
          snapshot: { state: "available", authenticated: true }, models: { default: "deepseek-flash", options: [] },
        }],
      };
    }
    throw new Error(`unexpected ${path}`);
  },
  useStore: () => ({ state: { instances: [] }, dispatch: f.dispatch }),
}));

const { AccessKeyPanel, DEEPSEEK_ACCESS_KEY } = await import("./AccessKeyPanel");

let host: HTMLDivElement;
let root: Root;
const text = () => host.textContent ?? "";

beforeEach(() => {
  setLocale("en");
  f.calls = [];
  f.dispatch.mockReset();
  f.check = { ok: true, check: "models", models: ["deepseek-flash", "deepseek-v4-pro"] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("the access-key panel", () => {
  it("refuses a rejected key without creating an engine", async () => {
    f.check = { ok: false, reason: "rejected" };
    let added = 0;
    await act(async () => root.render(createElement(AccessKeyPanel, { onAdded: () => { added++; } })));
    // React's controlled input needs the native setter to update state.
    const input = host.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "sk-invalid");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(f.calls.map((call) => call.path)).toEqual(["/api/keys/test"]);
    expect(JSON.parse(f.calls[0]!.body!)).toEqual({ provider: "openaiCompat", key: "sk-invalid", url: DEEPSEEK_ACCESS_KEY.url });
    expect(text()).toContain("rejected");
    expect(added).toBe(0);
    expect(f.dispatch).not.toHaveBeenCalled();
  });

  it("tests the key, waits for its models, and saves the endpoint with those models", async () => {
    let added = "";
    await act(async () => root.render(createElement(AccessKeyPanel, { onAdded: (instanceId) => { added = instanceId; } })));
    const input = host.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "sk-valid");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(f.calls.map((call) => call.path)).toEqual(["/api/keys/test", "/api/instances/openai-compat"]);
    expect(JSON.parse(f.calls[1]!.body!)).toEqual({
      displayName: "DeepSeek", url: DEEPSEEK_ACCESS_KEY.url, key: "sk-valid", models: ["deepseek-flash", "deepseek-v4-pro"],
    });
    expect(f.dispatch).toHaveBeenCalledWith({ type: "instances", instances: expect.arrayContaining([expect.objectContaining({ instanceId: "openai-compat-1" })]) });
    expect(added).toBe("openai-compat-1");
    expect(text()).not.toContain("rejected");
  });
});
