import type { Action, Bot, Message } from "../store";

/** What an action saw before its reducer ran, for handlers that must compare with the state it replaced. */
export interface HandlerContext {
  botBeforeUpdate?: Bot;
  botBeforeSend?: Bot;
  leafBeforeEdit: string | null;
  executionBotsBeforeAction: Bot[];
  quizBeforeSend?: Message;
}

type Handler<Name extends Action["type"]> = (action: Extract<Action, { type: Name }>, context: HandlerContext) => void;

/** The actions a domain answers, keyed by the action that runs them. */
export type ActionHandlers = { [Name in Action["type"]]?: Handler<Name> };

/** Runs the handler the action's domain registered for it, if it has one. */
export function runActionHandler(handlers: ActionHandlers, action: Action, context: HandlerContext): void {
  const handler = handlers[action.type] as ((action: Action, context: HandlerContext) => void) | undefined;
  handler?.(action, context);
}
