import { useMemo, useState, type DragEvent } from "react";
import { ChevronDown, ChevronRight, Plus, RotateCcw, Search } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

import { useCanvasApi } from "../canvas-bridge";
import { panelActionCls, PageHeader, rowCls, RowText } from "../rows";
import { CARD_DEFS, GROUPS, GROUP_LABEL, type CardDef, type CardGroup } from "./cards";
import { SettingsBody } from "./parts";

function CardRow({ def, onAdd }: { def: CardDef; onAdd: () => void }) {
  const drag = (event: DragEvent<HTMLElement>) => {
    event.dataTransfer.setData("text/plain", def.key);
    event.dataTransfer.effectAllowed = "copy";
  };
  return (
    <button
      type="button"
      draggable
      data-card-source={def.key}
      onDragStart={drag}
      onClick={onAdd}
      className={cn(rowCls, "w-full text-left hover:bg-ink/[0.04]")}
    >
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: `var(${def.colorVar})` }} />
      <RowText title={def.label} hint={def.hint} />
      <Plus size={15} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
    </button>
  );
}

/** The card library and the selected card's settings, in the bot panel beside the canvas. */
export function CardsTab({ botId }: { botId: string }) {
  const api = useCanvasApi();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<CardGroup[]>([]);
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = needle ? CARD_DEFS.filter((def) => `${def.label}${def.hint}${def.key}`.toLowerCase().includes(needle)) : CARD_DEFS;
    return GROUPS.map((group) => ({
      group,
      label: t(GROUP_LABEL[group]),
      items: shown.filter((def) => def.group === group),
      collapsed: collapsed.includes(group),
    })).filter((entry) => entry.items.length > 0);
  }, [collapsed, query]);

  if (!api || api.bot.id !== botId) return null;

  if (api.selectedDef && api.selectedId != null) {
    const def = api.selectedDef;
    return (
      <div data-panel-tabpanel="cards">
        <PageHeader back={t("botPanel.tab.cards")} title={def.label} intro={def.hint} onBack={api.deselect} />
        <div className="mt-4">
          {/* The role card is the bot whose hero heads this panel; there is nothing to repeat here. */}
          {def.key === "bot_role" ? <p className="text-[13px] leading-[18px] text-ink-secondary">{api.labels.roleHint}</p> : <SettingsBody api={api} />}
        </div>
      </div>
    );
  }

  const toggle = (group: CardGroup) =>
    setCollapsed((current) => (current.includes(group) ? current.filter((item) => item !== group) : [...current, group]));

  return (
    <div data-panel-tabpanel="cards">
      <label className="mx-3.5 mt-1 flex h-9 items-center gap-2 rounded-[10px] bg-ink/[0.05] px-3">
        <Search size={15} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={api.labels.search}
          aria-label={api.labels.search}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-tertiary"
        />
      </label>

      <div className="mt-2">
        {groups.map(({ group, label, items, collapsed: folded }) => (
          <section key={group} data-canvas-group={group}>
            <div className="mb-1 mt-3 flex items-center justify-between gap-3 px-3.5">
              <button
                type="button"
                onClick={() => toggle(group)}
                aria-expanded={!folded}
                className="flex min-w-0 items-center gap-1 text-[13px] font-semibold text-ink-secondary hover:text-ink"
              >
                {folded ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                <span className="truncate">{label}</span>
              </button>
              <span className="shrink-0 text-[12px] text-ink-tertiary">{items.length}</span>
            </div>
            {!folded && items.map((def) => <CardRow key={def.key} def={def} onAdd={() => api.addFromLibrary(def.key)} />)}
          </section>
        ))}
      </div>

      <div className="mt-4 px-3.5">
        <button type="button" onClick={api.reset} className={cn(panelActionCls, "text-ink-secondary")}>
          <RotateCcw size={15} aria-hidden="true" /> {api.labels.reset}
        </button>
        <p className="mt-1 text-[12px] leading-4 text-ink-tertiary">{api.labels.hint}</p>
      </div>
    </div>
  );
}
