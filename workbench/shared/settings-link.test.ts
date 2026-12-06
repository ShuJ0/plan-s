import { describe, expect, it } from "vitest";

import { LEGACY_SETTINGS_LINK_PREFIXES, SETTINGS_LINK_PREFIX, settingsLink, settingsLinkPage } from "./settings-link.ts";

describe("settings links", () => {
  it("writes workbench:// and still reads links written before the scheme changed", () => {
    expect(SETTINGS_LINK_PREFIX).toBe("workbench://settings/");
    expect(settingsLink("plan")).toBe("workbench://settings/plan");
    expect(settingsLinkPage("workbench://settings/plan")).toBe("plan");
    expect(settingsLinkPage(" OpenMausBot://settings/plan ")).toBe("plan");
    expect(settingsLinkPage(LEGACY_SETTINGS_LINK_PREFIXES[0] + "appearance")).toBe("appearance");
  });

  it("leaves any other address alone", () => {
    for (const link of ["https://example.com/settings/plan", "workbench://settings/", "workbench://settings/Plan", "workbench://settings/plan?x=1", "openmausbot://thread/t1"]) {
      expect(settingsLinkPage(link), link).toBeNull();
    }
  });
});
