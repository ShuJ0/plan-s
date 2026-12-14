import { beforeEach, describe, expect, it } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import { en } from "@/locales";
import type { AppSettingsSection } from "@/state/store";
import {
  ADVANCED_PAGES, LEGACY_SETTINGS, SETTINGS_INDEX, SETTINGS_PAGES, fullContext, needsAdvanced, resolveSettingsTarget, searchSettings, visiblePages,
  type SettingsContext,
} from "./settings-index";
import { SETTINGS_PAGE_IDS } from "./settings-pages";

beforeEach(() => setLocale("en"));

const ids = (ctx: SettingsContext) => visiblePages(ctx).map((page) => page.id);
const PLACE_PAGES = ["overview", "ai", "bots", "desktops", "vault", "usage", "data"];
const find = (query: string, ctx: SettingsContext = fullContext()) => searchSettings(query, ctx, (entry) => t(entry.labelKey), (page) => t(page.labelKey));
const first = (query: string, ctx?: SettingsContext) => find(query, ctx)[0]?.entry;

const PEOPLE = {
  "local only": fullContext(),
  "This computer, with My Cloud": fullContext({ places: true }),
  "My Cloud's page in the desktop window": fullContext({ here: false, cloud: true, places: true }),
  "My Cloud in a browser (owner)": fullContext({ desktop: false, here: false, cloud: true, environments: false }),
  "a team member": fullContext({ desktop: false, here: false, cloud: true, team: true, admin: false, environments: false }),
  "a team admin": fullContext({ desktop: false, here: false, cloud: true, team: true, admin: true, environments: false }),
};

describe("the pages", () => {
  it("lists the place's pages, then Your account, then This app, in one fixed order", () => {
    expect(ids(fullContext())).toEqual([...PLACE_PAGES, "app", "general", "appearance"]);
  });

  it.each(Object.entries(PEOPLE))("keeps the same place pages, in the same order, for %s", (who, ctx) => {
    // A team's member is offered none of the installation's admin pages (AI, Desktops, Spending, Import & export, Data).
    const expected = who === "a team member" ? PLACE_PAGES.filter((id) => !["ai", "desktops", "usage", "data"].includes(id)) : PLACE_PAGES;
    expect(ids(ctx).filter((id) => PLACE_PAGES.includes(id))).toEqual(expected);
  });

  it.each(["local only", "This computer, with My Cloud", "My Cloud's page in the desktop window", "My Cloud in a browser (owner)"] as const)(
    "shows Simple's twelve entries for %s", (who) => {
      expect(ids({ ...PEOPLE[who], advanced: false })).toEqual(["overview", "ai", "vault", "usage", "app", "appearance"]);
    });

  it("is shorter in Simple: the four Advanced pages come back in Advanced, in place", () => {
    const simple = ids(fullContext({ advanced: false }));
    for (const page of ADVANCED_PAGES) expect(simple).not.toContain(page);
    expect(ids(fullContext()).filter((id) => simple.includes(id))).toEqual(simple);
  });

  it("turns Advanced on for a link, a notice or a search hit that asks for an Advanced page or row from Simple", () => {
    const simple = fullContext({ advanced: false });
    expect(resolveSettingsTarget("general", simple)).toEqual({ page: "general", advanced: true });
    expect(resolveSettingsTarget("activity", { ...simple, desktop: false })).toEqual({ page: "data", anchor: "activity", advanced: true });
    expect(resolveSettingsTarget("backups", simple)).toEqual({ page: "overview" });
    expect(resolveSettingsTarget("import", simple)).toEqual({ page: "overview" });
    expect(resolveSettingsTarget("decisionModel", simple)).toEqual({ page: "ai", anchor: "routing", advanced: true });
    expect(resolveSettingsTarget("phone", simple)).toEqual({ page: "overview" });
    expect(resolveSettingsTarget("notifications", simple), "notifications stay on This app in both modes").toEqual({ page: "app", anchor: "notification-status" });
    expect(resolveSettingsTarget("notifications", fullContext())).toEqual({ page: "app", anchor: "notification-status" });
    expect(needsAdvanced({ page: "general" }, fullContext())).toBe(false);
  });

  it.each(Object.keys(LEGACY_SETTINGS) as AppSettingsSection[])("lands old link %s on a real page in Simple too", (id) => {
    for (const ctx of Object.values(PEOPLE)) {
      const simple = { ...ctx, advanced: false };
      const target = resolveSettingsTarget(id, simple);
      expect(SETTINGS_PAGES.find((page) => page.id === target.page)?.when({ ...simple, advanced: Boolean(target.advanced) })).toBe(true);
    }
  });

  it("finds every Advanced-only row from Simple, marked Advanced; Simple's own homes win for moved rows", () => {
    const simple = fullContext({ advanced: false });
    for (const query of ["parallel threads", "effort", "send", "storage"]) {
      const hit = find(query, simple)[0];
      expect(hit, query).toBeDefined();
      expect(hit!.advanced, query).toBe(true);
    }
    expect(find("spending", simple)[0]).toMatchObject({ entry: { page: "usage" } });
    expect(find("spending", simple)[0]?.advanced).toBeUndefined();
    expect(find("language", simple)[0]?.entry.page).toBe("app");
  });



  it("has twelve pages, with no Plan & billing page", () => {
    expect(SETTINGS_PAGE_IDS).toHaveLength(12);
    expect(ids(fullContext())).not.toContain("plan");
  });

  it("offers a team's member none of the installation's admin pages, and a team's admin all of them", () => {
    for (const page of ["ai", "desktops", "usage", "data"] as const) {
      expect(ids(PEOPLE["a team member"])).not.toContain(page);
      expect(ids(PEOPLE["a team admin"])).toContain(page);
    }
  });

  it("drops the place's pages and Plan & billing for a paired client, which keeps This app", () => {
    expect(ids(fullContext({ client: true }))).toEqual(["overview", "app", "general", "appearance"]);
  });
});

