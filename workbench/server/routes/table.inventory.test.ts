// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { describe, expect, it } from "vitest";

import { createCachesRoutes } from "./caches.ts";
import { createDeciderRoutes } from "./decider.ts";
import { createJobRoutes } from "./jobs.ts";
import { createLocalAppsRoutes } from "./local-apps.ts";
import { createNotificationRoutes } from "./notifications.ts";
import { createPerfDiagnosticsRoutes } from "./perf-diagnostics.ts";
import { createPresenceRoutes } from "./presence.ts";
import { createPublishedAppsRoutes } from "./published-apps.ts";
import { createReactionRoutes } from "./reactions.ts";
import { createRoomHoldRoutes } from "./room-holds.ts";
import { createSavedStepsRoutes } from "./saved-steps.ts";
import { createSeatsRoutes } from "./seats.ts";
import { createSecretCardRoutes } from "./secret-cards.ts";
import { createSectionContextRoutes } from "./section-context.ts";
import { createSetupRequestRoutes } from "./setup-request.ts";
import { createShareRoutes } from "./share.ts";
import { createSignInCardRoutes } from "./sign-in-cards.ts";
import { createInternalSignInRoutes } from "./sign-in.ts";
import { createSidebarSectionRoutes } from "./sidebar-sections.ts";
import { createSkillShareRoutes } from "./skill-share.ts";
import { createStopLineRoutes } from "./stop-line.ts";
import type { RouteEntry } from "./table.ts";

