import { Workflow } from "lucide-react";

import { closeCanvas, openCanvas, useCanvasBotId } from "@/lib/canvas-open";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import type { Bot } from "@/state/store";

import { CardLabel, LinkRow, roundButtonCls } from "./rows";

/**
 * The canvas lays cards out for reading; nothing on it runs them. Simple mode has no canvas at all, and Advanced mode
 * names it for what it is, so neither entry can promise a run.
 */
export function CanvasSectionRow({ bot }: { bot: Bot }) {
  const advanced = useAdvancedMode();
  const open = useCanvasBotId() === bot.id;
  if (!advanced) return null;
  return (
    <section data-panel-card="canvas">
      <CardLabel>{t("botPanel.section.canvas")}</CardLabel>
      <LinkRow onClick={() => (open ? closeCanvas() : openCanvas(bot.id))} icon={Workflow}>{t("botPanel.page.canvas")}</LinkRow>
    </section>
  );
}

/** The round button in the panel header. The panel clears its own page stack before the canvas takes over. */
export function CanvasHeaderButton({ bot, onBeforeOpen }: { bot: Bot; onBeforeOpen?: () => void }) {
  const advanced = useAdvancedMode();
  const open = useCanvasBotId() === bot.id;
  if (!advanced) return null;
  const label = t("botPanel.page.canvas");
  return (
    <button
      type="button"
      data-panel-canvas
      aria-label={label}
      title={label}
      aria-pressed={open}
      onClick={() => {
        if (open) { closeCanvas(); return; }
        onBeforeOpen?.();
        openCanvas(bot.id);
      }}
      className={roundButtonCls}
    >
      <Workflow size={16} aria-hidden="true" />
    </button>
  );
}
