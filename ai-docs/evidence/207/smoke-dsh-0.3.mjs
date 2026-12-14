import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const serverRoot = join(repoRoot, "workbench", "server");
const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, "results.json");
const root = mkdtempSync(join(tmpdir(), "omb-207-"));
const dshHome = join(root, "dsh-home");
const dataDir = join(root, "data");
const workspace = join(root, "workspace");
const realDshHome = process.env.DSH_HOME || join(process.env.HOME || tmpdir(), ".dsh");
process.env.OMB_DATA_DIR = dataDir;
mkdirSync(dataDir, { recursive: true });

const eventsMod = await import(pathToFileURL(join(serverRoot, "testing/events.ts")).href);
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function copyIfPresent(name, mode) {
  const source = join(realDshHome, name);
  if (!existsSync(source)) return;
  const target = join(dshHome, name);
  cpSync(source, target, { force: true });
  if (mode) chmodSync(target, mode);
}

function engineEnvironment() {
  const env = { ...process.env, DSH_HOME: dshHome };
  delete env.DSH_SESSION_ID;
  delete env.DSH_PROFILE;
  delete env.DSH_PROFILE_DIR;
  delete env.DSH_SHELL;
  delete env.DEEPSEEK_API_KEY;
  return env;
}

function summarizeCatalog(catalog) {
  return {
    default: catalog.default,
    options: catalog.options.map((option) => ({
      id: option.id,
      label: option.label,
      ...(option.provider ? { provider: option.provider } : {}),
      ...(option.variants?.length ? { variants: option.variants.map((variant) => variant.id) } : {}),
    })),
  };
}

async function openAcp({ command, args, env, cwd }) {
  const procs = await import(pathToFileURL(join(serverRoot, "procs.ts")).href);
  const launch = procs.resolveCli(command, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: { ...env, ...(launch.env ?? {}) },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let nextId = 0;
  const pending = new Map();
  const notifications = [];
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    if (stderr.length < 20_000) stderr += chunk;
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let lineEnd;
    while ((lineEnd = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, lineEnd);
      buffer = buffer.slice(lineEnd + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id !== undefined && pending.has(message.id)) {
        const entry = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
        else entry.resolve(message.result);
      } else if (message.method) {
        notifications.push(message);
      }
    }
  });
  child.once("error", (error) => {
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  });
  child.once("close", (code, signal) => {
    const error = new Error(`dsh closed before replying (${signal ?? code})${stderr ? `: ${stderr.trim().split("\n").slice(-2).join(" | ")}` : ""}`);
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  });
  const request = (method, params, timeoutMs = 90_000) => {
    nextId += 1;
    const id = nextId;
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectRequest(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolveRequest(value); },
        reject: (error) => { clearTimeout(timer); rejectRequest(error); },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  };
  const stop = async () => {
    try { child.stdin.end(); } catch {}
    child.kill("SIGTERM");
    await sleep(300);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  return { child, request, notifications, stop, stderr: () => stderr };
}

function assistantText(notifications) {
  let text = "";
  for (const message of notifications) {
    const update = message.params?.update;
    if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") {
      text += update.content.text ?? "";
    }
  }
  return text.trim();
}

