// @vitest-environment happy-dom
import { act, createElement, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Message } from "@/state/store";
import { deriveResultCards, type ResultCardModel } from "@/lib/result-card";
import { setLocale } from "@/lib/i18n";
import { normalModeCopyViolations, retiredChineseCopyViolations } from "@/lib/normal-mode-vocabulary";
import en from "@/locales/en.json";
import zh from "@/locales/zh.json";
import { ResultCardEmbedContext } from "./result-card-context";
import { ResultCard } from "./ResultCard";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), calls: [] as Array<{ path: string; method: string; body?: string }> }));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => fixture.dispatch,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pageMessage: Message = {
  id: "a1", role: "bot", kind: "app", at: 3, text: "[App] Weekly spend\nTotal this week: $27.75",
  app: { v: 1, source: "html", title: "Weekly spend", doc: "d0", rev: 2, bytes: 900, border: true, network: { connect: [], resources: [] } },
};
const textMessage: Message = { id: "m2", role: "bot", kind: "text", at: 4, text: "Key points\nDecide by Friday.\nSend the recap.", turnTerminal: true };
const tableMessage: Message = {
  id: "r1", role: "bot", kind: "activity", at: 5, dataResult: { botId: "b1", cardId: "c_1", title: "Revenue by region", kind: "table", sql: "SELECT region FROM orders" },
};
const transcript: Message[] = [
  { id: "u1", role: "user", kind: "text", text: "Make the weekly page", at: 1 },
  pageMessage,
  { id: "u2", role: "user", kind: "text", text: "Give me the key points", at: 2 },
  textMessage,
  { id: "u3", role: "user", kind: "text", text: "Show revenue by region", at: 4 },
  tableMessage,
];

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function BodyStub() {
  const embed = useContext(ResultCardEmbedContext);
  return createElement("div", { "data-stub-body": "", "data-embed-open": embed?.open ? "1" : "0" }, "Result body");
}

const modelOf = (id: string): ResultCardModel => deriveResultCards(transcript, "b1").get(id)!;

async function renderCard(id: string, message: Message) {
  await act(async () => {
    root.render(createElement(ResultCard, { botId: "b1", threadId: "t1", message, model: modelOf(id) }, createElement(BodyStub)));
  });
  await settle();
}

const button = (selector: string, within: ParentNode = host) => within.querySelector<HTMLButtonElement>(selector)!;

beforeEach(() => {
  setLocale("en");
  fixture.dispatch.mockReset();
  fixture.calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const url = new URL(input, "http://omb.test");
    const method = init?.method ?? "GET";
    fixture.calls.push({ path: url.pathname + url.search, method, ...(init?.body ? { body: init.body } : {}) });
    if (url.pathname === "/api/bots/b1/methods/draft" && method === "POST") {
      return json(201, { draft: { id: "draft-12345678", name: "weekly-spend", handle: "skill:weekly-spend", preview: "---\nname: weekly-spend\n---", status: "pending" } });
    }
    if (url.pathname === "/api/bots/b1/methods/draft/draft-12345678/confirm" && method === "POST") {
      return json(201, { skill: { name: "weekly-spend" }, handle: "skill:weekly-spend" });
    }
    if (url.pathname.endsWith("/cancel") && method === "POST") return json(200, { ok: true });
    if (url.pathname === "/api/bots/b1/data/page" && method === "POST") {
      return json(200, { columns: [{ name: "region" }, { name: "revenue" }], rows: [["North", 120], ["South", 80]], rowCount: 2, offset: 0 });
    }
    if (url.pathname.endsWith("/download")) return new Response("<!doctype html><html><body>ok</body></html>", { status: 200, headers: { "content-type": "text/html" } });
    return json(404, { error: "not here" });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  setLocale("en");
});

it("page result card: name, one-line result, body, exactly three main actions, extras inside More", async () => {
  await renderCard("a1", pageMessage);
  const card = host.querySelector<HTMLElement>('[data-result-card="page"]')!;
  expect(card).not.toBeNull();
  expect(card.querySelector("[data-result-name]")!.textContent).toBe("Weekly spend");
  expect(card.querySelector("[data-result-summary]")!.textContent).toBe("Made a page: Weekly spend");
  expect(card.querySelector("[data-result-body]")!.textContent).toContain("Result body");
  expect(card.querySelectorAll("[data-result-primary]")).toHaveLength(3);
  expect([...card.querySelectorAll("[data-result-primary]")].map((node) => node.textContent?.trim())).toEqual(["Open", "Save as method", "Run again"]);
  expect(card.querySelector("[data-result-more]")).toBeNull();

  await act(async () => button("[data-result-more-toggle]", card).click());
  const more = card.querySelector("[data-result-more]")!;
  expect(more.textContent).toContain("Save as one file");
  expect(more.textContent).toContain("Copy text");

  await act(async () => button("[data-result-open]", card).click());
  expect(card.querySelector("[data-stub-body]")!.getAttribute("data-embed-open")).toBe("1");
  expect(button("[data-result-open]", card).textContent).toContain("Close");

  await act(async () => button("[data-result-run-again]", card).click());
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "send", botId: "b1", threadId: "t1", text: "Make the weekly page" });
  expect(card.querySelector("[data-result-note]")!.textContent).toContain("Sent the same request again");

  expect(card.textContent).not.toMatch(/工作流|节点|端口|连线|workflow|canvas|routine|provider|token/i);
});

