import { beforeEach, describe, expect, it } from "vitest";

import { RECALL_CLOSE, RECALL_OPEN, renderRecall, type RecallLine } from "./prompt.ts";
import { prepareRecalledForTurn, RECALL_REINJECT_TURNS, resetRecalledInjectionState } from "./recall-inject.ts";

const line = (text: string, source: RecallLine["source"] = "memory", at = "2026-12-16"): RecallLine => ({
  source, label: source === "memory" ? "mem-bot" : "this conversation", type: "world", at, text,
});

function rendered(texts: string[]): string {
  return renderRecall(texts.map((text) => line(text)))!.text;
}

describe("recalled passage injection dedupe", () => {
  beforeEach(() => { resetRecalledInjectionState(); });

  it("injects the first recall in full, then skips unchanged passages in the same session", () => {
    const recall = rendered(["oolong tea", "reply in Chinese", "short answers"]);
    const first = prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1" });
    expect(first.injected).toBe(3);
    expect(first.skipped).toBe(0);
    expect(first.text).toBe(recall);

    const second = prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1" });
    expect(second).toEqual({ text: "", injected: 0, skipped: 3 });
  });

  it("injects only new passages, renumbers them, and keeps the recall fence", () => {
    const a = rendered(["oolong tea", "short answers"]);
    prepareRecalledForTurn(a, { botId: "bot-a", threadId: "t1" });
    const b = rendered(["short answers", "prefers red tea"]);
    const result = prepareRecalledForTurn(b, { botId: "bot-a", threadId: "t1" });
    expect(result.injected).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.text.startsWith(RECALL_OPEN)).toBe(true);
    expect(result.text.endsWith(RECALL_CLOSE)).toBe(true);
    expect(result.text).toContain("[1] mem-bot");
    expect(result.text).toContain("prefers red tea");
    expect(result.text).not.toContain("short answers");
  });

  it("re-injects after the session window, on session reset, or when the engine session changes", () => {
    const recall = rendered(["oolong tea"]);
    prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1", sessionKey: "s1" });
    for (let i = 1; i < RECALL_REINJECT_TURNS; i += 1) {
      expect(prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1", sessionKey: "s1" }).injected).toBe(0);
    }
    expect(prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1", sessionKey: "s1" }).injected).toBe(1);

    expect(prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1", sessionKey: "s1", sessionReset: true }).injected).toBe(1);
    expect(prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t1", sessionKey: "s2" }).injected).toBe(1);
    expect(prepareRecalledForTurn(recall, { botId: "bot-a", threadId: "t2", sessionKey: "s2" }).injected).toBe(1);
  });

  it("leaves a non-fenced string unchanged instead of trying to parse it", () => {
    expect(prepareRecalledForTurn("Recalled for this message\n- legacy", { botId: "bot-a", threadId: "t9" }))
      .toEqual({ text: "Recalled for this message\n- legacy", injected: 0, skipped: 0 });
  });
});

describe("recall injection budget", () => {
  it("caps injected memory notes, conversations and total characters", () => {
    const long = "记忆片段".repeat(400);
    const lines: RecallLine[] = [
      ...Array.from({ length: 6 }, (_, i) => line(`memory ${i} ${long}`)),
      ...Array.from({ length: 4 }, (_, i) => line(`chat ${i} ${long}`, "conversation")),
    ];
    const result = renderRecall(lines);
    expect(result).not.toBeNull();
    expect(result!.notes).toBeLessThanOrEqual(4);
    expect(result!.conversations).toBeLessThanOrEqual(2);
    expect(result!.text.length).toBeLessThanOrEqual(3_000);
    expect(result!.text.startsWith(RECALL_OPEN)).toBe(true);
    expect(result!.text.endsWith(RECALL_CLOSE)).toBe(true);
  });

  it("keeps a short recall non-empty", () => {
    const result = renderRecall([line("oolong tea")]);
    expect(result?.notes).toBe(1);
    expect(result?.text).toContain("oolong tea");
  });
});
