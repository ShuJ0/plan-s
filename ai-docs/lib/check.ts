import type { Check, CheckResult, Finding } from "./types.ts";
import { walk as walkFiles } from "./fsutil.ts";

export function result(check: Pick<Check, "id" | "title">, findings: Finding[], scanned: number, baseline: number | null, notes: string[] = []): CheckResult {
  const current = findings.length;
  const ok = baseline === null ? current === 0 : current <= baseline;
  return { id: check.id, title: check.title, ok, current, baseline, findings, scanned, notes };
}

export function finding(file: string, line: number, rule: string, message: string): Finding {
  return { file, line, rule, message };
}

/** Translate a gitignore-ish glob to a RegExp. "**" spans folders, "*" does not. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  return new RegExp("^" + out + "$");
}

/** Walk the non-glob prefix of a glob, then filter by the whole pattern. */
export function expandGlob(root: string, pattern: string): string[] {
  const segments = pattern.split("/");
  const firstGlob = segments.findIndex((segment) => segment.includes("*") || segment.includes("?"));
  const dir = firstGlob === -1 ? pattern : segments.slice(0, firstGlob).join("/");
  const re = globToRegExp(pattern);
  return walkFiles(root, dir || ".", (rel) => re.test(rel));
}

export function matchesAny(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

/** Remove fenced code blocks so links and commands inside examples are not checked. */
export function stripFences(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; kept.push(""); continue; }
    kept.push(fenced ? "" : line);
  }
  return kept.join("\n");
}

export function fences(text: string): Array<{ lang: string; body: string; line: number }> {
  const out: Array<{ lang: string; body: string; line: number }> = [];
  const lines = text.split("\n");
  let open = -1;
  let lang = "";
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s*(```|~~~)(\w*)/.exec(lines[i]);
    if (!match) continue;
    if (open === -1) { open = i; lang = match[2]; } else { out.push({ lang, body: lines.slice(open + 1, i).join("\n"), line: open + 1 }); open = -1; }
  }
  return out;
}
