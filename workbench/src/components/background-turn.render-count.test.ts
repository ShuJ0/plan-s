// @vitest-environment happy-dom
// The real provider and live stream, with Settings, the routines calendar, a bot's settings, the command palette or the
// Inbox open behind a parent that reads the whole store as App does: another bot's turn draws none of them.
import { renderMark, renderedSince } from "@/testing/render-counts";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppSettingsSection, BotAnnouncement, BotSettingsSection, InstanceInfo } from "@/state/store";

const mode = vi.hoisted(() => ({ advanced: true }));
vi.mock("@/lib/interface-mode", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/interface-mode")>(), useAdvancedMode: () => mode.advanced }));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), analyticsEnabled: () => false, setAnalyticsEnabled: vi.fn() }));
// What shows the time draws again as a minute turns; these counts are of store changes alone.
vi.mock("@/lib/minute-tick", () => ({ useMinuteTick: () => 0 }));
afterAll(() => {
  flushSync(() => root.unmount());
  vi.unstubAllGlobals();
});
beforeEach(async () => { await show("none"); });

describe("another bot's turn", () => {
  for (const advanced of [true, false]) for (const section of ["overview", "ai", "bots", "general"] as AppSettingsSection[]) {
    it(`draws nothing in Settings → ${section}${advanced ? "" : " (Simple)"}`, async () => {
      mode.advanced = advanced;
      await show("settings", () => dispatch({ type: "toggleAppSettings", open: true, section }));
      expect(document.querySelector("[data-settings-page-body]")).not.toBeNull();
      expect(await drawnByAnotherBotsTurn()).toEqual([]);
      flushSync(() => dispatch({ type: "toggleAppSettings", open: false }));
    });
  }

  it("draws nothing on the routines calendar, its cards included", async () => {
    mode.advanced = true;
    await show("calendar", () => dispatch({ type: "showRoutines", view: "calendar" }));
    expect(document.querySelectorAll("[data-event-card]").length).toBeGreaterThan(0);
    expect(await drawnByAnotherBotsTurn()).toEqual([]);
  });

  for (const advanced of [true, false]) for (const section of ["overview", "model", "permissions", "access"] as BotSettingsSection[]) {
    it(`draws nothing in the selected bot's settings → ${section}${advanced ? "" : " (Simple)"}`, async () => {
      mode.advanced = advanced;
      await show("bot-settings", () => dispatch({ type: "toggleSettings", open: true, section }));
      expect(await drawnByAnotherBotsTurn()).toEqual([]);
      flushSync(() => dispatch({ type: "toggleSettings", open: false }));
    });
  }

  it("draws nothing in the command palette, closed or open", async () => {
    await show("palette");
    expect(await drawnByAnotherBotsTurn()).toEqual([]);
    flushSync(() => openCommandPalette());
    await settle();
    expect(document.querySelectorAll('[role="dialog"] button').length).toBeGreaterThan(0);
    expect(await drawnByAnotherBotsTurn()).toEqual([]);
  });

  it("draws nothing in the Inbox for a patched message that moves no conversation", async () => {
    await show("inbox");
    const mark = renderMark();
    await send({ kind: "message.patch", threadId: "b7-thread", message: { id: "never-added", at, role: "bot", kind: "activity", tool: { name: "Bash", ok: true } } });
    expect(renderedSince(mark).map((entry) => entry.component).filter((name) => name !== "App" && name !== "StoreProvider")).toEqual([]);
  });
});
