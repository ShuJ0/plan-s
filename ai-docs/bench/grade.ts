#!/usr/bin/env node
/** Scores the three arms against the planted defect list. */
import fs from "node:fs";
import path from "node:path";
import { estimateTokens } from "../lib/tokens.ts";

interface Truth { id: number; file: string; line: number; rule: string; hint: string }
interface Report { file: string; line: number; issue?: string; rule?: string }

const root = process.cwd();
const truth = JSON.parse(fs.readFileSync(path.join(root, "ai-docs/bench/ground-truth.json"), "utf8")) as Truth[];
const ARMS: Array<[string, string, string]> = [["prose", "prose only", "prose"], ["code", "checker output", "code"], ["both", "prose + checker", "both"]];

function parseAnswer(file: string): Report[] {
  if (!fs.existsSync(file)) return [];
  let text = fs.readFileSync(file, "utf8").trim();
  const fenced = /```(?:json)?\n([\s\S]*?)```/.exec(text);
  if (fenced) text = fenced[1].trim();
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    const array = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1);
    try { return JSON.parse(array) as Report[]; } catch { return []; }
  }
}

const norm = (value: string) => value.replace(/^\.\//, "").replace(/\\/g, "/");

function score(reports: Report[]) {
  const used = new Set<number>();
  let matched = 0;
  for (const item of truth) {
    const index = reports.findIndex((report, position) => !used.has(position) && norm(String(report.file ?? "")) === norm(item.file) && Math.abs(Number(report.line ?? -99) - item.line) <= 1);
    if (index >= 0) { used.add(index); matched++; }
  }
  const files = new Set(truth.map((item) => norm(item.file)));
  const filesHit = new Set(truth.filter((item) => reports.some((report) => norm(String(report.file ?? "")) === norm(item.file))).map((item) => norm(item.file)));
  return {
    recall: matched / truth.length,
    fileRecall: filesHit.size / files.size,
    falsePositives: reports.length - used.size,
    reported: reports.length,
  };
}

const rows = ARMS.map(([arm, label, promptName]) => {
  const promptFile = path.join(root, "ai-docs/bench/prompts", promptName + ".txt");
  const answerFile = path.join(root, "ai-docs/bench/answers", arm + ".json");
  const prompt = fs.existsSync(promptFile) ? fs.readFileSync(promptFile, "utf8") : "";
  const reports = parseAnswer(answerFile);
  const started = fs.existsSync(promptFile) ? fs.statSync(promptFile).mtimeMs : 0;
  const ended = fs.existsSync(answerFile) ? fs.statSync(answerFile).mtimeMs : started;
  return {
    arm: label,
    ...score(reports),
    tokens: estimateTokens(prompt),
    seconds: Math.max(0, Math.round((ended - started) / 100) / 10),
    sample: reports.slice(0, 2),
  };
});

fs.mkdirSync(path.join(root, "ai-docs/evidence"), { recursive: true });
fs.writeFileSync(path.join(root, "ai-docs/evidence/ab.json"), JSON.stringify(rows, null, 2) + "\n");
console.table(rows.map((row) => ({ arm: row.arm, recall: row.recall, files: row.fileRecall, fp: row.falsePositives, tokens: row.tokens, seconds: row.seconds })));