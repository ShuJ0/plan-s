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
  /** Opens the thread's dispatch window for the owner being dispatched. A window already open stays as it was. */
  begin(owner: DispatchOwner): void;
  /** Closes the thread's window and clears the owners stop() marked in it, releasing a waiter before the TTL. */
  settle(threadId: string): void;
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
 * The stop handshake of a thread's turns.
 *
 * A thread has one dispatch window: begin() opens it for the owner being dispatched, and settle() closes it, clearing
 * the owners stop() marked inside. stop() leaves an owner only while the window is open for that owner; abandon()
 * leaves one outside the window too. Every mark notifies the watchdog once that the turn's events are discarded;
 * clear() and settle() never notify. TTL expiry and waiter wake-ups belong to the pending cancellations passed in.
 */
export function createDispatchHandshake(deps: DispatchHandshakeDeps): DispatchHandshake {
  const windows = new Map<string, { owner: DispatchOwner; marked: Set<string> }>();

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
      if (windows.has(owner.threadId)) return;
      windows.set(owner.threadId, { owner: { ...owner }, marked: new Set() });
    },

    settle(threadId) {
      const window = windows.get(threadId);
      if (!window) return;
      windows.delete(threadId);
      for (const id of window.marked) deps.pending.clear(threadId, id);
    },

    stop(owner) {
      const window = windows.get(owner.threadId);
      if (!window || !sameOwner(window.owner, owner)) return;
      window.marked.add(mark(owner));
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
