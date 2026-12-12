#!/usr/bin/env node
/**
 * Records the evidence run as an asciinema v2 cast plus a plain transcript.
 * The cast is a real recording of the commands below: replay with
 * `asciinema play ai-docs/evidence/session.cast`.
 */
import { execSync } from "node:child_process";
import { repoRoot } from "../lib/root.ts";
import fs from "node:fs";
import path from "node:path";

const root = repoRoot();
const COMMANDS = [
  "node --experimental-strip-types ai-docs/cli.ts check",
  "node --experimental-strip-types ai-docs/cli.ts probe",
  "node --experimental-strip-types ai-docs/cli.ts inventory",
  "node --experimental-strip-types --test ai-docs/tests/*.test.ts",
];

const events: Array<[number, string, string]> = [];
const transcript: string[] = [];
const start = performance.now();
const emit = (text: string) => {
  const at = Math.round((performance.now() - start) * 100) / 100;
  events.push([at, "o", text.replace(/\n/g, "\r\n")]);
  transcript.push(text);
};

emit("$ cd " + root + "\n");
for (const command of COMMANDS) {
  emit("$ " + command + "\n");
  try {
    const output = execSync(command, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
    emit(output);
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    emit((failure.stdout ?? "") + (failure.stderr ?? ""));
  }
  emit("\n");
}
emit("$ echo done; # " + new Date().toISOString() + "\n");

const header = {
  version: 2,
  width: 132,
  height: 40,
  timestamp: Math.floor(Date.now() / 1000),
  title: "plan-s ai-docs evidence run",
  env: { SHELL: "/bin/zsh", TERM: "xterm-256color" },
};
const cast = [JSON.stringify(header), ...events.map((event) => JSON.stringify(event))].join("\n") + "\n";
fs.mkdirSync(path.join(root, "ai-docs/evidence"), { recursive: true });
fs.writeFileSync(path.join(root, "ai-docs/evidence/session.cast"), cast);
fs.writeFileSync(path.join(root, "ai-docs/evidence/transcript.txt"), transcript.join(""));
console.log("cast:", path.join(root, "ai-docs/evidence/session.cast"), "events:", events.length);