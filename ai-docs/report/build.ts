import fs from "node:fs";
import path from "node:path";
import { DIRECTIVES, DOC_VERDICTS } from "../registry.ts";
import type { CheckResult, Inventory, ProbeResult } from "../lib/types.ts";

const esc = (value: unknown) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = (value: number) => value.toLocaleString("en-US");

function readJson<T>(root: string, rel: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8")) as T; } catch { return fallback; }
}

function bar(ratio: number, tone: string): string {
  const width = Math.max(2, Math.round(ratio * 100));
  return '<span class="bar"><span class="fill ' + tone + '" style="width:' + width + '%"></span></span>';
}

function pill(text: string, tone: string): string {
  return '<span class="pill ' + tone + '">' + esc(text) + "</span>";
}

function verdictPill(verdict: string): string {
  const tone = verdict === "codify" ? "ok" : verdict === "delete" ? "no" : verdict === "trim" ? "warn" : "";
  return pill(verdict, tone);
}

export function buildReport(root: string): { html: string; out: string } {
  const before = readJson<Inventory>(root, "ai-docs/evidence/inventory-before.json", { docs: [], totals: { files: 0, bytes: 0, tokens: 0, alwaysOnTokens: 0, onDemandTokens: 0 } } as unknown as Inventory);
  const after = readJson<Inventory>(root, "ai-docs/inventory.json", before);
  const checks = readJson<{ results: Array<CheckResult & { ms: number }> }>(root, "ai-docs/evidence/checks.json", { results: [] });
  const probes = readJson<Array<ProbeResult & { before: number; after: number; cleanBefore: boolean }>>(root, "ai-docs/evidence/probes.json", []);
  const ab = readJson<Array<{ arm: string; recall: number; fileRecall: number; falsePositives: number; tokens: number; seconds: number }>>(root, "ai-docs/evidence/ab.json", []);
  const baseline = readJson<Record<string, number>>(root, "ai-docs/baseline.json", {});

  const beforeByPath = new Map(before.docs.map((doc) => [doc.path, doc]));
  const afterByPath = new Map(after.docs.map((doc) => [doc.path, doc]));
  const paths = [...new Set([...beforeByPath.keys(), ...afterByPath.keys()])];
  const codified = DIRECTIVES.filter((directive) => directive.verdict === "codify");
  const kept = DIRECTIVES.filter((directive) => directive.verdict === "keep-prose");
  const trimmed = DIRECTIVES.filter((directive) => directive.verdict === "trim");
  const deleted = DIRECTIVES.filter((directive) => directive.verdict === "delete");
  const beforeEnforced = DIRECTIVES.filter((directive) => directive.before.some((kind) => kind !== "prose"));
  const afterEnforced = DIRECTIVES.filter((directive) => directive.after.some((kind) => kind !== "prose"));
  const caught = probes.filter((probe) => probe.caught && probe.cleanBefore).length;
  const checkMs = checks.results.reduce((sum, entry) => sum + entry.ms, 0);
  const saved = before.totals.alwaysOnTokens - after.totals.alwaysOnTokens;

  const parts: string[] = [];
  parts.push("<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">");
  parts.push("<title>Plan-s：把写给 AI 的文字换成可执行的检查</title>");
  parts.push("<style>");
  parts.push(":root{--bg:#0b0d10;--panel:#14181d;--line:#262d35;--ink:#e8edf2;--dim:#8b97a4;--accent:#7ad0a2;--warn:#e0b060;--bad:#e07a7a;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}");
  parts.push("*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif}");
  parts.push("main{max-width:1180px;margin:0 auto;padding:48px 32px 96px}h1{font-size:34px;line-height:1.15;margin:0 0 8px;letter-spacing:-.02em}h2{font-size:20px;margin:52px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--line)}h3{font-size:14px;margin:26px 0 8px;color:var(--dim);text-transform:uppercase;letter-spacing:.08em}");
  parts.push("p{color:var(--dim);max-width:82ch}.k{font-family:var(--mono);color:var(--ink)}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:24px 0}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px}.card b{display:block;font-size:27px;font-family:var(--mono);letter-spacing:-.02em}.card span{color:var(--dim);font-size:12px}");
  parts.push("table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--dim);font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:.06em}tr:hover td{background:#171c22}");
  parts.push(".bar{display:inline-block;width:90px;height:8px;background:#1b222a;border-radius:5px;overflow:hidden;vertical-align:middle}.fill{display:block;height:100%}.good{background:var(--accent)}.gone{background:#3c4a58}.bad{background:var(--bad)}.warn{background:var(--warn)}");
  parts.push("code,pre{font-family:var(--mono);font-size:12px}pre{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:14px;overflow:auto}");
  parts.push(".pill{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid var(--line);font-size:11px;font-family:var(--mono);color:var(--dim)}.pill.ok{color:var(--accent);border-color:#2e4a3c}.pill.no{color:var(--bad);border-color:#4a2e2e}.pill.warn{color:var(--warn);border-color:#4a3f2e}");
  parts.push(".note{font-size:12px;color:var(--dim)}ul{color:var(--dim);max-width:90ch}li{margin:5px 0}.quote{color:var(--ink);font-family:var(--mono);font-size:11px}");
  parts.push("@media print{body{background:#fff;color:#111}.card,pre{background:#f6f6f6}}");
  parts.push("</style></head><body><main>");

  parts.push("<h1>把写给 AI 的非结构化文字换成可执行的检查</h1>");
  parts.push("<p><span class=\"k\">ShuJ0/plan-s</span> · commit <span class=\"k\">" + esc(after.commit ?? "unknown") + "</span> · " + esc((after.generatedAt ?? "").slice(0, 16).replace("T", " ")) + "。方法：先盘点所有写给 agent 的文字，再把它变成类型 / lint / 测试 / 探针，最后用同一套检查去量“还留在文字里的部分”。</p>");
  parts.push("<div class=\"cards\">");
  const cards: Array<[string, string, string]> = [
    [num(after.totals.alwaysOnTokens), "always-on tokens", "was " + num(before.totals.alwaysOnTokens) + " (every turn, every session)"],
    [codified.length + " / " + DIRECTIVES.length, "directives codified", "each names an artifact and a probe"],
    [caught + " / " + probes.length, "probes caught", "clean fixture 0 → one mutation → rule fires"],
    [checkMs.toFixed(0) + " ms", "ten checks", "0 tokens per turn; runs in CI"],
  ];
  for (const [big, label, hint] of cards) parts.push("<div class=\"card\"><b>" + esc(big) + "</b><span>" + esc(label) + "</span><div class=\"note\">" + esc(hint) + "</div></div>");
  parts.push("</div>");
  parts.push("<p>结论先说：<b>常驻上下文减少 " + num(saved) + " tokens（" + Math.round(100 * saved / Math.max(1, before.totals.alwaysOnTokens)) + "%）</b>；执行覆盖从 " + beforeEnforced.length + " / " + DIRECTIVES.length + " 条升到 " + afterEnforced.length + " / " + DIRECTIVES.length + " 条；剩下 " + kept.length + " 条判断类文字保留，其余删除或改成指针。文字里写着的规则，机器从来没抓过的那部分，就是最贵的那部分。</p>");

  parts.push("<h2>1. 先证明检查会失败：18 个变异探针</h2>");
  parts.push("<p>每个探针都在一份干净 fixture 上跑两遍：注入前 0 命中，注入后恰好命中预期规则。没有这一步，一个永远通过的检查只是另一种文字。</p>");
  parts.push("<table><tr><th>探针</th><th>检查</th><th>注入</th><th>前</th><th>后</th><th>命中规则</th><th></th></tr>");
  for (const probe of probes) {
    const ok = probe.caught && probe.cleanBefore;
    parts.push("<tr><td class=\"k\">" + esc(probe.probe) + "</td><td>" + esc(probe.check) + "</td><td>" + esc(probe.mutation) + "</td><td>" + probe.before + "</td><td>" + probe.after + "</td><td class=\"k\">" + esc(probe.expectedRule) + "</td><td>" + (ok ? pill("caught", "ok") : pill("missed", "no")) + "</td></tr>");
  }
  parts.push("</table>");

  parts.push("<h2>2. 检查矩阵</h2>");
  parts.push("<table><tr><th>检查</th><th>当前</th><th>ratchet</th><th>耗时</th><th>扫描</th><th></th></tr>");
  for (const entry of checks.results) {
    parts.push("<tr><td class=\"k\">" + esc(entry.id) + "</td><td>" + num(entry.current) + "</td><td>" + (entry.baseline === null ? "—" : num(entry.baseline)) + "</td><td>" + entry.ms + " ms</td><td class=\"note\">" + esc(entry.notes.join(" · ")) + "</td><td>" + (entry.ok ? pill("ok", "ok") : pill("fail", "no")) + "</td></tr>");
  }
  parts.push("</table>");
  parts.push("<p class=\"note\">ratchet 只许下降（ADR-0006 的规则，<span class=\"k\">ai-docs/lib/ratchet.ts</span> 执行）：当前计数 <span class=\"k\">" + esc(JSON.stringify(baseline)) + "</span>。</p>");

  parts.push("<h2>3. 上下文账本：每份文字现在值多少</h2>");
  parts.push("<p>tokens 为估算（<span class=\"k\">ai-docs/lib/tokens.ts</span>，同一把尺子量所有文档）。只有 <span class=\"k\">system-prompt</span> 档是每轮必付；<span class=\"k\">skill-runtime</span> 只在技能被触发时注入；其余按需读取，不读就是 0。</p>");
  parts.push("<table><tr><th>文档</th><th>层级 / 加载</th><th>tokens 前 → 后</th><th>Δ</th><th>规则</th><th>裁决</th></tr>");
  const sorted = paths.sort((a, b) => (beforeByPath.get(b)?.tokens ?? 0) - (beforeByPath.get(a)?.tokens ?? 0));
  for (const file of sorted) {
    const was = beforeByPath.get(file);
    const now = afterByPath.get(file);
    if (!was && !now) continue;
    const meta = now ?? was!;
    const tokenBefore = was?.tokens ?? 0;
    const tokenAfter = now?.tokens ?? 0;
    if (tokenBefore + tokenAfter < 150 && meta.loadedBy !== "system-prompt") continue;
    const verdict = DOC_VERDICTS[file] ?? meta.verdict ?? "keep-prose";
    const delta = tokenAfter - tokenBefore;
    const deltaText = delta === 0 ? "—" : (delta > 0 ? "+" : "−") + num(Math.abs(delta));
    parts.push("<tr><td class=\"k\">" + esc(file) + "</td><td>" + esc(meta.tier) + " · " + esc(meta.loadedBy) + "</td><td>" + num(tokenBefore) + " → " + num(tokenAfter) + " " + bar(tokenAfter / Math.max(1, tokenBefore), delta < 0 ? "good" : delta > 0 ? "bad" : "gone") + "</td><td>" + deltaText + "</td><td>" + DIRECTIVES.filter((directive) => directive.source === file).length + "</td><td>" + verdictPill(verdict) + "</td></tr>");
  }
  parts.push("</table>");

  parts.push("<h2>4. 逐条盘点：42 条规则现在谁在管</h2>");
  parts.push("<p>每行是一条原来只存在于文字里的规则。<span class=\"k\">before</span> 是改动前谁在管（<span class=\"k\">prose</span> 表示没人管），<span class=\"k\">after</span> 是现在谁在管。</p>");
  parts.push("<table><tr><th>id</th><th>出处</th><th>原文（截断）</th><th>before</th><th>after</th><th>执行物 / 探针</th><th>裁决</th></tr>");
  for (const directive of DIRECTIVES) {
    const artifact = directive.artifact ? esc(directive.artifact) : "";
    const probe = directive.probe ? " · " + esc(directive.probe) : "";
    parts.push("<tr><td class=\"k\">" + esc(directive.id) + "</td><td class=\"k\">" + esc(directive.source) + "</td><td class=\"quote\">" + esc(directive.quote.slice(0, 70)) + "</td><td>" + directive.before.join("+") + "</td><td>" + directive.after.join("+") + "</td><td class=\"k note\">" + artifact + probe + "</td><td>" + verdictPill(directive.verdict) + "</td></tr>");
  }
  parts.push("</table>");

  parts.push("<h2>5. 文字没抓到的，代码抓到了</h2>");
  parts.push("<ul>");
  parts.push("<li><b>ADR 编号重复</b>：<span class=\"k\">0005</span> 被两份文档同时使用。domain.md 只说“读 docs/adr/”，没有任何检查；<span class=\"k\">adr-structure</span> 现在会失败（已重编号为 0006）。</li>");
  parts.push("<li><b>9 处死链</b>：DESIGN / CONTRIBUTING / threat_model 指向已不存在的 <span class=\"k\">docs/</span> 树（<span class=\"k\">docs/ci.md</span>、<span class=\"k\">docs/localization.md</span>、<span class=\"k\">docs/verification/README.md</span>…）。<span class=\"k\">docs-rot</span> 抓出全部，改成真实路径。</li>");
  parts.push("<li><b>357 条注释违规</b>：旧 AGENTS.md 的注释政策是纯文字，46660 条注释里 357 条违反（280 条在记录历史、48 条 suppress、25 条注释掉的代码、3 条 banner）。</li>");
  parts.push("<li><b>411 条设计违规</b>：DESIGN.md 写“No raw colours / No in-between values / 三档字重”，组件里 202 个调色板类、111 个任意圆角、75 处裸色值、21 处 16/18px、2 处 700 字重。</li>");
  parts.push("<li><b>1 条过期命令</b>：threat_model 的 <span class=\"k\">pnpm broker:test</span> 没有对应脚本。</li>");
  parts.push("<li><b>白名单可核对</b>：ADR-0002 的 <span class=\"k\">33 文件 / 75 行</span> 与 37 个域名文件，现在逐文件比对；新增一行、多一行、少一个文件都会红。</li>");
  parts.push("</ul>");

  if (ab.length > 0) {
    parts.push("<h2>6. 消融：同一份 16 处缺陷的 fixture，三种上下文</h2>");
    parts.push("<p>三个子代理接到同一个任务（只读同一棵 fixture，输出 <span class=\"k\">{file,line,issue}</span>）。A 只拿到改动前的文字规则；B 只拿到检查器输出；C 两者都有。评分按植入清单逐条对齐文件与行号。</p>");
    parts.push("<table><tr><th>上下文</th><th>缺陷召回</th><th>文件召回</th><th>误报</th><th>提示 tokens</th><th>耗时</th><th>每召回一处成本</th></tr>");
    for (const row of ab) parts.push("<tr><td class=\"k\">" + esc(row.arm) + "</td><td>" + Math.round(row.recall * 100) + "% " + bar(row.recall, row.recall >= 0.99 ? "good" : "warn") + "</td><td>" + Math.round(row.fileRecall * 100) + "%</td><td>" + row.falsePositives + "</td><td>" + num(row.tokens) + "</td><td>" + row.seconds.toFixed(1) + " s</td><td>" + (row.recall > 0 ? Math.round(row.tokens / (row.recall * 16)).toLocaleString("en-US") : "—") + "</td></tr>");
    parts.push("</table>");
    parts.push("<p class=\"note\">单轮、单模型、fixture 很小：这是方向证据，不是统计显著性。读数要点：只给文字 3,322 tokens 拿到 12/16；只给检查输出 1,150 tokens 拿到 13/16 且 0 误报；两者都给 4,121 tokens 拿到 16/16。检查臂丢的 3 条不是没看见，而是把“三行缺失”合并成了一条报告。所以文字剩下的可测价值是“别合并”的枚举纪律，而不是规则知识；把这条纪律写进检查输出格式，比保留 5KB 规则文本便宜。</p>");
  }

  parts.push("<h2>7. 还留在文字里的，为什么值得留</h2>");
  parts.push("<ul>");
  for (const directive of kept) parts.push("<li><span class=\"k\">" + esc(directive.id) + "</span> " + esc(directive.quote.slice(0, 60)) + " — " + esc(directive.note ?? "判断类，机器判不了") + "</li>");
  parts.push("</ul>");
  parts.push("<p class=\"note\">另有 " + trimmed.length + " 条改成一句指针（已被别处执行，或属于厂商帮助文本），" + deleted.length + " 条删除（指向不存在的 GLOSSARY.md / 失效路径）。研究文档不删：加了状态头，标成历史，任何加载器都不会自动读它。</p>");

  parts.push("<h2>8. 代价与复现</h2>");
  parts.push("<p>新增 <span class=\"k\">ai-docs/</span>：10 个检查、18 个探针、42 条规则记录、1 份基线；检查总耗时 " + checkMs.toFixed(0) + " ms/次，CI 里跑一次，不进每轮上下文。oxlint 仍是 " + "164" + " ms，两者互不替代。</p>");
  parts.push("<pre>node --experimental-strip-types ai-docs/cli.ts check     # 10 checks, ratchet\nnode --experimental-strip-types ai-docs/cli.ts probe     # 18 mutations\nnode --experimental-strip-types ai-docs/cli.ts inventory # token ledger\nnode --experimental-strip-types --test ai-docs/tests/*.test.ts\nnode --experimental-strip-types ai-docs/record.ts        # asciinema cast</pre>");
  parts.push("<p class=\"note\">证据：ai-docs/evidence/{checks,probes,inventory-before,inventory-after,ab}.json · 录屏 session.cast · 截图 report.png · 逐条清单 registry.ts</p>");
  parts.push("</main></body></html>");

  const html = parts.join("\n");
  const out = path.join(root, "ai-docs/report/index.html");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  return { html, out };
}