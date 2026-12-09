import type { ConfigStatus } from "./config-status";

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

export interface ConfigRequest {
  method: ConfigWriteMethod;
  body: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type ConfigSend = (path: string, init?: ConfigRequest) => Promise<ConfigStatus>;
export type ConfigDispatch = (action: { type: "configStatus"; config: ConfigStatus }) => void;

/** Reads the config the server holds. A read dispatches nothing. */
export function fetchConfig(send: ConfigSend): Promise<ConfigStatus> {
  return send("/api/config");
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

/** Sends one config write and dispatches the status the server confirmed. */
export async function writeConfig(send: ConfigSend, dispatch: ConfigDispatch, request: ConfigWriteRequest): Promise<ConfigStatus> {
  const config = await submitConfig(send, request);
  dispatch({ type: "configStatus", config });
  return config;
}
