import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "@typescript/typescript6";
import { normalizeValue, sha256 } from "./shared.ts";

type ExportRow = {
  name: string;
  kind: string;
  line: number;
  declarationSha256: string;
  target?: string;
};

function exportRows(source: string): ExportRow[] {
  const sf = ts.createSourceFile("shared/wire.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const rows: ExportRow[] = [];
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const exported = (node: ts.HasModifiers) => node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
  const add = (name: string, kind: string, node: ts.Node, target?: string) => {
    rows.push({
      name,
      kind,
      line: lineOf(node),
      declarationSha256: sha256(node.getText(sf)),
      ...(target ? { target } : {}),
    });
  };
  for (const statement of sf.statements) {
    if (ts.isVariableStatement(statement) && exported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) add(declaration.name.text, "const", statement);
      }
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && exported(statement) && statement.name) {
      add(statement.name.text, "function", statement);
      continue;
    }
    if (ts.isInterfaceDeclaration(statement) && exported(statement)) {
      add(statement.name.text, "interface", statement);
      continue;
    }
    if (ts.isTypeAliasDeclaration(statement) && exported(statement)) {
      add(statement.name.text, "type", statement);
      continue;
    }
    if (ts.isClassDeclaration(statement) && exported(statement) && statement.name) {
      add(statement.name.text, "class", statement);
      continue;
    }
    if (ts.isEnumDeclaration(statement) && exported(statement)) {
      add(statement.name.text, "enum", statement);
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const target = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        const kind = statement.isTypeOnly ? "reexport-type" : "reexport";
        for (const element of statement.exportClause.elements) add(element.name.text, kind, statement, target);
      } else if (!statement.exportClause) {
        rows.push({
          name: `* from ${target ?? "?"}`,
          kind: "reexport-all",
          line: lineOf(statement),
          declarationSha256: sha256(statement.getText(sf)),
          ...(target ? { target } : {}),
        });
      }
    }
  }
  return rows;
}

export function buildWireContract(workbenchRoot: string): Record<string, unknown> {
  const source = readFileSync(join(workbenchRoot, "shared/wire.ts"), "utf8");
  return {
    schemaVersion: 1,
    source: "shared/wire.ts",
    sha256: sha256(source),
    lineCount: source.split("\n").length - 1,
    exports: exportRows(source),
  };
}

type WireModule = Record<string, unknown>;

