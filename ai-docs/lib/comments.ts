/**
 * Comment scanner for TS/TSX/MJS.
 *
 * Skips string and template literal bodies so URLs and fixtures such as
 * "https://x" never register as comments. Nested template expressions are
 * treated as string text; that can hide a comment inside ${...} but never
 * invents one, which is the direction the check needs.
 */

export interface CommentToken {
  line: number;
  kind: "line" | "block" | "jsdoc";
  text: string;
}

const STRING_START = new Set(["'", '"', "`"]);

export function scanComments(source: string): CommentToken[] {
  const comments: CommentToken[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "\n") { line++; i++; continue; }

    if (STRING_START.has(ch)) {
      const quote = ch;
      i++;
      while (i < n) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === "\n") line++;
        if (source[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      const startLine = line;
      let text = "";
      i += 2;
      while (i < n && source[i] !== "\n") { text += source[i]; i++; }
      comments.push({ line: startLine, kind: "line", text });
      continue;
    }

    if (ch === "/" && next === "*") {
      const startLine = line;
      const jsdoc = source[i + 2] === "*";
      let text = "";
      i += 2;
      if (jsdoc) i += 1;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") { line++; text += "\n"; } else { text += source[i]; }
        i++;
      }
      i += 2;
      comments.push({ line: startLine, kind: jsdoc ? "jsdoc" : "block", text });
      continue;
    }

    i++;
  }
  return comments;
}

/** Split a comment body into trimmed non-empty lines with their 1-based offset. */
export function commentLines(comment: CommentToken): Array<{ line: number; text: string }> {
  return comment.text.split("\n").map((text, index) => ({ line: comment.line + index, text: text.trim() })).filter((entry) => entry.text !== "");
}
