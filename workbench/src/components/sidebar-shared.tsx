import { useMemo, type Dispatch } from "react";
import { visibleMessages, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "@/state/store";
import type { BotHome } from "@/lib/places-together";
import type { BotDropPlace } from "@/lib/sidebar-bot-drop";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import type { BotRowDrag } from "./SidebarBotDrag";

export interface MenuState {
  botId: string;
  x: number;
  y: number;
}

export function openBotContextMenu(onMenu: (menu: MenuState) => void, botId: string, event: React.MouseEvent) {
  event.preventDefault();
  onMenu({ botId, x: event.clientX, y: event.clientY });
}

export interface BotRowProps {
  bot: Bot;
  selected: boolean; drafting?: boolean;
  deleting: boolean;
  mascotMotion: AppState["mascotMotion"];
  reveal: AppState["revealThread"];
  pendingQueued: AppState["pendingQueued"]; routineRuns?: AppState["routineRuns"]; transcriptGeneration?: AppState["transcriptGeneration"];
  instances: InstanceInfo[];
  liveCall: AppState["liveCall"];
  locale: string;
  /** Paused by the person, by itself or with its department: it takes no new work. */ held?: boolean;
  density: SidebarDensity;
  query: string;
  dispatch: Dispatch<Action>;
  onMenu: (menu: MenuState) => void;
  renameRequest?: number;
  botDrag?: BotRowDrag;
  botDrop?: BotDropPlace | null;
  botDragging?: boolean; /** With the one list on: this page's place, for each row's device mark (place-rows.ts). */ placeHere?: BotHome | null;
}

export function useVisibleMessages(bot: Bot): Message[] {
  const { messages, activeLeafId } = bot;
  return useMemo(() => visibleMessages({ messages, activeLeafId }), [messages, activeLeafId]);
}
