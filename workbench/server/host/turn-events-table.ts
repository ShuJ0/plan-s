// The runtime event fold's table: one entry per kind and phase, and one place to add a kind.
// Phase order is a value here; registration order inside a phase is array order.

import type { RuntimeEvent } from "../contracts.ts";
import type { RoutineRun } from "../routines.ts";
import type { BotRecord, GroupRecord, Message } from "../store.ts";
import type { GoalLeadTurn } from "./goal-turns.ts";
import type { RoomSpeaker } from "./room-speaker.ts";
import type { SettlementLease } from "./turn-settlement.ts";

export const TURN_EVENT_PHASES = ["rows", "cards", "settle"] as const;
export type TurnEventPhase = (typeof TURN_EVENT_PHASES)[number];

type RequestOpened = Extract<RuntimeEvent, { type: "request.opened" }>;

/** The exact event each key receives; every member stays assignable to RuntimeEvent. */
export interface TurnEventPayloads {
  "turn.started": Extract<RuntimeEvent, { type: "turn.started" }>;
  "session.started": Extract<RuntimeEvent, { type: "session.started" }>;
  "item.started/tool": Extract<RuntimeEvent, { type: "item.started" }> & { itemType: "tool" };
  "item.completed/assistant_text": Extract<RuntimeEvent, { type: "item.completed"; itemType: "assistant_text" }>;
  "item.completed/assistant_image": Extract<RuntimeEvent, { type: "item.completed"; itemType: "assistant_image" }>;
  "item.completed/tool": Extract<RuntimeEvent, { type: "item.completed"; itemType: "tool" }>;
  "request.opened/approval": RequestOpened & { requestType: "permission" };
  "request.opened/question": RequestOpened & { requestType: "question" };
  "request.resolved": Extract<RuntimeEvent, { type: "request.resolved" }>;
  "turn.retrying": Extract<RuntimeEvent, { type: "turn.retrying" }>;
  "context.compacted": Extract<RuntimeEvent, { type: "context.compacted" }>;
  "runtime.notice": Extract<RuntimeEvent, { type: "runtime.notice" }>;
  "runtime.error": Extract<RuntimeEvent, { type: "runtime.error" }>;
  "thread.token-usage.updated": Extract<RuntimeEvent, { type: "thread.token-usage.updated" }>;
  "turn.completed": Extract<RuntimeEvent, { type: "turn.completed" }>;
}

export type TurnEventKey = keyof TurnEventPayloads;

/** Every kind the fold has an opinion about; a split kind is two keys. */
export const TURN_EVENT_KEYS: readonly TurnEventKey[] = [
  "turn.started",
  "session.started",
  "item.started/tool",
  "item.completed/assistant_text",
  "item.completed/assistant_image",
  "item.completed/tool",
  "request.opened/approval",
  "request.opened/question",
  "request.resolved",
  "turn.retrying",
  "context.compacted",
  "runtime.notice",
  "runtime.error",
  "thread.token-usage.updated",
  "turn.completed",
];

type EveryPayloadIsAnEvent = { [K in TurnEventKey]: TurnEventPayloads[K] extends RuntimeEvent ? never : K }[TurnEventKey] extends never ? true : never;
const everyPayloadIsAnEvent: EveryPayloadIsAnEvent = true;
void everyPayloadIsAnEvent;

/** The chat-facing writers, shared by every row and card the fold writes. */
export interface TurnChat {
  message(row: Omit<Message, "id" | "at">): Message;
  assistantText(text: string, turnId: string | undefined): void;
  stopped(turnId: string | undefined): void;
  landParkedFiles(): void;
}

/** What a handler may know about the event's thread and its turn. Built once, after the gate and sinks. */
export interface TurnFrame {
  readonly bot?: BotRecord;
  readonly group?: GroupRecord;
  readonly speaker?: RoomSpeaker;
  readonly replayed: boolean;
  readonly routineRun: RoutineRun | null;
  readonly goalCoordinatorTurn?: GoalLeadTurn;
  readonly ambiguousCoordinatorText: boolean;
  readonly completedTurnId?: string;
  readonly liveTurnId?: string;
  readonly chat: TurnChat;
}

/** The claim a settle handler works under: a room turn has none, and only its lease may release. */
export interface TurnSettlement {
  readonly lease?: SettlementLease;
  release(work: Promise<unknown>, finish: () => void): Promise<unknown>;
}

export interface TurnEventEntry<Key extends string = TurnEventKey> {
  readonly key: Key;
  readonly phase: TurnEventPhase;
  run(event: RuntimeEvent, frame: TurnFrame, settlement: TurnSettlement): void;
}

export function rowHandler<K extends TurnEventKey>(key: K, run: (event: TurnEventPayloads[K], frame: TurnFrame) => void): TurnEventEntry<K> {
  return { key, phase: "rows", run: (event: RuntimeEvent, frame: TurnFrame) => run(event as TurnEventPayloads[K], frame) };
}

export function cardHandler<K extends TurnEventKey>(key: K, run: (event: TurnEventPayloads[K], frame: TurnFrame) => void): TurnEventEntry<K> {
  return { key, phase: "cards", run: (event: RuntimeEvent, frame: TurnFrame) => run(event as TurnEventPayloads[K], frame) };
}

export function settleHandler<K extends TurnEventKey>(key: K, run: (event: TurnEventPayloads[K], frame: TurnFrame, settlement: TurnSettlement) => void): TurnEventEntry<K> {
  return { key, phase: "settle", run: (event: RuntimeEvent, frame: TurnFrame, settlement: TurnSettlement) => run(event as TurnEventPayloads[K], frame, settlement) };
}

export interface TurnEventTable<Key extends string = TurnEventKey> {
  /** For one kind, the handlers of one phase, in registration order. */
  handlers(key: Key, phase: TurnEventPhase): readonly TurnEventEntry<Key>[];
  /** The kinds this table handles, in first-registration order. */
  keys(): readonly Key[];
}

const EMPTY: readonly never[] = [];

/** Registration order inside a phase is preserved; nothing is sorted. */
export function defineTurnEventTable<Key extends string>(entries: readonly TurnEventEntry<Key>[]): TurnEventTable<Key> {
  const byKey = new Map<Key, Map<TurnEventPhase, TurnEventEntry<Key>[]>>();
  const keys: Key[] = [];
  for (const entry of entries) {
    let phases = byKey.get(entry.key);
    if (!phases) {
      phases = new Map();
      byKey.set(entry.key, phases);
      keys.push(entry.key);
    }
    const handlers = phases.get(entry.phase);
    if (handlers) handlers.push(entry);
    else phases.set(entry.phase, [entry]);
  }
  return {
    handlers: (key, phase) => byKey.get(key)?.get(phase) ?? (EMPTY as readonly TurnEventEntry<Key>[]),
    keys: () => keys,
  };
}

const KNOWN_KEYS: ReadonlySet<string> = new Set(TURN_EVENT_KEYS);

/** The table key a runtime event feeds, by convention: kind alone, or kind/itemType, kind/approval. */
export function turnEventKeyOf(event: RuntimeEvent): TurnEventKey | undefined {
  const key = event.type === "item.started" || event.type === "item.completed"
    ? `${event.type}/${event.itemType}`
    : event.type === "request.opened"
      ? `${event.type}/${event.requestType === "permission" ? "approval" : "question"}`
      : event.type;
  return KNOWN_KEYS.has(key) ? (key as TurnEventKey) : undefined;
}
