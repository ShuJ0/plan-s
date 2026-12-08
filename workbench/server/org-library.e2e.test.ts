import { expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";

it("serves no organization library: every shelf, package and install route is unknown and installs nothing", async () => {
  const fixture = await launchVerificationServer();
  const call = async (method: string, path: string) => {
    const response = await fetch(`${fixture.info.url}${path}`, { method, headers: { "content-type": "application/json" } });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    for (const path of ["/api/org-library", "/api/org-library/skills", "/api/org-library/packages/44444444-4444-4444-8444-444444444444"]) {
      expect(await call("GET", path)).toEqual({ status: 404, body: { error: `no route: GET ${path}` } });
    }
    expect(await call("POST", "/api/org-library/add")).toEqual({ status: 404, body: { error: "no route: POST /api/org-library/add" } });
    const relay = await fetch(`${fixture.info.url}/api/testing/org-library`, {
      method: "POST", headers: { "content-type": "application/json", "x-openmausbot-test-org-library": "wrong".repeat(13) },
      body: JSON.stringify({ library: null }),
    });
    expect(relay.status).toBe(404);
    expect((await call("GET", "/api/bot-presets")).body).toEqual({ presets: [] });
    expect((await call("GET", "/api/bots")).body.bots.some((bot: { section?: string }) => bot.section === "Sales desk")).toBe(false);
    expect((await call("GET", "/api/routines")).body.routines).toEqual([]);
  } finally {
    await fixture.close();
  }
}, 60_000);
