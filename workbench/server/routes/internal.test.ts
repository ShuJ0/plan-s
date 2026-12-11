import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import type { InternalCapability } from "../internal-capability.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext } from "./table.ts";
import { createInternalRoutes, type InternalRouteDeps } from "./internal.ts";

class FakeRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: IncomingHttpHeaders;
  constructor(url: string, method = "GET") {
    this.url = url;
    this.method = method;
    this.headers = { host: "127.0.0.1" };
  }
}

class FakeResponse {
  headersSent = false;
  writableEnded = false;
  statusCode = 0;
  body = "";
  setHeader(): this { return this; }
  once(): this { return this; }
  writeHead(status: number): this { this.statusCode = status; this.headersSent = true; return this; }
  end(chunk?: unknown): this { if (typeof chunk === "string") this.body += chunk; this.writableEnded = true; return this; }
}

const capability = (patch: Partial<InternalCapability> = {}): InternalCapability => ({
  botId: "bot-1", threadId: "thread-1", generation: "gen-1", depth: 0, kind: "computer",
  skillAuthoring: false, createdBots: 0, openedThreads: 0, orphanExpiresAt: 0, ...patch,
});
const sender = { id: "bot-1", name: "Bot One" };
const auth: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] };

/** Only the deps this route reads are real; the rest throw when a new route reaches them. */
function deps(cap: InternalCapability | null): InternalRouteDeps {
  const pass = async () => PASS;
  const decline = async () => false;
  const real: Record<string, unknown> = {
    authorizedInternalCapability: () => cap,
    lateToolResults: { endedTurnCapability: () => null },
    store: {
      bot: (id: string) => (id === "bot-1" ? sender : null),
      groupByThread: () => null,
      messagesFor: () => [],
    },
    proactive: { fence: { refusesRoute: () => false } },
    botApiThread: () => false,
    cloudGuestDriven: () => false,
    linkLimits: { held: () => false },
    usageTrace: { timeServed: () => {} },
    savedSteps: { gateChecked: () => {}, journalRoutes: () => pass },
    computerCallGate: async () => ({ place: "cloud", running: true }),
    routines: () => null,
    CLOUD_TEAM: null,
    roomRun: () => undefined,
    turnOrigin: () => ({ kind: "user" }),
    guestDrivenTurns: { get: () => undefined },
    directRequestOwners: { get: () => undefined },
    messageFileRootsForThread: () => [],
    teamConnections: { actsForAdmin: () => false, turnPerson: () => null },
    lentMcp: { route: decline },
    internalToolRoutes: decline,
    waitRoutes: decline,
    waitTurnChecks: () => ({}),
    teamMessages: { internal: decline },
    computerAsks: null,
    meetingsHost: { internal: decline },
    imageTools: { internal: decline },
    videoTools: { internal: decline },
    speechTools: { internal: decline },
    share: { tool: decline },
    publishedPages: { internal: decline },
    turnCallSignals: { signal: () => new AbortController().signal },
    appTriggers: { internalRoutes: () => pass },
    skillBurgerRuns: { routesFor: () => pass },
    teamBoard: { toolRoutes: () => pass },
    triggerContext: {},
    roomHandoffProblem: () => null,
    mcpServerDeps: () => ({}),
  };
  return new Proxy(real, {
    get: (target, key) => {
      if (key in target) return target[key as string];
      return () => { throw new Error("unexpected dep: " + String(key)); };
    },
  }) as unknown as InternalRouteDeps;
}

async function serve(cap: InternalCapability | null, path: string, method = "GET") {
  const res = new FakeResponse();
  const req = new FakeRequest(path, method) as unknown as IncomingMessage;
  const url = new URL(path, "http://localhost");
  const out = await createInternalRoutes(deps(cap))({
    req, res: res as unknown as ServerResponse, url, path: url.pathname, method, auth, json, readBody,
  } as RouteContext);
  return { out, res, answer: res.body ? JSON.parse(res.body) : undefined };
}

describe("internal routes", () => {
  it("passes a request that is not for an internal endpoint", async () => {
    const { out } = await serve(capability(), "/api/bots");
    expect(out).toBe(PASS);
  });

  it("refuses a request with no capability before any route runs", async () => {
    const { res, answer } = await serve(null, "/api/internal/computer-control?botId=bot-1");
    expect(res.statusCode).toBe(401);
    expect(answer).toEqual({ error: "unauthorized" });
  });

  it("refuses a capability that does not cover the endpoint", async () => {
    const { res, answer } = await serve(capability({ kind: "agents" }), "/api/internal/computer-control?botId=bot-1");
    expect(res.statusCode).toBe(403);
    expect(answer).toEqual({ error: "this internal capability cannot access that service" });
  });

  it("answers an unknown internal path with the same 404", async () => {
    const { res, answer } = await serve(capability({ kind: "agents" }), "/api/internal/no-such-tool");
    expect(res.statusCode).toBe(404);
    expect(answer).toEqual({ error: "unknown internal endpoint" });
  });

  it("serves a computer-control read inside the gate", async () => {
    const { res, answer } = await serve(capability(), "/api/internal/computer-control?botId=bot-1");
    expect(res.statusCode).toBe(200);
    expect(answer).toEqual({ place: "cloud", running: true });
  });
});
