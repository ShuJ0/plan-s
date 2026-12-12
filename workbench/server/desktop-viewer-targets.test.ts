import { describe, expect, it, vi } from "vitest";

import type { ContainerComputerStatus, LocalVmTarget } from "./container-computer.ts";
import { localDesktopTarget } from "./desktop-viewer-targets.ts";

const TARGET: LocalVmTarget = { key: "lume:botmac", containerName: "botmac", workspaceDir: "", viewerPort: null, label: "lume" };
const PORT = 6080;
const container = (over: Partial<ContainerComputerStatus> = {}) => ({
  managed: true,
  imageMatches: true,
  network: "loopback",
  container: "running",
  viewer_port: PORT,
  viewer_url: `http://127.0.0.1:${PORT}/vnc.html#password=fixture-secret`,
  ...over,
} as ContainerComputerStatus);

describe("the private desktop's live viewer target", () => {
  it("refuses a Lume desktop: it has no VNC surface to proxy", async () => {
    const touch = vi.fn();
    const lume = container({ managed: false, imageMatches: false, network: "unknown", viewer_port: null, viewer_url: "" });

    await expect(localDesktopTarget(TARGET, { status: async () => lume, touch }).resolve())
      .rejects.toMatchObject({ status: 409, message: "Local VM unavailable" });
    expect(touch).not.toHaveBeenCalled();
  });

  it("still resolves a managed container's loopback viewer, with its port and password", async () => {
    const touch = vi.fn();

    const resolved = await localDesktopTarget(TARGET, { status: async () => container(), touch }).resolve();

    expect(resolved.port).toBe(PORT);
    expect(resolved.password).toBe("fixture-secret");
  });

  it("refuses a container that is no longer managed, matching, loopback or running", async () => {
    for (const over of [{ managed: false }, { imageMatches: false }, { network: "unsafe" as const }, { container: "stopped" as const }, { viewer_url: "" }]) {
      await expect(localDesktopTarget(TARGET, { status: async () => container(over), touch: () => {} }).resolve())
        .rejects.toMatchObject({ status: 409 });
    }
  });
});
