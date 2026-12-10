// The endpoints the migrated modules put in the application's table, in order. New modules add a line when they move
// onto the table; a path or method that changes here changes HTTP behaviour, which this refactor does not do.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createAntigravityAccountRoutes } from "./antigravity-accounts.ts";
import { createAntigravityLeftoverRoutes } from "./antigravity-leftovers.ts";
import { createAppSuggestionRoutes } from "./app-suggestions.ts";
import { createWindowPrefs } from "./app-settings.ts";
import { createBotAccessRoutes } from "./bot-access.ts";
import { createBotComputersRoute } from "./bot-computers.ts";
import { createBotCreateRoutes } from "./bots-create.ts";
import { createBotHoldRoutes } from "./bot-holds.ts";
import { createBotLifecycleRoutes } from "./bot-lifecycle.ts";
import { createBotLibraryRoutes } from "./bot-library.ts";
import { createBotOrderRoutes } from "./bot-order.ts";
import { createBotMessageRoutes } from "./bot-messages.ts";
import { createBotPatchRoutes } from "./bot-patch.ts";
import { createBotPresetRoutes } from "./bot-presets.ts";
import { createBotSettingsRoutes } from "./bot-settings.ts";
import { createBrowserEvidenceRoutes } from "./browser-evidence.ts";
import { createBrowserSiteRoutes } from "./browser-sites.ts";
import { createCachesRoutes } from "./caches.ts";
import { createDeciderRoutes } from "./decider.ts";
import { createDesktopViewer } from "./desktop-viewer.ts";
import { createEmailRoutes } from "./email.ts";
import { createGroupOrderRoutes } from "./group-order.ts";
import { createGroupRoutes } from "./groups.ts";
import { createHelperSuggestionRoutes } from "./helper-suggestion.ts";
import { createHostedSlackRoutes } from "./hosted-slack.ts";
import { createImageSettingsRoutes } from "./image-settings.ts";
import { createInstanceRoutes } from "./instances.ts";
import { createInternalMcpRoutes } from "./internal-mcp.ts";
import { createInternalModelRoutes } from "./internal-models.ts";
import { createInternalThreadRoutes } from "./internal-threads.ts";
import { createLimitResetRoutes } from "./limit-resets.ts";
import { createLoginRoutes } from "./logins.ts";
import { createLiveRoutes } from "./live.ts";
import { createMcpServerRoutes } from "./mcp-servers.ts";
import { createMediaModelRoutes } from "./media-models.ts";
import { createMeRoutes } from "./me.ts";
import { createTaskRoutes } from "./tasks.ts";
import { createThreadRoutes, createThreadService } from "./threads.ts";
import { createTtsRoutes } from "./tts.ts";
import { createUpdateCheckRoutes } from "./update-check.ts";
import { createUsageRoutes } from "./usage.ts";
import { createCalendarCallRoutes } from "./calendar-calls.ts";
import { createChannelRoutes } from "./channels.ts";
import { createComposioUserRoutes } from "./composio-users.ts";
import { createConfigRoutes } from "./config.ts";
import { createComputerFramesRoutes } from "./computer-frames.ts";
import { createCustomDomainRoutes } from "./custom-domain.ts";
import { createComputerBrowsingRoutes } from "./computer-browsing.ts";
import { createComputerUsageRoutes } from "./computer-usage.ts";
import { createConnectorListingRoutes } from "./connectors-listing.ts";
import { createJobRoutes } from "./jobs.ts";
import { licenseRoutes } from "./license.ts";
import { createLocalAppsRoutes } from "./local-apps.ts";
import { createNotificationRoutes } from "./notifications.ts";
import { createShareRoutes } from "./share.ts";
import type { RouteEntry } from "./table.ts";
import { createTeamConnectionRoutes } from "./team-connections.ts";
import { createThreadModelRoutes } from "./thread-models.ts";
import { createTodayRoutes } from "./today.ts";
import { createTimeZoneRoutes } from "./time-zone.ts";
import { createUndoRoutes } from "./undo.ts";
import { createWebhookRoutes } from "./webhooks.ts";
import { createUsageCapRoutes } from "./usage-caps.ts";
import { createVideoSettingsRoutes } from "./video-settings.ts";
import { createVaultRoutes } from "./vault.ts";
import { webPanelRoutes } from "./web-panels.ts";
import { createWorkspaceBannerRoutes } from "./workspace-banner.ts";
import { createXConnectorRoutes } from "./x-connector.ts";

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
  antigravityAccounts: createAntigravityAccountRoutes({} as never),
  antigravityLeftovers: createAntigravityLeftoverRoutes({} as never),
  appSuggestions: createAppSuggestionRoutes({} as never),
  botAccess: createBotAccessRoutes({} as never),
  botComputers: createBotComputersRoute({} as never),
  botCreate: createBotCreateRoutes({} as never),
  botHolds: createBotHoldRoutes({} as never),
  botLifecycle: createBotLifecycleRoutes({} as never),
  botLibrary: createBotLibraryRoutes({} as never),
  botMessages: createBotMessageRoutes({} as never),
  botOrder: createBotOrderRoutes({ store: stub, visibleFor: () => ({}) } as never),
  botPatch: createBotPatchRoutes({ workspace: {}, access: {}, engines: {}, browser: {}, runtime: {}, computers: {}, wire: {}, rooms: {} } as never),
  botPresets: createBotPresetRoutes({} as never),
  botSettings: createBotSettingsRoutes({} as never),
  browserEvidence: createBrowserEvidenceRoutes({} as never),
  browserSites: createBrowserSiteRoutes({} as never),
  caches: createCachesRoutes({ available: () => false, report: async () => ({}), clearCaches: async () => ({}) } as never),
  decider: createDeciderRoutes({ decider: stub, config: () => ({}) } as never),
  desktopViewer: createDesktopViewer({ target: () => undefined, live: () => false }).routes,
  email: createEmailRoutes({} as never),
  groupOrder: createGroupOrderRoutes({} as never),
  groups: createGroupRoutes({} as never),
  helperSuggestion: createHelperSuggestionRoutes({} as never),
  hostedSlack: createHostedSlackRoutes({} as never),
  imageSettings: createImageSettingsRoutes({} as never),
  instances: createInstanceRoutes({} as never),
  internalMcp: createInternalMcpRoutes({} as never, async () => ({})),
  internalModels: createInternalModelRoutes({} as never),
  internalThreads: createInternalThreadRoutes({} as never),
  limitResets: createLimitResetRoutes({} as never),
  logins: createLoginRoutes({} as never),
  live: createLiveRoutes({} as never),
  mediaModels: createMediaModelRoutes({} as never),
  mcpServers: createMcpServerRoutes({} as never),
  me: createMeRoutes({} as never),
  calendarCalls: createCalendarCallRoutes({} as never),
  channels: createChannelRoutes({} as never),
  composioUsers: createComposioUserRoutes({} as never),
  computerBrowsing: createComputerBrowsingRoutes({} as never),
  computerFrames: createComputerFramesRoutes({} as never),
  computerUsage: createComputerUsageRoutes({} as never),
  config: createConfigRoutes({} as never),
  customDomain: createCustomDomainRoutes({} as never),
  connectorsListing: createConnectorListingRoutes({} as never),
  notifications: createNotificationRoutes(),
  license: licenseRoutes,
  localApps: createLocalAppsRoutes({ apps: stub, store: stub, visibleFor: () => ({ everything: true, thread: () => true }) }),
  jobs: createJobRoutes({
    store: stub, coordinator: stub, groupThreadIsWorking: () => false, viewerFor: () => stub,
    visibleTo: () => ({ thread: () => true }) as never, sessions: { isLive: () => true },
  }),
  windowPrefs: createWindowPrefs({ broadcast: () => {}, ownerOrAdmin: () => true, windowOpen: () => true }).routes,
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
  teamConnections: createTeamConnectionRoutes({ host: { team: null } } as never),
  threadModels: createThreadModelRoutes(stub),
  today: createTodayRoutes({} as never),
  timeZone: createTimeZoneRoutes({ adopts: false, dataDir: "", changed: () => {} }),
  undo: createUndoRoutes(stub),
  usageCaps: createUsageCapRoutes(stub),
  vault: createVaultRoutes({} as never),
  videoSettings: createVideoSettingsRoutes({ config: () => ({}), providers: stub }),
  webPanels: webPanelRoutes,
  webhooks: createWebhookRoutes({} as never),
  workspaceBanner: createWorkspaceBannerRoutes({ changed: () => {} }),
  xConnector: createXConnectorRoutes({} as never),
};

