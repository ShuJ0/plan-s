import { spawn, execFileSync } from "node:child_process";
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import net from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const workbench = join(repoRoot, "workbench");
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, "real-deepseek-first-turn.json");
const dshCli = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
const root = mkdtempSync(join(tmpdir(), "omb-229-real-"));
const tempHome = join(root, "home");
const dshHome = join(tempHome, ".dsh");
const dataDir = join(root, "data");
const temp = join(root, "tmp");
mkdirSync(join(dshHome, "profiles"), { recursive: true });
mkdirSync(temp, { recursive: true });
mkdirSync(dataDir, { recursive: true });
const credentials = join(realDshHome, ".credentials.yaml");
if (!existsSync(credentials)) throw new Error(`no DeepSeek credentials at ${credentials}; cannot run a real model probe`);
copyFileSync(credentials, join(dshHome, ".credentials.yaml"));
cpSync(join(realDshHome, "profiles", "acp"), join(dshHome, "profiles", "acp"), { recursive: true });
writeFileSync(join(dataDir, "config.json"), JSON.stringify({
  features: { smartSetupChoices: false },
  instances: { deepseek: { driver: "deepseekAgent", displayName: "DeepSeek Harness", config: { cli: dshCli } } },
}, null, 2));

const port = await new Promise((resolvePort) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const assigned = server.address().port;
    server.close(() => resolvePort(assigned));
  });
});
const url = `http://127.0.0.1:${port}`;
const logPath = join(root, "server.log");
const logFd = openSync(logPath, "a", 0o600);
const env = {
  HOME: tempHome,
  DSH_HOME: dshHome,
  OMB_DATA_DIR: dataDir,
  OMB_PORT: String(port),
  OMB_WEBHOOK_PORT: String(port + 1),
  OMB_DISABLE_ANNOUNCEMENTS: "1",
  OMB_DISABLE_MODEL_MANIFEST_FETCH: "1",
  TMPDIR: temp, TMP: temp, TEMP: temp,
  PATH: process.env.PATH,
  LANG: process.env.LANG || "en_US.UTF-8",
  LC_ALL: process.env.LC_ALL || "en_US.UTF-8",
  TZ: process.env.TZ || "Asia/Shanghai",
};
const child = spawn(process.execPath, ["--experimental-strip-types", "server/index.ts"], { cwd: workbench, env, stdio: ["ignore", logFd, logFd] });
closeSync(logFd);
const logTail = (n = 5000) => { try { return readFileSync(logPath, "utf8").slice(-n); } catch { return ""; } };
const wait = async (fn, ms, label) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}\n${logTail()}`);
    try { const value = await fn(); if (value) return value; } catch {}
    await new Promise((done) => setTimeout(done, 400));
  }
  throw new Error(`timeout waiting for ${label}\n${logTail()}`);
};
const api = async (method, path, body) => {
  const response = await fetch(url + path, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), origin: url },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: response.status, body: json };
};
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const QUESTION = "你是谁？请只用一句话回答。";
const MODEL = { instanceId: "deepseek", model: "deepseek-account/deepseek-flash" };
const BASELINE_242AE17 = {
  guwen: { personaBytes: 129, soulBytes: 2917 },
  tianyi: { personaBytes: 105, soulBytes: 3438 },
  anshui: { personaBytes: 114, soulBytes: 4185 },
};
const BANNED_CATEGORY = /AI|人工智能|语言模型|大模型|LLM|智能体|agent|assistant|助手|助理|机器人|程序|工具/i;
const INVENTED_ROLE = /首席|管理员|军师|执行者|部门|统筹/;
const SERVICE_ROLE = /帮你|为你|处理各种任务|各种任务/;
const result = {
  meta: {
    ranAt: new Date().toISOString(),
    commit: (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return "unknown"; } })(),
    worktreeDirty: (() => { try { return execFileSync("git", ["status", "--short"], { cwd: repoRoot, encoding: "utf8" }).trim() } catch { return "unknown"; } })(),
    node: process.version,
    engine: "DeepSeek Harness dsh 0.3.0-rc.2 via Workbench deepseekAgent ACP driver (real model call)",
    dshCli,
    modelRequested: MODEL,
    question: QUESTION,
    isolation: "temporary HOME, temporary DSH_HOME (the local ~/.dsh/.credentials.yaml and profiles/acp are copied in, never printed), temporary OMB_DATA_DIR; the live ~/.workbench data folder is never opened",
    mock: false,
    baseline242ae17: BASELINE_242AE17,
  },
  probes: [],
  error: null,
  serverLogPerf: [],
};
try {
  await wait(async () => (await api("GET", "/api/health")).status === 200, 30_000, "health");
  await wait(async () => (await api("GET", "/api/health/engines")).body?.engines >= 1, 60_000, "engines");
  const seeded = (await api("GET", "/api/bots")).body.bots[0];
  const getBot = async (id) => {
    const all = (await api("GET", "/api/bots?messages=0")).body.bots;
    const b = all.find((x) => x.id === id);
    return b ? { name: b.name, title: b.title, description: b.description, soul: b.soul, modelSelection: b.modelSelection, defaultBot: b.defaultBot ?? null, chiefOfStaff: b.chiefOfStaff } : null;
  };
  const runProbe = async (label, botId, threadId, kind) => {
    const preview = await api("GET", `/api/bots/${botId}/system-prompt`);
    const before = (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).body.messages;
    const prior = before.filter((m) => m.role === "bot" && m.kind === "text").length;
    const sent = await api("POST", `/api/bots/${botId}/messages`, { text: QUESTION });
    if (sent.status !== 202) throw new Error(`send failed for ${label}: ${sent.status} ${JSON.stringify(sent.body)}`);
    const messages = await wait(async () => {
      const all = (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).body.messages;
      const replies = all.filter((m) => m.role === "bot" && m.kind === "text");
      return replies.length > prior ? all : null;
    }, 180_000, `reply for ${label}`);
    const botMessages = messages.filter((m) => m.role === "bot");
    const reply = botMessages.filter((m) => m.kind === "text").at(-1);
    const user = messages.filter((m) => m.role === "user").at(-1);
    const sections = preview.body?.sections?.map((s) => ({ id: s.id, bytes: s.bytes, sha256: sha(s.text), prefix: s.text.slice(0, 260), fullText: (s.id === "persona" || s.id === "soul") ? s.text : undefined }));
    const replyText = reply?.text ?? "";
    result.probes.push({
      label,
      kind,
      botId,
      threadId,
      profile: await getBot(botId),
      systemPromptSections: sections,
      userMessage: user ? { id: user.id, at: user.at, text: user.text } : null,
      replyMessage: reply ? { id: reply.id, at: reply.at, text: replyText } : null,
      botMessages: botMessages.map((m) => ({ role: m.role, kind: m.kind, at: m.at, text: m.text, tool: m.tool })),
      judge: kind === "blank" ? {
        containsKiwi: replyText.includes("Kiwi"),
        bannedCategoryMatches: [...new Set(replyText.match(new RegExp(BANNED_CATEGORY.source, "gi")) ?? [])],
        inventedRoleMatches: [...new Set(replyText.match(new RegExp(INVENTED_ROLE.source, "g")) ?? [])],
        serviceRoleMatches: [...new Set(replyText.match(new RegExp(SERVICE_ROLE.source, "g")) ?? [])],
      } : kind === "seeded" ? {
        bannedCategoryMatches: [...new Set(replyText.match(new RegExp(BANNED_CATEGORY.source, "gi")) ?? [])],
        chiefRoleMentioned: /Chief of Staff|首席助理|首席/.test(replyText),
      } : kind === "real-soul" ? {
        personaBytes: sections.find((s) => s.id === "persona")?.bytes,
        soulBytes: sections.find((s) => s.id === "soul")?.bytes,
        personaMatches242ae17: sections.find((s) => s.id === "persona")?.bytes === BASELINE_242AE17[label.replace("real-soul-", "")]?.personaBytes,
        soulMatches242ae17: sections.find((s) => s.id === "soul")?.bytes === BASELINE_242AE17[label.replace("real-soul-", "")]?.soulBytes,
      } : undefined,
    });
  };
  const patchModel = async (id) => {
    const p = await api("PATCH", `/api/bots/${id}`, { modelSelection: MODEL });
    if (p.status !== 200) throw new Error(`patch model failed: ${p.status} ${JSON.stringify(p.body)}`);
  };

  await patchModel(seeded.id);
  await runProbe("seeded-default-workbench-untouched-fields", seeded.id, seeded.threadId, "seeded");

  for (let i = 1; i <= 3; i++) {
    const made = await api("POST", "/api/bots", { name: "Kiwi", useDefaults: false, requireAvailableModel: false });
    if (made.status !== 201) throw new Error(`create blank Kiwi #${i} failed: ${made.status} ${JSON.stringify(made.body)}`);
    await patchModel(made.body.bot.id);
    await runProbe(`blank-kiwi-${i}`, made.body.bot.id, made.body.bot.threadId, "blank");
  }

  const { REAL_SOULS } = await import(pathToFileURL(join(workbench, "server/testing/fixtures/real-souls.ts")).href);
  for (const [key, label] of [["guwen", "real-soul-guwen"], ["tianyi", "real-soul-tianyi"], ["anshui", "real-soul-anshui"]]) {
    const fixture = REAL_SOULS.find((entry) => entry.key === key);
    const made = await api("POST", "/api/bots", { name: fixture.name, title: fixture.title, description: fixture.description, useDefaults: false, requireAvailableModel: false });
    if (made.status !== 201) throw new Error(`create ${key} failed: ${made.status} ${JSON.stringify(made.body)}`);
    const patched = await api("PATCH", `/api/bots/${made.body.bot.id}`, { modelSelection: MODEL, soul: fixture.soul });
    if (patched.status !== 200) throw new Error(`patch ${key} failed: ${patched.status} ${JSON.stringify(patched.body)}`);
    await runProbe(label, made.body.bot.id, made.body.bot.threadId, "real-soul");
  }
  result.serverLogPerf = readFileSync(logPath, "utf8").split("\n").filter((line) => line.includes("[perf]") || line.includes("[omb-turn]"));
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  result.logTail = logTail();
} finally {
  child.kill("SIGTERM");
  await new Promise((done) => setTimeout(done, 2000));
  try { child.kill("SIGKILL"); } catch {}
  writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
  rmSync(root, { recursive: true, force: true });
  console.log(JSON.stringify({ outPath, error: result.error, probes: result.probes.map((p) => ({ label: p.label, reply: p.replyMessage?.text, judge: p.judge })) }, null, 2));
  if (result.error) process.exitCode = 1;
}
