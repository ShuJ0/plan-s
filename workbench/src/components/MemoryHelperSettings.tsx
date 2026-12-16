import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@/components/Select";
import { api } from "@/state/store";
import { sendConfig } from "@/state/config-write-store";

interface HelperStatus {
  mode: "local" | "remote" | "off";
  state: string;
  helperInstalled: boolean;
  helperKind?: "bundle" | "dev";
  helperVersion?: string;
  hindsightVersion?: string;
  dataDir?: string;
  baseUrl?: string;
  tokenConfigured: boolean;
  desiredRunning: boolean;
  apiReady: boolean;
  gatewayReady: boolean;
  gatewayError?: string;
  pid?: number;
  startupMs?: number;
  lastHealthLatencyMs?: number;
  lastHealthAt?: string;
  readyAt?: string;
  lastError?: string;
  restartCount: number;
  crashCount: number;
  autoRestart: boolean;
  logPath?: string;
  versionChanged?: string;
  privacy: string;
  runtime?: { configured: boolean; metrics?: { httpCalls?: number; errors?: number; timeouts?: number } };
}

const fieldCls = "rounded-md border border-edge bg-app px-2 py-1 text-[13px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus";
const buttonCls = "rounded-md border border-edge px-2.5 py-1 text-[13px] font-medium text-ink hover:bg-menu-hover disabled:opacity-50";

