// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { describe, expect, it } from "vitest";

import { createCachesRoutes } from "./caches.ts";
import { createJobRoutes } from "./jobs.ts";
import { createLocalAppsRoutes } from "./local-apps.ts";
import { createNotificationRoutes } from "./notifications.ts";
import { createShareRoutes } from "./share.ts";
import type { RouteEntry } from "./table.ts";
import { createThreadModelRoutes } from "./thread-models.ts";
import { createTimeZoneRoutes } from "./time-zone.ts";
import { createUndoRoutes } from "./undo.ts";
import { createUsageCapRoutes } from "./usage-caps.ts";
import { createVideoSettingsRoutes } from "./video-settings.ts";
import { webPanelRoutes } from "./web-panels.ts";

const stub = {} as never;
const LOCAL_APP_ONE = /^\/api\/local-apps\/(la_[A-Za-z0-9_-]{16})(\/app)?$/;
const NOTIFICATION_READ = /^\/api\/notifications\/([\w-]+)\/read$/;
const JOB_STOP = /^\/api\/threads\/([\w-]+)\/job\/([\w-]+)\/stop$/;
const JOB = /^\/api\/threads\/([\w-]+)\/job$/;
const SHARE_LIBRARY_ONE = /^\/api\/share\/library\/([a-z0-9][a-z0-9-]{0,47})$/;
const SHARE_TEMPLATE = /^\/api\/share\/([a-f0-9]{16})(\/publish|\/publish-repo|\/library|\/save|\/download)?$/;
const FOLLOW_MODEL = /^\/api\/bots\/([\w-]+)\/threads\/follow-model$/;
const UNDO = /^\/api\/threads\/([\w-]+)\/undo$/;

/** The migrated modules' tables, as the application router receives them. */
export const MIGRATED: Record<string, RouteEntry[]> = {
  caches: createCachesRoutes({ available: () => false, report: async () => ({}), clearCaches: async () => ({}) } as never),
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
  threadModels: createThreadModelRoutes(stub),
  timeZone: createTimeZoneRoutes({ adopts: false, dataDir: "", changed: () => {} }),
  undo: createUndoRoutes(stub),
  usageCaps: createUsageCapRoutes(stub),
  videoSettings: createVideoSettingsRoutes({ config: () => ({}), providers: stub }),
  webPanels: webPanelRoutes,
};

const row = (entry: RouteEntry): [string, string] => [entry.method, typeof entry.path === "string" ? entry.path : entry.path.source];

export const INVENTORY = Object.fromEntries(Object.entries(MIGRATED).map(([name, entries]) => [name, entries.map(row)]));

describe("migrated route tables", () => {
  it("lists the same method and path rows, in the same order", () => {
    expect(INVENTORY).toEqual({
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
      threadModels: [["POST", FOLLOW_MODEL.source]],
      timeZone: [["GET", "/api/time-zone"], ["PUT", "/api/time-zone"]],
      undo: [["POST", UNDO.source]],
      usageCaps: [["GET", "/api/usage/caps"], ["PUT", "/api/usage/caps"]],
      videoSettings: [["GET", "/api/videos/models"], ["POST", "/api/videos/test"]],
      webPanels: [["GET", "/api/web-panels/framing"]],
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
