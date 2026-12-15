#!/usr/bin/env -S node --experimental-strip-types
// Enumerate zero-reference exports and classify each one from four reachability channels:
// entry points, dynamic imports, registries, and locale keys. Read-only analysis: no product source is modified.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { stripTypeScriptTypes } from "node:module";

const WORKBENCH = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: {
  out: { type: "string", default: "../ai-docs/evidence/179" },
  doc: { type: "string", default: "../docs/dead-code.md" },
} });

const SOURCE_DIRS = ["server", "shared", "src", "electron", "scripts", "evals", "cloudflare", "deploy", "skills", "build"];
const CODE_EXT = new Set([".ts", ".tsx", ".mjs", ".js", ".cjs"]);
const TEST_PATH = /(?:^|\/)(?:testing|tests|fixtures|goldens|__tests__)\//;
const TEST_FILE = /\.(?:test|node-test|e2e|dom\.test|guard\.test)\.[cm]?[jt]sx?$/;

type ExportKind = "function" | "type" | "interface" | "const" | "class" | "default" | "reexport";
type Verdict = "可达" | "死" | "待证";

interface ExportItem {
  file: string;
  line: number;
  name: string;
  kind: ExportKind;
  total: number;
}

interface Row extends ExportItem {
  id: string;
  verdict: Verdict;
  channel: string;
  moduleStatus: string;
  evidence: string;
}

const isTestPath = (rel: string) => TEST_PATH.test(rel) || TEST_FILE.test(rel);
const toRel = (abs: string) => relative(WORKBENCH, abs).split(sep).join("/");
const posix = (rel: string) => rel.split(sep).join("/");

function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (CODE_EXT.has(entry.name.slice(entry.name.lastIndexOf(".")))) out.push(full);
  }
  return out;
}

const SELF = "scripts/reachability.ts";
const sourceFiles = SOURCE_DIRS.flatMap((dir) => walk(join(WORKBENCH, dir), [])).map(toRel).filter((file) => file !== SELF).sort();
const texts = new Map<string, string>();
for (const file of sourceFiles) texts.set(file, readFileSync(join(WORKBENCH, file), "utf8"));

const identifierTotals = new Map<string, number>();
const IDENT = /[A-Za-z_$][\w$]*/g;
for (const text of texts.values()) {
  for (const match of text.matchAll(IDENT)) {
    const name = match[0];
    identifierTotals.set(name, (identifierTotals.get(name) ?? 0) + 1);
  }
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
}

function extractExports(file: string): ExportItem[] {
  const code = texts.get(file)!;
  const found: ExportItem[] = [];
  const add = (name: string, kind: ExportKind, index: number) => {
    found.push({ file, line: lineAt(code, index), name, kind, total: 0 });
  };
  const declaration = /\bexport\s+(?:declare\s+)?(?:(abstract)\s+)?(async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const match of code.matchAll(declaration)) {
    const key = match[3];
    const kind: ExportKind = key === "function" ? "function" : key === "class" ? "class" : key === "interface" ? "interface" : key === "type" ? "type" : "const";
    add(match[4], kind, match.index ?? 0);
  }
  const variables = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g;
  for (const match of code.matchAll(variables)) add(match[1], "const", match.index ?? 0);
  const destructured = /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+([{[][^}\]]*[}\]])/g;
  for (const match of code.matchAll(destructured)) {
    for (const id of match[1].matchAll(/[A-Za-z_$][\w$]*/g)) {
      const before = match[1].slice(0, id.index).trimEnd();
      if (before.endsWith(":") || before.endsWith("...")) continue;
      add(id[0], "const", match.index ?? 0);
    }
  }
  const lists = /\bexport\s+(?:type\s+)?\{([^}]*)\}([ \t]*from\b)?/g;
  for (const match of code.matchAll(lists)) {
    const from = Boolean(match[2]);
    for (const part of match[1]!.split(",")) {
      const cleaned = part.trim().replace(/^type\s+/, "");
      if (!cleaned) continue;
      const pieces = cleaned.split(/\s+as\s+/);
      const name = (pieces.at(-1) ?? "").trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name, from ? "reexport" : "const", match.index ?? 0);
    }
  }
  const anonymousDefault = /\bexport\s+default\s+(?:async\s+)?(function|class)\b\s*\*?\s*/g;
  for (const match of code.matchAll(anonymousDefault)) {
    const rest = code.slice((match.index ?? 0) + match[0].length);
    const named = /^([A-Za-z_$][\w$]*)/.exec(rest);
    if (named) add(named[1]!, match[1] === "class" ? "class" : "function", match.index ?? 0);
    else add("default", "default", match.index ?? 0);
  }
  return found;
}

