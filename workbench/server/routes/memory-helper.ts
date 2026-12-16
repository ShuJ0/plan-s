// Onboarding and diagnostics routes for the local Hindsight runtime helper (H8 #236).
// The helper bearer token is never returned; only configured-or-not and the loopback baseUrl.
import type { HindsightHelper, HindsightHelperStatus } from "../hindsight/helper.ts";
import { HINDSIGHT_HELPER_PRIVACY } from "../hindsight/helper.ts";
import type { MemoryRuntimeStatus } from "../memory/runtime.ts";
import type { RouteEntry } from "./table.ts";

export interface MemoryHelperRouteDeps {
  helper: HindsightHelper | null;
  mode(): "local" | "remote" | "off";
  runtimeStatus(): MemoryRuntimeStatus;
  remoteBaseUrl?(): string | undefined;
  remoteTokenConfigured?(): boolean;
}

export function createMemoryHelperRoutes(deps: MemoryHelperRouteDeps): RouteEntry[] {
  const summary = (): Record<string, unknown> => {
    const mode = deps.mode();
    const runtime = deps.runtimeStatus();
    const base = deps.helper && mode === "local"
      ? deps.helper.status("local")
      : {
          mode,
          state: mode === "remote" ? "stopped" : "not-installed",
          helperInstalled: false,
          ...(deps.remoteBaseUrl?.() ? { baseUrl: deps.remoteBaseUrl!() } : {}),
          tokenConfigured: Boolean(deps.remoteTokenConfigured?.()),
          desiredRunning: false,
          apiReady: false,
          gatewayReady: false,
          restartCount: 0,
          crashCount: 0,
          autoRestart: false,
          privacy: HINDSIGHT_HELPER_PRIVACY,
        } satisfies Partial<HindsightHelperStatus> & Record<string, unknown>;
    return {
      ...base,
      runtime: {
        configured: runtime.configured,
        ...(runtime.baseUrl ? { baseUrl: runtime.baseUrl } : {}),
        metrics: runtime.metrics,
        suppressedTerms: runtime.suppressedTerms,
        expiryEntries: runtime.expiryEntries,
        chatLedgerEntries: runtime.chatLedgerEntries,
      },
    };
  };

  const requireHelper = (ctx: Parameters<RouteEntry["handler"]>[0]): HindsightHelper | null => {
    if (!deps.helper) {
      ctx.json(ctx.res, 409, { error: "The local Hindsight runtime helper is not enabled (mode is remote or off).", ...summary() });
      return null;
    }
    return deps.helper;
  };

  return [
    { method: "GET", path: "/api/memory/helper", handler: async (ctx) => { ctx.json(ctx.res, 200, summary()); } },
    {
      method: "GET",
      path: "/api/memory/helper/logs",
      handler: async (ctx) => {
        if (!deps.helper) return ctx.json(ctx.res, 200, { path: null, lines: [] });
        const requested = Number(ctx.url.searchParams.get("lines") ?? 120);
        const lines = Number.isFinite(requested) ? Math.max(1, Math.min(500, Math.trunc(requested))) : 120;
        ctx.json(ctx.res, 200, deps.helper.logs(lines));
      },
    },
    {
      method: "POST",
      path: "/api/memory/helper/start",
      handler: async (ctx) => {
        const helper = requireHelper(ctx);
        if (!helper) return;
        try {
          await helper.start();
          ctx.json(ctx.res, 200, summary());
        } catch (error) {
          ctx.json(ctx.res, 503, { error: error instanceof Error ? error.message : String(error), ...summary() });
        }
      },
    },
    {
      method: "POST",
      path: "/api/memory/helper/stop",
      handler: async (ctx) => {
        const helper = requireHelper(ctx);
        if (!helper) return;
        await helper.stop();
        ctx.json(ctx.res, 200, summary());
      },
    },
    {
      method: "POST",
      path: "/api/memory/helper/restart",
      handler: async (ctx) => {
        const helper = requireHelper(ctx);
        if (!helper) return;
        try {
          await helper.restart();
          ctx.json(ctx.res, 200, summary());
        } catch (error) {
          ctx.json(ctx.res, 503, { error: error instanceof Error ? error.message : String(error), ...summary() });
        }
      },
    },
    {
      method: "POST",
      path: "/api/memory/helper/export",
      handler: async (ctx) => {
        const helper = requireHelper(ctx);
        if (!helper) return;
        try {
          const exported = await helper.exportData();
          ctx.json(ctx.res, 200, { ...exported, ...summary() });
        } catch (error) {
          ctx.json(ctx.res, 500, { error: error instanceof Error ? error.message : String(error), ...summary() });
        }
      },
    },
    {
      method: "POST",
      path: "/api/memory/helper/reset",
      handler: async (ctx) => {
        const helper = requireHelper(ctx);
        if (!helper) return;
        const body = await ctx.readBody(ctx.req, 4096).catch(() => null) as { confirm?: unknown } | null;
        if (!body || body.confirm !== true) {
          return ctx.json(ctx.res, 400, { error: "Confirmation required: send {\"confirm\":true} to delete local memory data.", ...summary() });
        }
        try {
          await helper.resetData();
          ctx.json(ctx.res, 200, summary());
        } catch (error) {
          ctx.json(ctx.res, 500, { error: error instanceof Error ? error.message : String(error), ...summary() });
        }
      },
    },
  ];
}
