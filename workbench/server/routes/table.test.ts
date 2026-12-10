import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { PASS, dispatchRoutes, type Route, type RouteEntry } from "./table.ts";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

/** As handleRequest serves it: the table first, then the caller's stand-in for index.ts's inline routes. */
async function serve(routes: Route[]): Promise<{ base: string; outcomes: boolean[] }> {
  const outcomes: boolean[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      const handled = await dispatchRoutes(routes, {
        req, res, url, path: url.pathname, method: req.method ?? "GET",
        auth: { kind: "loopback", scopes: ["admin", "client"] }, json, readBody,
      });
      outcomes.push(handled);
      if (!handled) json(res, 404, { from: "inline routes" });
    } catch (error) {
      json(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, outcomes };
}

describe("route table dispatch", () => {
  it("falls through to the next handler on PASS, in table order", async () => {
    const seen: string[] = [];
    const { base, outcomes } = await serve([
      async () => { seen.push("first"); return PASS; },
      async ({ res, path, json: reply }) => { seen.push("second"); reply(res, 200, { from: "second", path }); },
    ]);
    const response = await fetch(`${base}/api/example`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "second", path: "/api/example" });
    expect(seen).toEqual(["first", "second"]);
    expect(outcomes).toEqual([true]);
  });

  it("stops at the first handler that answers", async () => {
    const seen: string[] = [];
    const { base, outcomes } = await serve([
      async ({ req, res, json: reply, readBody: body }) => { seen.push("first"); reply(res, 201, { echo: await body(req) }); },
      async ({ res, json: reply }) => { seen.push("second"); reply(res, 200, { from: "second" }); },
    ]);
    const response = await fetch(`${base}/api/example`, { method: "POST", body: JSON.stringify({ n: 1 }) });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ echo: { n: 1 } });
    expect(seen).toEqual(["first"]);
    expect(outcomes).toEqual([true]);
  });

  it("hands the request to the inline routes when every handler passes, or none is registered", async () => {
    const passing = await serve([async () => PASS, async () => PASS]);
    expect(await (await fetch(`${passing.base}/api/example`)).json()).toEqual({ from: "inline routes" });
    expect(passing.outcomes).toEqual([false]);
    const empty = await serve([]);
    expect((await fetch(`${empty.base}/api/example`)).status).toBe(404);
    expect(empty.outcomes).toEqual([false]);
  });

  it("treats a handler that answered but returned PASS as the end of the chain", async () => {
    const seen: string[] = [];
    const { base, outcomes } = await serve([
      async ({ res, json: reply }) => { seen.push("first"); reply(res, 200, { from: "first" }); return PASS; },
      // Without the guard this would write a second response and throw.
      async ({ res, json: reply }) => { seen.push("second"); reply(res, 200, { from: "second" }); },
    ]);
    const response = await fetch(`${base}/api/example`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "first" });
    expect(seen).toEqual(["first"]);
    expect(outcomes).toEqual([true]);
  });

  it("lets a handler's error reach the caller's catch", async () => {
    const { base } = await serve([async () => { throw Object.assign(new Error("nope"), { status: 409 }); }]);
    const response = await fetch(`${base}/api/example`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "nope" });
  });

  it("answers a table entry when its method and literal path match, skipping the ones that do not", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "GET", path: "/api/elsewhere", handler: async () => { seen.push("path"); } },
      { method: "POST", path: "/api/example", handler: async () => { seen.push("method"); } },
      { method: "GET", path: "/api/example", handler: async ({ res, json: reply }) => { seen.push("hit"); reply(res, 200, { from: "entry" }); } },
    ]);
    const response = await fetch(`${base}/api/example`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "entry" });
    expect(seen).toEqual(["hit"]);
  });

  it("gives a pattern entry the path's captures", async () => {
    const { base } = await serve([
      { method: "GET", path: /^\/api\/items\/([\w-]+)$/, handler: async ({ res, json: reply }, match) => { reply(res, 200, { id: match![1] }); } },
    ]);
    expect(await (await fetch(`${base}/api/items/abc-1`)).json()).toEqual({ id: "abc-1" });
  });

  it("skips a pattern entry whose path does not match", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "GET", path: /^\/api\/items\/([\w-]+)$/, handler: async ({ res, json: reply }) => { seen.push("pattern"); reply(res, 200, { from: "pattern" }); } },
      async ({ res, json: reply }) => { seen.push("old"); reply(res, 200, { from: "old" }); },
    ]);
    expect(await (await fetch(`${base}/api/other`)).json()).toEqual({ from: "old" });
    expect(seen).toEqual(["old"]);
  });

  it("keeps table order, so a literal listed before a pattern is answered first", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "GET", path: "/api/items/latest", handler: async ({ res, json: reply }) => { seen.push("literal"); reply(res, 200, { from: "literal" }); } },
      { method: "GET", path: /^\/api\/items\/([\w-]+)$/, handler: async ({ res, json: reply }) => { seen.push("pattern"); reply(res, 200, { from: "pattern" }); } },
    ]);
    expect(await (await fetch(`${base}/api/items/latest`)).json()).toEqual({ from: "literal" });
    expect(seen).toEqual(["literal"]);
  });

  it("lets an entry pass on, and stops the chain when an entry answered but returned PASS", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "GET", path: "/api/example", handler: async () => { seen.push("passing-entry"); return PASS; } },
      { method: "GET", path: "/api/example", handler: async ({ res, json: reply }) => { seen.push("answering-entry"); reply(res, 200, { from: "entry" }); return PASS; } },
      { method: "GET", path: "/api/example", handler: async ({ res, json: reply }) => { seen.push("after"); reply(res, 200, { from: "after" }); } },
    ]);
    const response = await fetch(`${base}/api/example`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "entry" });
    expect(seen).toEqual(["passing-entry", "answering-entry"]);
  });

  it("runs old handlers and table entries in one ordered table", async () => {
    const seen: string[] = [];
    const { base, outcomes } = await serve([
      async () => { seen.push("old-pass"); return PASS; },
      { method: "GET", path: "/api/example", handler: async ({ res, json: reply }) => { seen.push("entry"); reply(res, 200, { from: "entry" }); } },
      async ({ res, json: reply }) => { seen.push("old-after"); reply(res, 200, { from: "old" }); },
    ]);
    expect(await (await fetch(`${base}/api/example`)).json()).toEqual({ from: "entry" });
    expect(seen).toEqual(["old-pass", "entry"]);
    expect(outcomes).toEqual([true]);
  });

  it("answers any method with a wildcard entry, so a path's own handler keeps its 405", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "*", path: "/api/example", handler: async ({ method, res, json: reply }) => {
        seen.push(method);
        reply(res, method === "GET" ? 200 : 405, { method });
      } },
    ]);
    expect((await fetch(`${base}/api/example`)).status).toBe(200);
    expect((await fetch(`${base}/api/example`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/api/example`, { method: "DELETE" })).status).toBe(405);
    expect(seen).toEqual(["GET", "POST", "DELETE"]);
  });

  it("answers each method listed on one entry", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: ["GET", "PUT"], path: "/api/example", handler: async ({ method, res, json: reply }) => { seen.push(method); reply(res, 200, { method }); } },
      { method: "*", path: "/api/example", handler: async ({ res, json: reply }) => reply(res, 405, { error: "method not allowed" }) },
    ]);
    expect(await (await fetch(`${base}/api/example`)).json()).toEqual({ method: "GET" });
    expect(await (await fetch(`${base}/api/example`, { method: "PUT" })).json()).toEqual({ method: "PUT" });
    expect((await fetch(`${base}/api/example`, { method: "POST" })).status).toBe(405);
    expect(seen).toEqual(["GET", "PUT"]);
  });

  it("keeps a literal path ahead of a wildcard pattern for the methods the literal answers", async () => {
    const seen: string[] = [];
    const { base } = await serve([
      { method: "GET", path: "/api/items/latest", handler: async ({ res, json: reply }) => { seen.push("literal"); reply(res, 200, { from: "literal" }); } },
      { method: "*", path: /^\/api\/items\/[\w-]+$/, handler: async ({ res, json: reply }) => { seen.push("pattern"); reply(res, 200, { from: "pattern" }); } },
    ]);
    expect(await (await fetch(`${base}/api/items/latest`)).json()).toEqual({ from: "literal" });
    expect(await (await fetch(`${base}/api/items/latest`, { method: "POST" })).json()).toEqual({ from: "pattern" });
    expect(seen).toEqual(["literal", "pattern"]);
  });

  it("lets an unknown path fall through even when a wildcard entry exists on another path", async () => {
    const seen: string[] = [];
    const { base, outcomes } = await serve([
      { method: "*", path: "/api/known", handler: async ({ res, json: reply }) => { seen.push("known"); reply(res, 200, { from: "known" }); } },
      async ({ res, json: reply }) => { seen.push("inline"); reply(res, 200, { from: "inline" }); },
    ]);
    expect(await (await fetch(`${base}/api/unknown`)).json()).toEqual({ from: "inline" });
    expect(seen).toEqual(["inline"]);
    expect(outcomes).toEqual([true]);
  });

  it("types an entry's handler as one that may still pass", () => {
    const entry: RouteEntry = { method: "*", path: "/api/example", handler: async () => PASS };
    expect(entry.method).toBe("*");
  });
});
