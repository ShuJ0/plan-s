import type { RouteEntry } from "./table.ts";

export interface SavedStepsRouteDeps {
  bot(id: string): unknown;
  forget(botId: string, recipeId: string): boolean;
}

const RECIPE_ID = /^[\w-]{1,64}$/;

/** Not in CLIENT_ALLOW (server/request-auth.ts): only the owner and admins forget a saved recipe. */
export function createSavedStepsRoutes(deps: SavedStepsRouteDeps): RouteEntry[] {
  return [{
    method: "DELETE",
    path: /^\/api\/bots\/([\w-]+)\/saved-steps\/([^/]+)$/,
    handler: async ({ res, json }, match) => {
      const [, botId, recipeId] = match!;
      if (!deps.bot(botId)) return json(res, 404, { error: "bot not found" });
      if (!RECIPE_ID.test(recipeId)) return json(res, 400, { error: "recipe id must be letters, digits, - or _" });
      return json(res, 200, { forgotten: deps.forget(botId, recipeId) });
    },
  }];
}
