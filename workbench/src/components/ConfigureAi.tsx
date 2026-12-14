import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Download, KeyRound, Sparkles, X } from "lucide-react";
import { ConnectAi } from "@/components/onboarding/ConnectAi";
import { useWelcomeAi } from "@/components/onboarding/welcome-ai";
import { AccessKeyPanel } from "@/components/AccessKeyPanel";
import { ConnectAiPlaceContext, useDialogOpened } from "@/lib/connect-ai-events";
import { t } from "@/lib/i18n";
import { aiWorks } from "@/lib/onboarding";
import { noUsableEngine } from "@/lib/engine-availability";
import { sameFields, useStoreSelector } from "@/state/store-select";
import type { AppState, InstanceInfo } from "@/state/store";

/** What the chat reads to decide whether its setup card stands: the card shows while no engine can answer, and stays
 * armed through configuration until the panel's test message comes back. */
export function useConfigureAiGate(
  state: Pick<AppState, "instances" | "instancesLoaded" | "config">,
  options: { remoteClient: boolean; inForkPanel: boolean },
): { show: boolean; panelOpen: boolean; open: () => void; close: () => void; markVerified: () => void } {
  const [panelOpen, setPanelOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  const [verified, setVerified] = useState(false);
  const missing = !options.remoteClient && noUsableEngine(state);
  const show = !options.inForkPanel && (missing || (armed && !verified));
  const open = useCallback(() => {
    setArmed(true);
    setPanelOpen(true);
  }, []);
  const close = useCallback(() => setPanelOpen(false), []);
  const markVerified = useCallback(() => {
    setVerified(true);
    setArmed(false);
    setPanelOpen(false);
  }, []);
  return { show, panelOpen, open, close, markVerified };
}

/** The card a chat pins while this computer has no AI that can answer: one click opens the setup panel. */
export function ConfigureAiCard({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="chat-column mx-auto w-full px-4 pb-2" data-configure-ai-card="">
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className="group flex w-full items-center gap-3 rounded-2xl border border-hairline/40 bg-card px-3.5 py-3 text-left transition-colors hover:border-hairline/70 hover:bg-raised/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-text">
          <Sparkles size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{t("configureAi.card.title")}</span>
          <span className="mt-0.5 block truncate text-[12px] text-ink-secondary">{t("configureAi.card.body")}</span>
        </span>
        <span className="hidden shrink-0 rounded-lg bg-control px-2.5 py-1.5 text-[12px] font-medium text-ink sm:block">{t("configureAi.card.action")}</span>
        <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-ink-secondary transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </button>
    </div>
  );
}

/** The setup panel the card opens: every way to connect an AI on this computer, and the two paths an empty machine
 * gets (install one, or use an access key). It tests the first ready AI with one tiny message; `onVerified` fires once
 * that message is answered, which is when the card can leave. */
export function ConfigureAiPanel({ onClose, onVerified }: { onClose: () => void; onVerified: (instance: InstanceInfo) => void }) {
  const state = useStoreSelector((s) => ({ instances: s.instances }), sameFields);
  const [chosen, setChosen] = useState<string | null>(null);
  const [showWays, setShowWays] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const tested = useWelcomeAi(state.instances, true, chosen, "chat");
  const verified = useRef(false);
  useDialogOpened("chat");

  useEffect(() => {
    if (!tested || !aiWorks(tested) || verified.current) return;
    verified.current = true;
    onVerified(tested.instance);
  }, [tested, onVerified]);

  const installed = state.instances.some((instance) => instance.snapshot.state === "available");
  const listWays = showWays || installed;
  const useKey = () => setShowKey(true);

  return (
    <ConnectAiPlaceContext.Provider value="chat">
      <div
        className="ui-scrim fixed inset-0 z-[60] flex items-center justify-center p-4"
        onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="configure-ai-title"
          data-configure-ai-panel=""
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }}
          className="ui-modal animate-pop-in flex max-h-[min(640px,calc(100vh-32px))] w-[440px] max-w-full flex-col overflow-hidden text-left"
        >
          <div className="flex h-[52px] shrink-0 items-center justify-between pl-4 pr-3">
            <h2 id="configure-ai-title" className="text-[14px] font-semibold leading-[22px] text-ink">{t("configureAi.panel.title")}</h2>
            <button type="button" autoFocus onClick={onClose} aria-label={t("common.close")} title={t("common.close")}
              className="flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink">
              <X size={16} />
            </button>
          </div>
          <div className="ui-modal-divider shrink-0" />
          <div className="min-h-0 overflow-y-auto p-4 [scrollbar-width:thin]">
            <p data-configure-ai-intro className="text-[13px] leading-relaxed text-ink-secondary">{t("configureAi.panel.intro")}</p>
            {showKey ? (
              <div className="mt-4">
                <AccessKeyPanel onBack={() => setShowKey(false)} onAdded={() => { setShowKey(false); setShowWays(true); }} />
              </div>
            ) : !listWays ? (
              <div data-configure-ai-empty className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  data-configure-ai-install
                  onClick={() => setShowWays(true)}
                  className="flex items-center gap-3 rounded-xl border border-hairline/40 bg-card px-4 py-3 text-left text-[14px] font-medium text-ink transition-colors hover:bg-raised/40"
                >
                  <Download size={16} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                  {t("configureAi.empty.install")}
                </button>
                <button
                  type="button"
                  data-configure-ai-key
                  onClick={useKey}
                  className="flex items-center gap-3 rounded-xl border border-hairline/40 bg-card px-4 py-3 text-left text-[14px] font-medium text-ink transition-colors hover:bg-raised/40"
                >
                  <KeyRound size={16} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                  {t("configureAi.empty.key")}
                </button>
              </div>
            ) : (
              <>
                {!installed && (
                  <button type="button" onClick={() => setShowWays(false)} className="mt-3 text-[12px] text-ink-secondary hover:text-ink">
                    {t("configureAi.back")}
                  </button>
                )}
                <div className="mt-4">
                  <ConnectAi tested={tested} onChoose={setChosen} />
                </div>
                <button
                  type="button"
                  data-configure-ai-key
                  onClick={useKey}
                  className="mt-3 flex w-full items-center gap-2.5 rounded-xl border border-hairline/40 bg-card px-4 py-2.5 text-left text-[13px] font-medium text-ink transition-colors hover:bg-raised/40"
                >
                  <KeyRound size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                  {t("configureAi.empty.key")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </ConnectAiPlaceContext.Provider>
  );
}
