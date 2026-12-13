// A My Cloud bot opened in place: clicking its row in the one list shows its conversation here, in this window, with
// the sidebar and everything else as they were. This page still talks only to its own server: the bot is this page's
// as `cloud:<id>` (shared/place-ids.ts), and this computer's server forwards what is asked of it to My Cloud
// (server/places/place-proxy.ts) with the session main opened there for it (electron/place-chat-main.mjs).
//
// This build has no in-place bridge: a My Cloud bot opens on My Cloud's own page, never here. The module keeps the
// page's other place helpers, which do not ask any server for a live stream.
import type { Dispatch } from "react";
import { isPlaceId, ownId, placeId } from "../../shared/place-ids";
import { placeFrame } from "./live-events";
import { openOtherPlaceBot } from "./places-together";
import { api } from "@/state/api";
import type { Action, Bot } from "@/state/store";

export { isPlaceId };

/** How many of its newest messages the conversation opens with, as switching to one of this page's own conversations. */
const OPEN_MESSAGES = 80;
interface PlaceChatBridge {
  openInPlace?: (id: string, fresh?: boolean) => Promise<{ ok: boolean }>;
  cloudAwake?: () => Promise<boolean>;
}
/** This build has no in-place bridge: a My Cloud bot opens on My Cloud's own page, never here. */
const bridge = (): PlaceChatBridge | undefined => undefined;

/** The bots a fresh read of this page's own server keeps: the one My Cloud bot open in place is not its server's to list. */
export function keptPlaceBots<T extends { id: string }>(bots: readonly T[]): T[] {
  return bots.filter((bot) => isPlaceId(bot.id));
}

/** My Cloud's bot as this page holds it. Never this page's Chief (there is one per place), and nothing of it notifies here. */
export function placeBot(bot: Bot): Bot {
  return { ...bot, chiefOfStaff: false, notifications: false, messages: bot.messages ?? [] } as Bot;
}

/** What the person last chose in this page (PlaceChatKeeper keeps it): a click that is overtaken by another choice lands nowhere. */
let chosen: string | null = null;
let clicks = 0;

export function noteChosen(id: string | null): void {
  chosen = id;
}

/** Opens My Cloud's bot `id` (its id on My Cloud) here. `dispatch` is this page's store. Falls back to opening My Cloud's
 * page at it whenever it can't open here. */
export async function openPlaceBot(id: string, dispatch: Dispatch<Action>): Promise<"here" | "there" | "overtaken"> {
  const mine = ++clicks, before = chosen, key = placeId(id);
  const overtaken = () => mine !== clicks || chosen !== before;
  const there = () => { openOtherPlaceBot(id); return "there" as const; };
  const page = bridge();
  if (!page?.openInPlace) return there();
  let opened: { ok: boolean } | null = null;
  try { opened = await page.openInPlace(id); } catch { opened = null; }
  if (overtaken()) return "overtaken";
  if (!opened?.ok) return there();
  let bot: Bot | null = null;
  const read = async () => {
    const answer = await api<{ bot: Bot }>(`/api/bots/${encodeURIComponent(key)}?messages=${OPEN_MESSAGES}`);
    if (!answer?.bot || answer.bot.id !== key) throw new Error("not this bot");
    return answer.bot;
  };
  try { bot = await read(); } catch (error) {
    // The session was signed out at My Cloud, or this computer's server restarted without it: main opens a new one, once.
    const code = (error as { body?: { code?: unknown } }).body?.code;
    if (!overtaken() && (code === "place_signin" || code === "place_closed")) {
      try { if ((await page.openInPlace(id, true))?.ok && !overtaken()) bot = await read(); } catch { bot = null; }
    }
  }
  if (overtaken()) return "overtaken";
  if (!bot) return there();
  dispatch({ type: "botPatched", bot: placeBot(bot) });
  dispatch({ type: "select", id: key });
  chosen = key;
  return "here";
}

/** The person left the bot open in place: its stream ends, and it leaves the store. */
export function closePlaceBot(key: string): void {
  placeFrame({ kind: "bot.deleted", botId: key });
}

/** The open bot's own id on My Cloud, for "Open on My Cloud's page". */
export const placeOwnId = (key: string): string => ownId(key);

export function resetPlaceChatForTest(): void {
  chosen = null;
  clicks = 0;
}
