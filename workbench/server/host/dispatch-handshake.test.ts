import { describe, expect, it, vi } from "vitest";

import { PendingTurnCancellations } from "../turn-dispatch-guard.ts";
import { createDispatchHandshake, type DispatchOwner, type DispatchOwnerKind } from "./dispatch-handshake.ts";

const owner = (kind: DispatchOwnerKind, id: string, threadId = "thread-1"): DispatchOwner => ({ kind, threadId, id });

function handshakeWith(ttlMs = 30_000) {
  const pending = new PendingTurnCancellations(ttlMs);
  const discarded = vi.fn();
  const handshake = createDispatchHandshake({ pending, watchdog: () => ({ eventsDiscarded: discarded }) });
  return { pending, discarded, handshake };
}

describe("dispatch handshake", () => {
  it("keeps owners of different kinds apart on one thread", () => {
    const { pending, handshake } = handshakeWith();
    const direct = owner("direct", "same-id");
    const group = owner("group", "same-id");
    const abandoned = owner("abandoned", "room-1");

    handshake.begin(direct);
    handshake.stop(direct);
    handshake.abandon(group);
    handshake.abandon(abandoned);
    expect(pending.has("thread-1")).toBe(true);

    handshake.clear(direct);
    expect(pending.has("thread-1"), "clearing the direct owner leaves the group and abandoned owners").toBe(true);
    handshake.clear(group);
    expect(pending.has("thread-1"), "the abandoned owner still holds the thread").toBe(true);
    handshake.clear(abandoned);
    expect(pending.has("thread-1")).toBe(false);
  });

  it("leaves an owner only while the thread's dispatch window is open for it", () => {
    const { pending, handshake, discarded } = handshakeWith();
    const stale = owner("direct", "stale");
    handshake.stop(stale);
    expect(pending.has("thread-1"), "no window yet").toBe(false);
    expect(discarded).not.toHaveBeenCalled();

    const current = owner("direct", "current");
    handshake.begin(current);
    expect(handshake.dispatching("thread-1")).toBe(true);
    handshake.stop(stale);
    expect(pending.has("thread-1"), "the window is open for a different owner").toBe(false);

    handshake.stop(current);
    expect(pending.has("thread-1")).toBe(true);

    handshake.settle(current);
    expect(handshake.dispatching("thread-1")).toBe(false);
    expect(pending.has("thread-1")).toBe(false);
  });

  it("releases the thread's wait when the window settles, not at the TTL", async () => {
    const { handshake } = handshakeWith();
    handshake.begin(owner("group", "group-1"));
    handshake.stop(owner("group", "group-1"));

    let released = false;
    const waiting = handshake.wait("thread-1").then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);

    handshake.settle(owner("group", "group-1"));
    await waiting;
    expect(released).toBe(true);
    await expect(handshake.wait("thread-1")).resolves.toBeUndefined();
  });

  it("abandons outside a window and releases on the late callback's clear", async () => {
    const { pending, handshake } = handshakeWith();
    const abandoned = owner("abandoned", "room-1");
    handshake.abandon(abandoned);
    handshake.settle(abandoned);
    expect(pending.has("thread-1"), "settling without a window clears nothing").toBe(true);

    let released = false;
    const waiting = handshake.wait("thread-1").then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);

    handshake.clear(abandoned);
    await waiting;
    expect(released).toBe(true);
  });

  it("notifies the watchdog once per mark and never when clearing or settling", () => {
    const { handshake, discarded } = handshakeWith();
    handshake.abandon(owner("abandoned", "room-1"));
    handshake.begin(owner("direct", "direct-1"));
    handshake.stop(owner("direct", "direct-1"));
    handshake.stop(owner("direct", "direct-1"));
    expect(discarded).toHaveBeenCalledTimes(3);
    expect(discarded).toHaveBeenNthCalledWith(1, "thread-1");
    expect(discarded).toHaveBeenNthCalledWith(2, "thread-1");
    expect(discarded).toHaveBeenNthCalledWith(3, "thread-1");

    handshake.settle(owner("direct", "direct-1"));
    handshake.clear(owner("abandoned", "room-1"));
    expect(discarded).toHaveBeenCalledTimes(3);
  });

  it("lets the TTL expire a hung owner, and a renewed mark keeps its own timer", async () => {
    vi.useFakeTimers();
    try {
      const { handshake } = handshakeWith(100);
      handshake.begin(owner("direct", "direct-1"));
      handshake.stop(owner("direct", "direct-1"));

      let released = false;
      const waiting = handshake.wait("thread-1").then(() => {
        released = true;
      });

      await vi.advanceTimersByTimeAsync(60);
      handshake.stop(owner("direct", "direct-1"));
      await vi.advanceTimersByTimeAsync(60);
      expect(released, "the stale expiry did not clear the renewed owner").toBe(false);

      await vi.advanceTimersByTimeAsync(40);
      await waiting;
      expect(released).toBe(true);
      expect(handshake.dispatching("thread-1"), "the window outlives a TTL expiry").toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-checks the thread's owners after each wake", async () => {
    const { handshake } = handshakeWith();
    const first = owner("abandoned", "first");
    const second = owner("abandoned", "second");
    handshake.abandon(first);

    let released = false;
    const waiting = handshake.wait("thread-1").then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);

    handshake.clear(first);
    handshake.abandon(second);
    await Promise.resolve();
    expect(released, "a mark in the waking turn keeps the next turn waiting").toBe(false);

    handshake.clear(second);
    await waiting;
    expect(released).toBe(true);
  });

  it("ignores a late settle from the owner whose window a newer turn took over", () => {
    const { pending, handshake } = handshakeWith();
    const stale = owner("direct", "stale");
    const current = owner("direct", "current");
    handshake.begin(stale);
    handshake.stop(stale);
    handshake.begin(current);
    handshake.stop(current);

    handshake.settle(stale);
    expect(handshake.dispatching("thread-1"), "the newer turn's window stays open").toBe(true);
    expect(pending.has("thread-1"), "the newer turn's owner stays marked").toBe(true);

    handshake.clear(stale);
    expect(pending.has("thread-1"), "the stale owner's clear leaves the newer mark").toBe(true);
    handshake.settle(current);
    expect(handshake.dispatching("thread-1")).toBe(false);
    expect(pending.has("thread-1")).toBe(false);
  });

  it("takes over an unsettled window for a newer owner, whose Stop then takes effect", async () => {
    const { pending, handshake, discarded } = handshakeWith();
    const hung = owner("direct", "hung");
    const newer = owner("direct", "newer");
    handshake.begin(hung);
    handshake.stop(hung);
    expect(pending.has("thread-1")).toBe(true);

    handshake.begin(newer);
    expect(handshake.dispatching("thread-1"), "the newer turn keeps a window").toBe(true);
    handshake.stop(newer);
    expect(discarded, "the newer Stop reached the watchdog").toHaveBeenCalledTimes(2);

    handshake.settle(newer);
    expect(handshake.dispatching("thread-1")).toBe(false);
    let released = false;
    const waiting = handshake.wait("thread-1").then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released, "the hung owner is still pending for its own clear").toBe(false);

    handshake.clear(hung);
    await waiting;
    expect(released).toBe(true);
  });

  it("keeps a marked owner when the same owner begins again, and releases it on settle", () => {
    const { pending, handshake } = handshakeWith();
    const direct = owner("direct", "direct-1");
    handshake.begin(direct);
    handshake.stop(direct);
    handshake.begin(direct);
    expect(handshake.dispatching("thread-1")).toBe(true);

    handshake.settle(direct);
    expect(pending.has("thread-1")).toBe(false);
  });
});
