#!/usr/bin/env -S node --experimental-strip-types
// Render the real TurnPresence in happy-dom at the fake-clock points #194 asserts and save the DOM readings.
//
//   node --experimental-strip-types scripts/verify-flow-194-dom.ts --out ../ai-docs/evidence/194/dom.json
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import react from "@vitejs/plugin-react";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "vite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { out: { type: "string" } } });
const out = resolve(values.out ?? join(ROOT, ".omb-scratch", "flow-194-dom.json"));

const window = new Window({ url: "http://127.0.0.1/" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "KeyboardEvent", "SVGElement", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? window : (window as unknown as Record<string, unknown>)[key], configurable: true, writable: true });
}
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vite = await createServer({
  root: ROOT, configFile: false, logLevel: "silent", appType: "custom",
  plugins: [react()], resolve: { alias: { "@": join(ROOT, "src") } }, server: { middlewareMode: true },
});
const { TurnPresence } = await vite.ssrLoadModule("/src/components/TurnPresence.tsx") as { TurnPresence: (props: Record<string, unknown>) => unknown };
const { noteTurnEvent, resetTurnLive } = await vite.ssrLoadModule("/src/state/turn-status.ts") as {
  noteTurnEvent: (event: Record<string, unknown>) => void; resetTurnLive: () => void;
};
await vite.ssrLoadModule("/src/testing/all-locales.ts");
const { setLocale } = await vite.ssrLoadModule("/src/lib/i18n.ts") as { setLocale: (locale: string) => void };

const realNow = Date.now;
const at = (now: number) => { Date.now = () => now; };
const T = Date.UTC(2026, 11, 15, 0, 0, 0);

async function renderAt(now: number, props: Record<string, unknown>) {
  at(T);
  resetTurnLive();
  noteTurnEvent({ eventId: "e0", provider: "claudeAgent", threadId: "thread-1", createdAt: new Date(T).toISOString(), turnId: "turn-1", type: "turn.started" });
  at(now);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(TurnPresence as never, { avatar: null, visible: true, since: T, threadId: "thread-1", seed: "s", ...props } as never)); });
  const text = host.querySelector("[data-turn-status]")?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  const actions = [...host.querySelectorAll("[data-turn-silence-actions] button")].map((button) => button.textContent);
  const silent = host.querySelector("[data-turn-silent]")?.textContent ?? null;
  const hover = host.querySelector("[data-turn-now]")?.getAttribute("title") ?? null;
  const html = host.innerHTML;
  await act(async () => { root.unmount(); });
  host.remove();
  return { text, actions, silent, hover, html };
}

try {
  setLocale("en");
  const fiveNoStep = await renderAt(T + 5_000, {});
  const fiveStep = await renderAt(T + 5_000, { phrases: ["Running scrape.py"], phase: "step:command:scrape.py", hover: "python3 scrape.py --pages 40" });
  const at89 = await renderAt(T + 89_999, { phrases: ["Running scrape.py"], phase: "step:command:scrape.py" });
  const at90 = await renderAt(T + 90_000, { phrases: ["Running scrape.py"], phase: "step:command:scrape.py" });
  setLocale("zh");
  const fiveNoStepZh = await renderAt(T + 5_000, {});
  const at90zh = await renderAt(T + 90_000, { phrases: ["正在运行 scrape.py"], phase: "step:command:scrape.py" });
  const readings = {
    clock: "fake wall clock, started at T",
    "5s_no_step": { text: fiveNoStep.text, actions: fiveNoStep.actions },
    "5s_no_step_zh": { text: fiveNoStepZh.text, actions: fiveNoStepZh.actions },
    "5s_with_step": { text: fiveStep.text, hover: fiveStep.hover },
    "89s": { text: at89.text, actions: at89.actions, silent: at89.silent },
    "90s_en": { text: at90.text, actions: at90.actions, silent: at90.silent },
    "90s_zh": { text: at90zh.text, actions: at90zh.actions, silent: at90zh.silent },
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(readings, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(readings, null, 2)}\n`);
} finally {
  Date.now = realNow;
  await vite.close();
  await window.happyDOM.close();
}
