import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import ts from "@typescript/typescript6";
import { describe, expect, it, vi } from "vitest";
import { createInternalSignInRoutes } from "./sign-in.ts";
import { dispatchRoutes, PASS, type RouteContext, type RouteEntry } from "./table.ts";

/** The entry the table matches for this context; PASS when it declines, as the handler did before the table. */
const handle = async (routes: RouteEntry[], ctx: RouteContext) => (await dispatchRoutes(routes, ctx)) ? undefined : PASS;

function context(path: string, method = "POST", body: unknown = {}): RouteContext {
  // These handlers only hand req/res to the injected reader/reply; no sockets.
  return {
    req: {} as IncomingMessage, res: {} as ServerResponse,
    path, method, url: new URL(path, "http://fixture.invalid"),
    auth: { kind: "loopback", scopes: ["admin", "client"] },
    readBody: vi.fn(async () => body), json: vi.fn(),
  };
}

describe("internal sign-in route", () => {
  const result = { messageId: "card-1", site: "example.com", place: "browser" as const };

  it("awaits the guarded reader before dispatching only the ask's own fields", async () => {
    let release!: (body: { site: string; reason: string }) => void;
    const readBody = vi.fn(() => new Promise<{ site: string; reason: string }>(resolve => { release = resolve; }));
    const request = vi.fn(() => result);
    const ctx = context("/api/internal/request-sign-in");
    const pending = dispatchRoutes(createInternalSignInRoutes({ readBody, request }), ctx);
    expect(readBody).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    release({ site: "https://example.com/login", reason: "Fixture task", fromBotId: "other" } as never);
    expect(await pending).toBe(true);
    expect(request).toHaveBeenCalledExactlyOnceWith({ site: "https://example.com/login", reason: "Fixture task", instruction: undefined, kind: undefined, target: undefined });
    expect(ctx.readBody).not.toHaveBeenCalled();
    expect(ctx.json).toHaveBeenCalledExactlyOnceWith(ctx.res, 201, result);
  });

  it.each([400, 403, 409])("preserves a %s request refusal", async status => {
    const ctx = context("/api/internal/request-sign-in");
    await handle(createInternalSignInRoutes({
      readBody: async () => ({}), request: () => ({ status, error: "fixture refusal" }),
    }), ctx);
    expect(ctx.json).toHaveBeenCalledExactlyOnceWith(ctx.res, status, { error: "fixture refusal" });
  });

  it.each([null, [], ["example.com"], "example.com", 0, true].map(body => ({ body })))("rejects a non-object body $body before creating a card", async ({ body }) => {
    const request = vi.fn(() => result);
    const ctx = context("/api/internal/request-sign-in");
    await handle(createInternalSignInRoutes({ readBody: async () => body, request }), ctx);
    expect(request).not.toHaveBeenCalled();
    expect(ctx.json).toHaveBeenCalledExactlyOnceWith(ctx.res, 400, { error: "request body must be a JSON object" });
  });

  it.each([400, 401, 403])("does not dispatch when the guarded reader rejects with %s", async status => {
    const error = Object.assign(new Error("body/capability/provenance refusal"), { status });
    const request = vi.fn(() => result);
    const ctx = context("/api/internal/request-sign-in");
    await expect(handle(createInternalSignInRoutes({ readBody: vi.fn().mockRejectedValue(error), request }), ctx)).rejects.toBe(error);
    expect(request).not.toHaveBeenCalled();
    expect(ctx.readBody).not.toHaveBeenCalled();
    expect(ctx.json).not.toHaveBeenCalled();
  });

  it.each([
    ["GET", "/api/internal/request-sign-in"],
    ["PATCH", "/api/internal/request-sign-in"],
    ["POST", "/api/internal/request-sign-in/extra"],
    ["POST", "/api/bots/b/sign-in-cards/m/done"],
  ])("passes %s %s without reading or creating a card", async (method, path) => {
    const readBody = vi.fn(async () => ({}));
    const request = vi.fn(() => result);
    const ctx = context(path!, method);
    expect(await handle(createInternalSignInRoutes({ readBody, request }), ctx)).toBe(PASS);
    expect(readBody).not.toHaveBeenCalled();
    expect(ctx.readBody).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("lets request errors reach the existing outer handler", async () => {
    const error = new Error("fixture persistence failure");
    const ctx = context("/api/internal/request-sign-in");
    await expect(handle(createInternalSignInRoutes({ readBody: async () => ({}), request: () => { throw error; } }), ctx)).rejects.toBe(error);
    expect(ctx.json).not.toHaveBeenCalled();
  });
});

function stageFile(file: string): ts.SourceFile {
  const text = readFileSync(new URL("./internal/" + file, import.meta.url), "utf8");
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function factoryCall(source: ts.SourceFile, factory: string): ts.CallExpression {
  const calls: ts.CallExpression[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === factory) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  expect(calls, factory + " must be called once").toHaveLength(1);
  return calls[0]!;
}

/** The gate: createInternalRoutes' capability checks run before the stage table it dispatches. */
function gateSource(): string {
  const text = readFileSync(new URL("./internal.ts", import.meta.url), "utf8");
  const dispatch = text.indexOf("dispatchInternalStages(INTERNAL_STAGES");
  expect(dispatch, "createInternalRoutes must dispatch the stage table").toBeGreaterThan(0);
  expect(text.slice(dispatch)).toContain("return json(res, 404, { error: \"unknown internal endpoint\" })");
  return text.slice(0, dispatch);
}

const STAGE_OF: Record<string, string> = {
  createInternalSignInRoutes: "hosting.ts",
  createInternalThreadRoutes: "workspace.ts",
  createInternalMcpRoutes: "hosting.ts",
};

it.each(Object.keys(STAGE_OF))("keeps %s inside the internal capability gate", (factory) => {
  const gate = gateSource();
  expect(factoryCall(stageFile(STAGE_OF[factory]!), factory).expression.getText()).toBe(factory);
  for (const guard of [
    "authorizedInternalCapability(req.headers.authorization)", "!internalCapability", "!internalSender",
    "externalRuntimeMayCall(method, path)", "internalCapability.kind !== requiredCapabilityKind",
    "claimed !== internalSender.id", "claimedThread !== internalCapability.threadId",
    "internalCapabilityIsActive(internalCapability)", "internalBodyRefusal(body, internalSender.id, internalCapability.threadId)",
  ]) expect(gate).toContain(guard);
  expect(readFileSync(new URL("./internal.ts", import.meta.url), "utf8"))
    .toMatch(/INTERNAL_STAGES[\s\S]*\[\s*toolLeavesStage, toolsStage, workspaceStage, filesStage, requestsStage, checksStage, linksStage, roomsStage, hostingStage,?\s*\]/);
});

it("hands the internal sign-in route the guarded reader and the caller's own thread", () => {
  const source = stageFile("hosting.ts");
  const call = factoryCall(source, "createInternalSignInRoutes");
  expect(call.arguments[0]!.getText(source)).toContain("readBody: readInternalBody");
  expect(call.arguments[0]!.getText(source)).toContain("handoffRequests.request(internalSender, internalCapability.threadId, body)");
});
