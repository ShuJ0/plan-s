// A turn's end is settled once: the lease is claimed for the thread, the finish runs when the
// work it started settles, and a thread already settling refuses a second claim.

import type { TurnOwner } from "../turn-resources.ts";

const LEASE: unique symbol = Symbol("settlement-lease");

/** Proof that one turn end holds its thread's settlement; only this module's queue mints one. */
export interface SettlementLease {
  readonly threadId: string;
  readonly turnId: string;
  readonly [LEASE]: true;
}

export interface SettlementQueue {
  /** Undefined when the thread is already settling, so a repeated end settles nothing. */
  claim(threadId: string, turnId: string | undefined): SettlementLease | undefined;
  /** An end that keeps the thread settling (retains its lease) simply does not call this. */
  /** Deletes the thread from the settling set, then runs `finish`, once per lease. */
  release(lease: SettlementLease, work: Promise<unknown>, finish: () => void): Promise<unknown>;
  settling(threadId: string): boolean;
}

export function createSettlementQueue(settlingTurns: Set<string>): SettlementQueue {
  const released = new WeakSet<SettlementLease>();
  return {
    claim(threadId, turnId) {
      if (settlingTurns.has(threadId)) return undefined;
      settlingTurns.add(threadId);
      return { threadId, turnId: turnId ?? "", [LEASE]: true };
    },
    release(lease, work, finish) {
      if (released.has(lease)) return Promise.resolve();
      released.add(lease);
      return work.finally(() => {
        settlingTurns.delete(lease.threadId);
        finish();
      });
    },
    settling(threadId) {
      return settlingTurns.has(threadId);
    },
  };
}

export interface SettledResourceRelease {
  /** The owner captured when the turn ended. */
  readonly owner: TurnOwner | undefined;
  /** The thread's owner now: a replacement generation must keep its computer. */
  readonly current: TurnOwner | undefined;
  endComputer(): void;
  releaseComputer(): void;
  releaseTurnResources(owner: TurnOwner | undefined): void;
}

/** Releases the turn's own claims always, and its computer only while no newer generation owns the thread. */
export function releaseSettledResources(settlement: SettledResourceRelease): void {
  if (settlement.owner && settlement.current?.generation === settlement.owner.generation) {
    settlement.endComputer();
    settlement.releaseComputer();
  }
  settlement.releaseTurnResources(settlement.owner);
}
