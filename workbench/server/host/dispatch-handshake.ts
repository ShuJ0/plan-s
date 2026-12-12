import type { PendingTurnCancellations } from "../turn-dispatch-guard.ts";

/** The kind of a stop handshake's owner: a direct turn, a room member turn, or a room turn abandoned before its provider id. */
export type DispatchOwnerKind = "direct" | "group" | "abandoned";

/** An owner waiting out a thread's stop handshake. The kind is part of its identity: the same id in two kinds means two owners. */
export interface DispatchOwner {
  kind: DispatchOwnerKind;
  threadId: string;
  id: string;
}

/** What the handshake tells the watchdog when a turn's events are discarded: the turn can no longer report its own end. */
export interface DispatchWatchdog {
  eventsDiscarded(threadId: string): void;
}

export interface DispatchHandshakeDeps {
  /** The pending cancellations that own each owner's TTL and each waiter. */
  pending: PendingTurnCancellations;
  /** Late-bound: the composition root makes the watchdog after its host modules. */
  watchdog: () => DispatchWatchdog;
}

/** The stop handshake of a thread's turns, which nobody but this object marks or waits on. */
export interface DispatchHandshake {
  /** Opens the thread's dispatch window for the owner being dispatched. The same owner keeps its window and marks; a different owner takes it over. */
  begin(owner: DispatchOwner): void;
  /** Closes the thread's window only while it still belongs to the owner, clearing the owner stop() marked in it. */
  settle(owner: DispatchOwner): void;
  /** Leaves the owner while the thread's window is open for that same owner; no window or another owner is a no-op. */
  stop(owner: DispatchOwner): void;
  /** Leaves the owner even outside a window, for a room turn given up before its provider id exists. */
  abandon(owner: DispatchOwner): void;
  /** Clears one owner exactly, for a late callback that arrives after its window closed. */
  clear(owner: DispatchOwner): void;
  /** Resolves once every owner on the thread is cleared, re-checking after each wake. */
  wait(threadId: string): Promise<void>;
  /** Whether the thread is inside a dispatch window. */
  dispatching(threadId: string): boolean;
}

const OWNER_PREFIX: Record<DispatchOwnerKind, string> = {
  direct: "direct",
  group: "group",
  abandoned: "room-abandoned",
};

/**
 * A thread has at most one dispatch window, and an owner's kind is part of its identity, so different kinds never clear
 * each other. Marks notify the watchdog once; TTL expiry and waiter wake-ups belong to the pending cancellations.
 */
export function createDispatchHandshake(deps: DispatchHandshakeDeps): DispatchHandshake {
  const windows = new Map<string, { owner: DispatchOwner; markedOwnerId?: string }>();

  const ownerId = (owner: DispatchOwner): string => `${OWNER_PREFIX[owner.kind]}:${owner.id}`;
  const sameOwner = (left: DispatchOwner, right: DispatchOwner): boolean =>
    left.kind === right.kind && left.threadId === right.threadId && left.id === right.id;
  const mark = (owner: DispatchOwner): string => {
    const id = ownerId(owner);
    deps.pending.mark(owner.threadId, id);
    deps.watchdog().eventsDiscarded(owner.threadId);
    return id;
  };

  return {
    begin(owner) {
      const window = windows.get(owner.threadId);
      if (window && sameOwner(window.owner, owner)) return;
      windows.set(owner.threadId, { owner: { ...owner } });
    },

    settle(owner) {
      const window = windows.get(owner.threadId);
      if (!window || !sameOwner(window.owner, owner)) return;
      windows.delete(owner.threadId);
      if (window.markedOwnerId !== undefined) deps.pending.clear(owner.threadId, window.markedOwnerId);
    },

    stop(owner) {
      const window = windows.get(owner.threadId);
      if (!window || !sameOwner(window.owner, owner)) return;
      window.markedOwnerId = mark(owner);
    },

    abandon(owner) {
      mark(owner);
    },

    clear(owner) {
      deps.pending.clear(owner.threadId, ownerId(owner));
    },

    wait(threadId) {
      return deps.pending.waitForClear(threadId);
    },

    dispatching(threadId) {
      return windows.has(threadId);
    },
  };
}
