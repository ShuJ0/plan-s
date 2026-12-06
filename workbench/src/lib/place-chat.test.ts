// A My Cloud bot opened in place needs main's bridge (`openInPlace`), which this build does not ship (#14): clicking
// its row in the one list opens My Cloud's own page at it instead. This page's store and server are left alone, so
// nothing is half-shown.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { keptPlaceBots, openPlaceBot, placeBot, placeOwnId, resetPlaceChatForTest } from "./place-chat";

afterEach(() => {
  resetPlaceChatForTest();
  vi.unstubAllGlobals();
});

describe("a My Cloud bot with no in-place bridge", () => {
  it("opens on My Cloud's own page, never here: the store keeps nothing and this page's server is not asked", async () => {
    const asked = vi.fn(async () => { throw new Error("this page's server must not be asked"); });
    vi.stubGlobal("fetch", asked);
    const dispatch = vi.fn<(action: Action) => void>();
    await expect(openPlaceBot("scout", dispatch)).resolves.toBe("there");
    expect(dispatch).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it("still names My Cloud's own id for 'Open on My Cloud's page'", () => {
    expect(placeOwnId("cloud:scout")).toBe("scout");
    expect(placeOwnId("s0a1b2c3d:tech")).toBe("tech");
  });

  it("keeps only the bot of the other place when this page's own server answers again", () => {
    const bots = [{ id: "cloud:scout" }, { id: "mausbot" }, { id: "s0a1b2c3d:tech" }];
    expect(keptPlaceBots(bots).map((bot) => bot.id)).toEqual(["cloud:scout", "s0a1b2c3d:tech"]);
  });

  it("holds the other place's bot as this page's own, with no Chief and nothing that notifies here", () => {
    const kept = placeBot({ id: "cloud:scout", chiefOfStaff: true, notifications: true } as never);
    expect(kept).toMatchObject({ id: "cloud:scout", chiefOfStaff: false, notifications: false, messages: [] });
  });
});
