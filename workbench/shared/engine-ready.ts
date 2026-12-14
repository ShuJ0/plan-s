/** Whether an engine has what a bot needs to run it, without touching React: an installed CLI whose account is known
 * (or a custom endpoint someone configured), and at least one model to call.
 *
 * Shared because the chat gate, the welcome and the engine library must agree on what "usable" means: a status check
 * that could not finish (`unverified`) is not a usable sign-in, and an engine still listing its models is not ready.
 */

export interface EngineReadiness {
  driverKind: string;
  access?: string;
  snapshot: {
    state: "available" | "unavailable" | "unknown";
    authenticated?: boolean;
    /** Found installed, but its checks could not finish: its sign-in is not known yet. */
    unverified?: true;
  };
  models?: {
    default?: string;
    options?: ReadonlyArray<{ id?: string }>;
  };
}

/** Installed and signed in (or a custom endpoint), with nothing left to confirm. */
export function engineReady(instance: EngineReadiness): boolean {
  // Only found installed while its checks could not finish: its sign-in is not known yet.
  if (instance.snapshot.unverified === true) return false;
  if (instance.driverKind === "clineAgent") {
    return instance.snapshot.state === "available" && instance.snapshot.authenticated === true;
  }
  return instance.snapshot.state === "available" &&
    (instance.access === "custom" || instance.snapshot.authenticated !== false);
}

/** Ready, and offering at least one model: an engine still listing its models cannot run a bot yet. */
export function engineRuns(instance: EngineReadiness): boolean {
  if (!engineReady(instance)) return false;
  const models = instance.models;
  return Boolean(models?.default?.trim() || models?.options?.some((option) => option.id?.trim()));
}

/** At least one engine on this machine can run a bot now. */
export function hasUsableEngine(instances: readonly EngineReadiness[]): boolean {
  return instances.some(engineRuns);
}
