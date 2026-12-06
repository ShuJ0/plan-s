import { Bot } from "lucide-react";
import { t } from "@/lib/i18n";

/** Sidebar → + → New bot: makes a bot here (the places to make one elsewhere were removed with the Cloud). */
export function NewBotItems({ itemClass, advanced, onClose, onNewBot }: {
  itemClass: string;
  advanced: boolean;
  onClose(): void;
  onNewBot(): void;
  onChoosing?(choosing: boolean): void;
}) {
  return <button type="button" role="menuitem" data-new-bot="" className={itemClass} onClick={() => { onClose(); onNewBot(); }}>
    <Bot size={16} className="shrink-0 text-ink-secondary" />
    <span className="min-w-0 flex-1 truncate text-start">{t(advanced ? "sidebar.newBot" : "sidebar.newBotSimple")}</span>
  </button>;
}
