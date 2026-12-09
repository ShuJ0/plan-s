import { api } from "../api";
import { claudeSignInWay } from "@/lib/claude-sign-in";
import { t } from "@/lib/i18n";
import type { Action } from "../store";

export interface SettingsHandlerDeps {
  rawDispatch: (action: Action) => void;
}

export interface SettingsHandlers {
  refreshInstances: (options?: { reportErrors?: boolean; cached?: boolean }) => Promise<void>;
  refreshModels: (instanceId: string) => Promise<void>;
}

/** Engine status and model lists for the settings pages. */
export function createSettingsHandlers(deps: SettingsHandlerDeps): SettingsHandlers {
  const { rawDispatch } = deps;
  const instanceProbes = new Map<string, Promise<void>>();

  const refreshInstances = async (options?: { reportErrors?: boolean; cached?: boolean }) => {
    const path = options?.cached ? "/api/instances" : "/api/instances?fresh=1", probes = instanceProbes;
    const probe = probes.get(path) ?? api(path, { timeoutMs: 120_000 }).then(({ instances, claudeSignIn }) => {
      if (!Array.isArray(instances)) throw new Error(t("engineSetup.invalidStatus"));
      rawDispatch({ type: "instances", instances, claudeSignIn: claudeSignInWay(claudeSignIn) });
    });
    probes.set(path, probe);
    await probe.catch((error) => { if (options?.reportErrors) throw error; })
      .finally(() => { if (probes.get(path) === probe) probes.delete(path); });
  };

  const refreshModels = async (instanceId: string) => {
    const { instances } = await api(`/api/instances/${encodeURIComponent(instanceId)}/refresh-models`, {
      method: "POST",
    });
    rawDispatch({ type: "instances", instances });
  };

  return { refreshInstances, refreshModels };
}
