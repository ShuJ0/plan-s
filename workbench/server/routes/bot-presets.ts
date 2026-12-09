import { listBotPresets, ORG_PRESET_REMOVE_MESSAGE, PRESET_UNAVAILABLE_MESSAGE, type OrgInstallStatus, type PresetStore } from "../presets.ts";
import { type RouteEntry } from "./table.ts";

export interface BotPresetRouteDeps {
  presets: Pick<PresetStore, "list" | "resolve" | "removeFilePreset">;
  orgStatuses(): ReadonlyMap<string, OrgInstallStatus>;
}

export function createBotPresetRoutes(deps: BotPresetRouteDeps): RouteEntry[] {
  return [
    {
      method: "GET",
      path: "/api/bot-presets",
      handler: async ({ res, json }) => {
        return json(res, 200, { presets: listBotPresets(deps.presets, deps.orgStatuses()) });
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/bot-presets\/([\w-]+)$/,
      handler: async ({ res, json }, m) => {
    const removed = deps.presets.removeFilePreset(m![1]!);
    if (removed === "not_found") return json(res, 404, { error: PRESET_UNAVAILABLE_MESSAGE });
    if (removed === "organization") return json(res, 409, { error: ORG_PRESET_REMOVE_MESSAGE });
    return json(res, 200, { ok: true });
      },
    },
  ];
}
