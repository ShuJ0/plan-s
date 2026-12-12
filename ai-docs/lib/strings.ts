/**
 * String literal scanner. Returns the value and line of every quoted literal,
 * skipping comments so a URL in a comment is not mistaken for a class string.
 */

export interface StringToken {
  line: number;
  value: string;
}

export function scanStrings(source: string): StringToken[] {
  const out: StringToken[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    if (ch === "\n") { line++; i++; continue; }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) { if (source[i] === "\n") line++; i++; }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      const startLine = line;
      let value = "";
      i++;
      while (i < n) {
        const current = source[i];
        if (current === "\\") { value += source[i + 1] ?? ""; i += 2; continue; }
        if (current === "\n") { line++; value += "\\n"; i++; continue; }
        if (current === quote) { i++; break; }
        value += current;
        i++;
      }
      out.push({ line: startLine, value });
      continue;
    }
    i++;
  }
  return out;
}
