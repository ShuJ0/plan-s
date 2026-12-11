import { describe, expect, it } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { defineTurnEventTable, rowHandler, TURN_EVENT_KEYS, TURN_EVENT_PHASES, turnEventKeyOf, type TurnEventEntry, type TurnEventPayloads, type TurnFrame, type TurnSettlement } from "./turn-events-table.ts";

const base = { eventId: "e", provider: "fake", threadId: "th", createdAt: "2026-01-01T00:00:00.000Z" };
const event = <T extends { type: RuntimeEvent["type"] }>(rest: T): RuntimeEvent => ({ ...base, ...rest }) as RuntimeEvent;
const settlement: TurnSettlement = { release: () => Promise.resolve() };
const frame = {} as TurnFrame;

describe("the event table's keys", () => {
  it("splits a kind the fold treats as two, and ignores kinds it has no opinion about", () => {
    expect(turnEventKeyOf(event({ type: "turn.started" }))).toBe("turn.started");
    expect(turnEventKeyOf(event({ type: "item.started", itemType: "tool" }))).toBe("item.started/tool");
    expect(turnEventKeyOf(event({ type: "item.started", itemType: "reasoning" }))).toBeUndefined();
    expect(turnEventKeyOf(event({ type: "item.completed", itemType: "assistant_text", text: "hi" }))).toBe("item.completed/assistant_text");
    expect(turnEventKeyOf(event({ type: "item.completed", itemType: "assistant_image", data: "x" }))).toBe("item.completed/assistant_image");
    expect(turnEventKeyOf(event({ type: "item.completed", itemType: "tool", ok: true }))).toBe("item.completed/tool");
    expect(turnEventKeyOf(event({ type: "request.opened", requestType: "permission", tool: "x", summary: "y" }))).toBe("request.opened/approval");
    expect(turnEventKeyOf(event({ type: "request.opened", requestType: "question", tool: "x", summary: "y" }))).toBe("request.opened/question");
    expect(turnEventKeyOf(event({ type: "request.resolved", behavior: "allow", source: "user" }))).toBe("request.resolved");
    expect(turnEventKeyOf(event({ type: "turn.retrying", attempt: 1, delayMs: 1, reason: "x" }))).toBe("turn.retrying");
    expect(turnEventKeyOf(event({ type: "context.compacted" }))).toBe("context.compacted");
    expect(turnEventKeyOf(event({ type: "runtime.notice", message: "x" }))).toBe("runtime.notice");
    expect(turnEventKeyOf(event({ type: "runtime.error", message: "x" }))).toBe("runtime.error");
    expect(turnEventKeyOf(event({ type: "thread.token-usage.updated", input: 1, output: 2 }))).toBe("thread.token-usage.updated");
    expect(turnEventKeyOf(event({ type: "turn.completed", ok: true }))).toBe("turn.completed");
    expect(turnEventKeyOf(event({ type: "content.delta", streamKind: "assistant_text", delta: "x" }))).toBeUndefined();
    expect(turnEventKeyOf(event({ type: "session.exited" }))).toBeUndefined();
    expect(turnEventKeyOf(event({ type: "cap.exhausted", handoffPath: "/x", reason: "cap" }))).toBeUndefined();
  });

  it("lists every key once", () => {
    expect(new Set(TURN_EVENT_KEYS).size).toBe(TURN_EVENT_KEYS.length);
    expect(TURN_EVENT_KEYS).toHaveLength(15);
  });

  it("runs phases in rows, cards, settle order, a value the table owns", () => {
    expect(TURN_EVENT_PHASES).toEqual(["rows", "cards", "settle"]);
  });
});

describe("defining a table", () => {
  it("keeps registration order inside a phase and first-registration order across keys", () => {
    const seen: string[] = [];
    const table = defineTurnEventTable([
      rowHandler("turn.started", () => seen.push("started-one")),
      rowHandler("turn.started", () => seen.push("started-two")),
      { key: "turn.started" as const, phase: "settle" as const, run: () => seen.push("started-settle") },
    ]);
    expect(table.handlers("turn.started", "rows")).toHaveLength(2);
    for (const entry of table.handlers("turn.started", "rows")) entry.run(event({ type: "turn.started" }), frame, settlement);
    for (const entry of table.handlers("turn.started", "settle")) entry.run(event({ type: "turn.started" }), frame, settlement);
    expect(seen).toEqual(["started-one", "started-two", "started-settle"]);
    expect(table.keys()).toEqual(["turn.started"]);
  });

  it("takes a new kind as one payload line and one entry, with no dispatcher change", () => {
    const seen: string[] = [];
    type DemoPayloads = TurnEventPayloads & { "cap.exhausted": Extract<RuntimeEvent, { type: "cap.exhausted" }> };
    const entries: TurnEventEntry<keyof DemoPayloads & string>[] = [
      rowHandler("turn.started", () => seen.push("started")),
      {
        key: "cap.exhausted",
        phase: "rows",
        run: (runtimeEvent) => seen.push(runtimeEvent.type),
      },
    ];
    const table = defineTurnEventTable(entries);
    expect(table.keys()).toEqual(["turn.started", "cap.exhausted"]);
    for (const entry of table.handlers("cap.exhausted", "rows")) entry.run(event({ type: "cap.exhausted", handoffPath: "/x", reason: "cap" }), frame, settlement);
    expect(seen).toEqual(["cap.exhausted"]);
  });
});
