import type { SkillShareRecord } from "../../shared/skill-request.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RouteEntry } from "./table.ts";

export interface SkillShareRouteDeps {
  enabled(): boolean;
  botExists(botId: string): boolean;
  cardRefusal(auth: RequestAuth, threadId: string, requestId: string): string | null;
  shareFromReceipt(threadId: string, requestId: string): { ok: true; shared: SkillShareRecord } | { ok: false; status: number; error: string };
  shareFromBot(botId: string, name: string): SkillShareRecord | { error: string };
}

export function createSkillShareRoutes(deps: SkillShareRouteDeps): RouteEntry[] {
  return [{
    method: "POST",
    path: /^\/api\/threads\/([\w-]+)\/share-skill$/,
    handler: async ({ req, res, auth, json, readBody }, match) => {
      const threadId = match![1];
      if (!deps.enabled()) return json(res, 404, { error: "sharing learned skills is not enabled" });
      const body = await readBody(req);
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      if (!requestId) return json(res, 400, { error: "requestId is required" });
      const refusal = deps.cardRefusal(auth, threadId, requestId);
      if (refusal) return json(res, 403, { error: refusal });
      const result = deps.shareFromReceipt(threadId, requestId);
      if (!result.ok) return json(res, result.status, { error: result.error });
      return json(res, 200, { ok: true, shared: result.shared });
    },
  }, {
    method: "POST",
    path: /^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/share$/,
    handler: async ({ res, json }, match) => {
      const [, botId, name] = match!;
      if (!deps.enabled()) return json(res, 404, { error: "sharing learned skills is not enabled" });
      if (!deps.botExists(botId)) return json(res, 404, { error: "no such bot" });
      const shared = deps.shareFromBot(botId, name);
      if ("error" in shared) return json(res, 422, { error: shared.error });
      return json(res, 200, { ok: true, shared });
    },
  }];
}
