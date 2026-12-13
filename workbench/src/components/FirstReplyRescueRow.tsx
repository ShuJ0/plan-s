import { Info } from "lucide-react";
import { useState } from "react";
import { openBotSettings } from "@/components/bot-panel/panel-link";
import { requestAiSwitch, useAiSwitchRow } from "@/lib/ai-switch";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useSharedClock } from "@/lib/shared-clock";
import { useLiveTurn } from "@/lib/stop-turn";
import { sameFields, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { FIRST_REPLY_SWITCH_AFTER_MS, type FirstReplyRescue } from "../../shared/first-reply-rescue";
import { desktop } from "@/lib/desktop";

const pill = "rounded-full border border-hairline/40 px-2.5 py-1 text-[13px] text-ink hover:bg-raised";
const primaryPill = "rounded-full bg-accent px-2.5 py-1 text-[13px] font-medium text-accent-ink hover:brightness-110";

/** A first reply that has not come: who is waiting on which AI, how long it has been, and (only after the wait has
 * gone on long enough to be worth interrupting) two ways out. A quiet progress notice, never an error; it goes once
 * the AI starts answering, and keeps no live buttons once its own turn is no longer the one running.
 * `text` is the row's stored sentence, for a bot this client no longer has; `at` is when the row was posted. */
export function FirstReplyRescueRow({ rescue, text, at }: { rescue: FirstReplyRescue; text: string; at: number }) {
  const { bot, group, aiName } = useStoreSelector((state) => ({
    bot: state.bots.find((candidate) => candidate.id === rescue.botId),
    group: rescue.groupId ? state.groups.find((candidate) => candidate.id === rescue.groupId) : undefined,
    aiName: state.instances.find((instance) => instance.instanceId === rescue.instanceId)?.displayName,
  }), sameFields);
  const dispatch = useStoreDispatch();
  const advanced = useAdvancedMode();
  const seen = useLiveTurn(rescue.threadId);
  const task = bot?.tasks?.find((candidate) => candidate.threadId === rescue.threadId);
  const busy = rescue.groupId ? group?.busyBotId === rescue.botId : Boolean(task ? task.busy : bot?.threadId === rescue.threadId && bot.busy);
  const startedAt = rescue.groupId ? group?.turnStartedAt : task?.turnStartedAt;
  // The row's own turn: the one this client saw start, or (it saw none, as after a reload) one running since before the row.
  const live = !rescue.settled && !rescue.over && busy && (seen !== undefined ? seen === rescue.turnId : startedAt == null || startedAt <= at);
  useAiSwitchRow({ threadId: rescue.threadId, turnId: rescue.turnId, live });
  const [keptWaiting, setKeptWaiting] = useState(false);
  // A row stored before startedAt existed measures from its own post time, which can only delay the switch, never
  // offer it early. New rows carry the server's turn start, so 20/40/89/90 are counted from the turn itself.
  const waitSince = rescue.startedAt ?? startedAt ?? at;
  const now = useSharedClock(1_000, live);
  const elapsedMs = Math.max(0, now - waitSince);
  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  if (rescue.settled) return null;
  // The person chose to keep waiting: the progress row has said its piece. Its turn's later end still shows history.
  if (keptWaiting && !rescue.over) return null;
  const ai = aiName || rescue.ai;
  // Where this bot's AI is chosen: the bot panel in Simple mode, the chat header in Advanced. A room's header and a
  // remote client's Advanced header have no model chip.
  const remote = desktop()?.remoteClient?.active === true;
  const canSwitch = live && !rescue.groupId && !(advanced && remote) && elapsedMs >= FIRST_REPLY_SWITCH_AFTER_MS;
  const switchAi = () => {
    requestAiSwitch({ botId: rescue.botId, threadId: rescue.threadId, turnId: rescue.turnId, requestMessageId: rescue.requestMessageId, place: advanced ? "header" : "panel" });
    if (!advanced) openBotSettings(dispatch, "model", { botId: rescue.botId });
  };
  // Progress until the server says the turn ended without an answer: a client that lost the live frame must not turn
  // a working turn into a failure. Only `over` is history, and only then is "didn't hear back" the true sentence.
  const line = bot
    ? rescue.over
      ? t("chat.rescue.over", { bot: bot.name, ai })
      : t("chat.rescue.working", { bot: bot.name, seconds: elapsedSeconds })
    : text;
  return (
    <div role="status" data-first-reply-rescue className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink-secondary">
      <span className="flex min-w-0 items-start gap-2">
        <Info size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-words">{line}</span>
      </span>
      {live && (
        <span className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryPill} onClick={() => setKeptWaiting(true)}>
            {t("chat.rescue.keepWaiting")}
          </button>
          {canSwitch && (
            <button type="button" className={pill} title={t("chat.rescue.switchAiHint", { bot: bot?.name ?? "" })} onClick={switchAi}>
              {t("chat.rescue.switchAi")}
            </button>
          )}
          <button type="button" className={pill} title={t("chat.rescue.connectHint")}
            onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: "engines" })}>
            {t("chat.rescue.connect")}
          </button>
        </span>
      )}
    </div>
  );
}
