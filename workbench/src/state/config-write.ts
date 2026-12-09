import { useCallback, useRef, useState } from "react";
import { api, type Action, type ConfigStatus } from "./store";
import { useStoreDispatch } from "./store-select";

export type ConfigWriteMethod = "PUT" | "PATCH";

export interface ConfigWriteRequest {
  patch: Record<string, unknown>;
  method?: ConfigWriteMethod;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ConfigWriteOptions {
  /** Refuse a second write while one is in flight. */
  dedupe?: boolean;
  /** Clear a previous failure when the next write starts; false keeps it until the write succeeds. */
  clearErrorOnStart?: boolean;
  /** The row's own failure copy; defaults to the error's message. */
  errorText?: (cause: unknown) => string;
}

export interface ConfigWriter {
  save(request: ConfigWriteRequest): Promise<ConfigStatus | null>;
  saving: boolean;
  error: string | null;
  clearError(): void;
}

interface ConfigRequest {
  method: ConfigWriteMethod;
  body: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

type ConfigSend = (path: string, init?: ConfigRequest) => Promise<ConfigStatus>;
type ConfigDispatch = (action: Extract<Action, { type: "configStatus" }>) => void;

const storeSend: ConfigSend = (path, init) => init === undefined ? api<ConfigStatus>(path) : api<ConfigStatus>(path, init);

/** Reads the config the server holds. A read dispatches nothing. */
export function fetchConfig(send: ConfigSend): Promise<ConfigStatus> {
  return send("/api/config");
}

/** Reads the config the server holds through the store's api. */
export function readConfig(): Promise<ConfigStatus> {
  return fetchConfig(storeSend);
}

function writeRequest(request: ConfigWriteRequest): ConfigRequest {
  return {
    method: request.method ?? "PUT",
    body: JSON.stringify(request.patch),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  };
}

/** Sends one config write and returns what the server confirmed; a transport write dispatches nothing. */
export function submitConfig(send: ConfigSend, request: ConfigWriteRequest): Promise<ConfigStatus> {
  return send("/api/config", writeRequest(request));
}

/** Saves one config write through the store's api; the caller decides what to dispatch. */
export function sendConfig(request: ConfigWriteRequest): Promise<ConfigStatus> {
  return submitConfig(storeSend, request);
}

/** Sends one config write and dispatches the status the server confirmed. */
export async function writeConfig(send: ConfigSend, dispatch: ConfigDispatch, request: ConfigWriteRequest): Promise<ConfigStatus> {
  const config = await submitConfig(send, request);
  dispatch({ type: "configStatus", config });
  return config;
}

/** The write lifecycle a settings row shares: saving, failure text and the authoritative configStatus. */
export function useConfigWrite(options: ConfigWriteOptions = {}): ConfigWriter {
  const dispatch = useStoreDispatch();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const { dedupe = false, clearErrorOnStart = true, errorText } = options;
  const clearError = useCallback(() => setError(null), []);
  const save = useCallback(async (request: ConfigWriteRequest) => {
    if (dedupe && inFlight.current) return null;
    inFlight.current = true;
    setSaving(true);
    if (clearErrorOnStart) setError(null);
    try {
      const config = await writeConfig((path, init) => api<ConfigStatus>(path, init), dispatch, request);
      setError(null);
      return config;
    } catch (cause) {
      setError(errorText ? errorText(cause) : cause instanceof Error ? cause.message : "Could not save the setting.");
      return null;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }, [dispatch, dedupe, clearErrorOnStart, errorText]);
  return { save, saving, error, clearError };
}