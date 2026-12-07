import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/api", () => ({ api: fixture.api }));

import * as links from "./app-links";
import { openExternalLink } from "./app-links";
const outward = (): Array<[string, string]> =>
  (Object.entries(links) as Array<[string, unknown]>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^https?:\/\//.test(entry[1]));
const RETIRED_OPERATIONAL = /(^|\.)openmausbot\.com$/;

const PAGE = "abcdefghijklmnopqrstuvwxyz";
const LINK = `http://127.0.0.1:4100/api/published-pages/${PAGE}/`;

function desktop() {
  const opened: string[] = [];
  vi.stubGlobal("window", { ogb: { openExternal: async (url: string) => { opened.push(url); } }, open: vi.fn() });
  return opened;
}

afterEach(() => {
  vi.unstubAllGlobals();
  fixture.api.mockReset();
});

describe("opening a link from the desktop app", () => {
  it("opens an owner-only page's link with a one-time code, since the system browser is not signed in", async () => {
    const opened = desktop();
    fixture.api.mockResolvedValue({ url: `${LINK}?code=${"c".repeat(43)}` });
    await openExternalLink(LINK);
    expect(fixture.api).toHaveBeenCalledWith(`/api/published-pages/${PAGE}/open`, { method: "POST", body: "{}" });
    expect(opened).toEqual([`${LINK}?code=${"c".repeat(43)}`]);
  });

  it("keeps the link as it is when the server refuses, or answers for another address", async () => {
    const opened = desktop();
    fixture.api.mockRejectedValueOnce(new Error("Not found."));
    await openExternalLink(LINK);
    fixture.api.mockResolvedValueOnce({ url: `https://elsewhere.example/api/published-pages/${PAGE}/?code=x` });
    await openExternalLink(LINK);
    expect(opened).toEqual([LINK, LINK]);
  });

  it("asks nothing for any other link, including a file of the page", async () => {
    const opened = desktop();
    for (const url of ["https://example.com/", `${LINK}data.csv`, `${LINK}?period=1`, "not a url"]) await openExternalLink(url);
    expect(fixture.api).not.toHaveBeenCalled();
    expect(opened).toEqual(["https://example.com/", `${LINK}data.csv`, `${LINK}?period=1`, "not a url"]);
  });
});
describe("the addresses the app hands a person", () => {
  it("pins the outward link set to the ones this build serves", () => {
    expect(outward().map(([name]) => name).sort()).toEqual([
      "APPROVAL_LEVELS_URL", "APP_REPOSITORY", "DOCS_URL", "FEEDBACK_URL", "HELP_CENTER_URL", "LICENSE_URL", "RELEASES_URL",
    ]);
  });

  it("never points a person at a retired upstream operational domain", () => {
    for (const [name, url] of outward()) expect(RETIRED_OPERATIONAL.test(new URL(url).hostname), `${name}: ${url}`).toBe(false);
  });

  it("keeps the removed docs, pricing, privacy and Plan entries out", () => {
    for (const name of ["PASSKEY_HELP_URL", "PRIVACY_DOCS_URL", "PRICING_URL", "TEAM_PLANS_URL", "CLOUD_PLAN_URL"]) {
      expect(links, name).not.toHaveProperty(name);
    }
  });
});
