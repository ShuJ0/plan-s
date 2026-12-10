// The bot page's computer console: status, take/release, viewer close and provision/sleep/join.
import * as cloudComputer from "../cloud-computer-provider.ts";
import * as vps from "../vps-computer.ts";
import type { ControlSnapshot } from "../computer-control.ts";
import type { AppConfig } from "../config.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { Viewer } from "../bot-visibility.ts";
import type { BotRecord } from "../store.ts";
import type { TeamComputerRecord } from "../team-computers.ts";
import { VisibleSet } from "../bot-visibility.ts";
import { CLOUD_COMPUTER_BUSY_ERROR } from "../../shared/computer-contention.ts";
import { DESKTOP_VIEWER_TARGET } from "../../shared/desktop-viewer.ts";
import { ComputerControl } from "../computer-control.ts";
import { ComputerIdleTimer } from "../computer-idle.ts";
import { createComputerPreviews } from "../computer-previews.ts";
import { createSharedVmControl } from "../host/shared-vm-control.ts";
import { desktopViewerUrl } from "../routes/desktop-viewer.ts";
import { Store } from "../store.ts";
import { teamComputerOwner } from "../team-computers.ts";
import { vpsConfigForBot } from "../vps-hosts.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { RemoteComputerProvider } from "../host/remote-computer.ts";
import { type RouteEntry } from "./table.ts";

export interface BotComputerConsoleDeps {
  computerPreviewBot: (botId: string, url: URL) => BotRecord | null;
  computerPreviewSurface: (bot: BotRecord, threadId?: string) => Promise<"off" | "cloud" | "vm" | "local" | "browser">;
  inheritedTeamComputer: (bot: Pick<BotRecord, "section" | "computer" | "cloudBackend">) => TeamComputerRecord | undefined;
  cfg: AppConfig;
  store: Store;
  sharedVm: ReturnType<typeof createSharedVmControl>;
  visibleTo: (viewer: Viewer) => VisibleSet;
  viewerFor: (auth: RequestAuth) => Viewer;
  botComputerControlKey: (bot: BotRecord) => string;
  controlLeaseIdSchema: z.ZodString;
  computerControl: ComputerControl;
  cloudLifecycleBusyBots: Set<string>;
  desktopViewer: { routes: readonly import("./pass.ts").RouteEntry[]; attach: (server: import("node:http").Server, handle: (req: IncomingMessage, res: ServerResponse) => Promise<unknown>) => void; closeForOwner: (owner: string, botId?: string) => number; viewing: (botId: string) => number; closeAll: () => void; };
  vpsJoinRequests: Map<string, Promise<void>>;
  computerProviderConfigTransitions: Set<"box" | "vps">;
  providerTransitionMessage: (provider: "box" | "vps") => string;
  computerPreviews: ReturnType<typeof createComputerPreviews>;
  claimTeamComputerLifecycle: (computer: TeamComputerRecord) => () => void;
  claimBotComputerLifecycle: (botId: string, allowPreview?: boolean) => () => void;
  activeVpsThreads: Map<string, Set<string>>;
  vpsIdles: Map<string, ComputerIdleTimer>;
  touchVpsIdle: (bot: BotRecord) => void;
  cancelVpsIdle: (botId: string) => number;
  botHasActiveTurn: (botId: string) => boolean;
}

