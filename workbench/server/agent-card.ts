import type { MausColor } from "../shared/wire.ts";
import type { Message } from "./store.ts";

export interface AgentCardStore {
  groupByThread(threadId: string): unknown;
  messagesFor(threadId: string): Message[];
  appendMessage(threadId: string, message: Omit<Message, "id" | "at">): Message;
  patchMessage(threadId: string, messageId: string, patch: Partial<Message>): Message | null;
}

export type AgentCardResult =
  /** `masked`: something in the widget read as a secret and was stored masked. `leftOut`: a folder page's sentence naming
   * the files it left out. */
  | { ok: true; messageId: string; masked?: true; leftOut?: string }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string };

/** The route has already checked that the conversation is the calling bot's own. */
export interface AgentCardArgs {
  store: AgentCardStore;
  bot: { id: string; name: string; color: MausColor };
  threadId: string;
  input: unknown;
  /** The row a widget call wrote: the calling session made it, so it is never offered back to it as unseen. */
  authored?(messageId: string): void;
  /** The server built this card from records, not the bot. */
  serverCard?: true;
}

/** A room's row names the bot that wrote it. A direct thread's never does: there a bot-authored row carrying `from` is
 * replayed as another bot's line. */
export function speakerIn(store: Pick<AgentCardStore, "groupByThread">, threadId: string, bot: { id: string; name: string; color: MausColor }): Pick<Message, "from"> {
  return store.groupByThread(threadId) ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {};
}
