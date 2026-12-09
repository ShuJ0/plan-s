// The store-bound half of config-write: the plain module stays free of the store so the
// store's own graph (store -> window-prefs -> privacy-switches) can use it without a cycle.
import { useCallback, useRef, useState } from "react";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch } from "@/state/store-select";
import {
  fetchConfig,
  submitConfig,
  writeConfig,
  type ConfigSend,
  type ConfigWriteOptions,
  type ConfigWriteRequest,
  type ConfigWriter,
} from "./config-write";

const storeSend: ConfigSend = (path, init) => init === undefined ? api<ConfigStatus>(path) : api<ConfigStatus>(path, init);

/** Reads the config the server holds through the store's api. */
export function readConfig(): Promise<ConfigStatus> {
  return fetchConfig(storeSend);
}

/** Saves one config write through the store's api; the caller decides what to dispatch. */
export function sendConfig(request: ConfigWriteRequest): Promise<ConfigStatus> {
  return submitConfig(storeSend, request);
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
      const config = await writeConfig(storeSend, dispatch, request);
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
