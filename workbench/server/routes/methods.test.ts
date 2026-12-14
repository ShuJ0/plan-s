import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { VisibleSet } from "../bot-visibility.ts";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { createMethodRoutes } from "./methods.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done)))); });

const AUTH = { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth;
const VISIBLE = { bot: (id: string) => id === "b1" } as unknown as VisibleSet;
const SNAPSHOT = {
  methods: [{ handle: "skill:standup", kind: "skill", name: "standup", description: "Writes notes.", source: "made", lastUsedAt: 100, cold: true }],
  coldCount: 1, coldAfterMs: 5_184_000_000, now: 5_184_000_100,
};

async function fixture() {
  const shelf = {
    list: vi.fn((_botId: string, options?: { coldOnly?: boolean }) => options?.coldOnly
      ? { ...SNAPSHOT, methods: SNAPSHOT.methods.filter((method) => method.cold), coldCount: 1 }
      : SNAPSHOT),
    invoke: vi.fn((_botId: string, handle: string) => handle === "skill:standup"
      ? { status: 200, body: { action: "chat", text: "/standup", method: SNAPSHOT.methods[0] } }
      : { status: 404, body: { error: "No such method." } }),
  };
  const draft = {
    create: vi.fn((_botId: string, input: { text: string }) => ({ id: "draft-12345678", name: "weekly-report", handle: "skill:weekly-report", preview: input.text, status: "pending" })),
    confirm: vi.fn(() => ({ skill: { name: "weekly-report" }, handle: "skill:weekly-report" })),
    cancel: vi.fn(() => ({ ok: true })),
  };
  const routes = createMethodRoutes({
    bot: (id) => id === "b1" ? { id } : null,
    visibleFor: () => VISIBLE,
    shelf: shelf as never,
    draft,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    void dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: AUTH, json, readBody })
      .then((answered) => { if (!answered) json(res, 404, { error: "not routed" }); }, (error: { status?: number; message: string }) => json(res, error.status ?? 500, { error: error.message }));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { shelf, draft, call };
}

describe("the Method shelf routes", () => {
  it("lists the shelf and supports the cold filter query", async () => {
    const { shelf, call } = await fixture();
    expect(await call("GET", "/api/bots/b1/methods")).toEqual({ status: 200, body: SNAPSHOT });
    expect(await call("GET", "/api/bots/b1/methods?cold=1")).toEqual({ status: 200, body: SNAPSHOT });
    expect(shelf.list).toHaveBeenLastCalledWith("b1", { coldOnly: true });
    expect((await call("GET", "/api/bots/nope/methods")).status).toBe(404);
  });

  it("drafts with only the reply text, never a category, and returns the bot-proposed name", async () => {
    const { draft, call } = await fixture();
    const ok = await call("POST", "/api/bots/b1/methods/draft", { text: "Weekly report checklist\nRead notes." });
    expect(ok).toEqual({ status: 201, body: { draft: { id: "draft-12345678", name: "weekly-report", handle: "skill:weekly-report", preview: "Weekly report checklist\nRead notes.", status: "pending" } } });
    expect((await call("POST", "/api/bots/b1/methods/draft", { text: "x", category: "skill" })).status).toBe(400);
    expect((await call("POST", "/api/bots/b1/methods/draft", {})).status).toBe(400);
    expect(draft.create).toHaveBeenCalledTimes(1);
    expect(draft.create).toHaveBeenCalledWith("b1", { text: "Weekly report checklist\nRead notes." });
  });

  it("confirms and cancels a draft through the existing skill staging", async () => {
    const { draft, call } = await fixture();
    expect(await call("POST", "/api/bots/b1/methods/draft/draft-12345678/confirm")).toMatchObject({ status: 201, body: { handle: "skill:weekly-report" } });
    expect(await call("POST", "/api/bots/b1/methods/draft/draft-12345678/cancel")).toEqual({ status: 200, body: { ok: true } });
    expect(draft.confirm).toHaveBeenCalledWith("b1", "draft-12345678");
    expect(draft.cancel).toHaveBeenCalledWith("b1", "draft-12345678");
    expect((await call("POST", "/api/bots/b1/methods/draft/short/confirm")).status).toBe(400);
  });

  it("invokes a method by handle, decoding it, without routing to any preview board", async () => {
    const { shelf, call } = await fixture();
    expect(await call("POST", "/api/bots/b1/methods/skill%3Astandup/invoke")).toEqual({
      status: 200, body: { action: "chat", text: "/standup", method: SNAPSHOT.methods[0] },
    });
    expect(shelf.invoke).toHaveBeenCalledWith("b1", "skill:standup");
    expect((await call("POST", "/api/bots/b1/methods/skill%3Amissing/invoke")).status).toBe(404);
    expect((await call("POST", "/api/bots/b1/methods/%E0%A4%A/invoke")).status).toBe(400);
  });
});
