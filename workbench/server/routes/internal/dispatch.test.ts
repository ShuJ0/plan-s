import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";

import { dispatchInternalStages, type InternalRequest, type InternalStage } from "./request.ts";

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

function makeRequest(): { request: InternalRequest; res: FakeResponse; answers: string[] } {
  const res = new FakeResponse();
  const answers: string[] = [];
  const req = { headers: {} } as unknown as IncomingMessage;
  const request = {
    req,
    res: res as unknown as ServerResponse,
    url: new URL("/api/internal/x", "http://localhost"),
    path: "/api/internal/x",
    method: "GET",
    auth: { kind: "loopback", scopes: [] },
    json: (_res: ServerResponse, status: number) => { answers.push(String(status)); res.writeHead(status); res.end(); },
    readBody: async () => ({}),
    internalCapability: { botId: "bot-1", threadId: "thread-1", generation: "gen-1" },
    internalSender: { id: "bot-1", name: "Bot One" },
    routines: null,
    deps: {} as never,
    readInternalBody: async () => ({}),
    requireActiveInternalCapability: () => {},
    callSignal: () => new AbortController().signal,
    delegatedThisTurn: () => {},
    answered: () => res.headersSent,
  } as unknown as InternalRequest;
  return { request, res, answers };
}

const stage = (run: (request: InternalRequest) => Promise<void>, seen: string[], name: string): InternalStage =>
  async (request) => { seen.push(name); await run(request); };

describe("the internal dispatcher's stages", () => {
  it("stops at the first stage that answered", async () => {
    const { request, answers } = makeRequest();
    const seen: string[] = [];
    const stopped = await dispatchInternalStages([
      stage(() => Promise.resolve(), seen, "first"),
      stage(async (r) => { r.json(r.res, 201, {}); }, seen, "second"),
      stage(() => Promise.resolve(), seen, "third"),
    ], request);
    expect(stopped).toBe(true);
    expect(seen).toEqual(["first", "second"]);
    expect(answers).toEqual(["201"]);
  });

  it("counts a stage that wrote the response itself as answered", async () => {
    const { request, res } = makeRequest();
    const stopped = await dispatchInternalStages([
      async (r) => { r.res.writeHead(204); r.res.end(); },
    ], request);
    expect(stopped).toBe(true);
    expect(res.statusCode).toBe(204);
  });

  it("runs every stage when none answers", async () => {
    const { request } = makeRequest();
    const seen: string[] = [];
    const stopped = await dispatchInternalStages([
      stage(() => Promise.resolve(), seen, "first"),
      stage(() => Promise.resolve(), seen, "second"),
    ], request);
    expect(stopped).toBe(false);
    expect(seen).toEqual(["first", "second"]);
  });

});
