// Actions after a turn has been silent for 90 s: switch this conversation to another AI only after stopping the
// running turn (the server's checkedTaskModelSwitch refuses a model change while busy with 409), and keep the
// conversation's transcript so the next engine can rebuild it. The tool rows stay in the chat; the fresh engine
// replays only user/assistant text.
import { rankAis } from "../../shared/ai-ranking";
import { api } from "@/state/api";
import type { Action, InstanceInfo, ModelSelection } from "@/state/store";
import { t } from "./i18n";

export const ENGINE_SWITCH_SETTLE_MS = 300;
const MAX_BUSY_RETRIES = 60;

function usable(instance: InstanceInfo): boolean {
  const snapshot = instance.snapshot;
  return snapshot?.state === "available" && snapshot.authenticated !== false
    && Boolean(instance.models?.options.length || instance.models?.default);
}

function firstModel(instance: InstanceInfo): string {
  return instance.models.options[0]?.id ?? instance.models.default;
}

/** The next AI for "Switch AI": the bot's chosen backup first, then another ready AI, then another model on the same AI. */
export function nextEngineSelection(input: {
  current: ModelSelection;
  fallback?: readonly ModelSelection[];
  instances: readonly InstanceInfo[];
}): ModelSelection | null {
  const { current, fallback = [], instances } = input;
  const byId = new Map(instances.map((instance) => [instance.instanceId, instance]));
  for (const entry of fallback) {
    if (entry.instanceId === current.instanceId && entry.model === current.model) continue;
    const instance = byId.get(entry.instanceId);
    if (instance && usable(instance)) return { instanceId: entry.instanceId, model: entry.model };
  }
  for (const instance of rankAis(instances)) {
    if (instance.instanceId === current.instanceId || !usable(instance)) continue;
    return { instanceId: instance.instanceId, model: firstModel(instance) };
  }
  const same = byId.get(current.instanceId);
  const other = same?.models?.options.find((option) => option.id !== current.model);
  if (other) return { instanceId: current.instanceId, model: other.id };
  return null;
}

const busyRefusal = (error: unknown): boolean => {
  if ((error as { status?: unknown } | null)?.status !== 409) return false;
  const body = (error as { body?: { errorKey?: unknown } } | null)?.body;
  if (body?.errorKey === "serverError.model.botBusy") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:working|running|busy)\b|正在工作|工作中/i.test(message);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Stop this turn, then switch the conversation to `target`. If the switch still sees a busy turn (409), stop it
 * again and retry until it lands. The next turn runs on `target`; the current turn's messages and tool rows remain. */
export async function switchEngineForTurn(input: {
  botId: string;
  threadId: string;
  turnId?: string;
  target: ModelSelection;
  dispatch: (action: Action) => void;
  stop?: () => Promise<unknown>;
  settleMs?: number;
}): Promise<boolean> {
  const { botId, threadId, turnId, target, dispatch } = input;
  const interrupt = (named: boolean) => api(`/api/bots/${botId}/interrupt`, {
    method: "POST",
    body: JSON.stringify({ threadId, ...(named && turnId ? { turnId } : {}) }),
  });
  const stop = input.stop ?? (() => interrupt(true));
  const stopAgain = input.stop ?? (() => interrupt(false));
  try {
    await stop();
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await api<{ bot?: unknown }>(`/api/bots/${botId}/tasks/${threadId}`, {
          method: "PATCH",
          body: JSON.stringify({ modelSelection: target }),
        });
        if (result?.bot) dispatch({ type: "botPatched", bot: result.bot as never });
        return true;
      } catch (error) {
        if (busyRefusal(error) && attempt < MAX_BUSY_RETRIES) {
          await stopAgain().catch(() => {});
          await sleep(input.settleMs ?? ENGINE_SWITCH_SETTLE_MS);
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    dispatch({ type: "error", message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** "Switch AI" after 90 s of silence, as one intent: work out the next AI and stop-then-switch to it. */
export function switchEngineFromSilence(input: {
  botId: string;
  threadId: string;
  turnId?: string;
  current: ModelSelection;
  fallback?: readonly ModelSelection[];
  instances: readonly InstanceInfo[];
  dispatch: (action: Action) => void;
}): Promise<boolean> {
  const target = nextEngineSelection(input);
  if (!target) {
    input.dispatch({ type: "error", message: t("chat.silence.noOtherAi") });
    return Promise.resolve(false);
  }
  return switchEngineForTurn({ botId: input.botId, threadId: input.threadId, turnId: input.turnId, target, dispatch: input.dispatch });
}
