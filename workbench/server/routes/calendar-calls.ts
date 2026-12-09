import type { CalendarCall, CalendarCallInput, CalendarCallManager, CalendarCallPatch } from "../calendar-calls.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { GroupRecord } from "../store.ts";
import { type RouteEntry } from "./table.ts";

export interface CalendarCallRouteDeps {
  calls: Pick<CalendarCallManager, "list" | "get" | "create" | "update" | "remove">;
  /** The audience refusal for a roster, worded once in index.ts and shared with room creation. */
  audienceConflict(body: unknown): string | null;
  /** The room a multi-bot call opens. index.ts also uses it when a call is delivered. */
  ensureRoom(call: CalendarCall): GroupRecord;
  /** The room as this caller may see it. */
  roomView(auth: RequestAuth, group: GroupRecord): object;
  messages(threadId: string): unknown[];
}

export function createCalendarCallRoutes(deps: CalendarCallRouteDeps): RouteEntry[] {
  return [
    {
      method: "GET",
      path: "/api/calendar-calls",
      handler: async ({ res, json }) => json(res, 200, { calls: deps.calls.list() }),
    },
    {
      method: "POST",
      path: "/api/calendar-calls",
      handler: async ({ req, res, json, readBody }) => {
      try {
        const body = await readBody(req);
        const conflict = deps.audienceConflict(body);
        if (conflict) return json(res, 400, { error: conflict });
        return json(res, 201, { call: deps.calls.create(body as CalendarCallInput) });
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { status: 400 });
      }
      },
    },
    {
      method: "POST",
      path: /^\/api\/calendar-calls\/([\w-]+)\/room$/,
      handler: async ({ res, auth, json }, calendarCallRoomMatch) => {
      const call = deps.calls.get(calendarCallRoomMatch![1]!);
      if (!call) return json(res, 404, { error: "no such scheduled call" });
      if (call.botIds.length < 2) {
        return json(res, 400, { error: "single-bot events open that bot's chat directly" });
      }
      const group = deps.ensureRoom(call);
      return json(res, 200, { group: { ...deps.roomView(auth, group), messages: deps.messages(group.threadId) } });
      },
    },
    {
      method: "PATCH",
      path: /^\/api\/calendar-calls\/([\w-]+)$/,
      handler: async ({ req, res, json, readBody }, calendarCallMatch) => {
      if (!deps.calls.get(calendarCallMatch![1]!)) return json(res, 404, { error: "no such scheduled call" });
      try {
        const body = await readBody(req);
        const conflict = deps.audienceConflict(body);
        if (conflict) return json(res, 400, { error: conflict });
        return json(res, 200, { call: deps.calls.update(calendarCallMatch![1]!, body as CalendarCallPatch) });
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { status: 400 });
      }
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/calendar-calls\/([\w-]+)$/,
      handler: async ({ res, json }, calendarCallMatch) => {
      return deps.calls.remove(calendarCallMatch![1]!)
        ? json(res, 200, { ok: true })
        : json(res, 404, { error: "no such scheduled call" });
      },
    },
  ];
}
