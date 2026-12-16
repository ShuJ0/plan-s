// Count core owned source LOC/files under workbench/{server,src} using spec §7.1 methodology.
// Usage: node loc-ledger.mjs <repo-or-extracted-workbench-root>
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
const root = process.argv[2];
if (!root) throw new Error("usage: node loc-ledger.mjs <root containing workbench/server and workbench/src>");
const exts = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const exclDirs = new Set(["tests", "testing", "locales", "locale", "generated", "third_party", "node_modules", "dist"]);
let files = 0, loc = 0;
const byArea = { server: { files: 0, loc: 0 }, src: { files: 0, loc: 0 } };
for (const area of ["server", "src"]) {
  const base = join(root, "workbench", area);
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name); const st = statSync(full);
      if (st.isDirectory()) { if (!exclDirs.has(name)) walk(full); continue; }
      if (/\.(test|spec|node-test)\./.test(name) || name.endsWith(".d.ts")) continue;
      const ext = name.slice(name.lastIndexOf("."));
      if (!exts.has(ext)) continue;
      const rel = relative(join(root, "workbench"), full).split(sep);
      if (rel.some((seg) => exclDirs.has(seg))) continue;
      files += 1; byArea[area].files += 1;
      const lines = readFileSync(full).toString("utf8").split("\n").length - 1;
      loc += lines; byArea[area].loc += lines;
    }
  };
  walk(base);
}
console.log(JSON.stringify({ methodology: "workbench/server + workbench/src; .ts/.tsx/.js/.jsx/.mjs/.cjs; exclude tests/testing/.test.*/.spec.*/.node-test.*/.d.ts/locales/locale/generated/third_party/node_modules/dist; wc -l newline count", files, loc, byArea }, null, 2));