it("saves as a method through the bot-named draft and confirm flow with no category or name input", async () => {
  await renderCard("a1", pageMessage);
  const card = host.querySelector<HTMLElement>("[data-result-card]")!;
  await act(async () => button("[data-result-save-method]", card).click());
  await settle();
  expect(fixture.calls).toContainEqual({
    path: "/api/bots/b1/methods/draft", method: "POST",
    body: JSON.stringify({ text: pageMessage.text, title: "Weekly spend" }),
  });
  const draft = card.querySelector<HTMLElement>("[data-result-method-draft]")!;
  expect(draft.dataset.proposedName).toBe("weekly-spend");
  expect(draft.textContent).toContain("The bot named it");
  expect(draft.textContent).toContain("weekly-spend");
  expect(draft.querySelector("select")).toBeNull();
  expect(draft.querySelector("input")).toBeNull();
  expect(draft.querySelectorAll("button")).toHaveLength(2);

  await act(async () => button("[data-result-method-confirm]", draft).click());
  await settle();
  expect(fixture.calls.some((call) => call.path === "/api/bots/b1/methods/draft/draft-12345678/confirm" && call.method === "POST")).toBe(true);
  expect(card.querySelector("[data-result-method-draft]")).toBeNull();
  expect(card.querySelector("[data-result-note]")!.textContent).toBe("Saved to Methods");

  await act(async () => button("[data-result-save-method]", card).click());
  await settle();
  const second = card.querySelector<HTMLElement>("[data-result-method-draft]")!;
  await act(async () => button("[data-result-method-cancel]", second).click());
  await settle();
  expect(fixture.calls.some((call) => call.path.endsWith("/cancel") && call.method === "POST")).toBe(true);
  expect(card.querySelector("[data-result-method-draft]")).toBeNull();
});

it("More > Save as one file reuses the #164 single-file download path", async () => {
  await renderCard("a1", pageMessage);
  const card = host.querySelector<HTMLElement>("[data-result-card]")!;
  await act(async () => button("[data-result-more-toggle]", card).click());
  await act(async () => button("[data-result-save-file]", card).click());
  await settle();
  expect(fixture.calls).toContainEqual({ path: "/api/threads/t1/messages/a1/app/download?rev=2", method: "GET" });
  expect(card.querySelector("[data-result-more]")).toBeNull();
});

it("text result card opens a reader, sends the same task again, and keeps extra actions in More", async () => {
  await renderCard("m2", textMessage);
  const card = host.querySelector<HTMLElement>('[data-result-card="text"]')!;
  expect(card.querySelector("[data-result-name]")!.textContent).toBe("Key points");
  expect(card.querySelector("[data-result-summary]")!.textContent).toBe("Decide by Friday. Send the recap.");
  expect(card.querySelectorAll("[data-result-primary]")).toHaveLength(3);
  await act(async () => button("[data-result-open]", card).click());
  const reader = document.querySelector<HTMLElement>("[data-result-reader]")!;
  expect(reader).not.toBeNull();
  expect(reader.textContent).toContain("Decide by Friday.");
  await act(async () => button("[data-result-reader-close]", reader).click());
  expect(document.querySelector("[data-result-reader]")).toBeNull();
  await act(async () => button("[data-result-run-again]", card).click());
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "send", botId: "b1", threadId: "t1", text: "Give me the key points" });
});

it("table result card shows the table body and fetches a short preview of rows", async () => {
  await renderCard("r1", tableMessage);
  const card = host.querySelector<HTMLElement>('[data-result-card="table"]')!;
  expect(card.querySelector("[data-result-name]")!.textContent).toBe("Revenue by region");
  expect(card.querySelector("[data-result-summary]")!.textContent).toBe("Made a table: Revenue by region");
  expect([...card.querySelectorAll("[data-result-primary]")].map((node) => node.textContent?.trim())).toEqual(["Open", "Save as method", "Run again"]);
  expect(fixture.calls).toContainEqual({ path: "/api/bots/b1/data/page", method: "POST", body: JSON.stringify({ cardId: "c_1", offset: 0, limit: 5 }) });
  await act(async () => button("[data-result-open]", card).click());
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "openDataResult", botId: "b1", cardId: "c_1" });
  const table = card.querySelector("[data-result-table]")!;
  expect(table.textContent).toContain("region");
  expect(table.textContent).toContain("North");
  expect(table.textContent).toContain("South");
});

it("Chinese copy names the three main actions and contains no retired or banned words", async () => {
  setLocale("zh");
  await renderCard("a1", pageMessage);
  const card = host.querySelector<HTMLElement>("[data-result-card]")!;
  expect([...card.querySelectorAll("[data-result-primary]")].map((node) => node.textContent?.trim())).toEqual(["打开", "存成方法", "再跑一次"]);
  expect(button("[data-result-more-toggle]", card).textContent).toContain("更多");
  expect(card.textContent).not.toMatch(/端口|连线|节点|工作流|例行任务|机器人|多步技能/);
  expect(retiredChineseCopyViolations(card.textContent ?? "")).toEqual([]);
  expect(normalModeCopyViolations(card.textContent ?? "")).toEqual([]);
});

it("new copy passes the v3 vocabulary scan in English and Chinese", () => {
  const english = en as Record<string, string>;
  const chinese = zh as Record<string, string>;
  for (const [key, value] of Object.entries(english).filter(([key]) => key.startsWith("chat.resultCard."))) {
    expect(normalModeCopyViolations(value), key).toEqual([]);
  }
  for (const [key, value] of Object.entries(chinese).filter(([key]) => key.startsWith("chat.resultCard."))) {
    expect(normalModeCopyViolations(value), key).toEqual([]);
    expect(retiredChineseCopyViolations(value), key).toEqual([]);
  }
});
