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

function internalDispatch(factory: string): { call: ts.CallExpression; before: string; source: ts.SourceFile } {
  const text = readFileSync(new URL("./internal.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("internal.ts", text, ts.ScriptTarget.Latest, true);
  const calls: ts.CallExpression[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === factory) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  expect(calls).toHaveLength(1);
  const call = calls[0]!;
  const createInternalRoutes = source.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === "createInternalRoutes",
  );
  expect(createInternalRoutes, "createInternalRoutes must stay in internal.ts").toBeDefined();
  const handler = createInternalRoutes!.body?.statements
    .filter(ts.isReturnStatement)
    .map((statement) => statement.expression)
    .find((expression): expression is ts.ArrowFunction => expression !== undefined && ts.isArrowFunction(expression));
  expect(handler, `${factory} must stay inside the handler createInternalRoutes returns`).toBeDefined();
  let enclosing: ts.Node | undefined = call.parent;
  while (enclosing && enclosing !== handler) enclosing = enclosing.parent;
  expect(enclosing, `${factory} must not move into the global route table`).toBe(handler);
  return { call, before: text.slice(handler!.getStart(source), call.getStart(source)), source };
}

it.each(["createInternalSignInRoutes", "createInternalThreadRoutes", "createInternalMcpRoutes"])("keeps %s inside the internal capability gate", (factory) => {
  const { before } = internalDispatch(factory);
  for (const guard of [
    "authorizedInternalCapability(req.headers.authorization)", "!internalCapability", "!internalSender",
    "externalRuntimeMayCall(method, path)", "internalCapability.kind !== requiredCapabilityKind",
    "claimed !== internalSender.id", "claimedThread !== internalCapability.threadId",
    "internalCapabilityIsActive(internalCapability)", "internalBodyRefusal(body, internalSender.id, internalCapability.threadId)",
  ]) expect(before).toContain(guard);
});

it("hands the internal sign-in route the guarded reader and the caller's own thread", () => {
  const { call, source } = internalDispatch("createInternalSignInRoutes");
  expect(call.arguments[0]!.getText(source)).toContain("readBody: readInternalBody");
  expect(call.arguments[0]!.getText(source)).toContain("handoffRequests.request(internalSender, internalCapability.threadId, body)");
});
