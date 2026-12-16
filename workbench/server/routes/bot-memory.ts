// Hindsight-only memory routes. Legacy memory files are frozen read-only and no route here writes them.
import type { MemoryRuntime } from "../memory/runtime.ts";
import type { RequestAuth } from "../request-auth.ts";
import { isHindsightRuntime } from "../memory/runtime-guard.ts";
import { PASS, type RouteEntry, type RouteEntryHandler } from "./table.ts";

export interface BotMemoryRouteDeps {
  bot(id: string): { id: string; memoryEnabled?: boolean } | null | undefined;
  memoryRuntime: MemoryRuntime;
  /** Team Cloud only: the signed-in person's own layer id for `/memory/mine`. */
  ownLayer?(auth: RequestAuth, botId: string): string | null;
  /** The user bank that holds this request's About me / learned facts (personal: user-owner; Team: the member's own). */
  learnedBank?(auth: RequestAuth): string;
}

const FROZEN = "Legacy memory files are frozen read-only; long-term memory is managed by Hindsight through the memory tools.";

const EMPTY_OVERVIEW = {
  workspacePath: "",
  text: "",
  truncated: false,
  index: { lines: 0, bytes: 0, maxLines: 0, maxBytes: 0, loadedLines: 0, loadedBytes: 0, truncated: false, hash: "" },
  topics: [],
  logs: [],
};

export function createBotMemoryRoutes(deps: BotMemoryRouteDeps): RouteEntry[] {
  const frozen: RouteEntryHandler = async ({ res, json }) => { json(res, 410, { error: FROZEN, code: "frozen" }); };
  const overview = (botId: string, layer?: string) => ({
    ...EMPTY_OVERVIEW,
    botId: layer ?? botId,
    backend: "hindsight" as const,
    ...(layer ? { layer } : {}),
    status: isHindsightRuntime(deps.memoryRuntime) ? deps.memoryRuntime.status() : null,
  });
  return [
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory$/,
      handler: async ({ res, json }, match) => {
        const bot = deps.bot(match![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, overview(bot.id));
      },
    },
    { method: "PUT", path: /^\/api\/bots\/([\w-]+)\/memory$/, handler: frozen },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/memory\/reviewed$/, handler: frozen },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/file$/,
      handler: async ({ res, json }, match) => {
        const bot = deps.bot(match![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { path: "MEMORY.md", text: "", hash: "", exists: false, frozen: true });
      },
    },
    { method: ["PUT", "DELETE"], path: /^\/api\/bots\/([\w-]+)\/memory\/file$/, handler: frozen },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine$/,
      handler: async ({ res, auth, json }, match) => {
        const bot = deps.bot(match![1]);
        const layer = bot ? deps.ownLayer?.(auth, bot.id) ?? null : null;
        if (!layer) return json(res, 404, { error: "no such bot" });
        return json(res, 200, overview(bot!.id, layer));
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/,
      handler: async ({ res, auth, json }, match) => {
        const bot = deps.bot(match![1]);
        const layer = bot ? deps.ownLayer?.(auth, bot.id) ?? null : null;
        if (!layer) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { path: "MEMORY.md", text: "", hash: "", exists: false, frozen: true });
      },
    },
    { method: ["PUT", "DELETE"], path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/, handler: frozen },
    {
      method: "*",
      path: /^\/api\/bots\/([\w-]+)\/memory\/mine\/file$/,
      handler: async ({ res, auth, json }, match) => {
        if (!(deps.bot(match![1]) && deps.ownLayer?.(auth, match![1]))) return json(res, 404, { error: "no such bot" });
        return PASS;
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/thread\/([\w-]+)$/,
      handler: async ({ res, json }, match) => {
        const bot = deps.bot(match![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { path: `memory/threads/${match![2]}.md`, text: "", hash: "", exists: false, scoped: false, frozen: true });
      },
    },
    { method: ["PUT", "DELETE"], path: /^\/api\/bots\/([\w-]+)\/memory\/thread\/([\w-]+)$/, handler: frozen },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/journal$/,
      handler: async ({ res, json }, match) => {
        if (!deps.bot(match![1])) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { entries: [], backend: "hindsight" });
      },
    },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/memory\/journal\/([\w-]+)\/revert$/, handler: frozen },
    {
      method: "GET",
      path: "/api/profile/learned",
      handler: async ({ res, json, auth }) => {
        const bank = deps.learnedBank?.(auth) ?? "user-owner";
        return json(res, 200, { learned: await deps.memoryRuntime.listLearned(bank) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/profile\/learned\/([\w-]+)\/remove$/,
      handler: async ({ res, json, auth }, match) => {
        const bank = deps.learnedBank?.(auth) ?? "user-owner";
        const id = decodeURIComponent(match![1]!);
        const result = await deps.memoryRuntime.removeLearned(id, bank);
        if (!result.ok) return json(res, 404, { error: result.error ?? "no such learned fact", aboutMe: result.aboutMe, learned: result.learned });
        return json(res, 200, { aboutMe: result.aboutMe, learned: result.learned });
      },
    },
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/memory\/upkeep$/,
      handler: async ({ res, json }, match) => {
        const bot = deps.bot(match![1]);
        if (!bot) return json(res, 404, { error: "no such bot" });
        return json(res, 200, { enabled: false, backend: "hindsight", modelSteps: false, ...(isHindsightRuntime(deps.memoryRuntime) ? { status: deps.memoryRuntime.status() } : {}) });
      },
    },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/memory\/tidy$/, handler: frozen },
    { method: "POST", path: /^\/api\/bots\/([\w-]+)\/memory\/open$/, handler: frozen },
  ];
}
