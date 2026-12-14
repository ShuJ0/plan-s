import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { BotAvatar, MausAvatar } from "@/components/Avatar";
import { AccessKeyDialog } from "@/components/AccessKeyPanel";
import { engineReady } from "@/components/EngineLibrary";
import { brand, productName } from "@/lib/brand";
import { ConnectAiPlaceContext, useConnectAiSteps } from "@/lib/connect-ai-events";
import { DEFAULT_BOT_NAME, myDefaultBot, useViewerEmail } from "@/lib/default-bot";
import { t } from "@/lib/i18n";
import { aiWorks, engineDisplayState, firstScreenIsEmpty, firstScreenOptions, type EngineDisplayState } from "@/lib/onboarding";
import type { InstanceInfo } from "@/state/store";
import { sameFields, useStoreActions, useStoreSelector } from "@/state/store-select";
import { freeFallback } from "../../../shared/ai-ranking";
import { ConnectAiDialog } from "./ConnectAi";
import { PILL, QUIET_PILL, SignInPill, useSignInPill } from "./SignInPill";
import { aiRuns, useWelcomeAi } from "./welcome-ai";

const MASCOT_SIZE = 72;

/** An AI the first run can land in the chat with: one that can run a bot, isn't OpenCode's free backup and hasn't failed
 * its test message. Missing sign-in state is still confirming, never usable. */
export const aiReadyForChat = (instance: InstanceInfo): boolean =>
  engineDisplayState(instance) === "usable" && aiRuns(instance) && !freeFallback(instance) && instance.aiTest !== "failed";

const STATE_COPY: Record<EngineDisplayState, Parameters<typeof t>[0]> = {
  usable: "onboarding.engineState.usable",
  confirming: "onboarding.engineState.confirming",
  "signed-out": "onboarding.engineState.signedOut",
  failed: "onboarding.engineState.failed",
};

/** The first run's one screen: up to three engines sorted by what this computer reports (usable, confirming, signed
 * out, can't start), or the empty state's one sentence and two paths when nothing is installed. */