describe("old links", () => {
  const legacy = Object.keys(LEGACY_SETTINGS) as AppSettingsSection[];
  it.each(legacy)("sends %s to a page that exists, for every person", (id) => {
    for (const ctx of Object.values(PEOPLE)) {
      const target = resolveSettingsTarget(id, ctx);
      expect(SETTINGS_PAGES.find((page) => page.id === target.page)?.when(ctx)).toBe(true);
    }
  });

  it("lands each old page where the design says", () => {
    const ctx = fullContext();
    const where = (id: AppSettingsSection) => resolveSettingsTarget(id, ctx);
    expect(where("phone")).toEqual({ page: "overview" });
    expect(where("companion")).toEqual({ page: "overview" });
    expect(where("remote")).toEqual({ page: "overview" });
    expect(resolveSettingsTarget("remote", fullContext({ here: false, cloud: true }))).toEqual({ page: "overview" });
    expect(resolveSettingsTarget("remote", fullContext({ client: true }))).toEqual({ page: "app", anchor: "your-computers" });
    expect(where("engines")).toEqual({ page: "ai", anchor: "providers" });
    expect(where("connections")).toEqual({ page: "ai", anchor: "ai-keys" });
    expect(where("imageGeneration")).toEqual({ page: "ai", anchor: "images" });
    expect(where("computer")).toEqual({ page: "desktops" });
    expect(where("logins")).toEqual({ page: "vault" });
    expect(where("cloudAccount")).toEqual({ page: "overview" });
    expect(where("organization")).toEqual({ page: "overview" });
    expect(where("desktopWorkspaces")).toEqual({ page: "app", anchor: "your-computers" });
    expect(where("backups")).toEqual({ page: "overview" });
    expect(where("import")).toEqual({ page: "overview" });
    expect(where("activity")).toEqual({ page: "data" });
    expect(resolveSettingsTarget("activity", fullContext({ desktop: false }))).toEqual({ page: "data", anchor: "activity" });
    expect(where("experimental")).toEqual({ page: "bots", anchor: "early" });
    expect(where("skills")).toEqual({ page: "bots" });
    expect(resolveSettingsTarget("skills", fullContext({ skills: true }))).toEqual({ page: "bots", anchor: "skills" });
    expect(where("updates")).toEqual({ page: "app", anchor: "updates" });
    expect(resolveSettingsTarget("updates", PEOPLE["My Cloud in a browser (owner)"])).toEqual({ page: "overview" });
    expect(where("usage")).toEqual({ page: "usage" });
  });

  it("opens Overview, saying so, when the page can't exist on this place", () => {
    expect(resolveSettingsTarget("botAccess", PEOPLE["a team member"])).toEqual({ page: "overview" });
  });
});

