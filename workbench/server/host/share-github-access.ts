// Which GitHub connection a template's private import or repository publish uses: the team's (or this computer's) own.
// Security: the team's Rules apply as they do to a bot's app calls, and the relay goes to the connected-apps service from
// here, so no token reaches the app or a model.
import type * as Composio from "../composio.ts";
import type { AppConfig } from "../config.ts";
import { CONNECT_GITHUB, type GithubConnection } from "../share-github-repo.ts";

export interface ShareGithubAccessDeps {
  cfg(): AppConfig;
  composio: Pick<typeof Composio, "configured" | "connectedServices" | "relayMcp">;
  /** Why the team's Rules refuse an app; null when they allow it. */
  appRefusal(slug: string): string | null;
}

const APP = "github";

export function createShareGithubAccess(deps: ShareGithubAccessDeps) {
  /** The connection for `person` (the request's or the turn's; null for none). */
  return async function githubConnection(_person: string | null): Promise<GithubConnection> {
    const refused = deps.appRefusal(APP);
    if (refused) return { ok: false, reason: "refused", message: refused };
    const cfg = deps.cfg();
    if (!deps.composio.configured(cfg)) return { ok: false, reason: "not_connected", message: CONNECT_GITHUB };
    let state;
    try {
      state = (await deps.composio.connectedServices(cfg))[APP];
    } catch {
      return { ok: false, reason: "unavailable", message: "Apps can't be reached right now. Try again in a few minutes." };
    }
    const active = (state?.accounts ?? []).filter((account) => /^active$/i.test(account.status));
    if (!state?.connected || !active.length) return { ok: false, reason: "not_connected", message: CONNECT_GITHUB };
    return {
      ok: true,
      ...(active.length > 1 ? { account: active[0]!.id } : {}),
      relay: (payload, session, signal) => deps.composio.relayMcp(cfg, payload as never, session, undefined, signal),
    };
  };
}
export type ShareGithubAccess = ReturnType<typeof createShareGithubAccess>;
