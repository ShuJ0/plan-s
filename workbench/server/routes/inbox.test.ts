import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import type { InboxView } from "../../shared/inbox.ts";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { createInboxRoutes, type InboxRouteDeps } from "./inbox.ts";
import { dispatchRoutes } from "./table.ts";

const AUTH: RequestAuth = { kind: "loopback", scopes: ["admin"] };
const VIEW: InboxView = { botId: null, threadId: null, rows: [], anchor: null };
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

function serving(overrides: Partial<InboxRouteDeps> = {}) {
  const routes = createInboxRoutes({
    view: () => VIEW, count: () => 2, markDone: () => "done", markRead: () => true, markAllRead: () => 2, ...overrides,
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: AUTH, json, readBody });
    if (!handled) json(res, 404, { error: "not ours" });
  });
  servers.push(server);
  return new Promise<Server>((ready) => server.listen(0, "127.0.0.1", () => ready(server)));
}

async function call(server: Server, method: string, path: string) {
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method });
  return { status: response.status, body: await response.json() };
}

describe("inbox routes", () => {
  it("lists the viewer's inbox and how many of its lines wait on them", async () => {
    const server = await serving();
    expect(await call(server, "GET", "/api/inbox")).toEqual({ status: 200, body: VIEW });
    expect(await call(server, "GET", "/api/inbox/count")).toEqual({ status: 200, body: { count: 2 } });
  });

  it("marks one line read, unread again and done", async () => {
    const marked: string[] = [];
    const server = await serving({
      markRead: (_auth, id, read) => { marked.push(`${id}:${read}`); return true; },
      markDone: (_auth, id) => { marked.push(`${id}:done`); return "done"; },
    });
    expect((await call(server, "POST", "/api/inbox/line-1/read")).status).toBe(200);
    expect((await call(server, "POST", "/api/inbox/line-1/unread")).status).toBe(200);
    expect((await call(server, "POST", "/api/inbox/line-1/done")).status).toBe(200);
    expect(marked).toEqual(["line-1:true", "line-1:false", "line-1:done"]);
  });

  it("reads every line and answers with the inbox as it lists them now", async () => {
    expect(await call(await serving(), "POST", "/api/inbox/read-all")).toEqual({ status: 200, body: VIEW });
  });

  it("keeps its 405 on every path for every other method", async () => {
    const server = await serving();
    const refused: Array<[string, string]> = [
      ["POST", "/api/inbox"], ["PUT", "/api/inbox"], ["DELETE", "/api/inbox"],
      ["POST", "/api/inbox/count"], ["DELETE", "/api/inbox/count"],
      ["GET", "/api/inbox/read-all"], ["DELETE", "/api/inbox/read-all"],
      ["GET", "/api/inbox/line-1/read"], ["PUT", "/api/inbox/line-1/done"],
    ];
    for (const [method, path] of refused) {
      expect(await call(server, method, path)).toEqual({ status: 405, body: { error: "method not allowed" } });
    }
  });

  it("answers an ask 409 and a line it does not have 404", async () => {
    expect((await call(await serving({ markDone: () => "an ask" }), "POST", "/api/inbox/line-1/done")).status).toBe(409);
    expect((await call(await serving({ markDone: () => "unknown" }), "POST", "/api/inbox/line-1/done")).status).toBe(404);
  });

  it("answers 404 where there is no inbox", async () => {
    expect((await call(await serving({ view: () => null }), "GET", "/api/inbox")).status).toBe(404);
    expect((await call(await serving({ count: () => null }), "GET", "/api/inbox/count")).status).toBe(404);
    expect((await call(await serving({ markAllRead: () => null }), "POST", "/api/inbox/read-all")).status).toBe(404);
  });

  it("leaves other paths and other line endings to later routes", async () => {
    const server = await serving();
    expect(await call(server, "GET", "/api/inbox/line-1/READ")).toEqual({ status: 404, body: { error: "not ours" } });
    expect(await call(server, "GET", "/api/inbox-other")).toEqual({ status: 404, body: { error: "not ours" } });
    expect(await call(server, "POST", "/api/inbox/line-1/read/extra")).toEqual({ status: 404, body: { error: "not ours" } });
  });
});
