import type { Dispatch } from "react";
import type { Action, AppState } from "./store";
import { useStoreDispatch, useStoreSelector } from "./store-select";

/** The settings domain: the configuration the app reads and writes. */
export interface SettingsStore {
  config: AppState["config"];
  dispatch: Dispatch<Action>;
}

export function useSettingsStore(): SettingsStore {
  const config = useStoreSelector((state) => state.config);
  const dispatch = useStoreDispatch();
  return { config, dispatch };
}
