// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { describe, expect, it } from "vitest";

import { createCachesRoutes } from "./caches.ts";
import { createDeciderRoutes } from "./decider.ts";
import { createTaskRoutes } from "./tasks.ts";
import { createThreadRoutes, createThreadService } from "./threads.ts";
import { createTtsRoutes } from "./tts.ts";
import { createUpdateCheckRoutes } from "./update-check.ts";
import { createUsageRoutes } from "./usage.ts";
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
const PROJECT_ORDER = /^\/api\/bots\/([\w-]+)\/projects\/order$/;
const PROJECTS = /^\/api\/bots\/([\w-]+)\/projects$/;
const PROJECT = /^\/api\/bots\/([\w-]+)\/projects\/([\w-]+)$/;
const TASK_FORKS = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/forks$/;
const TASKS = /^\/api\/bots\/([\w-]+)\/tasks$/;
const TASKS_DELETE = /^\/api\/bots\/([\w-]+)\/tasks\/delete$/;
const TASK = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)$/;
const TASK_TITLE = /^\/api\/bots\/([\w-]+)\/tasks\/([\w-]+)\/title$/;
const USAGE_TRACE = /^\/api\/usage\/traces\/([^/]{1,600})$/;
const THREAD_BOT = /^\/api\/bots\/([\w-]+)$/;
const THREAD_GOALS = /^\/api\/threads\/([\w-]+)\/goals$/;
const THREAD_MESSAGES = /^\/api\/threads\/([\w-]+)\/messages$/;
const THREAD_MESSAGE_IMAGE = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/image$/;
const THREAD_MESSAGE_TOOL = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/tool$/;
const THREAD_MESSAGE_FILE = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/file$/;
const THREAD_ATTACHMENT = /^\/api\/attachments\/([\w.-]+)$/;
const THREAD_EXPORT = /^\/api\/threads\/([\w-]+)\/export$/;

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
  tasks: createTaskRoutes(stub),
  threads: createThreadRoutes(createThreadService({ keptAttachments: () => null } as never)),
  tts: createTtsRoutes({ config: () => ({}) }),
  updateCheck: createUpdateCheckRoutes({
    check: async () => ({}) as never,
    server: { status: async () => ({}), request: async () => ({ status: 202, body: {} }) } as never,
  }),
  usage: createUsageRoutes(stub),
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
      tasks: [
        ["PATCH", PROJECT_ORDER.source],
        ["POST", PROJECTS.source],
        ["PATCH", PROJECT.source],
        ["DELETE", PROJECT.source],
        ["POST", TASK_FORKS.source],
        ["POST", TASKS.source],
        ["POST", TASKS_DELETE.source],
        ["POST", TASK.source],
        ["PATCH", TASK.source],
        ["DELETE", TASK.source],
        ["POST", TASK_TITLE.source],
      ],
      threads: [
        ["POST", JOB_STOP.source],
        ["GET", JOB.source],
        ["GET", "/api/bots"],
        ["GET", THREAD_BOT.source],
        ["GET", THREAD_GOALS.source],
        ["GET", THREAD_MESSAGES.source],
        ["GET", THREAD_MESSAGE_IMAGE.source],
        ["GET", THREAD_MESSAGE_TOOL.source],
        ["GET", THREAD_MESSAGE_FILE.source],
        ["POST", THREAD_MESSAGE_FILE.source],
        ["POST", "/api/attachments"],
        ["POST", "/api/files"],
        ["GET", "/api/attachment-storage"],
        ["POST", "/api/attachment-storage"],
        ["GET", THREAD_ATTACHMENT.source],
        ["DELETE", THREAD_ATTACHMENT.source],
        ["GET", "/api/search"],
        ["GET", THREAD_EXPORT.source],
      ],
      tts: [
        ["POST", "/api/tts/prepare"],
        ["GET", "/api/tts/voices"],
        ["POST", "/api/tts/voices/add"],
        ["POST", "/api/tts/speak"],
        ["POST", "/api/tts/transcribe"],
      ],
      updateCheck: [
        ["GET", "/api/updates/server"],
        ["POST", "/api/updates/server"],
        ["GET", "/api/updates/check"],
      ],
      usage: [
        ["GET", "/api/usage/traces"],
        ["GET", USAGE_TRACE.source],
        ["GET", "/api/usage/insights"],
        ["GET", "/api/usage"],
        ["GET", "/api/usage.csv"],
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
