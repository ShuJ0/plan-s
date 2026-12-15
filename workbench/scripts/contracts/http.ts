import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "@typescript/typescript6";
import { normalizeValue, sha256 } from "./shared.ts";

export type HttpCase = {
  endpoint: string;
  method: string;
  request: { method: string; path: string; body?: unknown };
};

type RouteDumpRow =
  | { kind: "entry"; method: string | string[]; path: string | { regex: string; flags: string }; handlerName?: string }
  | { kind: "handler"; name: string; text: string };

type ClientCall = { file: string; line: number; raw: string; path: string; method: string };
type ClientEndpoint = { method: string; path: string; count: number; samples: Array<{ file: string; line: number; raw: string }> };

function walkSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walkSources(path, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function clientCalls(workbenchRoot: string): ClientCall[] {
  const calls: ClientCall[] = [];
  const sourceFiles = walkSources(join(workbenchRoot, "src")).sort((a, b) =>
    relative(workbenchRoot, a).split("\\").join("/") < relative(workbenchRoot, b).split("\\").join("/") ? -1 : 1);
  for (const file of sourceFiles) {
    const source = readFileSync(file, "utf8");
    if (!source.includes("api(")) continue;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "api" && node.arguments.length >= 1) {
        const arg = node.arguments[0]!;
        let path: string | null = null;
        if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) path = arg.text;
        else if (ts.isTemplateExpression(arg)) {
          path = arg.head.text;
          for (const span of arg.templateSpans) path += `:p${span.literal.text}`;
        }
        if (path && path.startsWith("/api/")) {
          let method = "GET";
          const init = node.arguments[1];
          if (init && ts.isObjectLiteralExpression(init)) {
            for (const property of init.properties) {
              if (!ts.isPropertyAssignment(property)) continue;
              const name = property.name.getText(sf).replace(/["']/g, "");
              if (name === "method" && ts.isStringLiteral(property.initializer)) method = property.initializer.text.toUpperCase();
            }
          }
          calls.push({
            file: relative(workbenchRoot, file).split("\\").join("/"),
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            raw: path,
            path: path.split("?")[0]!,
            method,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return calls;
}

function flattenEntries(rows: RouteDumpRow[]) {
  const flat: Array<{ order: number; routeOrder: number; method: string; path: string | RegExp; rawPath: string | { regex: string; flags: string } }> = [];
  let order = 0;
  rows.forEach((row, routeOrder) => {
    if (row.kind !== "entry") return;
    const methods = Array.isArray(row.method) ? row.method : [row.method];
    for (const method of methods) {
      flat.push({
        order: order++,
        routeOrder,
        method,
        path: typeof row.path === "string" ? row.path : new RegExp(row.path.regex, row.path.flags),
        rawPath: row.path,
      });
    }
  });
  return flat;
}

function pathCandidates(path: string): string[] {
  const base = path.replace(/\/:p/g, "/probe").replace(/:p/g, "probe");
  return [base, base.replace(/\/probe/g, "/1"), base.replace(/\/probe/g, "/b1")];
}

function matchRoute(flat: ReturnType<typeof flattenEntries>, method: string, path: string) {
  for (const route of flat) {
    if (route.method !== "*" && route.method !== method) continue;
    if (typeof route.path === "string") {
      if (route.path === path || route.path === pathCandidates(path)[0]) return route;
      continue;
    }
    for (const candidate of pathCandidates(path)) {
      const match = route.path.exec(candidate);
      if (match && match[0] === candidate) return route;
    }
  }
  return null;
}

function rankedClientEndpoints(workbenchRoot: string, rows: RouteDumpRow[]) {
  const calls = clientCalls(workbenchRoot);
  const grouped = new Map<string, ClientEndpoint>();
  for (const call of calls) {
    const key = `${call.method} ${call.path}`;
    let group = grouped.get(key);
    if (!group) {
      group = { method: call.method, path: call.path, count: 0, samples: [] };
      grouped.set(key, group);
    }
    group.count++;
    if (group.samples.length < 3) group.samples.push({ file: call.file, line: call.line, raw: call.raw });
  }
  const flat = flattenEntries(rows);
  const matched = [...grouped.values()]
    .map((group) => ({ group, route: matchRoute(flat, group.method, group.path) }))
    .filter((item): item is { group: ClientEndpoint; route: NonNullable<ReturnType<typeof matchRoute>> } => item.route !== null)
    .sort((a, b) => b.group.count - a.group.count
      || (a.group.path < b.group.path ? -1 : a.group.path > b.group.path ? 1 : 0)
      || (a.group.method < b.group.method ? -1 : a.group.method > b.group.method ? 1 : 0));
  const routeOf = (rawPath: string | { regex: string; flags: string }) => typeof rawPath === "string" ? rawPath : { regex: rawPath.regex, flags: rawPath.flags };
  const all = [...grouped.values()];
  const top50Raw = matched.slice(0, 50);
  const top50 = top50Raw.map((item, index) => ({
    rank: index + 1,
    callSites: item.group.count,
    method: item.group.method,
    endpoint: item.group.path,
    samples: item.group.samples,
    route: { order: item.route.routeOrder, method: rows[item.route.routeOrder]!.kind === "entry" ? (rows[item.route.routeOrder] as Extract<RouteDumpRow, { kind: "entry" }>).method : "*", path: routeOf(item.route.rawPath) },
  }));
  return { calls: calls.length, distinct: all.length, matched: matched.length, top50 };
}

export function buildHttpContractFromDump(workbenchRoot: string, rows: RouteDumpRow[]): Record<string, unknown> {
  const flat = flattenEntries(rows);
  const ranking = rankedClientEndpoints(workbenchRoot, rows);
  const routeTable = rows.map((row, order) => row.kind === "entry"
    ? { order, kind: "entry", method: row.method, path: row.path }
    : (() => { const text = row.text.replace(/\r\n/g, "\n"); return { order, kind: "handler", name: row.name, sourceSha256: sha256(text), sourceLines: text.split("\n").length }; })());
  return {
    schemaVersion: 1,
    source: "server/index.ts assembled ROUTES table, read by booting the server with a recording hook",
    top50Selection: "Distinct non-test client api(...) call sites under src/, path placeholders normalized to :p, matched to the 462 enumerable RouteEntry method-path rows; ordered by call sites descending, then path and method ascending. The 12 legacy handler rows keep a source hash and are not expanded into top50 candidates.",
    counts: {
      routeTableRows: rows.length,
      routeEntries: rows.filter((row) => row.kind === "entry").length,
      handlerRows: rows.filter((row) => row.kind === "handler").length,
      methodPathEntries: flat.length,
      clientCallSites: ranking.calls,
      clientEndpoints: ranking.distinct,
      matchedClientEndpoints: ranking.matched,
      top50: ranking.top50.length,
    },
    routeTable,
    endpoints: flat.map((entry) => ({
      order: entry.order,
      routeOrder: entry.routeOrder,
      method: entry.method,
      path: entry.rawPath,
    })),
    top50: ranking.top50,
  };
}

export function checkHttpCases(contract: Record<string, unknown>, cases: HttpCase[]): void {
  const top50 = contract.top50 as Array<{ method: string; endpoint: string }>;
  if (cases.length !== top50.length) throw new Error(`http-cases.json has ${cases.length} cases, ranking has ${top50.length}`);
  for (let index = 0; index < cases.length; index++) {
    const expected = top50[index]!;
    const actual = cases[index]!;
    if (actual.method !== expected.method || actual.endpoint !== expected.endpoint) {
      throw new Error(`http-cases.json rank ${index + 1} is ${actual.method} ${actual.endpoint}; ranking expects ${expected.method} ${expected.endpoint}`);
    }
    if (actual.request.method !== actual.method) throw new Error(`case rank ${index + 1} request method differs from its endpoint method`);
    if (!actual.request.path.startsWith("/api/")) throw new Error(`case rank ${index + 1} request path must start with /api/`);
  }
}

function normalizeBody(body: string, context: { home: string; port: number }): string {
  let out = body;
  const paths = [context.home];
  try { paths.push(realpathSync(context.home)); } catch { /* the temp folder always exists while the server runs */ }
  const variants = new Set<string>();
  for (const path of paths) {
    variants.add(path);
    variants.add(JSON.stringify(path).slice(1, -1));
    variants.add(path.replace(/\\/g, "/"));
  }
  const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const path of [...variants].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRegExp(path), "gi"), "<data-dir>");
  }
  out = out.split("<data-dir>\\\\").join("<data-dir>/").split("<data-dir>\\").join("<data-dir>/");
  out = out.replace(/"appPort":\d+/g, '"appPort":<port>');
  out = out.replace(/"webhookPort":\d+/g, '"webhookPort":<webhook-port>');
  out = out.replace(new RegExp(`(127\\.0\\.0\\.1|localhost):${context.port + 1}(?!\\d)`, "g"), "$1:<webhook-port>");
  out = out.replace(new RegExp(`(127\\.0\\.0\\.1|localhost):${context.port}(?!\\d)`, "g"), "$1:<port>");
  out = out.replace(/"pid":\d+/g, '"pid":<pid>');
  out = out.replace(/\b20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\b/g, "<iso-time>");
  out = out.replace(/"platform":"(?:darwin|linux|win32)"/g, '"platform":"<platform>"');
  out = out.replace(/"commands":\{[^{}]*\}/g, '"commands":"<platform-commands>"');
  return out;
}

const NORMALIZATION = [
  "data folder path -> <data-dir>",
  "appPort/webhookPort and loopback port numbers -> <port>/<webhook-port>",
  "pid -> <pid>",
  "ISO timestamp -> <iso-time>",
  "process platform -> <platform>, local-computer commands object -> <platform-commands>",
];

export async function bootAndCollect(
  workbenchRoot: string,
  fixtureDir: string,
  cases: HttpCase[] | null,
): Promise<{ routes: RouteDumpRow[]; results: Array<Record<string, unknown>> }> {
  const hookUrl = new URL("../testing/route-inventory-hook.mjs", import.meta.url).href;
  const ports = await import(pathToFileURL(join(workbenchRoot, "server/testing/ports.ts")).href) as { freePortBlock(offsets: number[]): Promise<number> };
  const control = await import(pathToFileURL(join(workbenchRoot, "scripts/control-omb-core.ts")).href) as {
    verificationServerEnvironment(parent: NodeJS.ProcessEnv, dataDir: string, port: number): NodeJS.ProcessEnv;
  };
  const port = await ports.freePortBlock([0, 1]);
  const home = mkdtempSync(join(tmpdir(), "omb-contract-http-"));
  const routesOut = join(home, "routes.json");
  const routesTrigger = join(home, "routes.trigger");
  cpSync(fixtureDir, home, { recursive: true });
  chmodSync(join(home, "config.json"), 0o600);
  chmodSync(join(home, "bots.json"), 0o600);
  mkdirSync(join(home, "tmp"), { recursive: true });
  const env: NodeJS.ProcessEnv = {
    ...control.verificationServerEnvironment({ ...process.env }, home, port),
    __OMB_ROUTES_OUT: routesOut,
    __OMB_ROUTES_TRIGGER: routesTrigger,
  };
  const child = spawn(process.execPath, [
    "--experimental-strip-types", "--import", hookUrl, join(workbenchRoot, "server/index.ts"),
  ], { cwd: workbenchRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout!.on("data", (chunk) => { output += String(chunk); });
  child.stderr!.on("data", (chunk) => { output += String(chunk); });
  const base = `http://127.0.0.1:${port}`;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    let up = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      if (child.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try {
        const response = await fetch(`${base}/api/health`);
        if (response.ok) { up = true; break; }
      } catch { /* the server is still binding its port */ }
      await sleep(100);
    }
    if (!up) throw new Error(`server did not become healthy:\n${output}`);
    writeFileSync(routesTrigger, "dump\n");
    let routes: RouteDumpRow[] | null = null;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (existsSync(`${routesOut}.err`)) throw new Error(`route dump failed: ${readFileSync(`${routesOut}.err`, "utf8")}`);
      if (existsSync(routesOut)) {
        routes = JSON.parse(readFileSync(routesOut, "utf8")) as RouteDumpRow[];
        break;
      }
      await sleep(50);
    }
    if (!routes) throw new Error("route inventory dump did not appear");
    const results: Array<Record<string, unknown>> = [];
    for (const item of cases ?? []) {
      const response = await fetch(`${base}${item.request.path}`, {
        method: item.request.method,
        headers: {
          origin: base,
          ...(item.request.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: item.request.body !== undefined ? JSON.stringify(item.request.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      const rawBody = await response.text();
      const body = normalizeBody(rawBody, { home, port });
      const contentType = response.headers.get("content-type") ?? "";
      results.push({
        endpoint: item.endpoint,
        method: item.request.method,
        path: item.request.path,
        ...(item.request.body !== undefined ? { requestBody: normalizeValue(item.request.body) } : {}),
        status: response.status,
        contentType,
        body,
        bodySha256: sha256(body),
      });
    }
    return { routes, results };
  } finally {
    child.kill("SIGTERM");
    const exited = await Promise.race([
      new Promise<boolean>((resolve) => child.once("exit", () => resolve(true))),
      sleep(5_000).then(() => false),
    ]);
    if (!exited) child.kill("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  }
}

export function recordHttpGolden(results: Array<Record<string, unknown>>): Record<string, unknown> {
  return {
    schemaVersion: 1,
    source: "top 50 client-called HTTP endpoints matched to the assembled route table",
    ordering: "rank order from server/routes/http-contract.json top50",
    normalization: NORMALIZATION,
    caseCount: results.length,
    cases: results,
  };
}
