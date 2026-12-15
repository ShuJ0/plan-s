import { createRequire } from "node:module";
import { join } from "node:path";
import { errorFields, normalizeValue, readJson } from "./shared.ts";

type BridgeContract = { releases: string[]; paths: string[]; remoteSafe: string[] };

const require = createRequire(import.meta.url);
const preloadCache = new Map<string, string>();

const LISTENER_EVENTS: Record<string, { channel: string; payload: unknown[] }> = {
  onCapabilitiesChanged: { channel: "desktop:capabilities-changed", payload: [{ desktop: true }] },
  onChatLink: { channel: "chat:open", payload: ["/threads/thread-1"] },
  onPackageInstall: { channel: "package:install", payload: ["https://example.test/package.wb"] },
  onSpeechTranscript: { channel: "speech:transcript", payload: [{ text: "probe" }] },
  onSpeechEnd: { channel: "speech:end", payload: [{ reason: "stopped" }] },
  "desktopLanguage.onChange": { channel: "desktop-language:changed", payload: ["zh-CN"] },
  "desktopViewer.onState": { channel: "desktop-viewer:state", payload: [{ viewerId: "viewer-1", state: "open" }] },
  "desktopWorkspace.onState": { channel: "desktop-workspace:state", payload: [{ workspaceId: "workspace-1", open: true }] },
  "environments.onStatus": { channel: "environments:status-changed", payload: [] },
  "environments.onOpenSettings": { channel: "workspaces:open-settings", payload: ["computer-1"] },
  "rail.onFramed": { channel: "rail:framed", payload: [true] },
  "rail.onSkin": { channel: "rail:skin", payload: ["midnight"] },
  "rail.onState": { channel: "rail:state", payload: [{ available: true, hidden: false }] },
  "updater.onState": { channel: "update:state", payload: [{ status: "idle" }] },
  "windowControls.onMaximizedChanged": { channel: "window:maximized-changed", payload: [true] },
  "workspaces.onChanged": { channel: "workspaces:changed", payload: [] },
};

const INPUTS: Record<string, unknown[]> = {
  "alwaysOnHome.set": [true],
  "androidDevice.input": ["serial-1", { type: "tap", x: 1, y: 2 }],
  "applySkin": ["midnight"],
  "approvals.setMode": ["bot-1", "full", { requestId: "req-1" }],
  callActive: [true],
  "companion.browserControl": ["device-1", true],
  "companion.cloudDesktop": ["device-1", true],
  "companion.pairing": [true, "token-1"],
  "companion.revoke": ["device-1"],
  "companion.start": [["route-a", "route-b"]],
  "companionAccount.requestCode": ["user@example.test"],
  "companionAccount.verifyCode": ["user@example.test", "123456"],
  confirm: ["Probe dialog"],
  copyText: ["probe text"],
  "computerSharing.save": ["computer-1", { mode: "read" }],
  "desktopAnalytics.set": [true],
  "desktopLanguage.set": ["zh-CN"],
  "desktopLanguage.shown": ["zh-CN"],
  "desktopNotices.seen": ["notice-1"],
  "desktopViewer.close": ["viewer-1"],
  "desktopViewer.open": ["viewer-1", "title-1", "https://example.test"],
  "desktopWorkspace.close": ["workspace-1"],
  "desktopWorkspace.layout": ["workspace-1", { x: 1 }],
  "desktopWorkspace.open": ["workspace-1"],
  "desktopWorkspace.setInteractive": ["workspace-1", true],
  "environments.addFromLink": ["https://example.test", "probe-link"],
  "environments.create": ["probe-place", "/tmp/probe-data"],
  "environments.forget": ["place-1", true],
  getPathForFile: [{ name: "probe.txt" }],
  "openAtLogin.set": [true],
  openExternal: ["https://example.test"],
  openFolder: ["/probe/folder"],
  openHtmlInBrowser: ["<html><body>probe</body></html>", "probe"],
  openInstallTerminal: ["bot-1"],
  openLogsFolder: [],
  permOpenSettings: ["microphone"],
  pickFolder: ["probe"],
  "rail.drawsFrame": [true],
  "rail.expand": [true],
  "rail.setHidden": [true],
  "remoteClient.pair": ["https://example.test", "123456"],
  revealInFolder: ["/probe/folder/file.txt"],
  "routines.keepAwake": [true],
  saveFile: [{ name: "probe.txt", data: "probe" }],
  setCredential: ["openai", "key-1", "probe-secret"],
  setUnreadCount: [3],
  speechStart: [{ language: "en" }],
  "talkShortcut.set": [{ enabled: true, key: "Command+Shift+Space" }],
  "updater.setAutomatic": [true],
  "windowFrame.set": [true],
  "workspaces.add": ["computer", "https://example.test", "123456"],
  "workspaces.color": ["blue"],
  "workspaces.local.create": ["New place", "blue"],
  "workspaces.local.edit": ["place-1", { name: "Renamed" }],
  "workspaces.local.remove": ["place-1"],
  "workspaces.menu": [{ from: "howto" }],
  "workspaces.probe": ["https://example.test", "123456"],
  "workspaces.recolor": ["place-1", "blue"],
  "workspaces.rename": ["place-1", "Renamed"],
  "workspaces.settingsMenu": ["general"],
};

