import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { json } from "../harness/http.ts";
import { createApplicationRouter } from "../routes/application.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";
import { createRequestPipeline, type HttpPipelineDeps } from "./http-pipeline.ts";

class FakeRequest {
  readonly headers: IncomingHttpHeaders;
  readonly url: string;
  readonly method: string;
  resumed = false;
  constructor(url: string, method: string, headers: IncomingHttpHeaders = {}) {
    this.url = url;
    this.method = method;
    this.headers = { host: "127.0.0.1", ...headers };
  }
  resume(): void { this.resumed = true; }
}

class FakeResponse {
  headersSent = false;
  writableEnded = false;
  statusCode = 0;
  readonly headers: Record<string, unknown> = {};
  body = "";
  setHeader(name: string, value: unknown): this { this.headers[name.toLowerCase()] = value; return this; }
  writeHead(status: number, headers?: Record<string, unknown>): this {
    this.statusCode = status;
    if (headers) for (const [name, value] of Object.entries(headers)) this.headers[name.toLowerCase()] = value;
    this.headersSent = true;
    return this;
  }
  end(chunk?: unknown): this {
    if (chunk !== undefined) this.body += typeof chunk === "string" ? chunk : String(chunk);
    this.writableEnded = true;
    return this;
  }
}

const loopback = { auth: { kind: "loopback" as const, scopes: ["admin", "client"] as const }, status: 401 as const, error: "" };
const router = (...routes: RouteHandler[]) => createApplicationRouter(routes);

function call(deps: Partial<HttpPipelineDeps> & Pick<HttpPipelineDeps, "resolveAuth" | "router">, options: { url?: string; method?: string } = {}) {
  const res = new FakeResponse();
  const handle = createRequestPipeline({
    baseOrigin: "http://localhost",
    loadBrand: () => ({ app: "openmausbot" }),
    hostedWorkspace: false,
    sessionCookieName: "sid",
    ...deps,
  });
  const req = new FakeRequest(options.url ?? "/api/example", options.method ?? "GET");
  return { req, res, done: handle(req as unknown as IncomingMessage, res as unknown as ServerResponse) };
}

const answer = (res: FakeResponse) => ({ status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined });

describe("request pipeline", () => {
  it("answers an unauthenticated request at the gate before any route runs", async () => {
    const seen: string[] = [];
    const { res, done } = call({
      resolveAuth: () => ({ auth: null, status: 401, error: "unauthorized" }),
      router: router(async () => { seen.push("table"); }),
    });
    await done;
    expect(answer(res)).toEqual({ status: 401, body: { error: "unauthorized" } });
    expect(seen).toEqual([]);
  });

  it("lets a public probe through the gate without a session", async () => {
    const { res, done } = call({
      resolveAuth: () => ({ auth: null, status: 401, error: "unauthorized" }),
      router: router(),
    }, { url: "/api/health" });
    await done;
    expect(answer(res)).toEqual({ status: 200, body: { app: "openmausbot" } });
  });

  it("runs the gate, then the application router in table order", async () => {
    const order: string[] = [];
    const { res, done } = call({
      beforeAuth: async () => { order.push("before"); },
      resolveAuth: () => { order.push("gate"); return loopback; },
      afterAuth: async () => { order.push("after"); },
      router: router(
        async () => { order.push("first"); return PASS; },
        async ({ res: response, json: reply }) => { order.push("second"); reply(response, 200, { from: "second" }); },
      ),
    });
    await done;
    expect(answer(res)).toEqual({ status: 200, body: { from: "second" } });
    expect(order).toEqual(["before", "gate", "after", "first", "second"]);
  });

  it("stops at the auth gate when a public route already answered", async () => {
    const order: string[] = [];
    const { res, done } = call({
      beforeAuth: async ({ res: response }) => { order.push("before"); json(response, 400, { error: "bad url shape" }); },
      resolveAuth: () => { order.push("gate"); return loopback; },
      router: router(),
    });
    await done;
    expect(answer(res)).toEqual({ status: 400, body: { error: "bad url shape" } });
    expect(order).toEqual(["before"]);
  });

  it("answers 404 when every table handler passes", async () => {
    const order: string[] = [];
    const { res, done } = call({
      resolveAuth: () => loopback,
      router: router(async () => { order.push("table"); return PASS; }),
    });
    await done;
    expect(answer(res)).toEqual({ status: 404, body: { error: "no route: GET /api/example" } });
    expect(order).toEqual(["table"]);
  });

  it("answers a thrown route error with its status and code", async () => {
    const { res, done } = call({
      resolveAuth: () => loopback,
      router: router(async () => { throw Object.assign(new Error("busy"), { status: 409, code: "guarded_busy" }); }),
    });
    await done;
    expect(answer(res)).toEqual({ status: 409, body: { error: "busy", code: "guarded_busy" } });
  });

  it("answers a route error as 500, after releasing the workspace request", async () => {
    const releases: string[] = [];
    const { res, done } = call({
      resolveAuth: () => loopback,
      router: router(async () => { throw new Error("boom"); }),
      workspaceRequest: () => () => { releases.push("released"); },
    });
    await done;
    expect(answer(res)).toEqual({ status: 500, body: { error: "boom" } });
    expect(releases).toEqual(["released"]);
  });
});
