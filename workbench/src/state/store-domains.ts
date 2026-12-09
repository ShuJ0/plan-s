import type { Dispatch } from "react";
import type { Action, AppState } from "./store";
import { sameFields, useStoreDispatch, useStoreSelector } from "./store-select";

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
/** The routines domain: what is scheduled, its runs, and whether routines run on My Cloud. */
export interface RoutinesStore {
  routines: AppState["routines"];
  routineRuns: AppState["routineRuns"];
  cloudHome: boolean;
  dispatch: Dispatch<Action>;
}

export function useRoutinesStore(): RoutinesStore {
  const { routines, routineRuns, cloudHome } = useStoreSelector(
    (state) => ({ routines: state.routines, routineRuns: state.routineRuns, cloudHome: state.config?.cloudHome === true }),
    sameFields,
  );
  const dispatch = useStoreDispatch();
  return { routines, routineRuns, cloudHome, dispatch };
}
/** The bots domain: the bots this person can open. */
export interface BotsStore {
  bots: AppState["bots"];
  dispatch: Dispatch<Action>;
}

export function useBotsStore(): BotsStore {
  const bots = useStoreSelector((state) => state.bots);
  const dispatch = useStoreDispatch();
  return { bots, dispatch };
}