function inputFor(path: string): unknown[] {
  if (path === "openAtLogin.set") return [true];
  if (path === "rail.openComputer") return ["general"];
  if (path === "rail.act") return ["plan"];
  if (path === "localControl.enable" || path === "localControl.disable" || path === "localControl.retry" || path === "localControl.status") return [];
  if (path === "updater.check" || path === "updater.install" || path === "updater.seen") return [];
  const fixed = INPUTS[path];
  if (fixed) return fixed;
  if (path.endsWith(".set")) return [true];
  return ["probe-1", "probe-2", "probe-3"];
}

type IpcCall = Record<string, unknown>;

async function captureEntry(workbenchRoot: string, path: string): Promise<Record<string, unknown>> {
  const targetRequire = createRequire(join(workbenchRoot, "electron/preload.cjs"));
  const preloadPath = preloadCache.get(workbenchRoot) ?? targetRequire.resolve("./preload.cjs");
  preloadCache.set(workbenchRoot, preloadPath);
  const electronEntry = targetRequire.resolve("electron");
  const calls: IpcCall[] = [];
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const ipc = {
    on(channel: string, fn: (...args: unknown[]) => void) {
      calls.push({ op: "on", channel });
      const list = handlers.get(channel) ?? [];
      list.push(fn);
      handlers.set(channel, list);
    },
    removeListener(channel: string, fn: (...args: unknown[]) => void) {
      calls.push({ op: "removeListener", channel });
      const list = handlers.get(channel) ?? [];
      handlers.set(channel, list.filter((item) => item !== fn));
    },
    async invoke(channel: string, ...args: unknown[]) {
      const normalized = normalizeValue(args);
      calls.push({ op: "invoke", channel, args: normalized });
      return { ok: true, channel, args: normalized };
    },
    send(channel: string, ...args: unknown[]) {
      calls.push({ op: "send", channel, args: normalizeValue(args) });
    },
    sendSync(channel: string, ...args: unknown[]) {
      calls.push({ op: "sendSync", channel, args: normalizeValue(args) });
      const answers: Record<string, unknown> = {
        "update:offered": true,
        "desktop-analytics:read": true,
        "desktop-language:read": "en",
        "desktop-analytics:id": "probe-install-id",
        "screen:preview-intent": true,
      };
      return answers[channel] ?? null;
    },
  };
  let exposedApi: unknown = null;
  const fakeElectron = {
    ipcRenderer: ipc,
    contextBridge: { exposeInMainWorld: (_name: string, api: unknown) => { exposedApi = api; } },
    webUtils: { getPathForFile: () => "/probe/folder/probe.txt" },
  };
  require.cache[electronEntry] = { id: electronEntry, filename: electronEntry, loaded: true, exports: fakeElectron } as NodeJS.Module;
  delete require.cache[preloadPath];
  const oldArgv = process.argv;
  process.argv = ["node", "electron", "--omb-company-desktop=1", "--omb-app-version=0.1.196"];
  try {
    require(preloadPath);
  } finally {
    process.argv = oldArgv;
  }
  calls.length = 0;
  const value = (path.split(".") as string[]).reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], exposedApi);
  const kind = typeof value === "object" && value !== null ? "namespace" : typeof value === "function" ? "function" : "value";
  const record: Record<string, unknown> = { path, kind };
  if (kind === "namespace") {
    record.keys = Object.keys(value as Record<string, unknown>).sort();
    return record;
  }
  if (kind === "value") {
    const scalar = typeof value === "string" && ["darwin", "linux", "win32"].includes(value) ? "<platform>" : normalizeValue(value);
    record.value = scalar;
    return record;
  }
  const isListener = path in LISTENER_EVENTS || path === "onOpenAppSettings";
  const args = isListener ? [] : inputFor(path);
  record.input = normalizeValue(args);
  const notified: Array<unknown> = [];
  const callback = (...received: unknown[]) => {
    notified.push(normalizeValue(received));
    return "probe-callback-result";
  };
  const callArgs = isListener ? [callback] : args;
  let result: unknown;
  let failed: unknown = null;
  try {
    result = await Promise.race([
      Promise.resolve((value as (...a: unknown[]) => unknown)(...callArgs)),
      new Promise((_, reject) => setTimeout(() => reject(new Error("bridge call timed out")), 100)),
    ]);
  } catch (error) {
    failed = error;
  }
  if (failed !== null) record.error = errorFields(failed);
  else record.result = normalizeValue(result);
  if (isListener) {
    const event = LISTENER_EVENTS[path];
    if (event) {
      for (const handler of handlers.get(event.channel) ?? []) {
        try { handler({}, ...event.payload); }
        catch (error) { notified.push({ error: errorFields(error) }); }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    record.events = normalizeValue(notified);
    if (typeof result === "function") {
      try { (result as () => void)(); record.unsubscribed = true; }
      catch (error) { record.unsubscribeError = errorFields(error).message; }
    }
  }
  record.ipc = normalizeValue(calls);
  return record;
}

export async function recordBridgeGolden(workbenchRoot: string): Promise<Record<string, unknown>> {
  const contract = readJson<BridgeContract>(join(workbenchRoot, "electron/bridge-contract.json"));
  Object.defineProperty(globalThis, "location", { value: { origin: "http://127.0.0.1:3000", pathname: "/" }, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { userActivation: { isActive: true } }, configurable: true });
  const entries: Array<Record<string, unknown>> = [];
  for (const path of contract.paths) entries.push(await captureEntry(workbenchRoot, path));
  return {
    schemaVersion: 1,
    contract: "electron/bridge-contract.json",
    releases: contract.releases,
    entryCount: entries.length,
    entries,
  };
}
