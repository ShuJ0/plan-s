// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { describe, expect, it } from "vitest";

import { createAntigravityAccountRoutes } from "./antigravity-accounts.ts";
import { createBotComputersRoute } from "./bot-computers.ts";
import { createBotLibraryRoutes } from "./bot-library.ts";
import { createBotOrderRoutes } from "./bot-order.ts";
import { createBotPatchRoutes } from "./bot-patch.ts";
import { createCachesRoutes } from "./caches.ts";
import { createComputerBrowsingRoutes } from "./computer-browsing.ts";
import { createComputerUsageRoutes } from "./computer-usage.ts";
import { createConnectorListingRoutes } from "./connectors-listing.ts";
import { createJobRoutes } from "./jobs.ts";
import { createLocalAppsRoutes } from "./local-apps.ts";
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
  antigravityAccounts: createAntigravityAccountRoutes({} as never),
  botComputers: createBotComputersRoute({} as never),
  botLibrary: createBotLibraryRoutes({} as never),
  botOrder: createBotOrderRoutes({ store: stub, visibleFor: () => ({}) } as never),
  botPatch: createBotPatchRoutes({ workspace: {}, access: {}, engines: {}, browser: {}, runtime: {}, computers: {}, wire: {}, rooms: {} } as never),
  caches: createCachesRoutes({ available: () => false, report: async () => ({}), clearCaches: async () => ({}) } as never),
  computerBrowsing: createComputerBrowsingRoutes({} as never),
  computerUsage: createComputerUsageRoutes({} as never),
  connectorsListing: createConnectorListingRoutes({} as never),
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
};

const row = (entry: RouteEntry): [string, string] => [entry.method, typeof entry.path === "string" ? entry.path : entry.path.source];

export const INVENTORY = Object.fromEntries(Object.entries(MIGRATED).map(([name, entries]) => [name, entries.map(row)]));

describe("migrated route tables", () => {
  it("lists the same method and path rows, in the same order", () => {
    expect(INVENTORY).toEqual({
      antigravityAccounts: [["POST", "/api/instances/antigravity-accounts"]],
      botComputers: [["GET", "/api/computers/bots"]],
      botLibrary: [["GET", /^\/api\/bots\/([\w-]+)\/library$/.source]],
      botOrder: [["PUT", "/api/bots/order"]],
      botPatch: [["PATCH", /^\/api\/bots\/([\w-]+)$/.source]],
      caches: [["GET", "/api/caches"], ["POST", "/api/caches/clear"]],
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
      computerBrowsing: [["GET", "/api/computers/browsing"]],
      computerUsage: [["GET", "/api/computers/usage"]],
      connectorsListing: [["GET", "/api/connectors/catalog"], ["GET", "/api/connectors/connected"]],
      jobs: [["POST", JOB_STOP.source], ["GET", JOB.source]],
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
