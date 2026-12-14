import { describe, expect, it } from "vitest";

import type { Message } from "@/state/store";
import { deriveResultCards, resultCardFor, textResultName, textResultSummary } from "./result-card";

const ask = (id: string, text: string): Message => ({ id, role: "user", kind: "text", text, at: 1 });
const botText = (id: string, text: string, extra: Partial<Message> = {}): Message => ({ id, role: "bot", kind: "text", text, at: 2, ...extra });
const page = (id: string, title: string, fallback: string, extra: Partial<Message> = {}): Message => ({
  id, role: "bot", kind: "app", text: fallback, at: 3,
  app: { v: 1, source: "html", title, doc: "d0", rev: 2, bytes: 100, border: true, network: { connect: [], resources: [] } },
  ...extra,
});
const table = (id: string, title: string, kind: "table" | "chart" = "table", text?: string): Message => ({
  id, role: "bot", kind: "activity", at: 3, ...(text ? { text } : {}),
  dataResult: { botId: "b1", cardId: "c_1", title, kind, sql: "SELECT region FROM orders" },
});

describe("result card derivation", () => {
  it("names a page from its title, says what the page carries, and remembers the same task for rerun", () => {
    const messages = [ask("u1", "Turn this week's chats into a one-page summary"), page("a1", "Weekly summary", "[App] Weekly summary\nThree decisions and two open questions")];
    const card = resultCardFor(messages, "b1", "a1")!;
    expect(card).toMatchObject({ kind: "page", name: "Weekly summary", summary: "", taskText: "Turn this week's chats into a one-page summary", rev: 2 });
    expect(card.methodText).toBe("[App] Weekly summary\nThree decisions and two open questions");
  });

  it("turns a finished text reply into a text card and ignores progress lines", () => {
    const messages = [
      ask("u1", "Summarize the notes"),
      botText("progress", "Reading the notes now.", { turnId: "t1" }),
      botText("answer", "## Key points\n- Decide by Friday\n- Send the recap", { turnId: "t1", turnTerminal: true }),
    ];
    const cards = deriveResultCards(messages, "b1");
    expect([...cards.keys()]).toEqual(["answer"]);
    expect(cards.get("answer")).toMatchObject({
      kind: "text", name: "Key points", summary: "Decide by Friday Send the recap",
      taskText: "Summarize the notes", methodText: "## Key points\n- Decide by Friday\n- Send the recap",
    });
  });

  it("keeps one card for a task whose page result also has a closing text reply", () => {
    const messages = [
      ask("u1", "Make the report page"),
      page("a1", "Weekly spend", "[App] Weekly spend\nTotal $27.75"),
      botText("done", "Here is the page.", { turnId: "t1", turnTerminal: true }),
    ];
    const cards = deriveResultCards(messages, "b1");
    expect([...cards.keys()]).toEqual(["a1"]);
  });

  it("derives table and chart cards with their own title and the task text", () => {
    const messages = [ask("u1", "Which regions?"), table("r1", "Revenue by region"), ask("u2", "Chart it"), table("r2", "Revenue chart", "chart")];
    const cards = deriveResultCards(messages, "b1");
    expect(cards.get("r1")).toMatchObject({ kind: "table", dataKind: "table", name: "Revenue by region", taskText: "Which regions?", dataCardId: "c_1" });
    expect(cards.get("r2")).toMatchObject({ kind: "table", dataKind: "chart", name: "Revenue chart", taskText: "Chart it" });
    expect(cards.get("r1")!.methodText).toContain("SELECT region FROM orders");
  });

  it("skips automated rows, other bots' room rows, and bare chat without a terminal answer", () => {
    const messages: Message[] = [
      ask("u1", "Hi"),
      botText("plain", "Hello.", { turnId: "t1" }),
      { ...botText("auto", "Routine output.", { turnId: "t2", turnTerminal: true }), automation: { routineId: "r", runId: "x", name: "Brief" } as Message["automation"] },
      { ...botText("peer", "Another bot's result.", { turnId: "t3", turnTerminal: true }), from: { botId: "other", name: "Other", color: "blue" } },
      { ...page("p2", "Other page", "[App] Other page"), from: { botId: "other", name: "Other", color: "blue" } },
    ];
    expect(deriveResultCards(messages, "b1").size).toBe(0);
  });

  it("keeps a result with no preceding person request but leaves rerun unavailable", () => {
    const messages = [page("a1", "Standalone", "[App] Standalone\nJust the page")];
    expect(resultCardFor(messages, "b1", "a1")!.taskText).toBeNull();
  });

  it("flattens and clips names and summaries", () => {
    expect(textResultName("# A very long heading ".repeat(8))).toMatch(/…$/);
    expect(textResultName("# A very long heading ".repeat(8))!.length).toBeLessThanOrEqual(60);
    expect(textResultSummary("first line   with  spaces\nsecond")).toBe("second");
    expect(textResultSummary("One line   with  spaces")).toBe("One line with spaces");
    expect(textResultSummary("x".repeat(300))!.length).toBeLessThanOrEqual(140);
  });
});
