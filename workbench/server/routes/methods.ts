// The Method shelf routes: read the five existing stores, invoke one by its handle without opening a preview board,
// and save a new card as a learned skill after the bot has named it and the person confirms.
import { z } from "zod";

import type { MethodShelf } from "../methods.ts";
import type { VisibleSet } from "../bot-visibility.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { RouteEntry } from "./table.ts";

export interface MethodRouteDeps {
  bot(id: string): { id: string } | null | undefined;
  visibleFor(auth: RequestAuth): Pick<VisibleSet, "bot">;
  shelf: Pick<MethodShelf, "list" | "invoke">;
  draft: {
    create(botId: string, input: { text: string; title?: string }): unknown;
    confirm(botId: string, id: string): unknown;
    cancel(botId: string, id: string): unknown;
  };
}

const draftBody = z.object({ text: z.string().max(60_000), title: z.string().max(200).optional() }).strict();
const DRAFT_ID = /^[A-Za-z0-9_-]{8,80}$/;
const HANDLE = /^[^/]{1,300}$/;
const isFailure = (value: unknown): value is { error: string; status?: number } =>
  typeof value === "object" && value !== null && "error" in value;

export function createMethodRoutes(deps: MethodRouteDeps): RouteEntry[] {
  const findBot = (auth: RequestAuth, id: string) => {
    const bot = deps.bot(id);
    return bot && deps.visibleFor(auth).bot(bot.id) ? bot : null;
  };
  return [
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/methods$/,
      handler: async ({ res, url, auth, json }, match) => {
        const bot = findBot(auth, match![1]!);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const coldOnly = url.searchParams.get("cold") === "1" || url.searchParams.get("filter") === "cold";
        return json(res, 200, deps.shelf.list(bot.id, { coldOnly }));
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/methods\/draft$/,
      handler: async ({ req, res, auth, json, readBody }, match) => {
        const bot = findBot(auth, match![1]!);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const body = draftBody.safeParse(await readBody(req, 100_000));
        if (!body.success) return json(res, 400, { error: "Send the reply text to save; no category is needed." });
        const answer = deps.draft.create(bot.id, body.data);
        if (isFailure(answer)) return json(res, answer.status ?? 422, { error: answer.error });
        return json(res, 201, { draft: answer });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/methods\/draft\/([A-Za-z0-9_-]+)\/(confirm|cancel)$/,
      handler: async ({ res, auth, json }, match) => {
        const bot = findBot(auth, match![1]!);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const id = match![2]!;
        if (!DRAFT_ID.test(id)) return json(res, 400, { error: "Invalid draft id." });
        const answer = match![3] === "confirm" ? deps.draft.confirm(bot.id, id) : deps.draft.cancel(bot.id, id);
        if (isFailure(answer)) return json(res, answer.status ?? 409, { error: answer.error });
        return json(res, match![3] === "confirm" ? 201 : 200, answer as Record<string, unknown>);
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/methods\/([^/]+)\/invoke$/,
      handler: async ({ res, auth, json }, match) => {
        const bot = findBot(auth, match![1]!);
        if (!bot) return json(res, 404, { error: "no such bot" });
        let handle = match![2]!;
        try { handle = decodeURIComponent(handle); } catch { return json(res, 400, { error: "Invalid method handle." }); }
        if (!HANDLE.test(handle)) return json(res, 400, { error: "Invalid method handle." });
        const answer = deps.shelf.invoke(bot.id, handle);
        return json(res, answer.status, answer.body);
      },
    },
  ];
}
