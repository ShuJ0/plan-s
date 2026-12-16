import { useEffect, useState } from "react";
import { Brain, Folder } from "lucide-react";

import { t } from "@/lib/i18n";
import { shortPath } from "@/lib/short-path";
import type { Bot } from "@/state/store";
import { useDesktopCapabilities } from "../DesktopCapabilities";
import type { SimplePageId } from "./page-registry";
import { NavRow } from "./rows";
import { fetchMemoryOverview } from "@/lib/memory";
import { useStoreSelector } from "@/state/store-select";

/** The base the bot keeps itself: its memory and its working folder. `part` lets Details place each under its own
 * heading; with no part it draws both, as older callers expect. */
export function BotKeeps({ bot, onOpen, part = "all" }: {
  bot: Bot;
  onOpen: (page: SimplePageId) => void;
  part?: "all" | "memory" | "folder";
}) {
  const { capabilities } = useDesktopCapabilities();
  const mine = useStoreSelector((state) => Boolean(state.config?.team));
  const [remembers, setRemembers] = useState<boolean | null>(null);
  useEffect(() => {
    if (bot.memoryEnabled === false) { setRemembers(null); return; }
    let live = true;
    setRemembers(null);
    fetchMemoryOverview(bot.id, mine).then((overview) => {
      const counts = overview?.counts;
      if (live) setRemembers(counts ? counts.memories + counts.documents > 0 : null);
    }, () => { if (live) setRemembers(null); });
    return () => { live = false; };
  }, [bot.id, bot.memoryEnabled, bot.busy, mine]);
  const memoryValue = bot.memoryEnabled === false ? t("botPanel.memory.off")
    : remembers === false ? t("botPanel.memory.nothingYet") : undefined;
  return (
    <section data-panel-card="keeps">
      {part !== "folder" && (
        <NavRow data-panel-page="memory" icon={Brain} title={t("botPanel.memoryRow")} value={memoryValue} onClick={() => onOpen("memory")} />
      )}
      {part !== "memory" && (
        <NavRow
          data-panel-page="folder"
          icon={Folder}
          title={t("computer.files.folder")}
          value={bot.cwd ? shortPath(bot.cwd, capabilities.host?.homeDir) : t("botPanel.folder.private")}
          onClick={() => onOpen("folder")}
        />
      )}
    </section>
  );
}
