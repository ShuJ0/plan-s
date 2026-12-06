import { useState } from "react";
import { ChevronRight, Trash2 } from "lucide-react";

import { BotAvatar } from "@/components/Avatar";
import { AvatarEditorCard } from "../AvatarEditorCard";
import { PanelHero } from "../PanelHero";
import { ELEVATED_FLOAT, ELEVATED_HOVER } from "@/components/elevated";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

import type { CanvasApi } from "./api";

function RoleSettings({ api }: { api: CanvasApi }) {
  const [editorOpen, setEditorOpen] = useState(false);
  const derived = api.derived;
  if (!derived) {
    return (
      <div data-role-summary>
        <div className="mb-2 flex items-center gap-2">
          <BotAvatar bot={api.bot} size={40} />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-ink">{api.bot.name}</p>
            {api.bot.title && <p className="truncate text-[11px] text-ink-tertiary">{api.bot.title}</p>}
          </div>
        </div>
        <p className="text-[11px] leading-4 text-ink-tertiary">{api.labels.roleHint}</p>
      </div>
    );
  }
  return (
    <div data-role-panel>
      <PanelHero bot={api.bot} activeState={derived.activeState} patch={derived.patch} editorOpen={editorOpen} onToggleEditor={() => setEditorOpen((open) => !open)} />
      {editorOpen && (
        <>
          <div className="fixed inset-0 z-20" aria-hidden="true" onClick={() => setEditorOpen(false)} />
          <AvatarEditorCard bot={api.bot} activeState={derived.activeState} onPatch={derived.patch} onClose={() => setEditorOpen(false)} />
        </>
      )}
      <p className="mt-2 text-[11px] leading-4 text-ink-tertiary">{api.labels.roleHint}</p>
    </div>
  );
}

export function SettingsBody({ api }: { api: CanvasApi }) {
  const def = api.selectedDef;
  if (!def || api.selectedId == null) return null;
  if (def.key === "bot_role") return <RoleSettings api={api} />;
  return (
    <div data-settings-for={def.key}>
      <div className="mb-2 flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-[6px] h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: `var(${def.colorVar})` }}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{def.label}</p>
          <p className="truncate text-[11px] text-ink-tertiary">{def.hint}</p>
        </div>
      </div>

      <div className="mb-2 grid grid-cols-2 gap-2 text-[11px]">
        <div>
          <p className="mb-1 text-ink-tertiary">{api.labels.inputs}</p>
          {def.inputs.length === 0 ? (
            <p className="text-ink-tertiary">—</p>
          ) : (
            def.inputs.map(([name, type]) => (
              <p key={name} className="truncate text-ink-secondary">
                {name} <span className="text-ink-tertiary">{type}</span>
              </p>
            ))
          )}
        </div>
        <div>
          <p className="mb-1 text-ink-tertiary">{api.labels.outputs}</p>
          {def.outputs.map(([name, type]) => (
            <p key={name} className="truncate text-ink-secondary">
              {name} <span className="text-ink-tertiary">{type}</span>
            </p>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {def.params.map((param) => {
          const value = api.selectedValues[param.name] ?? param.value;
          const driven = api.selectedDriven[param.name];
          return (
            <div key={param.name}>
              <p className="mb-1 text-[11px] text-ink-tertiary">{param.label}</p>
              {api.field(param, value, (next) => {
                if (api.selectedId != null) api.setParam(api.selectedId, param.name, next);
              }, false)}
              {driven && (
                <p data-driven={param.name} title={`来自 ${driven.from}，运行时会盖过这里的值`} className="mt-1 truncate text-[11px] text-ink-tertiary">
                  ← 由 {driven.from} 提供（运行时以它为准）
                </p>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={api.removeSelected}
        className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-danger hover:underline"
      >
        <Trash2 size={12} aria-hidden="true" /> {api.labels.deleteCard}
      </button>
    </div>
  );
}

/** The chat's own bot pill, kept on the canvas so leaving it is the same gesture as entering it. */
export function CanvasHeadPill({ api }: { api: CanvasApi }) {
  const label = t("botCanvas.exit", { name: api.bot.name });
  return (
    <button
      type="button"
      data-canvas-exit
      onClick={api.onBack}
      aria-label={label}
      title={label}
      className={cn("pointer-events-auto group flex min-w-0 max-w-full items-center gap-2 rounded-full py-[5.5px] pl-[5.5px] pr-[13.5px] text-ink", ELEVATED_FLOAT, ELEVATED_HOVER)}
    >
      <BotAvatar bot={api.bot} size={28} />
      <span dir="auto" className="min-w-0 truncate text-[14px] font-medium leading-5">{api.bot.name}</span>
      <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
    </button>
  );
}