export async function recordWireGolden(workbenchRoot: string): Promise<Record<string, unknown>> {
  const source = readFileSync(join(workbenchRoot, "shared/wire.ts"), "utf8");
  const mod = await import(pathToFileURL(join(workbenchRoot, "shared/wire.ts")).href) as WireModule;
  const cases: Array<{ name: string; input?: unknown; result: unknown }> = [];
  const add = (name: string, input: unknown, compute: () => unknown) => {
    let result: unknown;
    try { result = normalizeValue(compute()); }
    catch (error) {
      const err = error as { name?: string; message?: string };
      result = { $type: "Error", name: err.name ?? "Error", message: String(err.message ?? error) };
    }
    cases.push({ name, ...(input === undefined ? {} : { input: normalizeValue(input) }), result });
  };
  for (const name of ["SHARED_CHAT_TITLE", "MAIN_THREAD_TITLE", "EFFORT_LEVELS", "MAUS_COLOR_NAMES", "EXCERPT_SUMMARY_HEADER", "VOICE_PLAYBACK_RATES"]) {
    add(name, undefined, () => mod[name]);
  }
  for (const name of ["CONNECTOR_SLUG_PATTERN", "CONNECTOR_TOOL_NAME_PATTERN"]) {
    const regex = mod[name] as RegExp;
    for (const sample of ["gmail", "__proto__", "_1password", "Bad Slug", "GMAIL_SEND_EMAIL", "_1PASSWORD_GET_ITEM", "bad-name"]) {
      add(name, sample, () => regex.test(sample));
    }
  }
  const isEffortLevel = mod.isEffortLevel as (value: unknown) => boolean;
  for (const sample of ["none", "low", "ultra", "invalid", 1, null]) add("isEffortLevel", sample, () => isEffortLevel(sample));
  const isMausColor = mod.isMausColor as (value: unknown) => boolean;
  for (const sample of ["chrome", "silver", "black", 1, null]) add("isMausColor", sample, () => isMausColor(sample));
  const helperModelAllowed = mod.helperModelAllowed as (bot: { helperModel?: unknown }) => boolean;
  for (const helperModel of [undefined, true, false, 0, "true"]) {
    add("helperModelAllowed", { helperModel }, () => helperModelAllowed({ helperModel }));
  }
  const movesThreadToTop = mod.movesThreadToTop as (message: Record<string, unknown>) => boolean;
  const moveSamples = [
    { role: "user" }, { role: "user", peerAsk: true }, { role: "bot", kind: "text", turnTerminal: true },
    { role: "bot", kind: "text", turnId: "turn-1" }, { role: "bot", kind: "text" }, { role: "bot", kind: "notice" },
  ];
  for (const sample of moveSamples) add("movesThreadToTop", sample, () => movesThreadToTop(sample));
  const orderedThreadList = mod.orderedThreadList as (tasks: Array<Record<string, unknown>>) => unknown;
  const threadSamples = [
    [{ id: "a", createdAt: 1 }, { id: "b", createdAt: 2 }],
    [{ id: "a", pinned: true, createdAt: 1 }, { id: "b", createdAt: 2 }],
    [{ id: "a", lastThreadOrderAt: 5 }, { id: "b", lastThreadOrderAt: 5, createdAt: 10 }, { id: "c", createdAt: 4 }],
  ];
  for (const sample of threadSamples) add("orderedThreadList", sample, () => orderedThreadList(sample));
  const isSnoozed = mod.isSnoozed as (task: { snoozedUntil?: number }, now?: number) => boolean;
  for (const [task, now] of [[{}, 100], [{ snoozedUntil: 0 }, 100], [{ snoozedUntil: 101 }, 100], [{ snoozedUntil: 100 }, 100]] as const) {
    add("isSnoozed", { task, now }, () => isSnoozed(task, now));
  }
  const nextOpenThread = mod.nextOpenThread as (tasks: Array<Record<string, unknown>>, now?: number) => unknown;
  const nextSamples = [
    [{ threadId: "a", createdAt: 3 }, { threadId: "b", createdAt: 5 }],
    [{ threadId: "a", routineRunId: "r1", createdAt: 9 }, { threadId: "b", createdAt: 1 }],
    [{ threadId: "a", archivedAt: 2, createdAt: 9 }, { threadId: "b", closedBy: "x", createdAt: 8 }, { threadId: "c", openedBy: "y", createdAt: 7 }, { threadId: "d", createdAt: 1 }],
  ];
  for (const sample of nextSamples) add("nextOpenThread", sample, () => nextOpenThread(sample, 100));
  const offeredEffortLevels = mod.offeredEffortLevels as (instance: unknown, model?: string) => unknown;
  const effortSamples: Array<[unknown, string | undefined]> = [
    [null, "m"], [{ capabilities: { effortLevels: ["low", "high"] } }, "m"],
    [{ models: { options: [{ id: "m", effortLevels: ["high"] }] }, capabilities: { effortLevels: ["low"] } }, "m"],
    [{ adapter: { capabilities: { effortLevels: ["max"] } } }, "other"],
  ];
  for (const [instance, model] of effortSamples) add("offeredEffortLevels", { instance, model }, () => offeredEffortLevels(instance, model));
  return {
    schemaVersion: 1,
    source: "shared/wire.ts",
    sha256: sha256(source),
    caseCount: cases.length,
    cases,
  };
}