/** Local Hindsight runtime helper status, lifecycle, diagnostics, export/delete and privacy. */
export function MemoryHelperSettings() {
  const [status, setStatus] = useState<HelperStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[] | null>(null);
  const [exported, setExported] = useState<{ path: string; bytes: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mode, setMode] = useState<"local" | "remote" | "off">("local");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteToken, setRemoteToken] = useState("");
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await api<HelperStatus>("/api/memory/helper");
      if (!mounted.current) return;
      setStatus(next);
      setMode(next.mode);
      if (next.mode === "remote" && next.baseUrl && !remoteUrl) setRemoteUrl(next.baseUrl);
      setError(null);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [remoteUrl]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2500);
    return () => { mounted.current = false; clearInterval(timer); };
  }, [refresh]);

  const act = async (action: "start" | "stop" | "restart") => {
    setBusy(action);
    try {
      const next = await api<HelperStatus>(`/api/memory/helper/${action}`, { method: "POST", timeoutMs: 180_000 });
      if (mounted.current) { setStatus(next); setError(null); }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const showLogs = async () => {
    setBusy("logs");
    try {
      const answer = await api<{ lines: string[] }>("/api/memory/helper/logs?lines=120");
      if (mounted.current) setLogs(answer.lines);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const exportData = async () => {
    setBusy("export");
    try {
      const answer = await api<{ path: string; bytes: number }>("/api/memory/helper/export", { method: "POST", timeoutMs: 600_000 });
      if (mounted.current) { setExported({ path: answer.path, bytes: answer.bytes }); setError(null); }
      void refresh();
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const deleteData = async () => {
    setBusy("reset");
    try {
      const next = await api<HelperStatus>("/api/memory/helper/reset", { method: "POST", body: JSON.stringify({ confirm: true }), timeoutMs: 300_000 });
      if (mounted.current) { setStatus(next); setConfirmDelete(false); setExported(null); setError(null); }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const saveMode = async () => {
    setBusy("save");
    try {
      const hindsight: Record<string, unknown> = { mode };
      if (mode === "remote") {
        if (remoteUrl.trim()) hindsight.baseUrl = remoteUrl.trim();
        if (remoteToken.trim()) hindsight.token = remoteToken.trim();
      }
      await sendConfig({ patch: { memory: { hindsight } }, timeoutMs: 10_000 });
      if (mounted.current) { setRemoteToken(""); setSavedNote("Saved. Restart Workbench to apply the new memory mode."); setError(null); }
      void refresh();
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const badge = status?.state === "ready" && status.apiReady
    ? "text-success"
    : status?.state === "starting" || status?.state === "restarting"
      ? "text-ink-secondary"
      : "text-danger";

  return (
    <div data-memory-helper="" className="flex flex-col gap-3 px-4 py-3 text-[13px] leading-5 text-ink">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">Local memory runtime</span>
        <span className={badge} data-helper-state={status?.state ?? "loading"}>
          {status ? `${status.state}${status.mode !== "local" ? ` (${status.mode})` : ""}` : "loading…"}
        </span>
        {status?.helperVersion && <span className="text-ink-secondary">helper {status.helperVersion} · Hindsight {status.hindsightVersion}</span>}
        {status?.helperKind === "dev" && <span className="text-ink-secondary">dev fallback</span>}
      </div>
      {status && (
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-[12px] leading-4 text-ink-secondary">
          <dt>API ready</dt><dd>{status.apiReady ? "yes" : "no"}{status.lastHealthLatencyMs !== undefined ? ` · health ${status.lastHealthLatencyMs}ms` : ""}</dd>
          <dt>LLM gateway</dt><dd>{status.gatewayReady ? "ready" : status.gatewayError ?? "not ready"}</dd>
          <dt>Startup</dt><dd>{status.startupMs !== undefined ? `${status.startupMs}ms` : "—"} · restarts {status.restartCount} · crashes {status.crashCount}</dd>
          <dt>Data</dt><dd className="break-all">{status.dataDir ?? "—"}</dd>
          <dt>Loopback endpoint</dt><dd className="break-all">{status.baseUrl ?? "—"} · bearer token {status.tokenConfigured ? "configured" : "missing"}</dd>
          {status.versionChanged && <><dt>Version change</dt><dd>{status.versionChanged} (data kept)</dd></>}
          {status.lastError && <><dt>Last error</dt><dd className="text-danger">{status.lastError}</dd></>}
        </dl>
      )}
      {error && <div role="alert" className="text-danger">{error}</div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonCls} disabled={busy !== null || status?.mode !== "local"} onClick={() => void act("start")}>Start</button>
        <button type="button" className={buttonCls} disabled={busy !== null || status?.mode !== "local"} onClick={() => void act("restart")}>Restart</button>
        <button type="button" className={buttonCls} disabled={busy !== null || status?.mode !== "local"} onClick={() => void act("stop")}>Stop</button>
        <button type="button" className={buttonCls} disabled={busy !== null} onClick={() => void showLogs()}>Show logs</button>
        <button type="button" className={buttonCls} disabled={busy !== null || status?.mode !== "local"} onClick={() => void exportData()}>Export data</button>
        {!confirmDelete ? (
          <button type="button" className={buttonCls} disabled={busy !== null || status?.mode !== "local"} onClick={() => setConfirmDelete(true)}>Delete data…</button>
        ) : (
          <>
            <button type="button" className={`${buttonCls} text-danger`} disabled={busy !== null} onClick={() => void deleteData()}>Confirm delete local memory data</button>
            <button type="button" className={buttonCls} disabled={busy !== null} onClick={() => setConfirmDelete(false)}>Cancel</button>
          </>
        )}
      </div>
      {logs && (
        <pre data-helper-logs="" className="max-h-56 overflow-auto rounded-md border border-edge bg-app p-2 text-[11px] leading-4 text-ink-secondary">{logs.join("\n") || "(no log lines yet)"}</pre>
      )}
      {exported && <div className="break-all text-[12px] text-ink-secondary">Export saved ({exported.bytes} bytes): {exported.path}</div>}
      {status?.privacy && <p data-helper-privacy="" className="text-[12px] leading-4 text-ink-secondary">{status.privacy}</p>}
      <details className="text-[12px] leading-4 text-ink-secondary">
        <summary className="cursor-pointer">Advanced: memory service</summary>
        <div className="mt-2 flex flex-col gap-2">
          <label className="flex items-center gap-2">Mode
            <Select value={mode} onChange={(event) => { setMode(event.target.value as "local" | "remote" | "off"); setSavedNote(null); }}>
              <option value="local">Local helper (default)</option>
              <option value="remote">Remote Hindsight (advanced / team)</option>
              <option value="off">Off</option>
            </Select>
          </label>
          {mode === "remote" && (
            <>
              <label className="flex items-center gap-2">Base URL
                <input className={`${fieldCls} flex-1`} value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="https://hindsight.example" />
              </label>
              <label className="flex items-center gap-2">Bearer token
                <input className={`${fieldCls} flex-1`} type="password" value={remoteToken} onChange={(event) => setRemoteToken(event.target.value)} placeholder="(unchanged)" />
              </label>
            </>
          )}
          <div className="flex items-center gap-2">
            <button type="button" className={buttonCls} disabled={busy !== null} onClick={() => void saveMode()}>Save mode</button>
            {savedNote && <span>{savedNote}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
