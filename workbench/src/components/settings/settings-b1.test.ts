// @vitest-environment happy-dom
// Settings B1: one fixed home for language and notifications, no debug items in Simple, and no empty sections.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { SETTINGS_INDEX, fullContext, visiblePages, type SettingsContext } from "./settings-index";

const fixture = vi.hoisted(() => ({
  section: "overview" as string,
  advanced: false,
  admin: true as boolean | null,
  config: {} as Record<string, unknown>,
  dispatch: vi.fn(),
  setAdvancedMode: vi.fn(),
}));

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
  useStore: () => ({ state: { appSettingsSection: fixture.section, appSettingsPhonePairing: 0, appSettingsCloudLink: 0, instances: [], bots: [], config: fixture.config, activeView: "chat" }, dispatch: fixture.dispatch }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => fixture.advanced, setAdvancedMode: fixture.setAdvancedMode }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => fixture.admin }));
vi.mock("@/lib/analytics", () => ({ analyticsEnabled: () => false, setAnalyticsEnabled: vi.fn(), track: vi.fn() }));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: { host: { platform: "darwin" } } }), windowFramed: () => false }));

const { SettingsModal } = await import("../SettingsModal");

const desktopBridge = (extra: Record<string, unknown> = {}) => ({
  platform: "darwin",
  app: { ownPage: true, version: "0.1.196" },
  environments: { state: () => new Promise(() => {}) },
  workspaces: { add: vi.fn() },
  exportDiagnostics: vi.fn(async () => "/tmp/diagnostics.txt"),
  openLogsFolder: vi.fn(async () => ({ opened: true, folder: "/tmp/logs" })),
  ...extra,
});

function render(section: string, advanced: boolean): HTMLElement {
  fixture.section = section;
  fixture.advanced = advanced;
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(SettingsModal));
  return host;
}

const simpleContext = (): SettingsContext => ({ ...fullContext({ advanced: false }) });

beforeEach(() => {
  vi.clearAllMocks();
  fixture.section = "overview";
  fixture.advanced = false;
  fixture.admin = true;
  fixture.config = {
    rooms: { turnTimeoutMinutes: 10 }, features: {}, composio: { configured: false },
    box: { configured: false }, vps: { configured: false, sshAlias: "" }, edition: { edition: "community", features: [] },
  };
  Object.assign(window, { ogb: desktopBridge() });
  setLocale("en");
});
afterEach(() => { delete (window as { ogb?: unknown }).ogb; vi.unstubAllGlobals(); setLocale("en"); });

const DEBUG_COPY = [
  "Open logs folder", "Export diagnostics", "Logs and diagnostics",
  "New environment", "Connect to another computer",
  "Show tool calls in chat", "Tool calls", "Your themes", "New theme", "Custom CSS",
];

describe("#174 Settings B1", () => {
  it("Simple mode has zero debug items on every page", () => {
    const leaks: string[] = [];
    for (const page of visiblePages(simpleContext())) {
      const host = render(page.id, false);
      const text = host.textContent ?? "";
      for (const copy of DEBUG_COPY) if (text.includes(copy)) leaks.push(`${page.id}: ${copy}`);
      if (host.querySelector('[data-settings-block="diagnostics"], [data-server-connect], [data-your-themes]')) leaks.push(`${page.id}: control`);
    }
    expect(leaks).toEqual([]);
  });

  it("Simple hides Connect to another computer without the environments bridge; Advanced keeps it", () => {
    Object.assign(window, { ogb: desktopBridge({ environments: undefined, workspaces: { add: vi.fn() } }) });
    expect(render("app", false).textContent).not.toContain("Connect to another computer");
    const advanced = render("app", true).textContent ?? "";
    expect(advanced).toContain("Connect to another computer");
    expect(advanced).toContain("New environment");
  });

  it("Advanced keeps the debug tools that Simple hides", () => {
    const app = render("app", true);
    expect(app.textContent).toContain("Logs and diagnostics");
    expect(app.textContent).toContain("Export diagnostics");
    const appearance = render("appearance", true);
    expect(appearance.textContent).toContain("Tool calls");
    expect(appearance.textContent).toContain("Your themes");
    expect(appearance.textContent).toContain("New theme");
  });

  it("keeps language and notifications only on This app, once, in both modes", () => {
    for (const advanced of [false, true]) {
      const ctx = { ...fullContext({ advanced }) };
      let language = 0;
      let languageControls = 0;
      let notifications = 0;
      for (const page of visiblePages(ctx)) {
        const host = render(page.id, advanced);
        language += host.querySelectorAll('[data-settings-block="language"]').length;
        languageControls += host.querySelectorAll('select[aria-label="App language"]').length;
        notifications += host.querySelectorAll('[data-settings-block="notifications"]').length;
        if (page.id === "general") {
          expect(host.querySelector('[data-settings-block="language"]'), `general advanced=${advanced}`).toBeNull();
          expect(host.querySelector('[data-settings-block="notifications"]'), `general advanced=${advanced}`).toBeNull();
        }
      }
      expect(language, `language advanced=${advanced}`).toBe(1);
      expect(languageControls, `language control advanced=${advanced}`).toBe(1);
      expect(notifications, `notifications advanced=${advanced}`).toBe(1);
    }
  });

  it("every visible page has content and no section is empty", () => {
    const cases = [
      ...visiblePages({ ...fullContext({ advanced: false }) }).map((page) => ({ page, advanced: false })),
      ...visiblePages({ ...fullContext({ advanced: true }) }).map((page) => ({ page, advanced: true })),
    ];
    for (const { page, advanced } of cases) {
        const host = render(page.id, advanced);
        const body = host.querySelector(`[data-settings-page-body="${page.id}"]`);
        expect(body, `${page.id} advanced=${advanced}`).not.toBeNull();
        expect(body!.textContent?.trim().length, `${page.id} advanced=${advanced}`).toBeGreaterThan(0);
        for (const section of body!.querySelectorAll<HTMLElement>("section[data-settings-block]")) {
          const block = section.getAttribute("data-settings-block");
          const hasContent = (section.textContent ?? "").trim().length > 0 || section.querySelector("input, select, button, textarea, a") !== null;
          expect(hasContent, `${page.id}:${block} empty advanced=${advanced}`).toBe(true);
        }
    }
  });

  it("every static Settings row anchor is rendered on its page in Advanced", () => {
    fixture.config = {
      ...fixture.config, features: { savedStepsHere: true, skillsLibrary: true },
    };
    const ctx = fullContext({ advanced: true });
    const missing: string[] = [];
    for (const entry of SETTINGS_INDEX) {
      if (entry.jump || !entry.anchor || entry.id === "mausbot-mcp") continue;
      if (entry.when && !entry.when(ctx)) continue;
      const host = render(entry.page, true);
      if (!host.querySelector(`[data-settings-block="${entry.anchor}"]`)) missing.push(`${entry.id} → ${entry.page}#${entry.anchor}`);
    }
    expect(missing).toEqual([]);
  });
});
