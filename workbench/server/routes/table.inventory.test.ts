// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { describe, expect, it } from "vitest";

import { createCachesRoutes } from "./caches.ts";
import { createDeciderRoutes } from "./decider.ts";
import { createGroupOrderRoutes } from "./group-order.ts";
import { createGroupRoutes } from "./groups.ts";
import { createHelperSuggestionRoutes } from "./helper-suggestion.ts";
import { createHostedSlackRoutes } from "./hosted-slack.ts";
import { createImageSettingsRoutes } from "./image-settings.ts";
import { createInternalMcpRoutes } from "./internal-mcp.ts";
import { createInternalModelRoutes } from "./internal-models.ts";
import { createInternalThreadRoutes } from "./internal-threads.ts";
import { createJobRoutes } from "./jobs.ts";
import { createLimitResetRoutes } from "./limit-resets.ts";
import { createLiveRoutes } from "./live.ts";
import { createLocalAppsRoutes } from "./local-apps.ts";
import { createMediaModelRoutes } from "./media-models.ts";
import { createNotificationRoutes } from "./notifications.ts";
import { createShareRoutes } from "./share.ts";
import type { RouteEntry } from "./table.ts";

const stub = {} as never;
const LOCAL_APP_ONE = /^\/api\/local-apps\/(la_[A-Za-z0-9_-]{16})(\/app)?$/;
const NOTIFICATION_READ = /^\/api\/notifications\/([\w-]+)\/read$/;
const JOB_STOP = /^\/api\/threads\/([\w-]+)\/job\/([\w-]+)\/stop$/;
const JOB = /^\/api\/threads\/([\w-]+)\/job$/;
const SHARE_LIBRARY_ONE = /^\/api\/share\/library\/([a-z0-9][a-z0-9-]{0,47})$/;
const SHARE_TEMPLATE = /^\/api\/share\/([a-f0-9]{16})(\/publish|\/publish-repo|\/library|\/save|\/download)?$/;

/** The migrated modules' tables, as the application router receives them. */
export const MIGRATED: Record<string, RouteEntry[]> = {
  caches: createCachesRoutes({ available: () => false, report: async () => ({}), clearCaches: async () => ({}) } as never),
  decider: createDeciderRoutes({ decider: stub, config: () => ({}) } as never),
  notifications: createNotificationRoutes(),
  localApps: createLocalAppsRoutes({ apps: stub, store: stub, visibleFor: () => ({ everything: true, thread: () => true }) }),
  jobs: createJobRoutes({
    store: stub, coordinator: stub, groupThreadIsWorking: () => false, viewerFor: () => stub,
    visibleTo: () => ({ thread: () => true }) as never, sessions: { isLive: () => true },
  }),
  share: createShareRoutes({
    host: stub, bots: () => [], routines: () => [], localFolders: false, importDeps: async () => stub,
    publicBot: stub, publicGroup: stub, broadcast: () => {},
  }),
  groupOrder: createGroupOrderRoutes({} as never),
  groups: createGroupRoutes({} as never),
  helperSuggestion: createHelperSuggestionRoutes({} as never),
  hostedSlack: createHostedSlackRoutes({} as never),
  imageSettings: createImageSettingsRoutes({} as never),
  internalMcp: createInternalMcpRoutes({} as never, async () => ({})),
  internalModels: createInternalModelRoutes({} as never),
  internalThreads: createInternalThreadRoutes({} as never),
  limitResets: createLimitResetRoutes({} as never),
  live: createLiveRoutes({} as never),
  mediaModels: createMediaModelRoutes({} as never),
};

const row = (entry: RouteEntry): [string, string] => [entry.method, typeof entry.path === "string" ? entry.path : entry.path.source];

export const INVENTORY = Object.fromEntries(Object.entries(MIGRATED).map(([name, entries]) => [name, entries.map(row)]));

describe("migrated route tables", () => {
  it("lists the same method and path rows, in the same order", () => {
    expect(INVENTORY).toEqual({
      caches: [["GET", "/api/caches"], ["POST", "/api/caches/clear"]],
      decider: [["GET", "/api/decider/models"], ["POST", "/api/decider/test"]],
      notifications: [
        ["GET", "/api/notifications"],
        ["POST", "/api/notifications/read-all"],
        ["POST", "/api/notifications/clear"],
        ["POST", NOTIFICATION_READ.source],
      ],
      localApps: [
        ["GET", "/api/local-apps"],
        ["POST", "/api/local-apps"],
        ["GET", LOCAL_APP_ONE.source],
        ["PATCH", LOCAL_APP_ONE.source],
        ["DELETE", LOCAL_APP_ONE.source],
      ],
      jobs: [["POST", JOB_STOP.source], ["GET", JOB.source]],
      groupOrder: [["PUT", "/api/groups/order"]],
      groups: [
        ["POST", "/api/groups"],
        ["POST", "/api/groups/default"],
        ["POST", "/api/groups/cross-department"],
        ["PATCH", /^\/api\/groups\/([\w-]+)\/setup$/.source],
      ],
      helperSuggestion: [["POST", "/api/helpers/suggestion/not-now"]],
      hostedSlack: [["GET", /^\/api\/bots\/([\w-]+)\/slack-management$/.source]],
      imageSettings: [
        ["POST", "/api/bot-defaults/avatar"],
        ["GET", "/api/images/openrouter-models"],
        ["GET", "/api/images/modelgo-models"],
        ["POST", "/api/images/test"],
      ],
      internalMcp: [["GET", "/api/internal/mcp-servers"], ["POST", "/api/internal/mcp-servers"]],
      internalModels: [["GET", "/api/internal/models"]],
      internalThreads: [
        ["GET", "/api/internal/threads"],
        ["POST", "/api/internal/thread-title"],
        ["POST", "/api/internal/main-thread"],
        ["GET", "/api/internal/folders"],
        ["POST", "/api/internal/folders"],
        ["POST", "/api/internal/folders/move"],
        ["POST", /^\/api\/internal\/threads\/([\w-]+)\/close$/.source],
      ],
      limitResets: [
        ["GET", "/api/limit-resets"],
        ["POST", "/api/limit-resets/release"],
        ["POST", "/api/limit-resets/continue"],
        ["POST", "/api/limit-resets/after-reset"],
      ],
      live: [
        ["POST", "/api/live/session"],
        ["POST", "/api/live/call/end"],
        ["GET", "/api/live/call"],
        ["POST", "/api/live/relay"],
        ["POST", "/api/live/device-revoked"],
        ["PATCH", "/api/live/settings"],
      ],
      mediaModels: [["GET", "/api/media/models"]],
      share: [
        ["GET", "/api/share/library"],
        ["DELETE", SHARE_LIBRARY_ONE.source],
        ["GET", "/api/share/github"],
        ["POST", "/api/share/export"],
        ["POST", "/api/share/import"],
        ["GET", SHARE_TEMPLATE.source],
        ["DELETE", SHARE_TEMPLATE.source],
        ["POST", SHARE_TEMPLATE.source],
      ],
    });
  });

  it("keeps a literal path ahead of any earlier pattern that would also match it", () => {
    const strays = Object.entries(MIGRATED).flatMap(([name, entries]) =>
      entries.flatMap((entry, index) => {
        if (typeof entry.path !== "string") return [];
        const path = entry.path;
        return entries.slice(0, index).flatMap((earlier) =>
          earlier.path instanceof RegExp && earlier.path.test(path)
            ? [`${name}: ${entry.method} ${path} comes after a pattern that matches it`]
            : []);
      }));
    expect(strays).toEqual([]);
  });
});
