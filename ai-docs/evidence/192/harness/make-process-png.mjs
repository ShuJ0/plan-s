import { chromium } from "/Users/shu/.workbench/workspaces/74543e6c-16b8-47a5-817a-44c5df31c538/.verify/node_modules/playwright-core/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const exe = process.env.HOME + "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const base = process.argv[2];
for (const run of ["run-1","run-2","run-3"]) {
  const raw = readFileSync(`${base}/runs/${run}/process-tree.txt`, "utf8");
  let text = raw;
  if (raw.includes("== workbench tree")) {
    text = raw.slice(raw.indexOf("== vm-date")).split("== bots.json")[0].replace("== processes (pid ppid pgid command)", "");
  } else {
    text = raw.split("== bots.json")[0];
  }
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0d1117;color:#e6edf3;font:13px/1.5 ui-monospace,Menlo,monospace"><div style="padding:28px 34px"><div style="font:600 20px system-ui;margin-bottom:6px">#192 ${run} — Workbench process tree (macOS botmac VM)</div><div style="color:#8b949e;margin-bottom:18px">captured from actual ps output; root is the packaged app on ~/Desktop/Workbench.app</div><pre style="white-space:pre-wrap;word-break:break-word;margin:0">${text.replace(/[&<>]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]))}</pre></div></body>`;
  writeFileSync(`${base}/runs/${run}/process-tree.html`, html);
  const b = await chromium.launch({ executablePath: exe });
  const p = await b.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
  await p.setContent(html, { waitUntil: "load" });
  await p.screenshot({ path: `${base}/runs/${run}/process-tree.png`, fullPage: true });
  await b.close();
  console.log("wrote", `${base}/runs/${run}/process-tree.png`);
}
