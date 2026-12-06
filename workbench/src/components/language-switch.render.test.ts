// @vitest-environment happy-dom
// The real provider and live stream behind a parent that switches the page's language as App does: Settings, the
// routines calendar, a bot's settings, the command palette and the Inbox draw again in the new language, though App's
// redraws pass them by.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Action, BotAnnouncement, InstanceInfo } from "@/state/store";

const mode = vi.hoisted(() => ({ advanced: true }));
vi.mock("@/lib/interface-mode", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => mode.advanced }));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), analyticsEnabled: () => false, setAnalyticsEnabled: vi.fn() }));
afterAll(async () => {
  await speak("en");
  flushSync(() => root.unmount());
  vi.unstubAllGlobals();
});

const text = () => document.body.textContent ?? "";
async function open(next: typeof surface, action?: Action) {
  await speak("en");
  surface = next;
  flushSync(() => dispatch(action ?? { type: "connected", value: true }));
  await settle();
}

describe("a language switch", () => {
  it("draws the Inbox again in the new language", async () => {
    await open("inbox");
    expect(text()).toContain("Inbox");
    await speak("pt-br");
    expect(text()).toContain(t("inbox.panel.title"));
  });

  it("draws Settings again in the new language", async () => {
    await open("settings", { type: "toggleAppSettings", open: true, section: "general" });
    expect(text()).toContain("Settings");
    await speak("pt-br");
    expect(text()).toContain(t("settings.title"));
    flushSync(() => dispatch({ type: "toggleAppSettings", open: false }));
  });

  it("draws the routines calendar again in the new language, its sidebar and cards included", async () => {
    await open("calendar", { type: "showRoutines", view: "calendar" });
    const cards = () => [...document.querySelectorAll("[data-event-card]")].map((card) => card.getAttribute("aria-label"));
    const before = cards();
    expect(before.length).toBeGreaterThan(0);
    await speak("pt-br");
    expect(text()).toContain(t("routines.today"));
    expect(text()).toContain(t("routines.sidebar.myBots"));
    expect(cards()).not.toEqual(before);
    surface = "none";
  });

  it("draws a bot's settings again in the new language", async () => {
    mode.advanced = true;
    await open("bot-settings", { type: "toggleSettings", open: true, section: "overview" });
    expect(text()).toContain("Overview");
    await speak("pt-br");
    expect(text()).toContain(t("botSettings.sections.overview"));
    flushSync(() => dispatch({ type: "toggleSettings", open: false }));
  });

  it("draws the open command palette again in the new language", async () => {
    await open("palette");
    flushSync(() => openCommandPalette());
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')?.placeholder;
    const before = field();
    await speak("pt-br");
    expect(field()).toBe(t("commandPalette.searchPlaceholder"));
    expect(field()).not.toBe(before);
  });
});
