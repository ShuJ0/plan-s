// Generate and verify docs/bug-ledger.md + evidence manifests for ticket #180.
// Usage (from repo root):
//   node --experimental-strip-types ai-docs/evidence/180/ledger.ts write
//   node --experimental-strip-types ai-docs/evidence/180/ledger.ts verify
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const BASELINE = "d18628aaae9da522c8f57c4edc9eb4b1a37810e1";
const CATEGORIES = ["逻辑", "wiring", "env"] as const;

type Fix = {
  index: number; sha: string; short: string; date: string; subject: string;
  pr: number | null; category: string; reason: string; attributable: string | null;
};
type Attr = Fix & { id: string; invariant: string; preFix: string; steps: string; reproCommands: string[]; currentResult: string };

const fixes = JSON.parse(readFileSync(join(HERE, "fixes.json"), "utf8")) as Fix[];
const attributable = JSON.parse(readFileSync(join(HERE, "attributable.json"), "utf8")) as Attr[];
const older = JSON.parse(readFileSync(join(HERE, "older.json"), "utf8")) as Omit<Fix, "attributable">[];

const git = (args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const commitUrl = (sha: string) => `https://github.com/ShuJ0/plan-s/commit/${sha}`;
const prCell = (pr: number | null) => pr === null ? "—（直接提交 main）" : `[#${pr}](https://github.com/ShuJ0/plan-s/pull/${pr})`;
const shaCell = (f: { sha: string; short: string }) => `[\`${f.short}\`](${commitUrl(f.sha)})`;
const counts = Object.fromEntries(CATEGORIES.map((c) => [c, fixes.filter((f) => f.category === c).length]));
const attrCount = fixes.filter((f) => f.attributable).length;
const pct = (n: number, d: number) => `${(n / d * 100).toFixed(1)}%`;

function render(): string {
  const lines: string[] = [];
  lines.push("# Bug 账本：最近 61 个 fix 的三类归因与 12 个可属性化项（B0-4 / #180）");
  lines.push("");
  lines.push(`- 基线：\`main@${BASELINE}\``);
  lines.push("- 交付文档：`docs/bug-ledger.md`（本文件由 `ai-docs/evidence/180/ledger.ts` 生成）");
  lines.push("- 机器可读：`ai-docs/evidence/180/fixes.json`（61 条主表）、`attributable.json`（12 项）、`older.json`（范围外 11 条备查）、`summary.json`（汇总）");
  lines.push("- 实跑输出：`ai-docs/evidence/180/repro-run.txt`（`bash ai-docs/evidence/180/run-repro.sh`，含基线、工具版本与每条 PASS）");
  lines.push("- 分类修改入口：`ai-docs/evidence/180/fixes.json`；改完跑 `ledger.ts write`，再跑 `ledger.ts verify`");
  lines.push("");
  lines.push("## 1. 分类口径");
  lines.push("");
  lines.push("### 1.1 样本集（可复跑）");
  lines.push("");
  lines.push("- 取 `main@d18628aa` 上所有 **非 merge** 且 subject 以 `fix` 开头（`-i` 不区分大小写）的提交，按提交顺序倒序取前 61 个。");
  lines.push("- 检索命令：");
  lines.push("");
  lines.push("```sh");
  lines.push("git log --no-merges --grep='^fix' -i -61 --format='%H%x09%ad%x09%s' --date=short d18628aa");
  lines.push("```");
  lines.push("");
  lines.push("- **为什么是 61 不是 72**：票面与来源文档写“最近 61 个 fix”（来源文档写于基线 `0fbac97`，当时该口径恰好 61 个）；施工时 `main@d18628aa` 已有 72 个。本报告按票面“最近”取最新 61 个固定样本，不把旧样本混进来；更早的 11 条（索引 62–72）列在附录并同样分类，方便与 `0fbac97` 时点的 61 条对照。全量计数：`git log --no-merges --grep='^fix' -i --oneline d18628aa | wc -l` = 72。");
  lines.push("- **commit / PR**：commit 为完整 SHA；PR 号取 GitHub API `repos/ShuJ0/plan-s/commits/<sha>/pulls` 的 merged PR。`9987b94` 直接提交在 main 上、无 PR；一个 PR 可包含多个 fix（如 PR #67 含 4 条）。");
  lines.push("- **证据边界**：只读仓库历史、提交 diff 与测试；不改产品代码、不删文件。行为类结论在 `d18628aa` 当前 checkout 实跑，见第 4 节。");
  lines.push("");
  lines.push("### 1.2 三类判定（按优先级）");
  lines.push("");
  lines.push("1. **env**：缺陷只在构建 / CI / 打包 / 发布 / 安装器 / Linux 发行版 / 外部 CI 数据 / 网络 URL / 工具版本或仓库级 lint 守卫中成立；换运行宿主、工具版本或网络才会复现，单靠给产品逻辑喂输入复现不了。仓库注释政策（comment-history 等）也归 env——触发点是仓库校验守卫，不改运行时行为。");
  lines.push("2. **wiring**：把已有部件接对、改名、退役或对齐——UI 入口 / 菜单 / 设置页 / 路由注册、模块 / 导入路径、i18n 文案与源哈希、测试断言 / golden / fixture 跟随产品改名、文档注释引用、等价重构、死代码清理。它本身没有独立的输入→状态不变量。");
  lines.push("3. **逻辑**：改变运行时决策规则或状态转移（解析、校验、路由分发、持久化、权限/隐私门禁、所有权/握手状态机、安装来源判定），存在有限输入或状态序列，使修复前返回错误结果、修复后满足可判定断言。");
  lines.push("");
  lines.push("**边界约定**：i18n 文案/源哈希与 vitest golden/测试基线 → wiring；CI/打包/发布/OS 工具差异、仓库级注释 lint → env；同一 commit 以“恢复被删的注册/入口接线”为主（如 `1d5384a`）、行为修正为辅 → wiring，并在理由里写明行为成分。");
  lines.push("");
  lines.push("### 1.3 “可属性化”判定");
  lines.push("");
  lines.push("同时满足三条才标 `A01–A12`：");
  lines.push("");
  lines.push("1. 属于**逻辑**类，修复改变一个可描述的运行时行为；");
  lines.push("2. 有确定性 oracle：能离线或在本地 fake 环境（fake ACP CLI / fake Lume machine / happy-dom / turn-events world）用一条命令给出 PASS/FAIL；");
  lines.push("3. oracle 断言修复的核心不变量（不是仅跑全量测试碰巧通过），且我们已在 `main@d18628aa` 实跑。");
  lines.push("");
  lines.push(`61 项中 **${attrCount} 项**可属性化（${pct(attrCount, fixes.length)}，与来源文档 12/61 = 19.7% 同分母）。逻辑类其余 ${counts["逻辑"] - attrCount} 项未选入 12 的原因列在第 5 节；它们仍是逻辑类，只是未满足上述确定性 oracle/单一口径要求。`);
  lines.push("");
  lines.push("## 2. 汇总");
  lines.push("");
  lines.push("| 类别 | 条数 | 占比 |");
  lines.push("| --- | ---: | ---: |");
  for (const c of CATEGORIES) lines.push(`| ${c} | ${counts[c]} | ${pct(counts[c], fixes.length)} |`);
  lines.push(`| **合计** | **${fixes.length}** | **100.0%** |`);
  lines.push("");
  lines.push(`- 可属性化：**${attrCount}/${fixes.length}**（${pct(attrCount, fixes.length)}）`);
  lines.push(`- 可属性化项：${attributable.map((a) => a.id + " `" + a.short + "`").join("、")}`);
  lines.push("");
  lines.push("## 3. 61 条逐条分类表");
  lines.push("");
  lines.push("| # | Commit | PR | 日期 | Subject | 类别 | 理由 |");
  lines.push("| ---: | --- | --- | --- | --- | --- | --- |");
  for (const f of fixes) {
    lines.push(`| ${f.index} | ${shaCell(f)} | ${prCell(f.pr)} | ${f.date} | ${f.subject} | **${f.category}** | ${f.reason} |`);
  }
  lines.push("");
  lines.push("## 4. 12 个可属性化项（复现步骤 + 当前结果）");
  lines.push("");
  lines.push("以下结果均为 `bash ai-docs/evidence/180/run-repro.sh` 在 `main@d18628aa` 的实跑输出（详见 `repro-run.txt`：Node harness 9/9 通过，定向 vitest 6/6 通过，合计 12/12 项（15 个检查点））。");
  lines.push("");
  for (const a of attributable) {
    lines.push(`### ${a.id} · ${shaCell(a)} · ${a.subject}`);
    lines.push("");
    lines.push(`- 类别：**逻辑** · PR：${prCell(a.pr)} · 日期：${a.date}`);
    lines.push(`- 不变量／属性：${a.invariant}`);
    lines.push(`- 修复前失效表现：${a.preFix}`);
    lines.push(`- 复现步骤：${a.steps}`);
    lines.push("- 复现命令：");
    lines.push("");
    lines.push("  ```sh");
    for (const cmd of a.reproCommands) lines.push(`  ${cmd}`);
    lines.push("  ```");
    lines.push("");
    lines.push(`- 当前结果（${"`d18628aa`"}，2026-12-15 Asia/Shanghai）：${a.currentResult}`);
    lines.push("");
  }
  lines.push("## 5. 逻辑类但未列入 12 的项");
  lines.push("");
  lines.push("| # | Commit | Subject | 未列入 12 的原因 |");
  lines.push("| ---: | --- | --- | --- |");
  for (const f of fixes.filter((x) => x.category === "逻辑" && x.attributable === null)) {
    lines.push(`| ${f.index} | ${shaCell(f)} | ${f.subject} | ${f.reason} |`);
  }
  lines.push("");
  lines.push("## 6. 复跑与校验命令");
  lines.push("");
  lines.push("```sh");
  lines.push("# 0) 干净 clone 首次需要依赖（已装可跳过）");
  lines.push("cd workbench && pnpm install --frozen-lockfile --ignore-scripts && cd ..");
  lines.push("");
  lines.push("# 1) 实跑全部 12 项（Node 属性 harness + 定向 vitest）");
  lines.push("bash ai-docs/evidence/180/run-repro.sh");
  lines.push("");
  lines.push("# 2) 校验 61 条清单 = git 最近 61 个非 merge fix，且 docs/bug-ledger.md 与清单一致");
  lines.push("node --experimental-strip-types ai-docs/evidence/180/ledger.ts verify");
  lines.push("");
  lines.push("# 3) 重新生成文档与 summary.json（改清单后）");
  lines.push("node --experimental-strip-types ai-docs/evidence/180/ledger.ts write");
  lines.push("");
  lines.push("# 4) 手工核对样本数");
  lines.push("git log --no-merges --grep='^fix' -i --format='%H' d18628aa | wc -l   # 72");
  lines.push("git log --no-merges --grep='^fix' -i -61 --format='%H' d18628aa | wc -l # 61");
  lines.push("```");
  lines.push("");
  lines.push("## 7. 失效条件与未验证边界");
  lines.push("");
  lines.push("- **样本会漂移**：清单锚定 `d18628aa`；main 再进 fix 后需重新采样并改 `ledger.ts` 的 `BASELINE`，不能直接复用本表。");
  lines.push("- **PR 关联是快照**：GitHub API 的 commit→PR 关联可能随仓库改写变化；本地可复核的是 commit 与 subject。");
  lines.push("- **仅证当前行为**：12 条 oracle 在 `d18628aa` 当前源码实跑通过；修复前失效表现来自 fix commit diff 与提交内测试，本证据包没有逐个 checkout 修复父提交跑旧代码。");
  lines.push("- **环境替身**：A01 用 fake ACP CLI（不连真实 DeepSeek 账号）；A02 用 happy-dom（不开真实浏览器）；A04 用 fake `lume` 命令（不启真实 Lume VM）；A05 用 turn-events world。未验证真实网络/真实 VM/真实账号路径。");
  lines.push("- **分类是审稿判断**：边界项理由已逐条写出，第三方可按 §1.2 口径复判；12 项不是“全部 bug”也不是“所有不变量”，只声称本报告列出的这 12 条可属性化。");
  lines.push("");
  lines.push("## 附录 A：范围外更早的 11 个 fix（索引 62–72）");
  lines.push("");
  lines.push("这些提交早于最新 61 个样本，列出以便对照 `0fbac97` 时点的 61 个 fix 计数；不计入主表汇总。检索：`git log --no-merges --grep='^fix' -i --format='%H%x09%ad%x09%s' --date=short d18628aa | tail -11`。");
  lines.push("");
  lines.push("| # | Commit | PR | 日期 | Subject | 类别 | 理由 |");
  lines.push("| ---: | --- | --- | --- | --- | --- | --- |");
  for (const f of older) {
    lines.push(`| ${f.index} | ${shaCell(f)} | ${prCell(f.pr)} | ${f.date} | ${f.subject} | **${f.category}** | ${f.reason} |`);
  }
  lines.push("");
  return lines.join("\n");
}

function verifyGitSample(): void {
  const all = git(["log", "--no-merges", "--grep=^fix", "-i", "--format=%H", BASELINE]).split("\n").filter(Boolean);
  assert.equal(all.length, 72, "expected 72 non-merge fix commits at baseline");
  const newest = all.slice(0, 61);
  assert.deepEqual(fixes.map((f) => f.sha), newest, "fixes.json must equal the newest 61 non-merge fix commits at baseline");
  assert.deepEqual(older.map((f) => f.sha), all.slice(61), "older.json must equal the remaining 11 fix commits");
  const subjects = Object.fromEntries(git(["log", "--format=%H%x09%s", BASELINE]).split("\n").map((l) => l.split("\t")));
  for (const f of [...fixes, ...older]) {
    assert.equal(f.subject, subjects[f.sha], `subject mismatch for ${f.short}`);
    assert.equal(f.sha.slice(0, 7), f.short, `short mismatch for ${f.short}`);
  }
  assert.equal(fixes.length, 61);
  assert.equal(new Set(fixes.map((f) => f.sha)).size, 61);
}

function verifyManifests(): void {
  for (const f of fixes) {
    assert(CATEGORIES.includes(f.category as (typeof CATEGORIES)[number]), `bad category at ${f.index}: ${f.category}`);
    assert(f.reason.trim().length > 0, `empty reason at ${f.index}`);
    assert(f.pr === null || Number.isInteger(f.pr), `bad PR at ${f.index}`);
  }
  assert.deepEqual(fixes.map((f) => f.index), Array.from({ length: 61 }, (_, i) => i + 1));
  assert.equal(attrCount, 12, "exactly 12 attributable items");
  assert.equal(attributable.length, 12);
  const ids = new Set<string>();
  for (const a of attributable) {
    assert(/^A\d\d$/.test(a.id) && !ids.has(a.id), `duplicate/bad id ${a.id}`);
    ids.add(a.id);
    const f = fixes.find((x) => x.sha === a.sha);
    assert(f, `attributable ${a.id} not in fixes.json`);
    assert.equal(f!.category, "逻辑", `attributable ${a.id} must be logic`);
    assert.equal(f!.attributable, a.id, `fix ${f!.short} attributable flag mismatch`);
    assert.equal(a.subject, f!.subject);
    assert(a.invariant.trim() && a.preFix.trim() && a.steps.trim() && a.currentResult.trim());
    assert(a.reproCommands.length > 0);
  }
  for (const f of fixes) {
    if (f.attributable !== null) assert(ids.has(f.attributable), `flag ${f.attributable} missing in attributable.json`);
  }
  assert.equal(new Set(attributable.map((a) => a.sha)).size, 12);
}

function writeSummary(): void {
  const summary = {
    ticket: 180,
    baseline: BASELINE,
    scope: {
      command: "git log --no-merges --grep='^fix' -i -61 --format='%H%x09%ad%x09%s' --date=short d18628aa",
      totalFixCommitsAtBaseline: 72,
      ledgerFixCommits: 61,
      excludedOlderFixCommits: 11,
      note: "newest 61 non-merge fix commits at d18628aa; older 11 in older.json",
    },
    counts: { total: fixes.length, ...counts, attributable: attrCount },
    attributableIds: attributable.map((a) => a.id),
    categoryRulePriority: ["env (build/CI/packaging/OS/toolchain/lint guard)", "wiring (connections/renames/retirements/i18n/test-golden alignment)", "逻辑 (runtime decision/state invariant)"],
    reproLog: "ai-docs/evidence/180/repro-run.txt",
  };
  writeFileSync(join(HERE, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
}

function main(): void {
  const mode = process.argv[2] ?? "verify";
  verifyGitSample();
  verifyManifests();
  if (mode === "write") {
    writeFileSync(join(ROOT, "docs/bug-ledger.md"), render() + "\n");
    writeSummary();
    console.log(`wrote docs/bug-ledger.md (${fixes.length} rows, ${attrCount} attributable) and ai-docs/evidence/180/summary.json`);
    return;
  }
  if (mode !== "verify") throw new Error(`unknown mode: ${mode}`);
  const doc = readFileSync(join(ROOT, "docs/bug-ledger.md"), "utf8");
  assert.equal(doc, render() + "\n", "docs/bug-ledger.md is stale: run ledger.ts write");
  const summary = JSON.parse(readFileSync(join(HERE, "summary.json"), "utf8"));
  assert.equal(summary.baseline, BASELINE);
  assert.deepEqual(summary.counts, { total: 61, ...counts, attributable: attrCount });
  const log = readFileSync(join(HERE, "repro-run.txt"), "utf8");
  assert(log.includes(`baseline=${BASELINE}`), "repro-run.txt baseline mismatch");
  assert(log.includes("TOTAL: 12/12 PASS"), "repro-run.txt does not show 12/12 PASS");
  console.log(`verify ok: 61 fixes (逻辑 ${counts["逻辑"]}, wiring ${counts["wiring"]}, env ${counts["env"]}), ${attrCount} attributable, docs match, repro log 12/12 PASS`);
}

main();
