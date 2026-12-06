import { Brain, Folder } from "lucide-react";

import { t } from "@/lib/i18n";
import { shortPath } from "@/lib/short-path";
import type { Bot } from "@/state/store";
import { useDesktopCapabilities } from "../DesktopCapabilities";
import { panelMemoryNotes } from "./memory-notes";
import type { SimplePageId } from "./page-registry";
import { NavRow } from "./rows";
import { useMemoryDoc } from "./use-memory-doc";

/** The base the bot keeps itself: its memory and its working folder. Abilities live on the capability canvas. */
export function BotKeeps({ bot, onOpen }: { bot: Bot; onOpen: (page: SimplePageId) => void }) {
  const { capabilities } = useDesktopCapabilities();
  const memory = useMemoryDoc(bot);
  const remembers = memory.docs ? panelMemoryNotes(memory.docs).length > 0 || Boolean(memory.thread?.text.trim()) : null;
  const memoryValue = bot.memoryEnabled === false ? t("botPanel.memory.off")
    : remembers === false || (remembers === null && memory.error) ? t("botPanel.memory.nothingYet") : undefined;
  return (
    <section data-panel-card="keeps">
      <NavRow data-panel-page="memory" icon={Brain} title={t("botPanel.memoryRow")} value={memoryValue} onClick={() => onOpen("memory")} />
      <NavRow
        data-panel-page="folder"
        icon={Folder}
        title={t("computer.files.folder")}
        value={bot.cwd ? shortPath(bot.cwd, capabilities.host?.homeDir) : t("botPanel.folder.private")}
        onClick={() => onOpen("folder")}
      />
    </section>
  );
}
