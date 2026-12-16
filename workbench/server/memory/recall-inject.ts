// Avoid re-injecting the same recalled passages on every turn of one engine session: an ACP turn's
// user message stays in the engine's conversation history, so repeating a multi-KB recall block
// inflates every later prompt. Recall still runs in full; only passages already injected within the
// recent window are skipped, and they come back after the window or on a new engine session.
import { RECALL_CLOSE, RECALL_OPEN } from "./prompt.ts";

/** Turns during which a passage already injected into this session is not injected again. */
export const RECALL_REINJECT_TURNS = 24;
const MAX_SEEN_PER_THREAD = 64;
const MAX_THREADS = 256;

interface ThreadState {
  sessionKey: string;
  turn: number;
  updatedAt: number;
  seen: Map<string, number>;
}

const threadStates = new Map<string, ThreadState>();

function pruneExpired(state: ThreadState): void {
  for (const [key, turn] of state.seen) {
    if (state.turn - turn >= RECALL_REINJECT_TURNS) state.seen.delete(key);
  }
  while (state.seen.size > MAX_SEEN_PER_THREAD) {
    const oldest = state.seen.keys().next().value;
    if (oldest === undefined) break;
    state.seen.delete(oldest);
  }
}

function evictOldThreads(): void {
  if (threadStates.size <= MAX_THREADS) return;
  const entries = [...threadStates.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  for (const [key] of entries.slice(0, threadStates.size - MAX_THREADS)) threadStates.delete(key);
}

export interface RecalledTurnInput {
  botId: string;
  threadId: string;
  /** Engine session identity the recalled block is injected into; a change starts a fresh seen set. */
  sessionKey?: string;
  /** True when the turn starts a new engine session (no resumed context). */
  sessionReset?: boolean;
}

export interface RecalledTurnResult {
  text: string;
  injected: number;
  skipped: number;
}

/** Keep only passages not injected into this session within the recent window; renumber and re-fence. */
export function prepareRecalledForTurn(recalled: string, input: RecalledTurnInput): RecalledTurnResult {
  const key = `${input.botId}\u0000${input.threadId}`;
  const sessionKey = input.sessionKey ?? "";
  let state = threadStates.get(key);
  if (
    !state
    || input.sessionReset === true
    || (state.sessionKey && sessionKey && state.sessionKey !== sessionKey)
  ) {
    state = { sessionKey, turn: 0, updatedAt: Date.now(), seen: new Map() };
    threadStates.set(key, state);
  } else if (!state.sessionKey && sessionKey) {
    state.sessionKey = sessionKey;
  }
  state.turn += 1;
  state.updatedAt = Date.now();
  pruneExpired(state);
  evictOldThreads();

  const lines = recalled.split("\n");
  const openIndex = lines.indexOf(RECALL_OPEN);
  const closeIndex = lines.lastIndexOf(RECALL_CLOSE);
  if (openIndex < 0 || closeIndex <= openIndex) return { text: recalled, injected: 0, skipped: 0 };

  const kept: string[] = [];
  let skipped = 0;
  for (const line of lines.slice(openIndex + 1, closeIndex)) {
    if (!line.trim()) continue;
    const body = line.replace(/^\[\d+\]\s*/, "");
    const lastTurn = state.seen.get(body);
    if (lastTurn !== undefined && state.turn - lastTurn < RECALL_REINJECT_TURNS) {
      skipped += 1;
      continue;
    }
    kept.push(body);
    state.seen.delete(body);
    state.seen.set(body, state.turn);
  }
  if (!kept.length) return { text: "", injected: 0, skipped };
  const rendered = kept.map((body, index) => `[${index + 1}] ${body}`);
  return { text: `${RECALL_OPEN}\n\n${rendered.join("\n")}\n${RECALL_CLOSE}`, injected: kept.length, skipped };
}

/** Test seam: forget all per-thread recall-injection state. */
export function resetRecalledInjectionState(): void {
  threadStates.clear();
}
