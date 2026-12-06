// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "./i18n";
import { isPlacedBot, placedBot, placedLine, placeMark, placeOfHome, resetPlaceRowsForTest, type Place } from "./place-rows";
import { resetPlacesTogetherForTest, type PlaceBotRow } from "./places-together";

const row = (home: "computer" | "cloud", id: string, over: Partial<PlaceBotRow> = {}): PlaceBotRow => ({ home, id, threadId: `t-${id}`, name: id, color: "blue", ...over });
const own = (id: string, over: Partial<Bot> = {}): Bot => ({ id, name: id, threadId: `${id}-t`, title: "", description: "", color: "green", unread: false,
  notifications: true, messages: [], modelSelection: { instanceId: "here", model: "m" }, ...over });

beforeEach(() => setLocale("en"));
afterEach(() => { resetPlaceRowsForTest(); resetPlacesTogetherForTest(); vi.unstubAllGlobals(); delete (window as { ogb?: unknown }).ogb; });

describe("a row of the other place as a bot of the one list", () => {
  it("is keyed by its place and its id, so the same id in two places is two bots", () => {
    const there = placedBot(row("cloud", "scout"), "ready"), here = own("scout");
    expect(there.id).toBe("cloud:scout");
    expect(there.threadId).toBe("cloud:t-scout");
    expect(placedBot(row("computer", "scout"), "ready").id).toBe("computer:scout");
    expect(new Set([here.id, there.id]).size).toBe(2);
    expect(isPlacedBot(there)).toBe(true);
    expect(isPlacedBot(here)).toBe(false);
  });

  it("carries a name, a look, a state and a time, and nothing of the other place's engine or settings", () => {
    const bot = placedBot(row("cloud", "nova", { name: "Nova", title: "Research", color: "pink", mascotBody: "classic", unread: true, working: true, chief: true, lastAt: 42 }), "ready");
    expect(bot).toMatchObject({ name: "Nova", title: "Research", color: "pink", unread: true, busy: true, activity: "working", lastAt: 42, messages: [] });
    expect(bot.placedFrom).toEqual({ place: { key: "cloud", kind: "my-cloud", label: "My Cloud" }, id: "nova", health: "ready" });
    expect(bot.modelSelection).toEqual({ instanceId: "", model: "" });
    // The Chief stays where it started: the other place's is an ordinary row here.
    expect(bot.chiefOfStaff).toBeUndefined();
    expect(placedBot(row("cloud", "w", { waiting: true }), "ready").activity).toBe("waiting-on-you");
    expect(placedBot(row("cloud", "x", { color: "url(javascript:1)" }), "ready").color).toBe("green");
  });

  it("carries its department there, so the other page draws a bot of the home place in it", () => {
    expect(placedBot(row("computer", "ledger", { section: "Finance" }), "ready").section).toBe("Finance");
    expect("section" in placedBot(row("computer", "git"), "ready")).toBe(false);
  });

  it("shows its title as its second line in Simple, and nothing in Advanced, whose row shows it as the role", () => {
    const bot = placedBot(row("cloud", "nova", { title: "Research" }), "ready");
    expect(placedLine(bot, false)).toBe("Research");
    expect(placedLine(bot, true)).toBe("");
  });

  it("is not working while its place is asleep, waking or can't be reached: a row kept from before is not working now", () => {
    for (const health of ["asleep", "waking", "offline", "loading"] as const) {
      const bot = placedBot(row("cloud", "scout", { working: true }), health);
      expect([bot.busy, bot.activity], health).toEqual([undefined, undefined]);
    }
    expect(placedBot(row("cloud", "scout", { working: true }), "ready")).toMatchObject({ busy: true, activity: "working" });
    expect(placedBot(row("cloud", "scout", { waiting: true }), "asleep").activity).toBe("waiting-on-you");
  });

  it("with no preview, its second line is the conversation it has open there, before its role", () => {
    const bot = placedBot(row("cloud", "nova", { title: "Research", chat: "Leeds trip" }), "ready");
    expect(placedLine(bot, false)).toBe("Leeds trip");
    expect(placedLine(bot, true)).toBe("Leeds trip");
  });

  it("shows the start of its newest line, in the same plain words as this place's own rows, when the other place sent one", () => {
    const bot = placedBot(row("cloud", "nova", { title: "Research", preview: "**Filed** the [March invoices](https://drive.example/x) in your Drive." }), "ready");
    expect(placedLine(bot, false)).toBe("Filed the March invoices in your Drive.");
    expect(placedLine(bot, true)).toBe("Filed the March invoices in your Drive.");
  });

  it("is keyed by a place, not by My Cloud: a third place of the person's own joins with its own key, kind and name", () => {
    const studio: Place = { key: "env-7f3a", kind: "home-computer", label: "Studio Mac" };
    const rack: Place = { key: "env-91bc", kind: "own-server", label: "Basement server" };
    expect(placedBot(row("computer", "render"), "ready", studio).id).toBe("env-7f3a:render");
    expect(placedBot(row("computer", "render"), "ready", rack).id).toBe("env-91bc:render");
    expect(placeMark(studio, "ready", false, "Render")).toMatchObject({ place: "env-7f3a", kind: "home-computer", icon: "computer", label: "Lives on Studio Mac", shows: "hover" });
    expect(placeMark(rack, "ready", true, "Render")).toMatchObject({ icon: "server", label: "Working on Basement server now", shows: "always" });
    expect(placeMark(rack, "offline", false, "Render")).toMatchObject({ icon: "server-off", label: "Basement server can't be reached right now. Render carries on when it's back.", shows: "always" });
    expect(placeMark(studio, "offline", false, "Render").icon).toBe("computer-off");
  });
});