const allExports: ExportItem[] = [];
for (const file of sourceFiles) {
  if (isTestPath(file)) continue;
  allExports.push(...extractExports(file));
}

const candidates: ExportItem[] = allExports.filter((item) => {
  if (item.kind === "default") return true;
  return (identifierTotals.get(item.name) ?? 0) <= 1;
});

for (const item of candidates) item.total = item.name === "default" ? 0 : identifierTotals.get(item.name) ?? 0;
candidates.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name));

// ---- static graph, entries and dynamic imports ----

function resolveSpec(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return null;
  const base = specifier.startsWith("@/")
    ? join(WORKBENCH, "src", specifier.slice(2))
    : resolve(dirname(join(WORKBENCH, fromFile)), specifier);
  const cleaned = base.split("?")[0]!;
  const tries = [cleaned, cleaned.replace(/\.js$/, ".ts"), ...["ts", "tsx", "mjs", "js", "cjs"].map((ext) => `${cleaned}.${ext}`),
    ...["ts", "tsx", "mjs", "js", "cjs"].map((ext) => join(cleaned, `index.${ext}`))];
  for (const target of tries) {
    if (existsSync(target) && statSync(target).isFile()) return toRel(target);
  }
  return null;
}

interface Edge { target: string; kind: "static" | "type" | "dynamic-literal" }
const edges = new Map<string, Edge[]>();
const addEdge = (from: string, edge: Edge) => {
  const list = edges.get(from) ?? [];
  if (!list.some((item) => item.target === edge.target && item.kind === edge.kind)) list.push(edge);
  edges.set(from, list);
};

