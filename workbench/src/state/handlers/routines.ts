import { api } from "../api";
import type { Action, Bot } from "../store";
import type { ActionHandlers } from "./types";

export interface RoutineHandlerDeps {
  rawDispatch: (action: Action) => void;
  showError: (error: unknown) => void;
  waitForExecutionSettings: (expectedBots: Bot[], threadId?: string) => Promise<void>;
}

/** Routine edits and runs against the routines API. */
export function createRoutineHandlers(deps: RoutineHandlerDeps): ActionHandlers {
  const { rawDispatch, showError, waitForExecutionSettings } = deps;
  return {
    createRoutine: (action) => {
      api("/api/routines", { method: "POST", body: JSON.stringify(action.input) }).catch(showError);
    },
    updateRoutine: (action) => {
      api(`/api/routines/${action.routineId}`, { method: "PATCH", body: JSON.stringify(action.patch) })
        .then(({ routine }) => rawDispatch({ type: "routinePatched", routine }), showError);
    },
    deleteRoutine: (action) => {
      api(`/api/routines/${action.routineId}`, { method: "DELETE" }).catch(showError);
    },
    runRoutine: (action, context) => {
      void waitForExecutionSettings(context.executionBotsBeforeAction)
        .then(() => api(`/api/routines/${action.routineId}/run`, { method: "POST" }))
        .then(({ run }) => action.onStarted?.(run))
        .catch((error) => {
          if (action.onError) action.onError(error);
          else showError(error);
        })
        .finally(() => action.onSettled?.());
    },
    cancelRoutineRun: (action) => {
      api(`/api/routine-runs/${action.runId}/cancel`, { method: "POST" }).catch(showError);
    },
    markRoutineRunSeen: (action) => {
      api(`/api/routine-runs/${action.runId}/seen`, { method: "POST" }).catch(showError);
    },
    markAllRoutineRunsSeen: () => {
      api("/api/routine-runs/seen-all", { method: "POST" }).catch(showError);
    },
  };
}
