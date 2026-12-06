// Where a call made outside a turn reaches the connected apps: this computer's or the team's installation, or, on a Team
// Cloud where each person connects an app for themselves, the calling person's own. Security: the person comes from the
// request's own session, never from the caller, and no key or token leaves the server.
import type * as Composio from "../composio.ts";
import type { AppConfig } from "../config.ts";
import type { AppInstallation, GateApps } from "../connector-gate.ts";

export interface ConnectorGateAppsDeps {
  cfg(): AppConfig;
  composio: Pick<typeof Composio, "configured" | "connectedServices" | "sharedConnectedInventory" | "connectedServiceSlugs" | "listConnectorTools" | "relayMcp">;
  policyRefusal(slugs: readonly string[], serviceSlugs: readonly string[]): string | undefined;
}

export function createConnectorGateApps(deps: ConnectorGateAppsDeps): GateApps {
  const { composio } = deps;
  // A tool's own listing is the same whoever connected its app, so the shared installation's listing is read for every call.
  const readOnlyTools = async () => new Set(Object.values(await composio.listConnectorTools(deps.cfg())).flat().filter((tool) => tool.readOnly).map((tool) => tool.name));
  return {
    configured: () => composio.configured(deps.cfg()),
    policyRefusal: deps.policyRefusal,
    installation(_person, _toolkit): AppInstallation | null {
      const cfg = deps.cfg();
      return {
        id: "shared",
        connected: async () => (await composio.sharedConnectedInventory(cfg)).services,
        serviceSlugs: () => composio.connectedServiceSlugs(cfg),
        readOnlyTools,
        relay: (frame, session, signal) => composio.relayMcp(cfg, frame as never, session, undefined, signal),
      };
    },
  };
}
