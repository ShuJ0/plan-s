import { describe, expect, it, vi } from "vitest";

import { computerPanelTabs, readComputerPanelView, resolveComputerPanelView, writeComputerPanelView } from "./computer-panel-view";

describe("computer panel view persistence", () => {
  it("restores the browser for the same bot after the expanded workspace closes", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };

    writeComputerPanelView("sprout", "browser", storage);

    expect(readComputerPanelView("sprout", storage)).toBe("browser");
    expect(readComputerPanelView("another-bot", storage)).toBe("computer");
  });

  it("falls back safely for stale values or blocked storage", () => {
    expect(readComputerPanelView("sprout", { getItem: () => "unknown" })).toBe("computer");
    expect(readComputerPanelView("sprout", { getItem: () => { throw new Error("blocked"); } })).toBe("computer");

    const setItem = vi.fn(() => { throw new Error("blocked"); });
    expect(() => writeComputerPanelView("sprout", "browser", { setItem })).not.toThrow();
  });

  it("remembers a bot's routines tab without changing another bot's view", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    writeComputerPanelView("scout", "routines", storage);
    expect(readComputerPanelView("scout", storage)).toBe("routines");
    expect(readComputerPanelView("other", storage)).toBe("computer");
  });

  it("round-trips the Data tab", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    writeComputerPanelView("scout", "data", storage);
    expect(readComputerPanelView("scout", storage)).toBe("data");
  });
});

describe("computer panel view availability", () => {
  it("reads a stored Android tab as the Computer tab now that the phone tab is gone", () => {
    expect(readComputerPanelView("sprout", { getItem: () => "android" })).toBe("computer");
  });

  it("drops the tabs the current mode does not render", () => {
    expect(resolveComputerPanelView("routines", { advanced: false })).toBe("computer");
    expect(resolveComputerPanelView("files", { advanced: true })).toBe("computer");
  });

  it("shows Simple Screen, Browser, Data and Files, and Advanced Routines instead of Files", () => {
    expect(computerPanelTabs({ advanced: false })).toEqual(["computer", "browser", "data", "files"]);
    expect(computerPanelTabs({ advanced: true })).toEqual(["computer", "routines", "browser", "data"]);
  });

  it("keeps a view whose trigger is on the row", () => {
    for (const view of ["computer", "browser", "data"] as const) {
      expect(resolveComputerPanelView(view, { advanced: true })).toBe(view);
      expect(resolveComputerPanelView(view, { advanced: false })).toBe(view);
    }
    expect(resolveComputerPanelView("files", { advanced: false })).toBe("files");
  });
});
