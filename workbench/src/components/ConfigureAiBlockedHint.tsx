import { t } from "@/lib/i18n";

/** The composer's line after a send it refused for want of an engine, with the way into the setup panel. */
export function ConfigureAiBlockedHint({ onConfigure }: { onConfigure?: () => void }) {
  return (
    <div role="status" data-configure-ai-blocked className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] leading-5 text-ink">
      <span className="min-w-0 flex-1">{t("configureAi.sendBlocked")}</span>
      {onConfigure && <button type="button" onClick={onConfigure} className="shrink-0 rounded-lg bg-control px-2.5 py-1 font-medium text-ink hover:bg-raised-hover">{t("configureAi.card.action")}</button>}
    </div>
  );
}
