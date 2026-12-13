import type { ModelSelection } from "../contracts.ts";

interface ModelFallbackStore {
  bot(id: string): { modelSelection: ModelSelection } | null | undefined;
  taskByThread(botId: string, threadId: string): { modelSelection?: ModelSelection } | null | undefined;
  switchTaskModel(botId: string, threadId: string, selection: ModelSelection,
    updateBotDefault: boolean, resetApprovalToAsk: boolean): unknown;
}

export function persistModelFallback(
  store: ModelFallbackStore,
  botId: string,
  threadId: string,
  change: { from: string; to: string; instanceId?: string },
): boolean {
  const bot = store.bot(botId);
  const own = store.taskByThread(botId, threadId)?.modelSelection;
  const base = own ?? bot?.modelSelection;
  if (!bot || !base || base.model !== change.from || base.model === change.to) return false;
  if (change.instanceId && base.instanceId !== change.instanceId) return false;
  store.switchTaskModel(botId, threadId, { instanceId: base.instanceId, model: change.to }, own === undefined, false);
  return true;
}
