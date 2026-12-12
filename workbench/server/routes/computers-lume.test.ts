// The Computer panel's frames: the panel route asks the one seam for a frame, whichever desktop answers it.
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AppConfig } from "../config.ts";
import type { LocalVmBackend, LocalVmStatus } from "../local-vm-backend.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { BotRecord } from "../store.ts";
import { createComputerRoutes, createComputerService, type ComputerServiceDeps } from "./computers.ts";
import { dispatchRoutes, type RouteContext } from "./table.ts";

const LUME_TARGET = { key: "lume:botmac", containerName: "botmac", workspaceDir: "", viewerPort: null, label: "lume" };
const LEASE = "phone-lease-0123456789";
const BOT = { id: "scout", threadId: "thread", name: "Scout", computer: "vm" } as unknown as BotRecord;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(600),
  Buffer.from("IEND", "ascii"),
]).toString("base64");

const LUME_STATUS = {
  backend: "lume", ready: false, desktopReady: false, container: "stopped", resumable: true,
  problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
} as unknown as LocalVmStatus;

function fixture(
  frame: () => Promise<{ png: string; format: "png" | "jpeg" }>,
  status: () => Promise<LocalVmStatus> = async () => LUME_STATUS,
) {
  const backend = { frame: vi.fn(frame), status: vi.fn(status) } as unknown as LocalVmBackend;
  const deps = {
    store: { bot: (id: string) => (id === "scout" ? BOT : null), bots: [BOT], sections: [] },
    cfg: { localVm: { backend: "lume" } } as AppConfig,
    localVmBackend: backend,
    localVmTargetForStatus: () => LUME_TARGET,
    localVmTargetForSettings: () => LUME_TARGET,
    localVmIdleFor: () => ({ touch: () => {}, cancel: () => {} }),
    computerPreviewBot: (id: string) => (id === "scout" ? BOT : null),
    computerPreviewSurface: async () => "vm",
    controlLeaseIdSchema: z.string().min(16).max(120).regex(/^[A-Za-z0-9_-]+$/),
    computerControl: { beat: () => true },
    localVmLeaseKey: (bot: { id: string }) => `local:${bot.id}`,
  } as unknown as ComputerServiceDeps;
  const handler = createComputerRoutes(createComputerService(deps));
  const post = async (href: string) => {
    const sent: Array<{ status: number; body: any }> = [];
    const url = new URL(`http://127.0.0.1${href}`);
    const out = await dispatchRoutes(handler, {
      req: { headers: { "content-type": "application/json" } } as unknown as IncomingMessage,
      res: { setHeader: () => {} } as unknown as ServerResponse,
      url, path: url.pathname, method: "POST",
      auth: { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth,
      json: ((_res: ServerResponse, status: number, body: unknown) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: (async () => ({})) as RouteContext["readBody"],
    });
    expect(out).toBe(true);
    return sent[0]!;
  };
  return { post, backend };
}

describe("the Computer panel's private desktop frames", () => {
  it("serves the Lume frame the seam captured as a viewable image", async () => {
    const { post, backend } = fixture(async () => ({ png: PNG, format: "png" }));

    const shot = await post("/api/bots/scout/local-computer/screenshot");

    expect(shot.status).toBe(200);
    expect(shot.body).toEqual({ image: `data:image/png;base64,${PNG}` });
    expect(backend.frame).toHaveBeenCalledWith(LUME_TARGET);
  });

  it("serves the Settings panel's frame from the configured Lume desktop", async () => {
    const { post } = fixture(async () => ({ png: PNG, format: "jpeg" }));

    const shot = await post("/api/local-computer/screenshot");

    expect(shot.status).toBe(200);
    expect(shot.body).toEqual({ image: `data:image/jpeg;base64,${PNG}` });
  });

  it("refuses the live viewer for a Lume desktop with the honest reason to fix it", async () => {
    const { post, backend } = fixture(async () => ({ png: PNG, format: "png" }));

    const joined = await post(`/api/bots/scout/local-computer/join?controlLeaseId=${LEASE}`);

    expect(joined.status).toBe(409);
    expect(joined.body.error).toBe("The Lume VM botmac is stopped. A turn that needs this desktop starts it.");
    expect(joined.body).not.toHaveProperty("joinUrl");
    expect(joined.body).not.toHaveProperty("socketPath");
    expect(backend.frame).not.toHaveBeenCalled();
  });

  it("falls back to the frame flow when a ready Lume desktop has no problem to name", async () => {
    const { post } = fixture(async () => ({ png: PNG, format: "png" }), async () => ({ ...LUME_STATUS, problem: null } as LocalVmStatus));

    const joined = await post(`/api/bots/scout/local-computer/join?controlLeaseId=${LEASE}`);

    expect(joined.status).toBe(409);
    expect(joined.body.error).toBe("The Lume desktop has no live viewer; watch its screen in the Computer panel");
  });

  it("passes a not-ready Lume desktop's refusal through unchanged", async () => {
    const { post } = fixture(async () => {
      throw Object.assign(new Error("The Lume VM botmac is stopped. A turn that needs this desktop starts it."), { status: 409 });
    });

    await expect(post("/api/bots/scout/local-computer/screenshot")).rejects.toMatchObject({
      status: 409,
      message: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    });
  });
});
