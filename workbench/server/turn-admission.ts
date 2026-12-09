// The turn start's refusal policy, as decisions: what stops a turn, in which order, and the exact words and code
// each refusal carries. Callers gather the facts; these functions do no IO, so every branch is testable on its own.
import { BOT_HELD_CODE, BOT_PAUSED_CODE } from "../shared/bot-limit.ts";

export interface TurnRefusal {
  status: number;
  code?: string;
  message: string;
}

/** The error a turn start throws for a refusal: the same shape callers have always caught ({ status, code? }). */
export function turnRefusalError(refusal: TurnRefusal): Error & { status: number; code?: string } {
  return Object.assign(new Error(refusal.message), refusal.code ? { status: refusal.status, code: refusal.code } : { status: refusal.status });
}

/** A person's pause comes before the Starter plan's own. The code says which pause refused. */
export function pausedTurnRefusal(facts: {
  held: boolean;
  heldWords?: string | null;
  pausedWords?: string | null;
}): TurnRefusal | null {
  const words = facts.heldWords ?? facts.pausedWords;
  return words ? { status: 409, code: facts.held ? BOT_HELD_CODE : BOT_PAUSED_CODE, message: words } : null;
}

export function approvalSettlingRefusal(waiting: boolean): TurnRefusal | null {
  return waiting ? { status: 409, code: "settling", message: "this bot's approval level is still being confirmed — try again" } : null;
}

/** A provider moving between accounts refuses an ordinary turn; an incident report goes on without a computer. */
export function providerTransitionOutcome(
  transitionError: string | null | undefined,
  incident: boolean,
): { refusal: TurnRefusal | null; computerSkipped?: string } {
  if (!transitionError) return { refusal: null };
  return incident ? { refusal: null, computerSkipped: transitionError } : { refusal: { status: 409, message: transitionError } };
}

export function providerAccountChangingRefusal(changing: boolean): TurnRefusal | null {
  return changing ? { status: 409, code: "settling", message: "this provider account is being updated — try again shortly" } : null;
}

const CLOUD_COMPUTER_CHANGING = "this bot's cloud computer is being changed — wait for it to finish";

/** A cloud computer being changed refuses an ordinary turn; an incident report goes on without a computer. */
export function cloudComputerChangingOutcome(
  changing: boolean,
  incident: boolean,
): { refusal: TurnRefusal | null; computerSkipped?: string } {
  if (!changing) return { refusal: null };
  return incident ? { refusal: null, computerSkipped: CLOUD_COMPUTER_CHANGING } : { refusal: { status: 409, code: "settling", message: CLOUD_COMPUTER_CHANGING } };
}

export function threadBusyRefusal(busy: boolean): TurnRefusal | null {
  return busy ? { status: 409, code: "thread_busy", message: "this thread is already working — interrupt it first" } : null;
}

export function roomTurnRefusal(held: boolean): TurnRefusal | null {
  return held ? { status: 409, code: "thread_busy", message: "the bot is already working in a channel — wait for it to finish" } : null;
}

export function threadLimitRefusal(atCapacity: boolean, words: string): TurnRefusal | null {
  return atCapacity ? { status: 409, code: "thread_limit", message: words } : null;
}

export function hostedModelRefusal(refusal: string | null | undefined): TurnRefusal | null {
  return refusal ? { status: 409, message: refusal } : null;
}

/** What a turn start does when its provider instance is gone: retry a removed computer's move, then refuse. */
export function missingProviderOutcome(facts: {
  missing: true;
  instanceId: string;
  removedComputerInstance: boolean;
}): { refusal: TurnRefusal; retryMove: boolean };
export function missingProviderOutcome(facts: {
  missing: false;
  instanceId: string;
  removedComputerInstance: boolean;
}): { refusal: null; retryMove: false };
export function missingProviderOutcome(facts: {
  missing: boolean;
  instanceId: string;
  removedComputerInstance: boolean;
}): { refusal: TurnRefusal | null; retryMove: boolean } {
  if (!facts.missing) return { refusal: null, retryMove: false };
  return {
    retryMove: facts.removedComputerInstance,
    refusal: { status: 409, message: `provider instance "${facts.instanceId}" is unavailable — pick another model in settings` },
  };
}

export function managedPolicyTurnRefusal(refusal: string | null | undefined): TurnRefusal | null {
  return refusal ? { status: 409, code: "managed_policy", message: refusal } : null;
}

/** The engine capability families: an outside conversation, and work from My Cloud, each need confinement. */
export function capabilityTurnRefusal(facts: {
  guestConfined: boolean;
  botApi: boolean;
  guestTurns: string | undefined;
  linkLimited: boolean;
  /** Called only when this family refuses: the words are localized and read the thread. */
  guestWords: () => string;
  botApiWords: () => string;
  linkWords: string;
}): TurnRefusal | null {
  if (facts.guestConfined && facts.guestTurns !== "confined") {
    return { status: 409, code: "guest_engine", message: facts.botApi ? facts.botApiWords() : facts.guestWords() };
  }
  if (facts.linkLimited && facts.guestTurns !== "confined") {
    return { status: 409, code: "link_engine", message: facts.linkWords };
  }
  return null;
}