export function FirstAiScreen({ onConnected, onLater, usageData, onUsageData, favicon, onFavicon }: {
  onConnected: () => void; onLater: () => void;
  usageData: boolean | null; onUsageData: (on: boolean) => void;
  favicon: boolean | null; onFavicon: (on: boolean) => void;
}) {
  const state = useStoreSelector((s) => ({ bots: s.bots, instances: s.instances }), sameFields);
  const actions = useStoreActions();
  const maus = myDefaultBot(state.bots, useViewerEmail());
  // OpenCode's free model counts only once picked here.
  const [chosen, setChosen] = useState<string | null>(null);
  const tested = useWelcomeAi(state.instances, true, chosen, "meet");
  const ready = aiWorks(tested);
  const step = useConnectAiSteps("meet");
  useEffect(() => {
    if (!state.instances.length || tested?.state === "testing") return;
    step("opened", { aiReady: ready, ...(tested ? { driverKind: tested.instance.driverKind } : {}), ...(tested?.state === "failed" ? { reason: tested.reason ?? "other" } : {}) });
  }, [state.instances.length, ready, tested, step]);
  useEffect(() => {
    if (ready) onConnected();
  }, [ready, onConnected]);
  // Picked and installed, still listing its models: its pill waits until its test message.
  const settling = (instance: InstanceInfo | undefined) => Boolean(instance && instance.instanceId === chosen && engineReady(instance) && !aiRuns(instance));
  const options = firstScreenOptions(state.instances, 3);
  const empty = firstScreenIsEmpty(state.instances);
  const first = useSignInPill(options[0], "meet");
  const second = useSignInPill(options[1], "meet");
  const third = useSignInPill(options[2], "meet");
  const pills = [first, second, third];
  const states = options.map(engineDisplayState);
  const [dialog, setDialog] = useState(false);
  const [keyDialog, setKeyDialog] = useState(false);

  const logo = brand().logo;
  const testing = tested?.state === "testing" ? tested.instance.instanceId : null;
  const waitsFor = options.some((instance) => instance.instanceId === testing) ? testing : options[0]?.instanceId;
  const failure = pills.map((pill) => pill.error).find(Boolean)
    ?? (tested?.state === "failed" ? tested.error ?? t("onboarding.engines.noAnswer", { name: tested.instance.displayName }) : null);

  const consent = (usageData !== null || favicon !== null) && (
    <div className="mt-8 flex max-w-[420px] flex-col gap-3">
      {usageData !== null && (
        <label className="flex cursor-pointer items-start gap-2 text-left text-[12px] leading-[18px] text-ink-secondary">
          <input type="checkbox" data-welcome-usage-data="" checked={usageData} onChange={(event) => onUsageData(event.target.checked)} className="mt-0.5 size-3.5 shrink-0 accent-accent" />
          <span>
            <span className="block text-ink">{t("onboarding.welcome.usageData.title")}</span>
            {t("onboarding.welcome.usageData.detail")}
          </span>
        </label>
      )}
      {favicon !== null && (
        <label className="flex cursor-pointer items-start gap-2 text-left text-[12px] leading-[18px] text-ink-secondary">
          <input type="checkbox" data-welcome-favicon="" checked={favicon} onChange={(event) => onFavicon(event.target.checked)} className="mt-0.5 size-3.5 shrink-0 accent-accent" />
          <span>
            <span className="block text-ink">{t("onboarding.welcome.favicon.title")}</span>
            {t("onboarding.welcome.favicon.detail")}
          </span>
        </label>
      )}
    </div>
  );

  return (
    <ConnectAiPlaceContext.Provider value="meet">
      <div className="flex min-h-full w-full flex-col items-center justify-center px-4 py-12 text-center">
        <span className="flex shrink-0" style={{ width: MASCOT_SIZE, height: MASCOT_SIZE }}>
          {logo ? (
            <img src={logo} alt="" width={MASCOT_SIZE} height={MASCOT_SIZE} className="size-full object-contain" />
          ) : maus ? (
            <BotAvatar bot={maus} size={MASCOT_SIZE} />
          ) : (
            <MausAvatar color="chrome" size={MASCOT_SIZE} label={DEFAULT_BOT_NAME} />
          )}
        </span>
        {empty ? (
          <div data-first-empty="" className="mt-6 flex w-full max-w-[420px] flex-col items-center">
            <p data-first-empty-line="" className="max-w-[420px] text-[14px] leading-5 text-ink-secondary">{t("configureAi.panel.intro")}</p>
            <div className="mt-6 flex w-[288px] max-w-full flex-col items-center gap-2">
              <button type="button" data-primary="" data-first-install="" className={PILL} onClick={() => setDialog(true)}>
                {t("configureAi.empty.install")}
              </button>
              <button type="button" data-first-key="" className={QUIET_PILL} onClick={() => setKeyDialog(true)}>
                {t("configureAi.empty.key")}
              </button>
            </div>
            <p className="mt-3 text-[13px] leading-[18px] text-ink-secondary">
              <button type="button" data-welcome-later="" onClick={() => { step("later"); onLater(); }} className="rounded transition-colors hover:text-ink">{t("onboarding.meet.setupLater")}</button>
            </p>
          </div>
        ) : (
          <>
            <h1 id="welcome-title" className="mt-6 max-w-[560px] text-[28px] font-normal leading-[34px] tracking-[-0.02em] text-ink">
              {t("onboarding.welcome.title", { app: productName() })}
            </h1>
            <p className="mt-2 max-w-[420px] text-[14px] leading-5 text-ink-secondary">{t("onboarding.welcome.connect")}</p>
            <div data-first-ais="" className="mt-8 flex w-[320px] max-w-full flex-col items-center gap-2">
              {options.map((instance, index) => {
                const displayState = states[index]!;
                const pill = pills[index]!;
                const waiting = (testing !== null && instance.instanceId === waitsFor) || settling(instance);
                return (
                  <div key={instance.instanceId} data-first-option={instance.instanceId} data-first-state={displayState}
                    className="flex w-full flex-col items-center gap-1">
                    <span data-first-state-label="" className="text-[12px] leading-4 text-ink-secondary">{t(STATE_COPY[displayState])}</span>
                    {displayState === "confirming" ? (
                      <button type="button" data-primary={index === 0 ? "" : undefined} data-sign-in="confirming"
                        className={index === 0 ? PILL : QUIET_PILL}
                        onClick={() => void actions.refreshInstances?.({ cached: true })}>
                        <LoaderCircle size={14} aria-hidden="true" className="shrink-0 animate-spin" />
                        {t("onboarding.meet.waiting", { name: instance.displayName })}
                      </button>
                    ) : (
                      <SignInPill pill={pill} instance={instance}
                        name={instance.driverKind === "codex" ? t("cloudSignIn.codex") : undefined}
                        quiet={index > 0}
                        setUp={instance.driverKind === "codex" && instance.snapshot.state !== "available"}
                        waiting={waiting}
                        onDialog={() => setDialog(true)} onPick={() => setChosen(instance.instanceId)} />
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[13px] leading-[18px] text-ink-secondary">
              <button type="button" onClick={() => setDialog(true)} className="rounded transition-colors hover:text-ink">{t("onboarding.meet.otherWays")}</button>
              <span aria-hidden="true"> · </span>
              <button type="button" data-welcome-later="" onClick={() => { step("later"); onLater(); }} className="rounded transition-colors hover:text-ink">{t("onboarding.meet.setupLater")}</button>
            </p>
          </>
        )}
        {failure && <p role="alert" className="mt-2 max-w-[420px] text-[13px] leading-[18px] text-danger">{failure}</p>}
        {consent}
        {dialog && <ConnectAiDialog tested={tested} onChoose={setChosen} onClose={() => setDialog(false)} />}
        {keyDialog && <AccessKeyDialog onClose={() => setKeyDialog(false)} />}
      </div>
    </ConnectAiPlaceContext.Provider>
  );
}
