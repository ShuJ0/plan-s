import { describe, expect, it, vi } from "vitest";

import { createSettlementQueue, releaseSettledResources } from "./turn-settlement.ts";

describe("a turn end's settlement lease", () => {
  it("is taken once per thread: a repeated claim is refused while the first is held", () => {
    const settling = new Set<string>();
    const queue = createSettlementQueue(settling);
    const lease = queue.claim("th", "turn-1");
    expect(lease).toMatchObject({ threadId: "th", turnId: "turn-1" });
    expect(queue.settling("th")).toBe(true);
    expect(queue.claim("th", "turn-1")).toBeUndefined();
    expect(settling).toEqual(new Set(["th"]));
  });

  it("frees the thread and runs the finish once when the released work settles", async () => {
    const settling = new Set<string>();
    const queue = createSettlementQueue(settling);
    const lease = queue.claim("th", "turn-1")!;
    const finish = vi.fn();
    await queue.release(lease, Promise.resolve(), finish);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(queue.settling("th")).toBe(false);
    // A second release of the same lease runs nothing.
    await queue.release(lease, Promise.resolve(), finish);
    expect(finish).toHaveBeenCalledTimes(1);
    // The thread is free again, so the next end claims cleanly.
    expect(queue.claim("th", "turn-2")).toBeDefined();
  });

  it("keeps the thread settling while its lease is not released, so no later end can settle twice", async () => {
    const settling = new Set<string>();
    const queue = createSettlementQueue(settling);
    const lease = queue.claim("th", "turn-1")!;
    queue.claim("th", "turn-1");
    expect(queue.settling("th")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queue.settling("th")).toBe(true);
    const finish = vi.fn();
    await queue.release(lease, Promise.resolve(), finish);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(queue.settling("th")).toBe(false);
  });

  it("runs the finish once even when the released work rejects, then frees the thread", async () => {
    const settling = new Set<string>();
    const queue = createSettlementQueue(settling);
    const lease = queue.claim("th", "turn-1")!;
    const finish = vi.fn();
    await expect(queue.release(lease, Promise.reject(new Error("digest failed")), finish)).rejects.toThrow("digest failed");
    expect(finish).toHaveBeenCalledTimes(1);
    expect(queue.settling("th")).toBe(false);
  });
});

describe("releasing a settled turn's resources", () => {
  it("releases a replaced generation's own claims but never its computer", () => {
    const released: string[] = [];
    releaseSettledResources({
      owner: { threadId: "th", generation: "old" },
      current: { threadId: "th", generation: "new" },
      endComputer: () => released.push("end-vps"),
      releaseComputer: () => released.push("release-vm"),
      releaseTurnResources: () => released.push("release-turn"),
    });
    expect(released).toEqual(["release-turn"]);
  });

  it("releases the computer when the generation still owns the thread", () => {
    const released: string[] = [];
    const owner = { threadId: "th", generation: "same" };
    releaseSettledResources({
      owner,
      current: owner,
      endComputer: () => released.push("end-vps"),
      releaseComputer: () => released.push("release-vm"),
      releaseTurnResources: (releasedOwner) => released.push("release-turn:" + releasedOwner?.generation),
    });
    expect(released).toEqual(["end-vps", "release-vm", "release-turn:same"]);
  });
});
