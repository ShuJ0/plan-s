// "This computer and My Cloud together" is an electron bridge this build does not ship (#14). The module stays as a
// typed stand-in so the sidebar, the one list and the place rows keep their shapes; every read answers "no other
// place", and nothing here can turn the feature on.
import { describe, expect, it, vi } from "vitest";

import {
  aiLabel, arrangeOneList, matchingRows, newBotDifference, openOtherPlaceBot, placedKey, placedKey as key,
  readNewBotChoice, resetPlacesTogetherForTest, setPlacesTogether, setTogetherCommands, togetherNoticeDone,
  togetherNoticeShown, togetherSlideShown, usePlacesTogether, usePlacesTogetherPart, useTogetherNoticeDue,
} from "./places-together";

describe("the together view with no bridge", () => {
  it("reads as no other place, however a part asks", () => {
    expect(usePlacesTogether()).toBeNull();
    expect(usePlacesTogetherPart((state) => state)).toBeNull();
    expect(usePlacesTogetherPart(() => "fallback")).toBe("fallback");
  });

  it("cannot be turned on: the switch, its notice and its commands all stay off", async () => {
    const opened = vi.spyOn(globalThis, "fetch");
    await expect(setPlacesTogether(true)).resolves.toBeUndefined();
    await expect(setTogetherCommands(true)).resolves.toBe(false);
    await expect(togetherNoticeShown()).resolves.toBeUndefined();
    await expect(togetherSlideShown()).resolves.toBeUndefined();
    expect(() => togetherNoticeDone()).not.toThrow();
    expect(useTogetherNoticeDue()).toBe(false);
    expect(openOtherPlaceBot("scout")).toBeUndefined();
    expect(usePlacesTogether()).toBeNull();
    expect(opened).not.toHaveBeenCalled();
    opened.mockRestore();
  });

  it("offers no new bot from the other place, and reads no choice", async () => {
    expect(newBotDifference(["claude"], { home: "cloud", state: "ready", ais: ["gpt"] })).toBeNull();
    await expect(readNewBotChoice()).resolves.toBeNull();
  });

  it("keeps the parts that are this page's own: place keys, matching rows, departments and labels", async () => {
    expect(placedKey("cloud", "scout")).toBe("cloud:scout");
    expect(key("computer", "scout")).toBe("computer:scout");
    const rows = [{ home: "cloud" as const, id: "a", threadId: "ta", name: "Scout", title: "Open issues" },
      { home: "cloud" as const, id: "b", threadId: "tb", name: "Tech", title: "Deploy check" }];
    expect(matchingRows(rows, "  ISSUES ").map((row) => row.id)).toEqual(["a"]);
    expect(matchingRows(rows, "").map((row) => row.id)).toEqual(["a", "b"]);
    await expect(arrangeOneList([])).resolves.toBe(true);
    await expect(arrangeOneList([{ key: "cloud:a", section: "My Cloud", after: null }])).resolves.toBe(false);
    expect(aiLabel("Ada@work", "claude", () => "Claude")).toBe("Claude");
    expect(aiLabel("Ada", "claude", () => "Claude")).toBe("Ada");
    expect(() => resetPlacesTogetherForTest()).not.toThrow();
  });
});
