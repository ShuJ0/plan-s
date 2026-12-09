import type { Dispatch } from "react";
import type { Action, AppState } from "./store";
import { sameFields, useStoreDispatch, useStoreSelector } from "./store-select";

/** The settings domain: the configuration the app reads and writes. */
export interface SettingsStore {
  config: AppState["config"];
  instances: AppState["instances"];
  dispatch: Dispatch<Action>;
}

export function useSettingsStore(): SettingsStore {
  const state = useStoreSelector((state) => ({ config: state.config, instances: state.instances }), sameFields);
  const dispatch = useStoreDispatch();
  return { ...state, dispatch };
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

/** The chat domain: the open thread, and the bots and rooms it draws. */
export interface ChatStore {
  forkPanel: AppState["forkPanel"];
  bots: AppState["bots"];
  groups: AppState["groups"];
  activeView: AppState["activeView"];
  selectedId: string;
  dispatch: Dispatch<Action>;
}

export function useChatStore(): ChatStore {
  const state = useStoreSelector(
    (s) => ({ forkPanel: s.forkPanel, bots: s.bots, groups: s.groups, activeView: s.activeView, selectedId: s.selectedId }),
    sameFields,
  );
  const dispatch = useStoreDispatch();
  return { ...state, dispatch };
}

/** The desktop domain: the computer panel's holds and the sign-in it opens. */
export interface DesktopStore {
  computerControl: AppState["computerControl"];
  signInFocus: AppState["signInFocus"];
  dispatch: Dispatch<Action>;
}

export function useDesktopStore(): DesktopStore {
  const state = useStoreSelector(
    (s) => ({ computerControl: s.computerControl, signInFocus: s.signInFocus }),
    sameFields,
  );
  const dispatch = useStoreDispatch();
  return { ...state, dispatch };
}