async function approvalAndPrompt({ command, args, env, cwd, promptText, wantedModel }) {
  const client = await openAcp({ command, args, env, cwd });
  try {
    const initialize = await client.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
      clientInfo: { name: "openmausbot", version: "207-evidence" },
    }, 30_000);
    const session = await client.request("session/new", { cwd, mcpServers: [] }, 60_000);
    const sessionId = session?.sessionId;
    if (!sessionId) throw new Error("session/new returned no sessionId");
    const modelOption = (session.configOptions ?? []).find((option) => option.id === "model");
    const currentValue = modelOption?.currentValue;
    let selected = null;
    if (wantedModel) {
      const wantedWire = JSON.stringify([wantedModel.slice(0, wantedModel.indexOf("/")), wantedModel.slice(wantedModel.indexOf("/") + 1)]);
      if (currentValue !== wantedWire) {
        const setResult = await client.request("session/set_config_option", { sessionId, configId: "model", value: wantedWire }, 30_000);
        const after = (setResult?.configOptions ?? []).find((option) => option.id === "model");
        selected = { requested: wantedWire, confirmed: after?.currentValue === wantedWire };
      } else {
        selected = { requested: wantedWire, confirmed: true, alreadyCurrent: true };
      }
    }
    const startedAt = Date.now();
    const result = await client.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: promptText }],
    }, 120_000);
    const durationMs = Date.now() - startedAt;
    let closeOk = false;
    try {
      await client.request("session/close", { sessionId }, 10_000);
      closeOk = true;
    } catch {}
    return {
      initializeProtocolVersion: initialize?.protocolVersion ?? null,
      sessionIdPresent: Boolean(sessionId),
      configOptionIds: (session.configOptions ?? []).map((option) => option.id),
      currentValue: currentValue ?? null,
      selected,
      prompt: {
        text: promptText,
        reply: assistantText(client.notifications),
        stopReason: result?.stopReason ?? null,
        durationMs,
        notificationCount: client.notifications.length,
      },
      closeOk,
    };
  } finally {
    await client.stop();
  }
}

function summarizeTurn(events) {
  const started = events.find((event) => event.type === "session.started");
  const done = events.find((event) => event.type === "turn.completed");
  const notices = events.filter((event) => event.type === "runtime.notice");
  const errors = events.filter((event) => event.type === "runtime.error");
  return {
    ok: done?.ok === true,
    startedModel: started?.model ?? null,
    modelFallback: started?.modelFallback ?? null,
    noticeCount: notices.length,
    errorCount: errors.length,
    errors: errors.map((event) => event.message).slice(0, 3),
    stopReason: done?.stopReason ?? null,
  };
}

async function runDriverTurn(instance, model, text) {
  const recorder = eventsMod.recordEvents(instance.adapter);
  try {
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-207", text, model });
    const done = await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    const events = recorder.events.filter((event) => event.turnId === turnId);
    return { done, summary: summarizeTurn(events) };
  } finally {
    recorder.stop();
  }
}

