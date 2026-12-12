import fs from "node:fs";
import path from "node:path";
import { result } from "../lib/check.ts";
import type { Check, Finding } from "../lib/types.ts";

interface Parsed {
  file: string;
  name: string | null;
  description: string | null;
  body: string;
  frontmatterOk: boolean;
}

function parse(file: string, text: string): Parsed {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return { file, name: null, description: null, body: text, frontmatterOk: false };
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (close === -1) return { file, name: null, description: null, body: text, frontmatterOk: false };
  const front = lines.slice(1, close).join("\n");
  const read = (key: string) => {
    const match = new RegExp("^" + key + ":\\s*(.+)$", "m").exec(front);
    if (!match) return null;
    return match[1].trim().replace(/^["']|["']$/g, "").replace(/^>\s*/, "");
  };
  return { file, name: read("name"), description: read("description"), body: lines.slice(close + 1).join("\n"), frontmatterOk: true };
}

export const skillsCheck: Check = {
  id: "skill-contract",
  title: "SKILL.md frontmatter and body contract",
  directives: ["SKILL-01", "SKILL-02", "SKILL-03"],
  run(ctx) {
    const findings: Finding[] = [];
    const roots = ["workbench/skills", "workbench/.claude/skills"];
    let scanned = 0;
    for (const root of roots) {
      const dir = path.join(ctx.root, root);
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const file = `${root}/${entry.name}/SKILL.md`;
        let text = "";
        try { text = fs.readFileSync(path.join(ctx.root, file), "utf8"); } catch {
          findings.push({ file: `${root}/${entry.name}`, line: 1, rule: "skill/missing", message: "Skill folder without SKILL.md" });
          continue;
        }
        scanned++;
        const parsed = parse(file, text);
        if (!parsed.frontmatterOk) { findings.push({ file, line: 1, rule: "skill/frontmatter", message: "SKILL.md must start with a --- YAML block" }); continue; }
        const nameLine = text.split("\n").findIndex((line) => line.startsWith("name:")) + 1;
        if (parsed.name !== entry.name) findings.push({ file, line: Math.max(1, nameLine), rule: "skill/name-dir", message: `name "${parsed.name}" must equal the folder "${entry.name}"` });
        if (parsed.name !== null && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(parsed.name)) findings.push({ file, line: 1, rule: "skill/name-kebab", message: "name must be kebab-case" });
        const description = parsed.description ?? "";
        if (description.length < 40) findings.push({ file, line: 1, rule: "skill/description", message: "description is too short to route on" });
        if (description.length > 600) findings.push({ file, line: 1, rule: "skill/description", message: "description is longer than 600 characters" });
        const descriptionLine = text.split("\n").findIndex((line) => line.startsWith("description:")) + 1;
        if (!description.endsWith(".")) findings.push({ file, line: Math.max(1, descriptionLine), rule: "skill/description", message: "description must end with a period" });
        if (!/^# /m.test(parsed.body)) findings.push({ file, line: 1, rule: "skill/title", message: "Body needs an H1 title" });
        const fences = (parsed.body.match(/^\s*```/gm) ?? []).length;
        if (fences % 2 !== 0) findings.push({ file, line: 1, rule: "skill/fences", message: "Unclosed code fence" });
      }
    }
    return result(this, findings, scanned, null, [`${scanned} skills`]);
  },
};