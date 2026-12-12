// @vitest-environment happy-dom
// The real Computer panel against a Lume private desktop: reasons it can show, frames it can watch, no viewer to open.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot, InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  posts: [] as string[],
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({ padClass: undefined }),
  useDesktopCapabilities: () => ({
    ready: true,
    capabilities: {
      host: { platform: "darwin", label: "Host", session: "unknown", packaged: true, homeDir: "/Users/me" },
      windowChrome: "native",
      screenPreview: { available: false, interaction: "none" },
      dictation: { available: false, engine: "none", onDevice: false },
      localComputer: { available: false, support: "unsupported", enabled: false, status: "unavailable" },
    },
  }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: () => {} }));
vi.mock("./CloudScreenPreview", () => ({ CloudScreenPreview: () => null }));
vi.mock("./LiveDesktop", () => ({ LiveDesktop: () => createElement("div", { "data-live-desktop": "" }) }));
vi.mock("./AndroidDevicePanel", () => ({ AndroidDevicePanel: () => null, useAndroidUsbDevices: () => ({ devices: [] }) }));
vi.mock("./BrowserPanel", () => ({ BrowserPanel: () => null }));
vi.mock("./CloudBackendPicker", () => ({ CloudBackendPicker: () => null }));
vi.mock("./bot-settings/RoutinesSection", () => ({ RoutinesSection: () => null }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: async (path: string, init?: RequestInit) => {
    const route = path.split("?")[0]!;
    if (init?.method === "POST") fixture.posts.push(route);
    if (route === "/api/bots/scout/local-computer") return fixture.status;
    if (route === "/api/bots/scout/local-computer/screenshot") return { image: "data:image/png;base64,FRAME" };
    if (route === "/api/bots/scout/computer/control") return { held: false, helpReason: null };
    return {};
  },
}));

const { ComputerPanel } = await import("./ComputerPanel");
const { BotEditorStore, initialState } = await import("@/state/store");

const engine = {
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", access: "subscription",
  snapshot: { state: "available", version: "1", authenticated: true },
  models: { default: "m", options: [{ id: "m", label: "M" }] },
  capabilities: { computerMcp: true, browserMcp: true },
} as InstanceInfo;
const bot = {
  id: "scout", threadId: "thread", name: "Scout", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, computer: "vm", messages: [],
  modelSelection: { instanceId: "claude", model: "m" },
  tasks: [{ threadId: "thread", title: "Thread", createdAt: 1, approvalMode: "ask" }],
} as unknown as Bot;

const lumeStatus = (over: Record<string, unknown> = {}) => ({
  backend: "lume",
  mode: "shared",
  max_instances: 1,
  image: false,
  create_supported: false,
  container: "running",
  imageMatches: false,
  managed: false,
  network: "unknown",
  security: "unknown",
  persistence: "unknown",
  desktopReady: true,
  ready: true,
  resumable: false,
  stop_reason: null,
  problem: null,
  viewer_url: "",
  target_key: "lume:botmac",
  ...over,
});

let root: Root | null = null;
let state: AppState;
const draw = () => flushSync(() => root!.render(createElement(BotEditorStore, {
  value: {
    state,
    dispatch: (action: Action) => {
      if (action.type !== "computerControl") return;
      state = { ...state, computerControl: { ...state.computerControl, [action.botId]: { held: action.held, helpReason: action.helpReason, help: action.help } } };
      queueMicrotask(draw);
    },
    flushBotPatches: async () => null,
    refreshInstances: async () => {},
    refreshModels: async () => {},
  },
  children: createElement(ComputerPanel, { bot }),
})));
const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const open = async (status: Record<string, unknown>) => {
  fixture.status = status;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  draw();
  await settle();
};

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  });
  fixture.status = lumeStatus();
  fixture.posts = [];
  state = { ...initialState, instances: [engine], config: { box: { configured: true } } as AppState["config"], computerControl: {} } as AppState;
  vi.stubGlobal("ogb", {
    desktopViewer: { open: vi.fn(async () => true), close: vi.fn(async () => true), onState: () => () => {}, currentState: async () => ({ open: false, contextId: null }) },
  });
  vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the Computer panel on a Lume private desktop", () => {
  it("says the VM is stopped instead of showing an empty screen", async () => {
    await open(lumeStatus({
      container: "stopped", desktopReady: false, ready: false, resumable: true, stop_reason: null,
      problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    }));

    expect(document.body.textContent).toContain("The private desktop is stopped");
    expect(document.body.textContent).toContain("Your files and installed apps are still here. Start it to continue.");
    expect([...document.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Start the private desktop")).toBe(true);
    expect(document.querySelector("img")).toBeNull();
  });

  it("shows the SSH reason when the VM runs but does not answer", async () => {
    await open(lumeStatus({
      desktopReady: false, ready: false,
      problem: "The Lume VM botmac is running, but SSH to lume@192.168.64.2 does not answer. Check Remote Login in the VM.",
    }));

    expect(document.body.textContent).toContain("SSH to lume@192.168.64.2 does not answer");
    expect(document.body.textContent).toContain("Check Remote Login in the VM.");
  });

  it("shows the no-console reason when nobody is signed in", async () => {
    await open(lumeStatus({
      desktopReady: false, ready: false,
      problem: "No one is signed in on the Lume VM screen. Sign in as lume in the VM.",
    }));

    expect(document.body.textContent).toContain("No one is signed in on the Lume VM screen");
    expect(document.body.textContent).toContain("Sign in as lume in the VM.");
  });

  it("watches the captured frame and offers no way into a live viewer", async () => {
    await open(lumeStatus());

    const frame = await vi.waitFor(() => {
      const image = document.querySelector<HTMLImageElement>("img");
      expect(image?.getAttribute("src")).toBe("data:image/png;base64,FRAME");
      return image!;
    });

    expect(frame.getAttribute("title")).toBe("Watch-only preview");
    expect(document.querySelector('[aria-label="Open Scout\'s live desktop"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Take control");
    expect(document.querySelector("[data-live-desktop]")).toBeNull();
    expect(fixture.posts.filter((path) => path.endsWith("/join"))).toEqual([]);
  });

  it("keeps the container desktop's live viewer entry unchanged", async () => {
    await open({
      backend: "container",
      mode: "per-bot",
      max_instances: 2,
      image: true,
      create_supported: true,
      container: "running",
      imageMatches: true,
      managed: true,
      network: "loopback",
      security: "hardened",
      persistence: "durable",
      desktopReady: true,
      ready: true,
      resumable: false,
      problem: null,
      viewer_url: "http://127.0.0.1:6080/vnc.html#password=fixture",
      target_key: `bot:${"a".repeat(64)}`,
    });

    await vi.waitFor(() => {
      expect(document.querySelector('[aria-label="Open Scout\'s live desktop"]')).not.toBeNull();
    });
    expect(document.body.textContent).not.toContain("Watch-only preview");
  });
});