describe("search", () => {

  it.each(["name", "my name", "photo", "avatar", "profile", "profile picture"])("puts About you first for “%s”", (query) => {
    expect(first(query)?.anchor).toBe("about-you");
  });

  it.each(["spending", "cost", "tokens"])("puts Spending first for “%s”", (query) => expect(first(query)?.page).toBe("usage"));
  it.each(["notifications", "sounds"])("puts This app › Notifications first for “%s”", (query) => {
    expect(first(query)?.page).toBe("app");
    expect(first(query)?.anchor).toBe("notifications");
  });
  it.each(["password", "login"])("puts Vault first for “%s”", (query) => expect(first(query)?.page).toBe("vault"));
  it.each(["dark mode", "night mode"])("puts Light or dark first for “%s”", (query) => expect(first(query)?.id).toBe("light-dark"));

  it("finds Repeat computer tasks without AI only where the server can repeat saved steps", () => {
    const simple = fullContext({ advanced: false });
    expect(find("saved", simple).map((hit) => hit.entry.id)).toContain("saved-steps");
    for (const ctx of [{ ...simple, savedSteps: false }, { ...simple, savedSteps: undefined }, fullContext({ savedSteps: false })]) {
      expect(find("saved", ctx).map((hit) => hit.entry.id)).not.toContain("saved-steps");
      expect(find("repeat", ctx)).toEqual([]);
    }
  });

  it("finds Activity in Data where it exists: a browser, for an admin", () => {
    expect(first("activity", PEOPLE["a team admin"])?.anchor).toBe("activity");
    expect(find("activity", fullContext()).some((hit) => hit.entry.anchor === "activity")).toBe(false);
  });


  it("lists no import, export or backup row under Data", () => {
    const data = SETTINGS_INDEX.filter((entry) => entry.page === "data").map((entry) => entry.id);
    expect(data).toEqual(["storage", "activity"]);
  });

  it("finds Advanced rows from Simple too, so they can be used in place", () => {
    expect(find("parallel threads", fullContext({ advanced: false }))[0]?.advanced).toBe(true);
  });


  it("finds nothing for nonsense, and never a row whose page can't show here", () => {
    expect(find("zzqx")).toEqual([]);
    for (const hit of find("people", PEOPLE["a team member"])) expect(hit.entry.page).not.toBe("people");
  });

  it("has a label in English for every row, and every row's page is a real page", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(en[entry.labelKey], entry.id).toBeTruthy();
      expect(SETTINGS_PAGES.some((page) => page.id === entry.page), entry.id).toBe(true);
    }
  });

  it("finds every page and every row by its label, with its anchor", () => {
    const contexts = [
      fullContext(),
      fullContext({ desktop: false, here: false, cloud: true, admin: true, environments: false }),
      fullContext({ desktop: false, here: false, cloud: true, team: true, admin: true, environments: false }),
      fullContext({ desktop: true, here: false, cloud: false }),
      fullContext({ skills: true }),
      fullContext({ storage: true }),
      fullContext({ installations: true }),
    ];
    const search = (query: string, ctx: SettingsContext) =>
      searchSettings(query, ctx, (entry) => t(entry.labelKey), (page) => t(page.labelKey));
    for (const page of SETTINGS_PAGES) {
      const ctx = contexts.find((candidate) => page.when(candidate));
      expect(ctx, `a context where ${page.id} shows`).toBeTruthy();
      expect(search(t(page.labelKey), ctx!).some((hit) => hit.entry.page === page.id && !hit.entry.jump), page.id).toBe(true);
    }
    expect(search("overview", fullContext()).some((hit) => hit.entry.id === "page:overview")).toBe(true);
    expect(search("this app", fullContext()).some((hit) => hit.entry.id === "page:app")).toBe(true);
    for (const entry of SETTINGS_INDEX) {
      const matches = contexts.flatMap((ctx) => search(t(entry.labelKey), ctx).filter((hit) => hit.entry.id === entry.id));
      expect(matches.length, `search finds ${entry.id} by its label`).toBeGreaterThan(0);
      expect(matches[0]!.entry.anchor, entry.id).toBe(entry.anchor);
    }
  });
});

it("the boot-light page list names every Settings page and no other", () => {
  expect([...SETTINGS_PAGE_IDS].sort()).toEqual(SETTINGS_PAGES.map((page) => page.id).sort());
});
