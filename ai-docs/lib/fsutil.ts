import fs from "node:fs";
import path from "node:path";

export const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "dist-native", "dist-server", "dist-electron",
  "release", "third_party", ".npm-cache", ".worktrees", ".tmpexp", ".archify",
  ".omb-scratch", "coverage", "build-cert",
]);

export function walk(root: string, start = ".", filter: (rel: string) => boolean = () => true): string[] {
  const out: string[] = [];
  const base = path.resolve(root, start);
  const visit = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        visit(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const rel = path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/");
        if (filter(rel)) out.push(rel);
      }
    }
  };
  visit(base);
  return out.sort();
}

export function read(root: string, rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

export function exists(root: string, rel: string): boolean {
  return fs.existsSync(path.join(root, rel));
}

export function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length;
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}
