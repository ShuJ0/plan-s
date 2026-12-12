#!/usr/bin/env node
// #153 evidence: mount the Lume backend's real bridge launch (product adapter + node proxy + real ssh) and drive the VM.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.OMB_EVIDENCE_OUT ?? "/private/tmp/lume-notes/final-evidence";
const REPO = (process.env.OMB_EVIDENCE_WORKBENCH ?? "/private/tmp/dsh-lume/combine/workbench") + "/server";
const TOTAL_TIMEOUT_MS = 180_000;
const REQUEST_TIMEOUT_MS = 60_000;

const { createLumeLocalVmBackend } = await import(`file://${REPO}/local-vm-lume.ts`);
const { lumeLocalVmTarget } = await import(`file://${REPO}/local-vm-settings.ts`);

mkdirSync(OUT, { recursive: true });
const round = (ms) => Math.round(ms * 100) / 100;
const started = Date.now();
const evidence = { startedAt: new Date(started).toISOString(), steps: [], controlHits: [], stderr: "", ok: false };

function pngInfo(base64) {
  const buffer = Buffer.from(base64, "base64");
  const png = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const iend = buffer.subarray(-12).includes(Buffer.from("IEND", "ascii"));
  return { bytes: buffer.length, pngHeader: png, iend, buffer };
}
const imageOf = (result) => result?.content?.find((part) => part.type === "image")?.data ?? null;
const textOf = (result) => (result?.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");

const control = createServer((request, response) => {
  evidence.controlHits.push({ method: request.method, url: request.url });
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ held: false, helpOpen: false }));
});
await new Promise((resolve) => control.listen(0, "127.0.0.1", resolve));
const controlUrl = `http://127.0.0.1:${control.address().port}/api/internal/computer-control?botId=bot-1`;

let child = null;
let buffer = "";
let sequence = 0;
const pending = new Map();

const finish = (error) => {
  evidence.ok = !error;
  if (error) evidence.error = error instanceof Error ? error.message : String(error);
  evidence.finishedAt = new Date().toISOString();
  evidence.totalMs = round(Date.now() - started);
  try { writeFileSync(join(OUT, "run.json"), JSON.stringify(evidence, null, 2) + "\n"); } catch {}
  if (error) {
    console.error(evidence.error);
    console.error(evidence.stderr.slice(0, 1200));
    try { child?.kill("SIGKILL"); } catch {}
    control.close();
    process.exit(1);
  }
};