const methodOf = (entry: RouteEntry): string => typeof entry.method === "string" ? entry.method : entry.method.join(",");
const row = (entry: RouteEntry): [string, string] => [methodOf(entry), typeof entry.path === "string" ? entry.path : entry.path.source];

export const INVENTORY = Object.fromEntries(Object.entries(MIGRATED).map(([name, entries]) => [name, entries.map(row)]));

/** The application modules this ticket moved off the whole-table handler: each answers only the paths in its own table. */
const MOVED_APPLICATION_MODULES = [
  "desktop-viewer.ts", "email.ts", "instances.ts", "license.ts", "logins.ts", "mcp-servers.ts", "me.ts",
  "team-connections.ts", "today.ts", "vault.ts", "webhooks.ts", "workspace-banner.ts", "x-connector.ts",
];

describe("migrated route tables", () => {
  it("leaves no moved application module returning a whole-table PASS", () => {
    const strays = MOVED_APPLICATION_MODULES.filter((file) => /return PASS\b/.test(readFileSync(new URL(file, import.meta.url), "utf8")));
    expect(strays).toEqual([]);
    for (const [name, entries] of Object.entries(MIGRATED)) {
      expect(Array.isArray(entries), `${name} must answer with a table`).toBe(true);
      expect(entries.length, `${name} must list its paths`).toBeGreaterThan(0);
    }
  });

  it("lists the same method and path rows, in the same order", () => {
    expect(INVENTORY).toEqual({
      antigravityAccounts: [["POST", "/api/instances/antigravity-accounts"]],
      appSuggestions: [["GET", "/api/connectors/suggestions"], ["POST", "/api/connectors/suggestions/pick"]],
      antigravityLeftovers: [
        ["GET", /^\/api\/instances\/([\w.-]+)\/leftover-files$/u.source],
        ["POST", /^\/api\/instances\/([\w.-]+)\/leftover-files\/remove$/u.source],
      ],
      botAccess: [["PUT", /^\/api\/bots\/([\w-]{1,128})\/access$/.source]],
      botComputers: [["GET", "/api/computers/bots"]],
      botCreate: [["POST", "/api/bots"]],
      botHolds: [["POST", "/api/turns/stop"], ["GET", "/api/paused"], ["POST", "/api/paused"]],
      botLifecycle: [["POST", "/api/local-computer/interrupt"], ["DELETE", /^\/api\/bots\/([\w-]+)$/.source]],
      botLibrary: [["GET", /^\/api\/bots\/([\w-]+)\/library$/.source]],
      botMessages: [
        ["POST", /^\/api\/bots\/([\w-]+)\/messages(?:\/(guarded))?$/.source],
        ["DELETE", /^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/queue\/([\w-]+)\/steer$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/helper-followup$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/compact$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/start-fresh$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/context$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/messages\/([\w-]+)\/edit$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/active-branch$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/respond$/.source],
        ["POST", /^\/api\/threads\/([\w-]+)\/respond$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/interrupt$/.source],
      ],
      botOrder: [["PUT", "/api/bots/order"]],
      botPatch: [["PATCH", /^\/api\/bots\/([\w-]+)$/.source]],
      botPresets: [["GET", "/api/bot-presets"], ["DELETE", /^\/api\/bot-presets\/([\w-]+)$/.source]],
      botSettings: [
        ["POST", /^\/api\/bots\/([\w-]+)\/avatar\/generate$/.source],
        ["PATCH", /^\/api\/bots\/([\w-]+)\/profile$/.source],
        ["PATCH", /^\/api\/bots\/([\w-]+)\/model$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/read$/.source],
        ["GET", /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/.source],
        ["DELETE", /^\/api\/bots\/([\w-]+)\/command-allowlist(?:\/([\w-]+))?$/.source],
        ["POST", /^\/api\/bots\/([\w-]+)\/always-allow$/.source],
      ],
      browserEvidence: [
        ["GET", /^\/api\/threads\/([\w-]+)\/evidence$/u.source],
        ["GET", /^\/api\/threads\/([\w-]+)\/evidence\.tar$/u.source],
        ["GET", /^\/api\/threads\/([\w-]+)\/evidence\/([A-Za-z0-9-]{8,64})\/(step-\d{6,12}\.jpg)$/u.source],
      ],
      browserSites: [["GET", "/api/browser-sites"], ["POST", "/api/browser-sites/sign-out"]],
      caches: [["GET", "/api/caches"], ["POST", "/api/caches/clear"]],
      decider: [["GET", "/api/decider/models"], ["POST", "/api/decider/test"]],
      desktopViewer: [["*", /^\/api\/desktop-viewer\/(local\/(?:shared|bot-[a-f0-9]{64}|pool-\d+)|vps\/[\w-]+)(\/websockify)?$/.source]],
      email: [["*", "/api/email"], ["*", /^\/api\/email\//.source]],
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
      instances: [
        ["GET", "/api/instances/hidden"],
        ["GET", "/api/instances"],
        ["GET", "/api/instances/ollama"],
        ["GET", "/api/health/engines"],
        ["GET", "/api/cli-candidates"],
        ["POST", "/api/cli-test"],
        ["*", /^\/api\/instances\/[\s\S]*$/.source],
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
      logins: [["*", "/api/logins"], ["*", /^\/api\/logins\//.source]],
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
      mcpServers: [
        ["GET", "/api/mcp/servers"],
        ["GET", /^\/api\/bots\/([\w-]+)\/tool-budget$/.source],
        ["GET", /^\/api\/bots\/([\w-]+)\/mcp-servers$/.source],
        ["POST", /^\/api\/mcp\/servers\/([a-z][a-z0-9_-]{0,31})\/test$/.source],
        ["*", /^\/api\/mcp\/servers\/([a-z][a-z0-9_-]{0,31})\/(sign-in|sign-out)(?:\/([0-9a-f-]{36}))?$/.source],
        ["POST", "/api/mcp/servers"],
        ["POST", "/api/mcp/servers/import"],
        ["PUT,PATCH,DELETE", /^\/api\/mcp\/servers\/([a-z][a-z0-9_-]{0,31})$/.source],
      ],
      me: [["*", "/api/me"], ["*", "/api/me/welcome"]],
      notifications: [
        ["GET", "/api/notifications"],
        ["POST", "/api/notifications/read-all"],
        ["POST", "/api/notifications/clear"],
        ["POST", NOTIFICATION_READ.source],
      ],
      license: [["GET", "/api/license"], ["*", "/api/license"]],
      localApps: [
        ["GET", "/api/local-apps"],
        ["POST", "/api/local-apps"],
        ["GET", LOCAL_APP_ONE.source],
        ["PATCH", LOCAL_APP_ONE.source],
        ["DELETE", LOCAL_APP_ONE.source],
      ],
      calendarCalls: [
        ["GET", "/api/calendar-calls"],
        ["POST", "/api/calendar-calls"],
        ["POST", /^\/api\/calendar-calls\/([\w-]+)\/room$/.source],
        ["PATCH", /^\/api\/calendar-calls\/([\w-]+)$/.source],
        ["DELETE", /^\/api\/calendar-calls\/([\w-]+)$/.source],
      ],
      channels: [
        ["POST", /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/forks$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/tasks$/.source],
        ["GET", /^\/api\/groups\/([\w-]+)\/threads\/summary$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/tasks\/delete$/.source],
        ["GET", /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)\/owners$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/.source],
        ["PATCH", /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/.source],
        ["DELETE", /^\/api\/groups\/([\w-]+)\/tasks\/([\w-]+)$/.source],
        ["PATCH", /^\/api\/groups\/([\w-]+)$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/read$/.source],
        ["DELETE", /^\/api\/groups\/([\w-]+)$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/messages$/.source],
        ["DELETE", /^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/queue\/([\w-]+)\/steer$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/members\/([\w-]+)\/compact$/.source],
        ["POST", /^\/api\/groups\/([\w-]+)\/interrupt$/.source],
      ],
      composioUsers: [["GET", "/api/connectors/composio-users"], ["POST", "/api/connectors/composio-users"]],
      computerBrowsing: [["GET", "/api/computers/browsing"]],
      computerFrames: [["GET", "/api/computers/frames"]],
      computerUsage: [["GET", "/api/computers/usage"]],
      config: [["GET", "/api/config"], ["PUT", "/api/config"], ["PATCH", "/api/config"]],
      customDomain: [["GET", "/api/settings/custom-domain"], ["DELETE", "/api/settings/custom-domain"], ["POST", "/api/settings/custom-domain"]],
      connectorsListing: [["GET", "/api/connectors/catalog"], ["GET", "/api/connectors/connected"]],
      jobs: [["POST", JOB_STOP.source], ["GET", JOB.source]],
      windowPrefs: [["PUT", "/api/window-prefs"]],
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
      teamConnections: [["*", "/api/team/connection-scopes"], ["*", /^\/api\/team\/my-connections(?:\/.*)?$/.source]],
      threadModels: [["POST", FOLLOW_MODEL.source]],
      today: [["GET", "/api/needs-you"], ["GET", "/api/today"], ["*", "/api/needs-you"], ["*", "/api/today"]],
      timeZone: [["GET", "/api/time-zone"], ["PUT", "/api/time-zone"]],
      undo: [["POST", UNDO.source]],
      usageCaps: [["GET", "/api/usage/caps"], ["PUT", "/api/usage/caps"]],
      vault: [["*", "/api/vault"], ["*", /^\/api\/vault\//.source]],
      videoSettings: [["GET", "/api/videos/models"], ["POST", "/api/videos/test"]],
      webPanels: [["GET", "/api/web-panels/framing"]],
      webhooks: [["*", "/api/webhooks"], ["*", /^\/api\/webhooks\/([\w-]+)(?:\/(rotate|test|address))?$/.source]],
      workspaceBanner: [["GET", "/api/workspace/banner"], ["PUT", "/api/workspace/banner"], ["DELETE", "/api/workspace/banner"], ["*", "/api/workspace/banner"]],
      xConnector: [["GET", "/api/x/status"], ["*", "/api/x/status"]],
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