export function createBotComputerConsoleRoutes(deps: BotComputerConsoleDeps): RouteEntry[] {
  const { computerPreviewBot, computerPreviewSurface, inheritedTeamComputer, cfg, store, sharedVm } = deps;
  const { visibleTo, viewerFor, botComputerControlKey, controlLeaseIdSchema, computerControl, cloudLifecycleBusyBots } = deps;
  const { desktopViewer, vpsJoinRequests, computerProviderConfigTransitions, providerTransitionMessage, computerPreviews, claimTeamComputerLifecycle } = deps;
  const { claimBotComputerLifecycle, activeVpsThreads, vpsIdles, touchVpsIdle, cancelVpsIdle, botHasActiveTurn } = deps;
  return [
    {
      method: "GET",
      path: /^\/api\/bots\/([\w-]+)\/computer$/,
      handler: async ({ res, url, json }, m) => {
        const bot = computerPreviewBot(m![1], url);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const surface = url.searchParams.has("threadId") ? await computerPreviewSurface(bot, bot.threadId) : "cloud";
        if (surface !== "cloud") return json(res, 200, { surface, configured: false, backend: bot.cloudBackend === "vps" ? "vps" : "box" });
        const teamComputer = inheritedTeamComputer(bot);
        if (teamComputer) return json(res, 200, { surface, backend: "box", teamComputer: { id: teamComputer.id, name: teamComputer.name }, ...(await cloudComputer.status(cfg, teamComputerOwner(teamComputer.id))) });
        return bot.cloudBackend === "vps"
          ? json(res, 200, { surface, backend: "vps", ...(await vps.vpsComputerStatus(vpsConfigForBot(cfg, bot), bot.id)) })
          : json(res, 200, { surface, backend: "box", ...(await cloudComputer.status(cfg, bot.id)) });
      },
    },
    {
      method: "*",
      path: /^\/api\/bots\/([\w-]+)\/computer\/control$/,
      handler: async ({ req, res, url, method, auth, json, readBody }, m) => {
        const named = url.searchParams.get("threadId"), gone = Boolean(named && store.bot(m![1]) && !store.projectBotForTask(m![1], named));
        if (gone && method === "POST") url.searchParams.delete("threadId");
        if (!computerPreviewBot(m![1], url)) return json(res, 404, { error: "no such bot" });
        if (method === "POST" && !String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "content-type must be application/json" });
        }
        const body = method === "POST" ? await readBody(req) : undefined;
        const bot = computerPreviewBot(m![1], url);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const threadId = url.searchParams.get("threadId") ?? undefined;
        const shown = <T extends ControlSnapshot>(snapshot: T) => sharedVm.shown(snapshot, bot.id, (id) => visibleTo(viewerFor(auth)).hides(id));
        if (method === "GET") return json(res, 200, shown(sharedVm.botSnapshot(bot.id)));
        if (method === "POST") {
          const action = String(body.action ?? "");
          const currentBot = store.bot(bot.id);
          if (!currentBot) return json(res, 404, { error: "no such bot" });
          const cloudOwnerKey = botComputerControlKey(currentBot);
          const leaseResult =
            body.controlLeaseId === undefined
              ? null
              : controlLeaseIdSchema.safeParse(body.controlLeaseId);
          if (leaseResult && !leaseResult.success) {
            return json(res, 400, { error: "controlLeaseId is invalid" });
          }
          const controlLeaseId = leaseResult?.data;
          // A viewer's lease outlives the conversation it was taken through, so only its release is still served.
          if (gone && !(action === "release" && controlLeaseId)) return json(res, 404, { error: "no such task" });
          if (action === "release") cloudComputer.power.renew(cloudOwnerKey);
          if (action === "release" && controlLeaseId) {
            const result = sharedVm.release(bot, threadId, controlLeaseId);
            return json(res, 200, { ...shown(result.snapshot), released: result.released });
          }
          if (action === "check" && controlLeaseId) {
            return json(res, 200, shown(sharedVm.check(bot, threadId, controlLeaseId)));
          }
          if (action !== "take" && action !== "release") return json(res, 400, { error: "action must be take, release, or check" });
          if (body.target !== undefined && (typeof body.target !== "string" || !DESKTOP_VIEWER_TARGET.test(body.target))) return json(res, 400, { error: "target is not a desktop" });
          const controlKey = sharedVm.holdKey(bot, threadId, body.target);
          if (controlKey === null) return json(res, 409, { error: "This conversation does not show that desktop" });
          if (action === "release") return json(res, 200, shown(computerControl.release(controlKey)));
          if (cloudLifecycleBusyBots.has(bot.id) || cloudLifecycleBusyBots.has(cloudOwnerKey)) {
            return json(res, 409, { error: "this bot's cloud computer is being changed — wait before taking control" });
          }
          const refusal = sharedVm.takeRefusal(controlKey);
          if (refusal) return json(res, 409, { error: refusal });
          const phoneVm = sharedVm.armed(auth, bot, threadId, controlKey, body.target);
          if (!controlLeaseId) return phoneVm ? json(res, 400, { error: "A phone's take of a Local VM needs a controlLeaseId, so its hold can lapse when the phone goes away" }) : json(res, 200, shown(computerControl.take(controlKey)));
          const result = computerControl.acquireLease(controlKey, controlLeaseId, { armed: phoneVm });
          return json(res, 200, { ...shown(result.snapshot), owned: result.owned, acquired: result.acquired });
        }
        return json(res, 405, { error: "method not allowed" });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/computer\/viewer-close$/,
      handler: async ({ req, res, url, auth, json }, m) => {
        const bot = computerPreviewBot(m![1], url);
        if (!bot) return json(res, 404, { error: "no such bot" });
        if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "content-type must be application/json" });
        }
        const closedViewers = auth.kind === "session" ? desktopViewer.closeForOwner(auth.session.id, bot.id) : 0;
        if (bot.cloudBackend === "vps") return json(res, 200, vps.closeVpsDesktopTunnel(bot.id));
        return json(res, 200, { closed: closedViewers > 0 });
      },
    },
    {
      method: "POST",
      path: /^\/api\/bots\/([\w-]+)\/computer\/(provision|join|sleep|exec|screenshot|remove)$/,
      handler: async ({ req, res, url, auth, json, readBody }, m) => {
        const botId = m![1];
        const previewOnly = m![2] === "screenshot" || m![2] === "join";
        const bot = previewOnly ? computerPreviewBot(botId, url) : store.bot(botId);
        if (!bot) return json(res, 404, { error: "no such bot" });
        const threadPreview = previewOnly && url.searchParams.has("threadId");
        if (threadPreview && await computerPreviewSurface(bot, bot.threadId) !== "cloud") {
          return json(res, 409, { error: "This conversation is not using the cloud computer" });
        }
        // JSON only makes every computer mutation a non-simple request: a hostile page cannot submit it with a form.
        if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "content-type must be application/json" });
        }
        if (m![2] === "join" && bot.cloudBackend === "vps") {
          for (let pending; (pending = vpsJoinRequests.get(botId));) await pending;
        }
        const remoteProvider: RemoteComputerProvider = bot.cloudBackend === "vps" ? "vps" : "box";
        if (computerProviderConfigTransitions.has(remoteProvider)) {
          return json(res, 409, { error: providerTransitionMessage(remoteProvider) });
        }
        if (cloudLifecycleBusyBots.has(botId)) {
          return json(res, 409, { error: "this bot's cloud computer is being changed — wait for it to finish" });
        }
        const teamComputer = inheritedTeamComputer(bot);
        if (teamComputer) {
          const key = teamComputerOwner(teamComputer.id);
          if (cloudLifecycleBusyBots.has(key)) return json(res, 409, { error: "This team computer is being changed; wait for it to finish" });
          if (m![2] === "provision" || m![2] === "remove") return json(res, 409, { error: "Manage this shared computer from the Team map" });
          if (m![2] === "exec") return json(res, 409, { error: "Use the bot's scoped computer tools for this shared desktop" });
          if (m![2] === "join" && !computerControl.snapshot(key).held) return json(res, 409, { error: "Take control before opening this shared desktop" });
          if (m![2] === "screenshot") {
            res.setHeader("cache-control", "private, no-store");
            try { return json(res, 200, await computerPreviews.capture(key, () => cloudComputer.screenshot(cfg, key))); }
            finally { cloudComputer.power.used(key); }
          }
          const release = m![2] === "sleep" ? claimTeamComputerLifecycle(teamComputer) : claimBotComputerLifecycle(key, true);
          try {
            if (m![2] === "join") return json(res, 200, await cloudComputer.joinReady(cfg, key));
            return json(res, 200, await cloudComputer.sleep(cfg, key));
          } finally { release(); if (m![2] !== "sleep") cloudComputer.power.used(key); }
        }
        if (bot.cloudBackend === "vps") {
          if (m![2] === "screenshot") {
            res.setHeader("cache-control", "private, no-store");
            return json(res, 200, await computerPreviews.capture(botId, () => vps.vpsComputerScreenshot(vpsConfigForBot(cfg, bot), botId)));
          }
          const releaseComputerLifecycle = claimBotComputerLifecycle(botId, m![2] === "join");
          // Settles only after the lane is released, so a waiter can claim it.
          let joinSettled: (() => void) | undefined;
          if (m![2] === "join") vpsJoinRequests.set(botId, new Promise(resolve => { joinSettled = resolve; }));
          try {
            if (m![2] === "exec") {
              return json(res, 409, { error: "the VPS console is available to the bot through its scoped computer tools" });
            }
            if (m![2] === "provision" && bot.computer !== "cloud" && !bot.autoStartVps) {
              return json(res, 409, { error: "Auto may start this VPS only after Start VPS automatically is enabled" });
            }
            if ((m![2] === "sleep" || m![2] === "remove") && (bot.busy || activeVpsThreads.has(botId))) {
              return json(res, 409, { error: "the VPS computer is being used by this bot — interrupt the turn first" });
            }
            if (m![2] === "join") {
              const remote = auth.kind !== "loopback";
              const result = await vps.vpsComputerJoin(vpsConfigForBot(cfg, bot), botId, undefined, remote,
                () => vpsIdles.get(botId)?.touch());
              touchVpsIdle(bot);
              return json(res, 200, { ...result, joinUrl: remote
                ? desktopViewerUrl(`vps/${botId}`, bot.threadId) : result.joinUrl });
            }
            const action = m![2] === "provision" ? "provision" : m![2] === "remove" ? "remove" : "stop";
            const status = await vps.vpsComputerAction(action, vpsConfigForBot(cfg, bot), botId);
            if (status.container === "running") touchVpsIdle(bot); else cancelVpsIdle(botId);
            return json(res, 200, status);
          } finally {
            releaseComputerLifecycle();
            if (joinSettled) {
              vpsJoinRequests.delete(botId);
              joinSettled();
            }
          }
        }
        const activeCloudTurn = botHasActiveTurn(botId);
        if (["provision", "sleep"].includes(m![2]) && activeCloudTurn) {
          return json(res, 409, {
            error: CLOUD_COMPUTER_BUSY_ERROR,
          });
        }
        let remoteCommand: string | undefined;
        if (m![2] === "exec") {
          const body = await readBody(req);
          remoteCommand = String(body?.command ?? "");
          if (remoteCommand.length > cloudComputer.MAX_REMOTE_COMMAND_LENGTH) {
            return json(res, 400, {
              error: `command is too long (maximum ${cloudComputer.MAX_REMOTE_COMMAND_LENGTH} characters)`,
            });
          }
        }
        if (bot.computer !== "cloud" && !threadPreview) {
          return json(res, 409, {
            error: "Choose Cloud computer before changing or opening this cloud computer. Auto only checks existing computer state.",
          });
        }

        if (m![2] === "screenshot") {
          res.setHeader("cache-control", "private, no-store");
          try { return json(res, 200, await computerPreviews.capture(botId, () => cloudComputer.screenshot(cfg, botId))); }
          finally { cloudComputer.power.used(botId); }
        }
        const releaseComputerLifecycle = claimBotComputerLifecycle(botId, m![2] === "join");
        try {
          switch (m![2]) {
            case "provision":
              return json(res, 200, await cloudComputer.provision(cfg, botId, bot.name));
            case "join":
              return json(res, 200, await (activeCloudTurn || (threadPreview && bot.computer !== "cloud") ? cloudComputer.joinReady(cfg, botId) : cloudComputer.join(cfg, botId)));
            case "sleep":
              return json(res, 200, await cloudComputer.sleep(cfg, botId));
            case "exec":
              return json(res, 200, await cloudComputer.execOn(cfg, botId, remoteCommand ?? ""));
          }
        } finally {
          releaseComputerLifecycle();
          if (m![2] !== "sleep") cloudComputer.power.used(botId);
        }
      },
    },
  ];
}