function call(method, params) {
  const id = ++sequence;
  const record = { name: method, params, startedAt: performance.now() };
  evidence.steps.push(record);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(JSON.stringify(id)); reject(new Error(`${method} timed out`)); }, REQUEST_TIMEOUT_MS);
    pending.set(JSON.stringify(id), { resolve: (frame) => { record.ms = round(performance.now() - record.startedAt); record.frame = frame; resolve(frame); }, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

const deadline = setTimeout(() => finish(new Error("evidence run timed out")), TOTAL_TIMEOUT_MS);
deadline.unref?.();

try {
  const cfg = { localVm: { backend: "lume" } };
  const target = lumeLocalVmTarget(cfg);
  const backend = createLumeLocalVmBackend({ cfg: () => cfg, platform: "darwin" });
  const status = await backend.status(target);
  if (!status.ready) throw new Error(`Lume status is not ready: ${status.problem ?? "no problem given"}`);
  const launch = backend.computerMcp(status, { url: controlUrl, token: "t153-evidence" }, target);
  evidence.adapter = {
    backend: status.backend,
    target: target.key,
    ready: status.ready,
    driver_version: status.driver_version,
    runtime: status.runtime,
    launch,
  };

  child = spawn(launch.command, launch.args, { env: { ...process.env, ...launch.env, NODE_NO_WARNINGS: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  evidence.bridge = { command: launch.command, args: launch.args };
  child.stderr.on("data", (chunk) => { evidence.stderr += chunk.toString(); });
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.trim().startsWith("{")) continue;
      let frame;
      try { frame = JSON.parse(line); } catch { continue; }
      const waiter = pending.get(JSON.stringify(frame.id));
      if (!waiter) continue;
      pending.delete(JSON.stringify(frame.id));
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
    }
  });

  const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t153-evidence", version: "1" } });
  if (!init.result) throw new Error(`initialize failed: ${JSON.stringify(init.error ?? init)}`);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  const list = await call("tools/list", {});
  const tools = list.result?.tools ?? [];
  evidence.tools = { count: tools.length, names: tools.map((tool) => tool.name) };
  if (tools.length !== 62) throw new Error(`expected 62 tools, got ${tools.length}`);

  const recording = await call("tools/call", { name: "start_recording", arguments: { output_dir: "/tmp/omb-evidence", record_video: true, include_accessibility_tree: false } });
  evidence.startRecording = { ms: evidence.steps.at(-1).ms, isError: recording.result?.isError ?? null, structured: recording.result?.structuredContent, text: textOf(recording.result).slice(0, 600) };

  const before = await call("tools/call", { name: "get_desktop_state", arguments: {} });
  const beforeImage = imageOf(before.result);
  if (!beforeImage) throw new Error(`get_desktop_state returned no image: ${textOf(before.result)}`);
  const beforePng = pngInfo(beforeImage);
  if (!beforePng.pngHeader || !beforePng.iend) throw new Error("before PNG is incomplete");
  writeFileSync(join(OUT, "desktop-before.png"), beforePng.buffer);
  evidence.frameBefore = { ms: evidence.steps.at(-1).ms, bytes: beforePng.bytes, pngHeader: beforePng.pngHeader, iend: beforePng.iend, structured: before.result.structuredContent };

  const launched = await call("tools/call", { name: "launch_app", arguments: { bundle_id: "com.apple.TextEdit" } });
  let pid = launched.result?.structuredContent?.pid;
  let windowId = launched.result?.structuredContent?.window_id ?? launched.result?.structuredContent?.windows?.[0]?.window_id;
  evidence.launch = { ms: evidence.steps.at(-1).ms, pid, windowId, isError: launched.result?.isError ?? null, text: textOf(launched.result).slice(0, 600) };

  const windows = await call("tools/call", { name: "list_windows", arguments: { app: "TextEdit" } });
  const textEditWindows = windows.result?.structuredContent?.windows ?? [];
  evidence.listWindows = { count: textEditWindows.length, windows: textEditWindows.map((window) => ({ pid: window.pid, window_id: window.window_id, app_name: window.app_name, title: window.title })) };
  const match = textEditWindows.find((window) => /textedit/i.test(window.app_name ?? "")) ?? textEditWindows[0];
  pid = pid ?? match?.pid;
  windowId = windowId ?? match?.window_id;
  if (!pid) throw new Error("could not find TextEdit's pid");

  const front = await call("tools/call", { name: "bring_to_front", arguments: { pid, ...(windowId ? { window_id: windowId } : {}) } });
  evidence.bringToFront = { ms: evidence.steps.at(-1).ms, pid, windowId, isError: front.result?.isError ?? null, text: textOf(front.result).slice(0, 600) };

  const typed = "DSH T153 Lume real-machine check ✓ 私有桌面";
  let typeCall = await call("tools/call", { name: "type_text", arguments: { pid, ...(windowId ? { window_id: windowId } : {}), text: typed } });
  if (typeCall.result?.isError) {
    typeCall = await call("tools/call", { name: "type_text", arguments: { pid, ...(windowId ? { window_id: windowId } : {}), text: typed, delivery_mode: "foreground" } });
  }
  evidence.typeText = { text: typed, isError: typeCall.result?.isError ?? null, ms: evidence.steps.at(-1).ms, result: textOf(typeCall.result).slice(0, 600) };
  if (typeCall.result?.isError) throw new Error(`type_text failed: ${textOf(typeCall.result)}`);

  await new Promise((resolve) => setTimeout(resolve, 500));
  const after = await call("tools/call", { name: "get_desktop_state", arguments: {} });
  const afterImage = imageOf(after.result);
  if (!afterImage) throw new Error("after get_desktop_state returned no image");
  const afterPng = pngInfo(afterImage);
  if (!afterPng.pngHeader || !afterPng.iend) throw new Error("after PNG is incomplete");
  writeFileSync(join(OUT, "desktop-after.png"), afterPng.buffer);
  evidence.frameAfter = { ms: evidence.steps.at(-1).ms, bytes: afterPng.bytes, pngHeader: afterPng.pngHeader, iend: afterPng.iend, changedBytesVsBefore: !afterPng.buffer.equals(beforePng.buffer) };

  const windowState = await call("tools/call", { name: "get_window_state", arguments: { pid, ...(windowId ? { window_id: windowId } : {}), query: "DSH T153" } });
  const windowStateText = textOf(windowState.result);
  evidence.windowState = { ms: evidence.steps.at(-1).ms, isError: windowState.result?.isError ?? null, containsTypedText: windowStateText.includes("DSH T153"), textHead: windowStateText.slice(0, 1200) };

  await new Promise((resolve) => setTimeout(resolve, 1500));
  const stopped = await call("tools/call", { name: "stop_recording", arguments: {} });
  evidence.stopRecording = { ms: evidence.steps.at(-1).ms, isError: stopped.result?.isError ?? null, structured: stopped.result?.structuredContent, text: textOf(stopped.result).slice(0, 900) };
  await new Promise((resolve) => setTimeout(resolve, 4000));

  finish(null);
} catch (error) {
  finish(error);
}

clearTimeout(deadline);
child.stdin.end();
await new Promise((resolve) => child.once("close", resolve));
await new Promise((resolve) => control.close(resolve));

try {
  const find = execFileSync("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "lume@192.168.64.2", "ls -1 /tmp/omb-evidence/recording.mp4 2>/dev/null || find /tmp/omb-evidence -name recording.mp4 -type f | head -1"], { encoding: "utf8" }).trim();
  if (find) {
    const b64 = execFileSync("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "lume@192.168.64.2", `base64 -i ${find}`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const video = Buffer.from(b64, "base64");
    writeFileSync(join(OUT, "operation-recording.mp4"), video);
    evidence.video = { guestPath: find, bytes: video.length };
  }
} catch (error) {
  evidence.videoError = error instanceof Error ? error.message : String(error);
}
writeFileSync(join(OUT, "operation.json"), JSON.stringify(evidence, null, 2) + "\n");
console.log(JSON.stringify({
  ok: evidence.ok,
  adapter: { backend: evidence.adapter?.backend, ready: evidence.adapter?.ready, driver: evidence.adapter?.driver_version, launch: evidence.adapter?.launch },
  tools: evidence.tools?.count,
  initMs: evidence.steps[0]?.ms,
  toolsMs: evidence.steps[1]?.ms,
  frameBeforeMs: evidence.frameBefore?.ms,
  launchMs: evidence.launch?.ms,
  bringToFrontMs: evidence.bringToFront?.ms,
  frameAfterMs: evidence.frameAfter?.ms,
  typeTextMs: evidence.typeText?.ms,
  typedTextVisible: evidence.windowState?.containsTypedText,
  beforeBytes: evidence.frameBefore?.bytes,
  afterBytes: evidence.frameAfter?.bytes,
  pngIend: [evidence.frameBefore?.iend, evidence.frameAfter?.iend],
  totalMs: evidence.totalMs,
  video: evidence.video ?? null,
  videoError: evidence.videoError ?? null,
  stderr: evidence.stderr.slice(0, 400),
}, null, 2));
