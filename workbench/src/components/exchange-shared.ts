import { createContext } from "react";

import type { ConversationSpeaker } from "@/lib/handoff-conversation";

type Named = ConversationSpeaker & { botId: string };

export interface HandoffExchange {
  asker: Named;
  helper: Named;
  /** The helper's work thread the hand-off went to. */
  threadId: string;
  /** The hand-off, when the view is for one exchange: only its own lines show, and it can be stopped. */
  id?: string;
  /** When its "Sent to" row was written, for a hand-off from an earlier request. */
  sentAt?: number;
  /** When its "Sent to" row last saw it end: the bound on its lines if the server no longer has the hand-off. */
  endedAt?: number;
}

/** Opens a hand-off's exchange in place of the chat it is in. Null where no chat column hosts one (a room, the side
 * panel): a hand-off line there opens the helper's thread instead. */
export const OpenExchangeContext = createContext<((exchange: HandoffExchange) => void) | null>(null);