async function main() {
  mkdirSync(dshHome, { recursive: true, mode: 0o700 });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  if (existsSync(join(realDshHome, "profiles", "acp"))) {
    cpSync(join(realDshHome, "profiles", "acp"), join(dshHome, "profiles", "acp"), { recursive: true });
  }
  copyIfPresent(".credentials.yaml", 0o600);
  copyIfPresent(".env", 0o600);
  const env = engineEnvironment();

  const deepseek = await import(pathToFileURL(join(serverRoot, "drivers/acp/deepseek.ts")).href);
  const deepseekCli = await import(pathToFileURL(join(serverRoot, "drivers/acp/deepseek-cli.ts")).href);
  const { persistModelFallback } = await import(pathToFileURL(join(serverRoot, "host/model-fallback.ts")).href);

  const resolution = await deepseekCli.resolveDeepSeekDefaultCli(process.env);
  const pathProbe = spawnSync("dsh", ["--version"], { env: process.env, encoding: "utf8", timeout: 10_000 });
  const snapshot = await deepseek.deepseekSupport.snapshot(process.env, { cli: "dsh", fullAuto: false }, "deepseek-207");

  const results = {
    generatedAt: new Date().toISOString(),
    node: { running: process.version, minimumForDeepSeek: deepseek.deepseekSupport.minNodeVersion },
    cli: {
      resolved: resolution,
      pathDsh: pathProbe.status === 0 ? pathProbe.stdout.trim() : { failed: true },
      snapshot,
    },
  };

  const catalogCold = await deepseek.fetchDeepSeekCatalog(resolution.command, env, workspace);
  const catalogWarm = await deepseek.fetchDeepSeekCatalog(resolution.command, env, workspace);
  results.catalog = { cold: summarizeCatalog(catalogCold), warm: summarizeCatalog(catalogWarm) };
  const wantedModel = catalogWarm.default;

  const approvalConfig = { cli: "dsh", fullAuto: false };
  const launch = await deepseek.deepseekSupport.resolveCommand(env, approvalConfig, "deepseek-207");
  const spawnArgs = deepseek.deepseekSupport.spawnArgs(approvalConfig, { threadId: "t-207", text: "2+2", approvalMode: "auto" });
  const patchPath = spawnArgs[spawnArgs.indexOf("--patch") + 1];
  const patchText = patchPath && existsSync(patchPath) ? readFileSync(patchPath, "utf8") : "";
  const promptText = "用一句话回答：2+2 等于几？";
  const session = await approvalAndPrompt({
    command: launch.command,
    args: [...(launch.args ?? []), ...spawnArgs],
    env,
    cwd: workspace,
    promptText,
    wantedModel,
  });
  results.approvalAndPrompt = {
    commandResolved: launch.command,
    approval: {
      spawnArgs: spawnArgs.map((arg) => arg === patchPath ? join("<dataDir>", "engines", "dsh", "approval-review.patch.yml") : arg),
      patchHasPlugin: patchText.includes("openmausbot-approval-preset"),
      initializeProtocolVersion: session.initializeProtocolVersion,
      sessionIdPresent: session.sessionIdPresent,
      configOptionIds: session.configOptionIds,
      closeOk: session.closeOk,
    },
    prompt: session.prompt,
    selected: session.selected,
    currentValue: session.currentValue,
  };

  const instanceId = "deepseek-207-188";
  const driverEnv = Object.fromEntries(Object.entries({ ...env, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }).filter(([, value]) => typeof value === "string"));
  const createDriver = () => deepseek.DeepSeekAgentDriver.create({
    instanceId,
    displayName: "DeepSeek Harness",
    enabled: true,
    config: { cli: "dsh", fullAuto: false, workspace },
    environment: driverEnv,
  });
  const firstInstance = await createDriver();
  try {
    await firstInstance.refreshModels?.();
    await firstInstance.refreshModels?.();
    results.fallback188 = { discovered: summarizeCatalog(firstInstance.models) };
    const retired = "deepseek-official/deepseek-v4-flash";
    const stored = { instanceId, model: retired };
    const task = {};
    const store = {
      bot: () => ({ modelSelection: stored }),
      taskByThread: () => task,
      switchTaskModel: (_botId, _threadId, selection, updateBotDefault) => {
        if (updateBotDefault) stored.model = selection.model;
        else task.modelSelection = selection;
        return task;
      },
    };
    const firstTurn = await runDriverTurn(firstInstance, retired, promptText);
    const change = firstTurn.summary.modelFallback;
    results.fallback188.firstTurn = firstTurn.summary;
    results.fallback188.fallbackChange = change ?? null;
    results.fallback188.persisted = change ? persistModelFallback(store, "bot-207", "t-207", change) : false;
    results.fallback188.storedAfterFallback = stored.model;
    const secondTurn = await runDriverTurn(firstInstance, stored.model, "再用一句话回答：3+3 等于几？");
    results.fallback188.secondTurn = secondTurn.summary;
  } finally {
    await firstInstance.dispose();
  }

  const coldInstance = await createDriver();
  try {
    await coldInstance.refreshModels?.();
    const storedModel = results.fallback188.storedAfterFallback;
    results.fallback188.coldStart = {
      storedModel,
      turn1: (await runDriverTurn(coldInstance, storedModel, "用一句话回答：4+4 等于几？")).summary,
      turn2: (await runDriverTurn(coldInstance, storedModel, "用一句话回答：5+5 等于几？")).summary,
    };
  } finally {
    await coldInstance.dispose();
  }

  results.verification192 = {
    status: "not-rerun",
    reason: "This PR only changes CLI discovery/models/Node floor and did not repackage the macOS app; the execution environment forbids opening or operating the GUI desktop, so the desktop-icon 0-terminal recording was not repeated on dsh 0.3.",
  };

  writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`wrote ${outPath}`);
}

try {
  await main();
} finally {
  rmSync(root, { recursive: true, force: true });
}