const stub = {} as never;
const LOCAL_APP_ONE = /^\/api\/local-apps\/(la_[A-Za-z0-9_-]{16})(\/app)?$/;
const NOTIFICATION_READ = /^\/api\/notifications\/([\w-]+)\/read$/;
const JOB_STOP = /^\/api\/threads\/([\w-]+)\/job\/([\w-]+)\/stop$/;
const JOB = /^\/api\/threads\/([\w-]+)\/job$/;
const SHARE_LIBRARY_ONE = /^\/api\/share\/library\/([a-z0-9][a-z0-9-]{0,47})$/;
const SHARE_TEMPLATE = /^\/api\/share\/([a-f0-9]{16})(\/publish|\/publish-repo|\/library|\/save|\/download)?$/;
const SAVED_STEP = /^\/api\/bots\/([\w-]+)\/saved-steps\/([^/]+)$/;
const REACTION = /^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/reactions$/;
const ROOM_HOLD = /^\/api\/groups\/([\w-]+)\/holds$/;
const SHARE_SKILL = /^\/api\/threads\/([\w-]+)\/share-skill$/;
const SHARE_SKILL_ONE = /^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/share$/;
const SETUP_REQUEST = /^\/api\/bots\/([\w-]+)\/setup-request$/;
const SECRET_SAVED = /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/saved$/;
const SECRET_USE = /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/use$/;
const SECRET_SAVE = /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/save$/;
const SECRET_PROVIDE = /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/provide$/;
const SECRET_STATUS = /^\/api\/bots\/([\w-]+)\/secret-cards\/([\w-]+)\/(provided|resume|dismiss)$/;
const SIGN_IN_SAVE_LOGIN = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/save-login$/u;
const SIGN_IN_SAVED_LOGINS = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/saved-logins$/u;
const SIGN_IN_USE_LOGIN = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/use-login$/u;
const SIGN_IN_SETTLED = /^\/api\/bots\/([\w-]+)\/sign-in-cards\/([\w-]+)\/(done|cancel)$/u;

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
  perfDiagnostics: createPerfDiagnosticsRoutes({ text: () => "" }),
  publishedApps: createPublishedAppsRoutes({ apps: stub, visibleFor: () => stub }),
  sectionContext: createSectionContextRoutes({ store: stub, mayManage: () => true }),
  setupRequest: createSetupRequestRoutes({
    store: stub, language: () => undefined, sendRefusal: () => null, presser: () => undefined,
    canSetUp: () => true, send: async () => ({ ok: true as const }),
  }),
  secretCards: createSecretCardRoutes({ cards: stub, phoneSecretSubmissions: stub, threadVisible: () => true, answerContext: () => stub }),
  signInCards: createSignInCardRoutes({
    settle: () => ({ status: 200, body: {} }), saveLogin: async () => ({ status: 200, body: {} }),
    saveTarget: async () => ({ status: 200, body: {} }), threadVisible: () => true,
  }),
  sidebarSections: createSidebarSectionRoutes({
    store: stub, teamComputers: stub, maxBots: 10, assertTeamComputerChangeIdle: () => {}, wireBot: stub,
    visibleFor: () => stub, mayManage: () => true, mayEditBot: () => true,
  }),
  savedSteps: createSavedStepsRoutes({ bot: () => undefined, forget: () => false }),
  seats: createSeatsRoutes({ signInList: () => ({ admins: [], members: [] }), sessions: () => [] }),
  stopLine: createStopLineRoutes(),
  internalSignIn: createInternalSignInRoutes({ readBody: async () => ({}), request: () => ({}) as never }),
  presence: createPresenceRoutes({ isOwner: () => true, active: async () => ({}) as never }),
  reactions: createReactionRoutes({ react: async () => ({}) as never, reactorFor: () => ({}) as never, cloudGuestSendRefusal: () => null }),
  roomHolds: createRoomHoldRoutes({ group: () => undefined, setHold: () => null }),
  skillShare: createSkillShareRoutes({
    enabled: () => false, botExists: () => false, cardRefusal: () => null,
    shareFromReceipt: () => ({ ok: false, status: 404, error: "x" }), shareFromBot: () => ({ error: "x" }),
  }),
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
      perfDiagnostics: [
        ["POST", "/api/diagnostics/storage/measure"],
        ["POST", "/api/diagnostics/launch"],
        ["GET", "/api/diagnostics/performance"],
        ["GET", "/api/diagnostics/bots"],
        ["GET", "/api/diagnostics/storage"],
      ],
      publishedApps: [
        ["GET", "/api/published-apps"],
        ["GET", "/api/published-apps/framing"],
        ["POST", "/api/published-apps/delete"],
      ],
      sectionContext: [["GET", "/api/section-context"], ["PUT", "/api/section-context"]],
      setupRequest: [["POST", SETUP_REQUEST.source], ["DELETE", SETUP_REQUEST.source]],
      secretCards: [
        ["GET", SECRET_SAVED.source],
        ["POST", SECRET_USE.source],
        ["POST", SECRET_SAVE.source],
        ["POST", SECRET_PROVIDE.source],
        ["POST", SECRET_STATUS.source],
      ],
      signInCards: [
        ["GET", SIGN_IN_SAVE_LOGIN.source],
        ["GET", SIGN_IN_SAVED_LOGINS.source],
        ["POST", SIGN_IN_SAVE_LOGIN.source],
        ["POST", SIGN_IN_USE_LOGIN.source],
        ["POST", SIGN_IN_SETTLED.source],
      ],
      sidebarSections: [
        ["GET", "/api/sidebar-sections"],
        ["GET", "/api/sidebar-sections/meta"],
        ["PUT", "/api/sidebar-sections/members"],
        ["PUT", "/api/sidebar-sections/defaults"],
        ["PUT", "/api/sidebar-sections/coordination"],
        ["PUT", "/api/sidebar-sections/order"],
        ["PATCH", "/api/sidebar-sections"],
        ["DELETE", "/api/sidebar-sections"],
        ["PUT", "/api/sidebar-sections"],
        ["PUT", "/api/sidebar-sections/bots"],
        ["POST", "/api/sidebar-sections"],
      ],
      savedSteps: [["DELETE", SAVED_STEP.source]],
      seats: [["GET", "/api/seats"]],
      stopLine: [["POST", "/api/stop-line"]],
      internalSignIn: [["POST", "/api/internal/request-sign-in"]],
      presence: [["POST", "/api/presence/active"]],
      reactions: [["POST", REACTION.source]],
      roomHolds: [["POST", ROOM_HOLD.source]],
      skillShare: [["POST", SHARE_SKILL.source], ["POST", SHARE_SKILL_ONE.source]],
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