describe("the device mark", () => {
  it("names where the bot lives, on hover and keyboard focus only, while there is nothing more to say", () => {
    expect(placeMark(placeOfHome("computer"), "ready", false, "Git")).toEqual({ place: "computer", kind: "this-computer", icon: "computer", label: "Lives on this computer", shows: "hover" });
    expect(placeMark(placeOfHome("cloud"), "ready", false, "Scout")).toEqual({ place: "cloud", kind: "my-cloud", icon: "cloud", label: "Lives on My Cloud", shows: "hover" });
    expect(placeMark(placeOfHome("cloud"), "loading", false, "Scout").shows).toBe("hover");
  });

  it("stays while the bot works, and says where", () => {
    expect(placeMark(placeOfHome("cloud"), "ready", true, "Scout")).toEqual({ place: "cloud", kind: "my-cloud", icon: "cloud", label: "Working on My Cloud now", shows: "always" });
    expect(placeMark(placeOfHome("computer"), "ready", true, "Git")).toEqual({ place: "computer", kind: "this-computer", icon: "computer", label: "Working on this computer now", shows: "always" });
  });

  it("stays while My Cloud sleeps, wakes or can't be reached, in quiet words, never as an error", () => {
    expect(placeMark(placeOfHome("cloud"), "asleep", false, "Atlas")).toEqual({ place: "cloud", kind: "my-cloud", icon: "cloud-asleep", label: "My Cloud is asleep. Opening Atlas wakes it.", shows: "always" });
    expect(placeMark(placeOfHome("cloud"), "asleep", true, "Atlas").icon).toBe("cloud-asleep");
    expect(placeMark(placeOfHome("cloud"), "waking", false, "Atlas")).toEqual({ place: "cloud", kind: "my-cloud", icon: "cloud-waking", label: "My Cloud is waking up…", shows: "always" });
    expect(placeMark(placeOfHome("cloud"), "offline", false, "Scout")).toEqual({ place: "cloud", kind: "my-cloud", icon: "cloud-off", label: "My Cloud can't be reached right now. Scout carries on when it's back.", shows: "always" });
    expect(placeMark(placeOfHome("computer"), "offline", false, "Git")).toEqual({ place: "computer", kind: "this-computer", icon: "computer-off", label: "This computer's bots can't be read right now.", shows: "always" });
  });

  it("speaks the person's language", () => {
    setLocale("pt-br");
    expect(placeMark(placeOfHome("cloud"), "ready", false, "Scout").label).toBe("Fica no My Cloud");
    expect(placeMark(placeOfHome("cloud"), "asleep", false, "Atlas").label).toBe("O My Cloud está em repouso. Abrir Atlas o ativa.");
  });
});

