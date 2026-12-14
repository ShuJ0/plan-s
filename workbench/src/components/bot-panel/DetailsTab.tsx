import { AppWindow, BookMarked, BookOpen, ChevronRight, Monitor, Sparkles, Zap } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { currentTaskBot, type Bot } from "@/state/store";
import { useChatMoreItems } from "../ChatMoreMenu";
import { EffortRow, ModelPicker } from "../ModelPicker";
import type { SidebarMenuItem } from "../SidebarPopoverMenu";
import { BotConversations } from "./Conversations";
import { BotKeeps } from "./Keeps";
import type { SimplePageId } from "./page-registry";
import { TryAsking } from "./TryAsking";
import { CardLabel, panelTabStackCls, RowIcon, rowCls, RowText } from "./rows";
import { NavRow } from "./rows";
import { useStoreSelector } from "@/state/store-select";
import { newChatBot } from "@/state/new-chat";
import { CanvasSectionRow } from "./CanvasEntry";

export const CONVERSATION_ITEMS = ["find", "start-fresh", "set-main", "share-team", "share-person", "usage", "activity", "inspector"];

/** A ⋯ menu item drawn as a panel row: the same label, icon, value and handler. */
export function ItemRow({ item }: { item: SidebarMenuItem }) {
  // Only the usage value is long text that should wrap; shortcuts and other values keep their full width.
  const wrapsValue = item.key === "usage";
  return (
    <button
      type="button"
      data-panel-item={item.key}
      disabled={item.disabled}
      title={item.title}
      aria-pressed={item.active || undefined}
      onClick={item.onSelect}
      className={cn(rowCls, "w-full rounded-[8px] text-left enabled:hover:bg-ink/[0.04] disabled:cursor-default disabled:opacity-45")}
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-ink-secondary [&_svg]:size-4" aria-hidden="true">
        {item.icon}
      </span>
      <span className={cn("min-w-0 truncate text-[14px] font-medium", !wrapsValue && "flex-1", item.active ? "text-accent-text" : "text-ink")}>{item.label}</span>
      {item.trailing && <span className={cn("flex items-center", wrapsValue ? "min-w-0 flex-1 justify-end text-right" : "shrink-0")}>{item.trailing}</span>}
      {!["find", "start-fresh", "set-main"].includes(item.key) && <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />}
    </button>
  );
}

export function DetailsTab({ bot, onOpen }: {
  bot: Bot;
  onOpen: (page: SimplePageId) => void;
}) {
  const { items } = useChatMoreItems(bot);
  // While a blank chat is open the chat shows it, not the conversation it covers: the Model and Reasoning rows show and
  // set the blank chat's choices, which the first send applies to the conversation it makes.
  const newChat = useStoreSelector((state) => state.newChat);
  const thread = currentTaskBot(newChatBot(bot, newChat));
  const conversationItems = CONVERSATION_ITEMS.flatMap((key) => items.filter((item) => item.key === key));

  return (
    <div data-panel-tabpanel="details" className={panelTabStackCls}>
      {/* One row style down the whole tab: flat rows under quiet labels, no cards. Details answers the three questions a
          person asks about a bot first: what it has, where it works and what it remembers. Engine details stay folded
          at the bottom so the first screen is about the bot, not its provider. */}
      <section data-panel-card="what-i-have">
        <CardLabel>{t("botPanel.details.have")}</CardLabel>
        <NavRow data-panel-page="skills" icon={BookOpen} title={t("botSettings.simple.skills")} onClick={() => onOpen("skills")} />
        <NavRow data-panel-page="apps" icon={AppWindow} title={t("botPanel.appsRow")} onClick={() => onOpen("apps")} />
        <NavRow data-panel-page="routines" icon={Zap} title={t("botSettings.simple.routines")} onClick={() => onOpen("routines")} />
        <NavRow data-panel-page="methods" icon={BookMarked} title={t("botPanel.page.methods")} onClick={() => onOpen("methods")} />
      </section>

      <section data-panel-card="where-it-works">
        <CardLabel>{t("botPanel.details.where")}</CardLabel>
        <NavRow data-panel-page="where" icon={Monitor} title={t("computer.simple.whereWorks", { name: bot.name })} onClick={() => onOpen("where")} />
        <BotKeeps bot={bot} onOpen={onOpen} part="folder" />
      </section>

      <section data-panel-card="what-it-remembers">
        <CardLabel>{t("botPanel.details.remembers")}</CardLabel>
        <BotKeeps bot={bot} onOpen={onOpen} part="memory" />
      </section>

      <CanvasSectionRow bot={bot} />

      <BotConversations bot={bot} />

      <TryAsking bot={bot} />

      {conversationItems.length > 0 && (
        <section data-panel-card="conversation">
          <CardLabel>{t("botPanel.section.conversation")}</CardLabel>
          {conversationItems.map((item) => <ItemRow key={item.key} item={item} />)}
        </section>
      )}

      <details data-panel-card="engine-details" data-panel-engine-details className="rounded-[12px] bg-composer px-3 py-1 ring-1 ring-inset ring-ink/[0.06]">
        <summary data-panel-engine-toggle className="flex cursor-pointer list-none items-center gap-2.5 py-2 text-[13px] font-medium text-ink-secondary [&::-webkit-details-marker]:hidden">
          <RowIcon icon={Sparkles} />
          <span className="flex-1">{t("model.simple.model")}</span>
          <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-ink-tertiary transition-transform [[open]_&]:rotate-90 rtl:-scale-x-100" />
        </summary>
        <div data-panel-card="model" className="divide-y divide-ink/[0.05]">
          <div data-panel-row="model" className={cn(rowCls, "rounded-[8px]")}>
            <ModelPicker
              key={thread.threadId}
              bot={thread}
              contained
              threadId={thread.threadId}
              label={<span className="flex shrink-0 items-center gap-2.5"><RowIcon icon={Sparkles} /><RowText title={t("model.simple.model")} /></span>}
            />
          </div>
          {/* The picker hides its own reasoning row when contained, so this tab draws it as its own row. */}
          <EffortRow
            bot={thread}
            threadId={thread.threadId}
            compact
            className={cn(rowCls, "min-w-0 flex-1 rounded-[8px]")}
            label={<span className="flex shrink-0 items-center gap-2.5"><RowIcon icon={Sparkles} /><RowText title={t("model.simple.reasoning")} /></span>}
          />
        </div>
      </details>
    </div>
  );
}