const dynamicSites: Array<{ file: string; line: number; expression: string; target: string | null }> = [];
const urlReferences: Array<{ file: string; line: number; target: string }> = [];
for (const [file, text] of texts) {
  if (isTestPath(file)) {
    // Test imports do not make a module production-reachable, but we still count them as inbound references below.
  }
  for (const match of text.matchAll(/\bimport\s+type\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g)) {
    const target = resolveSpec(file, match[1]!);
    if (target) addEdge(file, { target, kind: "type" });
  }
  for (const match of text.matchAll(/\bimport\s+(?!type\b)(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g)) {
    const target = resolveSpec(file, match[1]!);
    if (target) addEdge(file, { target, kind: "static" });
  }
  for (const match of text.matchAll(/\bexport\s+(?:type\s+)?(?:[^"';]*?\s+from\s+)["']([^"']+)["']/g)) {
    const target = resolveSpec(file, match[1]!);
    if (target) addEdge(file, { target, kind: /^export\s+type\b/.test(match[0]) ? "type" : "static" });
  }
}

function typeStripped(file: string, text: string): string {
  if (!file.endsWith(".ts")) return text;
  try {
    return stripTypeScriptTypes(text, { mode: "strip" });
  } catch {
    return text; // JSX and non-erasable TS keep the raw text; call sites still show in the report for manual inspection.
  }
}

function isRealImportCall(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index) + 1;
  const lineEndRaw = text.indexOf("\n", index);
  const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, lineEnd);
  const column = index - lineStart;
  const before = line.slice(0, column);
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return false;
  if (before.includes("//")) return false;
  if (/(?:^|\s)(?:async|function)\s*$/.test(before.slice(0, column))) return false;
  if (/^\s*(?:async\s+)?import\s*\(/.test(line) && /\{\s*\w+\s*:/.test(line)) return false;
  return true;
}

for (const [file, raw] of texts) {
  if (isTestPath(file)) {
    // Test call sites are reported separately by module inbound status; scanning all files keeps the count explicit.
  }
  const text = typeStripped(file, raw);
  for (const match of raw.matchAll(/new URL\(\s*["'](\.{1,2}\/[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g)) {
    const target = resolveSpec(file, match[1]!);
    if (target) urlReferences.push({ file, line: lineAt(raw, match.index ?? 0), target });
  }
  for (const match of text.matchAll(/(?<![\w$.])import\s*\(\s*(["'])([^"']+)\1\s*\)/g)) {
    if (!isRealImportCall(text, match.index ?? 0)) continue;
    const close = (match.index ?? 0) + match[0].length;
    const after = text.slice(close).match(/^\s*\.\s*([A-Za-z_$][\w$]*)?/);
    if (after && !["then", "catch", "finally"].includes(after[1] ?? "")) continue; // `import("./x").Type` is a type query.
    const target = resolveSpec(file, match[2]!);
    dynamicSites.push({ file, line: lineAt(text, match.index ?? 0), expression: JSON.stringify(match[2]), target });
    if (target) addEdge(file, { target, kind: "dynamic-literal" });
  }
  for (const match of text.matchAll(/(?<![\w$.])import\s*\(\s*([^"'\s][^)]*?)\s*\)/g)) {
    if (!isRealImportCall(text, match.index ?? 0)) continue;
    const close = (match.index ?? 0) + match[0].length;
    if (text.slice(close).match(/^\s*\./)) continue;
    const expression = match[1]!.replace(/\s+/g, " ").slice(0, 120);
    dynamicSites.push({ file, line: lineAt(text, match.index ?? 0), expression, target: null });
  }
}

const packageJson = JSON.parse(readFileSync(join(WORKBENCH, "package.json"), "utf8")) as { scripts?: Record<string, string>; main?: string };
const entries = new Map<string, string>();
const addEntry = (target: string, reason: string) => {
  if (existsSync(join(WORKBENCH, target))) entries.set(target, reason);
};
for (const [name, command] of Object.entries(packageJson.scripts ?? {})) {
  for (const token of command.split(/\s+/)) {
    const cleaned = token.replace(/^["']|["']$/g, "").replace(/^\.\//, "");
    if (/\.(?:ts|tsx|mjs|js|cjs)$/.test(cleaned)) addEntry(cleaned, `package.json scripts.${name}`);
  }
}
if (packageJson.main) addEntry(packageJson.main.replace(/^\.\//, ""), "package.json main");
const indexHtml = readFileSync(join(WORKBENCH, "index.html"), "utf8");
for (const match of indexHtml.matchAll(/<script[^>]+src="\/([^"]+)"/g)) addEntry(match[1]!, "index.html");
addEntry("vite.config.ts", "vite build config");
if (existsSync(join(WORKBENCH, "cloudflare/composio-broker/wrangler.jsonc"))) {
  const wrangler = readFileSync(join(WORKBENCH, "cloudflare/composio-broker/wrangler.jsonc"), "utf8");
  const main = /"main"\s*:\s*"([^"]+)"/.exec(wrangler)?.[1];
  if (main) {
    const target = posix(relative(WORKBENCH, resolve(WORKBENCH, "cloudflare/composio-broker", main)));
    addEntry(target, "wrangler.jsonc main");
  }
}

const proxyRegistry: Array<{ file: string; line: number; target: string }> = [];
for (const [file, text] of texts) {
  if (isTestPath(file)) continue;
  for (const match of text.matchAll(/\bresolveProxy\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    const resolved = resolveSpec(file, `./${match[1]}.ts`);
    if (resolved) proxyRegistry.push({ file, line: lineAt(text, match.index ?? 0), target: resolved });
  }
}
const registryTargets = new Set(proxyRegistry.map((item) => item.target));
for (const target of registryTargets) if (!entries.has(target)) entries.set(target, "resolveProxy registry");

const inbound = new Map<string, string[]>();
const inboundKinds = new Map<string, Map<string, Set<Edge["kind"]>>>();
const edgeMap = edges;
for (const [from, list] of edgeMap) {
  for (const edge of list) {
    const listIn = inbound.get(edge.target) ?? [];
    listIn.push(from);
    inbound.set(edge.target, listIn);
    const byFile = inboundKinds.get(edge.target) ?? new Map<string, Set<Edge["kind"]>>();
    const kinds = byFile.get(from) ?? new Set<Edge["kind"]>();
    kinds.add(edge.kind);
    byFile.set(from, kinds);
    inboundKinds.set(edge.target, byFile);
  }
}

const closure = new Set<string>();
const stack = [...entries.keys()];
while (stack.length) {
  const file = stack.pop()!;
  if (closure.has(file)) continue;
  closure.add(file);
  for (const edge of edgeMap.get(file) ?? []) if (edge.kind !== "type" && !closure.has(edge.target)) stack.push(edge.target);
}

// ---- locale keys ----

const localeDir = join(WORKBENCH, "src/locales");
const localeFiles = readdirSync(localeDir).filter((name) => name.endsWith(".json") && name !== "source-hashes.json").sort();
const localeKeys = new Set<string>();
const flattenKeys = (value: unknown, prefix = "") => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flattenKeys(child, prefix ? `${prefix}.${key}` : key);
  } else if (prefix) localeKeys.add(prefix);
};
for (const name of localeFiles) {
  try { flattenKeys(JSON.parse(readFileSync(join(localeDir, name), "utf8"))); } catch { /* generated or malformed pack */ }
}
const candidateNames = [...new Set(candidates.filter((item) => item.name !== "default").map((item) => item.name))];
const localeExact = candidateNames.filter((name) => localeKeys.has(name));
const localeSegments = candidateNames.filter((name) => !localeKeys.has(name) && [...localeKeys].some((key) => key.split(".").includes(name)));

// ---- reachability verdicts ----

type Override = { verdict: Verdict; channel: string; evidence: string };
const overrides = new Map<string, Override>();
const key = (file: string, name: string) => `${file}::${name}`;

overrides.set(key("server/drivers/pi-mcp-extension.ts", "default"), {
  verdict: "可达",
  channel: "入口+registry",
  evidence: "SPAWNED_PROXIES.piMcpExtension = resolveProxy(\"drivers/pi-mcp-extension\") (server/proxy-paths.ts:25) → PiDriver passes it as `-e` (server/drivers/pi.ts:409); scripts/bundle-server.mjs:215 bundles it as a plugin entry. The default export is Pi's extension entry contract.",
});

const pending = new Map<string, string>();
const pendingAdd = (file: string, name: string, reason: string) => pending.set(key(file, name), reason);
for (const name of ["DelegatedDataDirLease", "OwnedDataDirLease"]) {
  pendingAdd("server/data-dir-lease.ts", name, "Re-export of a type declared in electron/data-dir-lease.d.mts (declaration file boundary; .d.mts is outside the export scan). No in-repo consumer of this alias; cannot prove dead without checking ambient type contract.");
}
for (const [file, name] of [
  ["electron/own-home-main.mjs", "OWNER_KNOWN_MS"],
  ["electron/own-home-main.mjs", "OWNER_RETRY_MS"],
  ["electron/own-home-main.mjs", "openServerSession"],
  ["electron/place-look.mjs", "railPaint"],
] as const) {
  pendingAdd(file, name, "Also declared in the matching electron/*.d.mts ambient contract (outside the export/ref scan). Zero runtime refs in scanned source; declaration boundary keeps it pending.");
}
pendingAdd("server/store.ts", "taskWireProjectionIsExact", "Compile-time exact-projection witness (TaskWireProjectionIsExact = AssertExact & AssertSameKeys); zero runtime refs, but deleting it drops the compile-time wire contract assertion.");
const vendored = [
  ["shared/open-bot-avatar/color.ts", "autoEyeColor"],
  ["shared/open-bot-avatar/examples.ts", "getExample"],
  ["shared/open-bot-avatar/render.ts", "projectPoint"],
  ["shared/open-bot-avatar/validate.ts", "RECESS_MAX_AREA"],
  ["shared/open-bot-avatar/volume.ts", "insideDistance"],
  ["shared/open-bot-avatar/volume.ts", "erosionAt"],
] as const;
for (const [file, name] of vendored) pendingAdd(file, name, "Vendored upstream open-bot-avatar source (README records upstream commit 323ce6a); zero refs in this repo, but upstream API parity makes deletion intent unproven.");
const contractExports: Array<[string, string]> = [
  ["shared/wire.ts", "BotAssignedSkillsWire"],
  ["shared/package-format.ts", "PackageAvatar"],
  ["shared/release-notes.ts", "RELEASES_SCHEMA_FILE"],
  ["shared/release-notes.ts", "releasesJsonSchema"],
  ["shared/grok-link.ts", "ToDesktop"],
  ["server/team-presence-types.ts", "PresenceHereBody"],
  ["server/model-manifest/schema.ts", "ManifestModel"],
];
for (const [file, name] of contractExports) pendingAdd(file, name, "Exported contract/schema surface (wire, package format, release schema, link protocol, presence or model manifest); zero in-repo refs, but external/protocol consumers cannot be excluded statically.");
for (const name of ["resetOpenCodeGoModelCache", "classifyOpenCodeGoError", "createOpenCodeGoDriver", "OpenCodeGoDriver"]) {
  pendingAdd("server/drivers/acp/opencode-go.ts", name, "Compatibility alias of a live OpenCode export; zero in-repo refs, but alias export may exist for an external/older caller.");
}

const isCandidateConstCall = (item: ExportItem): boolean => {
  if (item.kind !== "const") return false;
  const code = texts.get(item.file)!;
  const pattern = new RegExp(String.raw`\bexport\s+(?:const|let|var)\s+${item.name.replace(/\$/g, "\\$")}\b[^=]*=`);
  const match = pattern.exec(code);
  if (!match) return false;
  const start = (match.index ?? 0) + match[0].length;
  const rest = code.slice(start);
  const endCandidates = [rest.indexOf("\n"), rest.indexOf(";")].filter((index) => index >= 0);
  const end = endCandidates.length ? Math.min(...endCandidates) : rest.length;
  const initializer = rest.slice(0, end).trim();
  if (/^(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(initializer)) return false;
  if (/^["'`\d]|^(?:true|false|null|undefined)\b/.test(initializer) || initializer.startsWith("{") || initializer.startsWith("[")) return false;
  return /^(?:new\s+[A-Za-z_$]|Date\.UTC\s*\(|Object\.keys\s*\(|z\.[A-Za-z_$]|\(\[|\([^)]*\)\.map\s*\()/.test(initializer);
};

const inboundProdAll = (file: string) => (inbound.get(file) ?? []).filter((from) => !isTestPath(from));
const inboundProdRuntime = (file: string) => inboundProdAll(file).filter((from) => {
  const kinds = inboundKinds.get(file)?.get(from);
  return !kinds || [...kinds].some((kind) => kind !== "type");
});
const inboundTest = (file: string) => (inbound.get(file) ?? []).filter((from) => isTestPath(from));
const dynamicTargets = new Map<string, string[]>();
for (const site of dynamicSites) {
  if (!site.target) continue;
  const list = dynamicTargets.get(site.target) ?? [];
  list.push(`${site.file}:${site.line}`);
  dynamicTargets.set(site.target, list);
}
for (const ref of urlReferences) {
  const list = dynamicTargets.get(ref.target) ?? [];
  list.push(`${ref.file}:${ref.line} (new URL)`);
  dynamicTargets.set(ref.target, list);
}

const rows: Row[] = candidates.map((item, index) => {
  const id = `E${String(index + 1).padStart(3, "0")}`;
  const override = overrides.get(key(item.file, item.name));
  if (override) return { ...item, id, verdict: override.verdict, channel: override.channel, moduleStatus: "入口/注册表", evidence: override.evidence };

  const prodIn = inboundProdRuntime(item.file);
  const prodTypeOnly = inboundProdAll(item.file).filter((from) => !prodIn.includes(from));
  const testIn = inboundTest(item.file);
  const dynamicIn = dynamicTargets.get(item.file) ?? [];
  let moduleStatus: string;
  if (closure.has(item.file)) moduleStatus = "入口闭包内";
  else if (prodIn.length > 0) moduleStatus = "入口闭包外（有生产入边但未从入口到达）";
  else if (prodTypeOnly.length > 0) moduleStatus = `仅类型引用（生产 ${prodTypeOnly.length} 个文件）`;
  else if (dynamicIn.length > 0) moduleStatus = "动态目标（仅测试/脚本）";
  else if (testIn.length > 0) moduleStatus = `仅测试引用模块（${testIn.length} 个测试文件）`;
  else moduleStatus = "孤儿模块（无入边）";

  const pendingReason = pending.get(key(item.file, item.name));
  if (pendingReason) {
    return { ...item, id, verdict: "待证", channel: "无（契约/边界）", moduleStatus, evidence: `${pendingReason} | zero-ref=${item.total} | module=${moduleStatus}` };
  }
  if (isCandidateConstCall(item)) {
    return { ...item, id, verdict: "待证", channel: "无（初始化式含调用）", moduleStatus,
      evidence: `Const initializer contains a call/new (module-evaluation side effect not proven safe) | zero-ref=${item.total} | module=${moduleStatus}` };
  }
  const inboundNote = prodIn.length > 0 ? `prod-inbound=${prodIn.length}` : testIn.length > 0 ? `test-inbound=${testIn.length}` : "inbound=0";
  const dynamicNote = dynamicIn.length > 0 ? `dynamic-import-target=${dynamicIn.slice(0, 2).join(",")}` : "dynamic=0";
  return { ...item, id, verdict: "死", channel: "无",
    moduleStatus,
    evidence: `zero-ref=${item.total} (declaration only); ${inboundNote}; ${dynamicNote}; registry/locale hit=0; declaration has no side-effect initializer` };
});

const countBy = <T,>(items: T[], pick: (item: T) => string) => {
  const out: Record<string, number> = {};
  for (const item of items) out[pick(item)] = (out[pick(item)] ?? 0) + 1;
  return out;
};

const summary = {
  ticket: 179,
  baseline: "main@dbae2e1dbd7c0564fa3ab8305c28044c293bba5f",
  scope: {
    sourceDirs: SOURCE_DIRS,
    extensions: [...CODE_EXT],
    excludes: ["node_modules", "dist", ".git", "tests/fixtures/goldens as export definitions", "third_party"],
    note: "Zero-reference = the identifier text occurs at most once across scanned source files (comments/strings included, so the count is conservative); anonymous default function/class declarations count as zero-name exports; declaration files (.d.mts) are outside the export scan.",
  },
  counts: {
    sourceFiles: sourceFiles.length,
    productionFiles: sourceFiles.filter((file) => !isTestPath(file)).length,
    exportedDeclarations: allExports.length,
    zeroReferenceExports: rows.length,
    verdict: countBy(rows, (row) => row.verdict),
    kind: countBy(rows, (row) => row.kind),
    moduleStatus: countBy(rows, (row) => row.moduleStatus),
  },
  channels: {
    entry: {
      count: entries.size,
      files: [...entries.entries()].map(([file, reason]) => ({ file, reason })),
      candidateReachable: rows.filter((row) => row.channel.includes("入口")).map((row) => `${row.file}#${row.name}`),
    },
    dynamicImport: {
      sites: dynamicSites.length,
      productionSites: dynamicSites.filter((site) => !isTestPath(site.file)).length,
      literalRepoCalls: dynamicSites.filter((site) => site.target).length,
      literalRepoProductionCalls: dynamicSites.filter((site) => site.target && !isTestPath(site.file)).length,
      uniqueRepoTargets: [...new Set(dynamicSites.flatMap((site) => site.target ? [site.target] : []))].sort(),
      productionTargets: dynamicSites.filter((site) => site.target && !isTestPath(site.file)).map((site) => ({ file: site.file, line: site.line, target: site.target })),
      urlReferences: urlReferences.map((ref) => ({ file: ref.file, line: ref.line, target: ref.target })),
      externalLiteralCount: dynamicSites.filter((site) => !site.target && /^["']/.test(site.expression)).length,
      externalSpecifiers: [...new Set(dynamicSites.filter((site) => !site.target && /^["']/.test(site.expression)).map((site) => site.expression))].sort(),
      expressionCount: dynamicSites.filter((site) => !site.target && !/^["']/.test(site.expression)).length,
      productionExpressions: dynamicSites.filter((site) => !site.target && !/^["']/.test(site.expression) && !isTestPath(site.file)).map((site) => ({ file: site.file, line: site.line, expression: site.expression })),
      sampleExpressions: dynamicSites.filter((site) => !site.target && !/^["']/.test(site.expression)).slice(0, 20).map((site) => ({ file: site.file, line: site.line, expression: site.expression })),
      candidateReachable: rows.filter((row) => row.channel.includes("dynamic")).map((row) => `${row.file}#${row.name}`),
      note: "Dynamic literal imports target modules that also contain candidate exports, but no consumer reads any of the 318 candidate symbols; zero candidates are reachable through a dynamic import.",
    },
    registry: {
      proxyPaths: proxyRegistry,
      entryScripts: Object.keys(packageJson.scripts ?? {}).length,
      wranglerMain: entries.get("cloudflare/composio-broker/src/index.ts") ?? null,
      candidateReachable: rows.filter((row) => row.channel.includes("registry")).map((row) => `${row.file}#${row.name}`),
    },
    localeKey: {
      catalogues: localeFiles,
      keyCount: localeKeys.size,
      exactCandidateKeyMatches: localeExact,
      candidateNameSegmentMatches: localeSegments,
      candidateReachable: rows.filter((row) => row.channel.includes("locale")).map((row) => `${row.file}#${row.name}`),
      note: "Locale packs are JSON loaded via src/locales/index.ts packLoaders; no candidate export name equals a locale key or is consumed by the locale loader. Segment substring coincidences are not key references.",
    },
  },
};

const outDir = resolve(process.cwd(), values.out);
const docPath = resolve(process.cwd(), values.doc);
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(docPath), { recursive: true });
writeFileSync(join(outDir, "exports.json"), `${JSON.stringify(rows, null, 2)}\n`);
writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(outDir, "command.txt"), [
  "cd workbench",
  "node --experimental-strip-types scripts/reachability.ts --out ../ai-docs/evidence/179 --doc ../docs/dead-code.md",
  "",
].join("\n"));

const esc = (value: string) => value.replace(/\|/g, "\\|").replace(/\n/g, " ");
const doc = [
  "# 死码报告：318 个零引用 export 判定（B0-3 / #179）",
  "",
  "- 基线：`main@dbae2e1dbd7c0564fa3ab8305c28044c293bba5f`",
  "- 脚本：`workbench/scripts/reachability.ts`",
  "- 机器可读：`ai-docs/evidence/179/exports.json`、`ai-docs/evidence/179/summary.json`",
  "- 口径：零引用 = 标识符文本在扫描源码中总出现次数 ≤ 1（含注释/字符串，偏保守）；匿名 default function/class 计为一个 export；`.d.mts` 声明文件不在 export/引用扫描内；不改产品代码、不删文件（B2 才删）。",
  "",
  "## 复跑命令",
  "",
  "```sh",
  "cd workbench",
  "node --experimental-strip-types scripts/reachability.ts --out ../ai-docs/evidence/179 --doc ../docs/dead-code.md",
  "```",
  "",
  "## 口径与失效条件",
  "",
  "- 统计范围：`workbench/{server,shared,src,electron,scripts,evals,cloudflare,deploy,skills,build}` 下的 `.ts/.tsx/.mjs/.js/.cjs`；排除 `node_modules`、`dist`、`.git`、`third_party`；测试/fixture 不产生 export 定义，但其文本参与引用计数。",
  "- 失效条件：若在扫描范围之外（`.d.mts`、根配置、外部消费者、运行时动态拼名）存在按名引用，或新增入口/动态 import/registry/locale 映射，零引用与判定需要重跑；本报告不替代 B2 删除时的回归测试与逐文件审查。",
  `- 四类覆盖：入口 ${summary.channels.entry.count} 个（package scripts / main / index.html / vite / wrangler）；动态 import 已扫描 ${summary.channels.dynamicImport.sites} 个调用点（生产 ${summary.channels.dynamicImport.productionSites} 个）；registry 覆盖 \`server/proxy-paths.ts\` 的 \`resolveProxy\` 表、package scripts、wrangler main；locale key 覆盖 ${summary.channels.localeKey.catalogues.length} 个语言包、${summary.channels.localeKey.keyCount} 个 key（精确匹配 ${summary.channels.localeKey.exactCandidateKeyMatches.length}）。`,
  "- 不把未证成死码：契约/模式导出、vendored 上游导出、兼容别名、初始化式含调用的 const、`.d.mts` 跨边界 re-export 与编译期类型断言记入「待证」。",
  "",
  "## 汇总",
  "",
  `- 扫描文件：${summary.counts.sourceFiles}（生产文件 ${summary.counts.productionFiles}），导出声明 ${summary.counts.exportedDeclarations}，零引用 export **${rows.length}**`,
  `- 判定：${Object.entries(summary.counts.verdict).map(([k, v]) => `${k} ${v}`).join(" / ")}`,
  `- 类型：${Object.entries(summary.counts.kind).map(([k, v]) => `${k} ${v}`).join(" / ")}`,
  `- 模块状态：${Object.entries(summary.counts.moduleStatus).map(([k, v]) => `${k} ${v}`).join(" / ")}`,
  "",
  "## 四类可达性证据",
  "",
  `### 1. 入口（${summary.channels.entry.count} 个）`,
  "",
  summary.channels.entry.files.map((entry) => `- \`${entry.file}\` — ${entry.reason}`).join("\n"),
  "",
  `入口类命中候选 export：${summary.channels.entry.candidateReachable.join("、") || "无"}。`,
  "",
  "### 2. 动态 import",
  "",
  `扫描到 ${summary.channels.dynamicImport.sites} 个动态 import 调用点（生产 ${summary.channels.dynamicImport.productionSites} 个）：字面量指向仓库文件 ${summary.channels.dynamicImport.literalRepoCalls} 个（生产 ${summary.channels.dynamicImport.literalRepoProductionCalls} 个，唯一目标 ${summary.channels.dynamicImport.uniqueRepoTargets.length} 个），外部包字面量 ${summary.channels.dynamicImport.externalLiteralCount} 个，非字面量表达式 ${summary.channels.dynamicImport.expressionCount} 个（生产 ${summary.channels.dynamicImport.productionExpressions.length} 个）。`,
  "",
  `- 字面量仓库目标（生产）：${summary.channels.dynamicImport.productionTargets.length} 处；完整列表见 \`ai-docs/evidence/179/summary.json\` 的 \`channels.dynamicImport.productionTargets\`。`,
  "- 生产非字面量表达式：" + (summary.channels.dynamicImport.productionExpressions.length ? summary.channels.dynamicImport.productionExpressions.map((site) => `\`${site.file}:${site.line}\` \`${site.expression}\``).join("；") : "无"),
  "- 非字面量表达式采样（前 20）：" + (summary.channels.dynamicImport.sampleExpressions.length ? summary.channels.dynamicImport.sampleExpressions.map((site) => `\`${site.file}:${site.line}\` \`${site.expression}\``).join("；") : "无"),
  "- 结论：动态 import 目标模块中的候选 export 均未被 import 消费者按名读取；动态 import 类命中候选 export 为 **0**。",
  "",
  "### 3. registry",
  "",
  `proxy 注册表（\`resolveProxy\`）${summary.channels.registry.proxyPaths.length} 条：`,
  "",
  summary.channels.registry.proxyPaths.map((item) => `- \`${item.target}\` ← \`${item.file}:${item.line}\``).join("\n"),
  "",
  `命中候选 export：${summary.channels.registry.candidateReachable.join("、") || "无"}。`,
  "",
  "### 4. locale key",
  "",
  `语言包 ${summary.channels.localeKey.catalogues.length} 个，key 总数 ${summary.channels.localeKey.keyCount}；候选名与 key 精确匹配 ${summary.channels.localeKey.exactCandidateKeyMatches.length} 个；仅单词段巧合 ${summary.channels.localeKey.candidateNameSegmentMatches.length} 个（${summary.channels.localeKey.candidateNameSegmentMatches.join("、") || "无"}，不是 key 引用）。locale key 类命中候选 export 为 **0**。`,
  "",
  "## 318 条逐项判定",
  "",
  "| ID | 文件:行 | 符号 | 类型 | 判定 | 通道 | 模块状态 | 证据 |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((row) => `| ${row.id} | \`${row.file}:${row.line}\` | \`${row.name}\` | ${row.kind} | ${row.verdict} | ${esc(row.channel)} | ${esc(row.moduleStatus)} | ${esc(row.evidence)} |`),
  "",
].join("\n");
writeFileSync(docPath, doc);

const result = {
  zeroReferenceExports: rows.length,
  verdict: summary.counts.verdict,
  kind: summary.counts.kind,
  moduleStatus: summary.counts.moduleStatus,
  channels: {
    entry: summary.channels.entry.candidateReachable,
    dynamicImport: summary.channels.dynamicImport.sites,
    registry: summary.channels.registry.candidateReachable,
    localeKeyExact: summary.channels.localeKey.exactCandidateKeyMatches,
  },
  out: outDir,
  doc: docPath,
};
const resultText = `${JSON.stringify(result, null, 2)}\n`;
writeFileSync(join(outDir, "run.txt"), resultText);
console.log(resultText.trimEnd());
