import { userError } from "../user-errors.ts";
import { clearNotificationLog, markNotificationLogRead, recentNotificationLog } from "../message-db.ts";
import type { NotificationLogEntry } from "../../shared/notification.ts";
import { ownerOrAdmin, type RequestAuth } from "../request-auth.ts";
import type { RouteEntry } from "./table.ts";

/** Whether an entry is in one request's list; `reader` is the person whose own read marks it reads and writes (a Team
 * Cloud: `read_by` on the feed's row, never sent; a mark made before stays read), absent where an entry has one mark. */
export type NotificationListing = ((entry: NotificationLogEntry) => boolean) & { reader?: string };

/** Opening a conversation reads the notifications its opener's list shows, so every open app of theirs drops them too:
 * on a Team Cloud only the opener's. */
export function readThreadNotifications(threadId: string, broadcast: (payload: Record<string, unknown>, options?: { person?: string }) => void,
  listed: NotificationListing): void {
  const { reader } = listed;
  const ids = recentNotificationLog(undefined, reader).filter((entry) => entry.threadId === threadId && !entry.read && listed(entry)).map((entry) => entry.id);
  if (!ids.length) return;
  const payload = { kind: "notifications.read", threadId, ids };
  if (reader === undefined) {
    markNotificationLogRead(ids);
    broadcast(payload);
  } else {
    markNotificationLogRead(ids, reader);
    broadcast(payload, { person: reader });
  }
}

/** Whether a notification is in a request's own list. `shown`: on a Team Cloud another person's private chat's
 * notifications are theirs alone, an admin's list included. `reaches`: an ask only its person. `reader`: on a Team Cloud
 * the person signed in, whose read marks are their own. */
export function notificationListedFor(shown: (auth: RequestAuth) => (threadId: string) => boolean = () => () => true,
  reaches: (auth: RequestAuth, entry: NotificationLogEntry) => boolean = () => true,
  reader: (auth: RequestAuth) => string | null = () => null) {
  return (auth: RequestAuth): NotificationListing => {
    const seen = shown(auth);
    const admin = ownerOrAdmin(auth);
    const person = reader(auth);
    const listed = (entry: NotificationLogEntry) => (entry.kind !== "spend" || admin) && (!entry.threadId || seen(entry.threadId)) && reaches(auth, entry);
    return person === null ? listed : Object.assign(listed, { reader: person });
  };
}

export type NotificationListed = ReturnType<typeof notificationListedFor>;

const FEED = "/api/notifications";
const READ_ALL = "/api/notifications/read-all";
const CLEAR = "/api/notifications/clear";
const ONE_READ = /^\/api\/notifications\/([\w-]+)\/read$/;

export function createNotificationRoutes(deps: {
  recent(reader?: string): NotificationLogEntry[];
  markRead(ids: readonly string[], reader?: string): void;
  clear(ids: readonly string[], reader?: string): void;
} = {
  recent: (reader) => recentNotificationLog(undefined, reader),
  markRead: markNotificationLogRead,
  clear: clearNotificationLog,
}, listed: NotificationListed = notificationListedFor()): RouteEntry[] {
  const visible = (listing: NotificationListing) => deps.recent(listing.reader).filter(listing);
  const markRead = (ids: string[], reader: string | undefined) => (reader === undefined ? deps.markRead(ids) : deps.markRead(ids, reader));
  const clear = (ids: string[], reader: string | undefined) => (reader === undefined ? deps.clear(ids) : deps.clear(ids, reader));
  return [
    {
      method: "GET",
      path: FEED,
      handler: async ({ res, auth, json }) => {
        return json(res, 200, { notifications: visible(listed(auth)) });
      },
    },
    {
      method: "POST",
      path: READ_ALL,
      handler: async ({ res, auth, json }) => {
        const listing = listed(auth);
        const unread = visible(listing).filter((entry) => !entry.read).map((entry) => entry.id);
        if (unread.length) markRead(unread, listing.reader);
        return json(res, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: CLEAR,
      handler: async ({ res, url, auth, json }) => {
        const listing = listed(auth);
        const raw = url.searchParams.get("before");
        const before = raw === null ? Infinity : Number(raw);
        if (raw !== null && !Number.isFinite(before)) return json(res, 400, { error: "before must be a time in milliseconds" });
        const ids = visible(listing).filter((entry) => entry.at < before).map((entry) => entry.id);
        if (ids.length) clear(ids, listing.reader);
        return json(res, 200, { ok: true });
      },
    },
    {
      method: "POST",
      path: ONE_READ,
      handler: async ({ res, auth, json }, match) => {
        const listing = listed(auth);
        if (!visible(listing).some((entry) => entry.id === match![1])) return json(res, 404, userError("serverError.notification.missing"));
        markRead([match![1]!], listing.reader);
        return json(res, 200, { ok: true });
      },
    },
  ];
}
