import { useCallback, useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { fetchSoulChanges, undoSoulChange, type SoulChangeRow } from "@/lib/memory";
import { localizedRelativeTime } from "@/lib/relative-time";
import { activeLocale } from "@/lib/i18n";
import { useMinuteTick } from "@/lib/minute-tick";
import { type Bot } from "@/state/store";
import { useStoreActions, useStoreDispatch } from "@/state/store-select";

const SHOWN = 5;

function changeSummary(row: SoulChangeRow, botName: string): string {
  const who = row.via === "team-setup" ? t("memory.journal.actor.teamSetup") : row.actor === "bot" ? botName
    : row.actor === "import" ? t("memory.journal.actor.import") : row.actor === "upkeep" ? t("memory.journal.actor.upkeep") : t("memory.journal.actor.you");
  const lines = (count: number) => t(count === 1 ? "memory.journal.line.one" : "memory.journal.line.many", { count });
  if (row.kind === "created") return t("memory.journal.created", { who, topic: t("memory.journal.instructions"), detail: row.added ? t("memory.journal.withLines", { lines: lines(row.added) }) : "" });
  if (row.kind === "deleted") return t("memory.journal.deleted", { who, topic: t("memory.journal.instructions") });
  if (row.added && !row.removed) return t("memory.journal.added", { who, lines: lines(row.added), topic: t("memory.journal.instructions") });
  if (row.removed && !row.added) return t("memory.journal.removed", { who, lines: lines(row.removed), topic: t("memory.journal.instructions") });
  return t("memory.journal.rewrote", { who, lines: lines(Math.max(row.added, row.removed)), topic: t("memory.journal.instructions") });
}

export function SoulChanges({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch(), { flushBotPatches } = useStoreActions();
  const [rows, setRows] = useState<SoulChangeRow[]>([]);
  const [reverting, setReverting] = useState<string | null>(null);
  useMinuteTick();
  const load = useCallback(() => fetchSoulChanges(bot.id).then((list) => setRows(list.rows.slice(0, SHOWN)), () => {}), [bot.id]);
  useEffect(() => { void load(); }, [load, bot.soul]);
  if (!rows.length) return null;

  const undo = async (row: SoulChangeRow) => {
    if (reverting) return;
    setReverting(row.id);
    try {
      await flushBotPatches(bot.id);
      const { revision } = await fetchSoulChanges(bot.id);
      await undoSoulChange(bot.id, row.id, revision);
    } catch (error) {
      dispatch({ type: "error", message: error instanceof Error && error.message ? error.message : t("botOverview.undoFailed") });
    } finally {
      setReverting(null);
      await load();
    }
  };
  return (
    <div data-panel-row="soul-changes" className="flex flex-col gap-1.5">
      <div className="text-[12px] font-medium text-ink-secondary">{t("memory.changes")}</div>
      <div className="flex flex-col gap-2">
        {rows.map((row) => (
          <div key={row.id} className="rounded-lg bg-inset px-3 py-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink">
                <span>{changeSummary(row, bot.name)}</span>
                {" · "}
                <span className="text-ink-secondary">{localizedRelativeTime(row.at, activeLocale())}</span>
                {row.via === "disk" && <><span> · </span><span className="text-ink-secondary">{t("memory.source.disk")}</span></>}
              </div>
              {row.canRevert ? (
                <button type="button" disabled={reverting !== null} onClick={() => void undo(row)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-accent-text hover:bg-accent/10 disabled:opacity-50">
                  {reverting === row.id ? t("memory.undoing") : t("memory.undo")}
                </button>
              ) : (
                <span className="shrink-0 text-[12px] text-ink-secondary" title={row.revertUnavailableReason}>{t("memory.cantUndo")}</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
