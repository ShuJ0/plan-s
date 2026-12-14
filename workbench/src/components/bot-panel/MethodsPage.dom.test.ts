// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { MethodCard, MethodShelfSnapshot } from "../../../shared/methods";
import type { Bot, Message } from "@/state/store";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), opened: [] as string[], calls: [] as Array<{ path: string; method: string; body?: string }> }));
vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => fixture.dispatch,
}));
vi.mock("@/lib/page-open", () => ({ usePageOpener: () => (url: string) => fixture.opened.push(url) }));

const { MethodsPage } = await import("./MethodsPage");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OLD = 1_000_000;
const NOW = OLD + 90 * 24 * 60 * 60 * 1000;
const methods: MethodCard[] = [
  { handle: "skill:standup", kind: "skill", name: "standup", description: "Writes the weekly note.", source: "made", lastUsedAt: NOW - 1_000, cold: false },
  { handle: "burger:invoice-check", kind: "burger", name: "invoice-check", description: "Checks an invoice.", source: "made", lastUsedAt: NOW - 2_000, cold: false },
  { handle: "saved-step:step-1", kind: "saved-step", name: "open notes", description: "open notes", source: "learned", lastUsedAt: OLD, cold: true },
  { handle: "routine:routine-1", kind: "routine", name: "Morning brief", description: "Send the brief.", source: "made", lastUsedAt: NOW - 3_000, cold: false },
  { handle: "published-app:abcdefghijklmnopqrstuvwxyz", kind: "published-app", name: "Weekly report", description: "https://abcdefghijklmnopqrstuvwxyz.mausbot.page/", source: "made", lastUsedAt: NOW - 4_000, cold: false },
];
let snapshot: MethodShelfSnapshot;
let host: HTMLDivElement;
let root: Root;

const reply: Message = { id: "m1", role: "bot", kind: "text", text: "Weekly report checklist\nRead notes.", at: 1 } as Message;
const makeBot = (messages: Message[] = [reply]): Bot => ({
  id: "b1", threadId: "t1", name: "Scout", title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "x", model: "x" }, tasks: [{ threadId: "t1", title: "Main", createdAt: 1 }], messages,
}) as Bot;

beforeEach(() => {
  fixture.dispatch.mockReset();
  fixture.opened.length = 0;
  fixture.calls.length = 0;
  snapshot = { methods: methods.map((method) => ({ ...method })), coldCount: 1, coldAfterMs: 60 * 24 * 60 * 60 * 1000, now: NOW };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const url = new URL(input, "http://x");
    const method = init?.method ?? "GET";
    fixture.calls.push({ path: url.pathname, method, ...(init?.body ? { body: init.body } : {}) });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/bots/b1/methods" && method === "GET") return json(snapshot);
    if (url.pathname === "/api/bots/b1/methods/skill%3Astandup/invoke" && method === "POST") {
      const method = { ...methods[0]!, lastUsedAt: NOW + 5, cold: false };
      snapshot = { ...snapshot, methods: snapshot.methods.map((card) => card.handle === method.handle ? method : card) };
      return json({ action: "chat", text: "/standup", method });
    }
    if (url.pathname === "/api/bots/b1/methods/published-app%3Aabcdefghijklmnopqrstuvwxyz/invoke" && method === "POST") {
      return json({ action: "page", url: "https://abcdefghijklmnopqrstuvwxyz.mausbot.page/", method: snapshot.methods.find((card) => card.kind === "published-app") });
    }
    if (url.pathname === "/api/bots/b1/methods/routine%3Aroutine-1/invoke" && method === "POST") {
      return json({ action: "routine", runId: "run-1", method: snapshot.methods.find((card) => card.kind === "routine") });
    }
    if (url.pathname === "/api/bots/b1/methods/draft" && method === "POST") {
      return json({ draft: { id: "draft-12345678", name: "weekly-report-checklist", handle: "skill:weekly-report-checklist", preview: "---\nname: weekly-report-checklist\n---", status: "pending" } }, 201);
    }
    if (url.pathname === "/api/bots/b1/methods/draft/draft-12345678/confirm" && method === "POST") {
      snapshot = { ...snapshot, methods: [{ ...methods[0]!, handle: "skill:weekly-report-checklist", name: "weekly-report-checklist" }, ...snapshot.methods] };
      return json({ skill: { name: "weekly-report-checklist" }, handle: "skill:weekly-report-checklist" }, 201);
    }
    if (url.pathname.endsWith("/cancel") && method === "POST") return json({ ok: true });
    return json({ error: "not here" }, 404);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const render = async (bot: Bot = makeBot()) => { await act(async () => root.render(createElement(MethodsPage, { bot }))); await settle(); };
const cards = () => [...host.querySelectorAll<HTMLButtonElement>("[data-method-card]")];
const card = (handle: string) => host.querySelector<HTMLButtonElement>(`[data-method-card="${handle}"]`)!;

it("shows all five stores with source and last-used time, a cold badge, and a working cold filter", async () => {
  await render();
  expect(cards()).toHaveLength(5);
  expect(card("skill:standup").textContent).toContain("Skill · Made by you");
  expect(card("skill:standup").textContent).toContain("Last used");
  expect(card("skill:standup").dataset.methodLastUsed).toBe(String(NOW - 1_000));
  expect(card("burger:invoice-check").textContent).toContain("Multi-step");
  expect(card("saved-step:step-1").textContent).toContain("Saved steps · Learned by the computer");
  expect(card("saved-step:step-1").dataset.methodCold).toBe("1");
  expect(card("saved-step:step-1").querySelector("[data-method-cold-badge]")).not.toBeNull();
  expect(card("routine:routine-1").textContent).toContain("Automations · Made by you");
  expect(card("published-app:abcdefghijklmnopqrstuvwxyz").textContent).toContain("Published apps · Made by you");
  const filter = host.querySelector<HTMLButtonElement>("[data-method-cold-filter]")!;
  expect(filter.getAttribute("aria-pressed")).toBe("false");
  await act(async () => filter.click());
  expect(filter.getAttribute("aria-pressed")).toBe("true");
  expect(cards().map((row) => row.dataset.methodCard)).toEqual(["saved-step:step-1"]);
  await act(async () => filter.click());
  expect(cards()).toHaveLength(5);
});

it("calls a method from the shelf without opening a preview board", async () => {
  await render();
  await act(async () => card("skill:standup").click());
  await settle();
  expect(fixture.calls).toContainEqual({ path: "/api/bots/b1/methods/skill%3Astandup/invoke", method: "POST" });
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "send", botId: "b1", threadId: "t1", text: "/standup" });
  expect(card("skill:standup").dataset.methodLastUsed).toBe(String(NOW + 5));
  expect(fixture.opened).toEqual([]);
  expect(host.querySelector("[data-panel-canvas]")).toBeNull();
  await act(async () => card("published-app:abcdefghijklmnopqrstuvwxyz").click());
  await settle();
  expect(fixture.opened).toEqual(["https://abcdefghijklmnopqrstuvwxyz.mausbot.page/"]);
  await act(async () => card("routine:routine-1").click());
  await settle();
  expect(host.querySelector('[role="status"]')!.textContent).toBe("Started");
});

it("saves a card with the bot-proposed name and only a confirm step, never a category selector", async () => {
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-method-save]")!.click());
  await settle();
  const draft = host.querySelector<HTMLElement>("[data-method-draft]")!;
  expect(draft).not.toBeNull();
  expect(draft.dataset.proposedName).toBe("weekly-report-checklist");
  expect(draft.textContent).toContain("The bot named it");
  expect(draft.textContent).toContain("weekly-report-checklist");
  expect(draft.querySelector("select")).toBeNull();
  expect(draft.querySelector("input[type=radio]")).toBeNull();
  expect(draft.querySelectorAll("button")).toHaveLength(2);
  expect(fixture.calls).toContainEqual({
    path: "/api/bots/b1/methods/draft", method: "POST", body: JSON.stringify({ text: "Weekly report checklist\nRead notes." }),
  });
  await act(async () => draft.querySelector<HTMLButtonElement>("[data-method-confirm]")!.click());
  await settle();
  expect(host.querySelector("[data-method-draft]")).toBeNull();
  expect(fixture.calls.some((call) => call.path === "/api/bots/b1/methods/draft/draft-12345678/confirm" && call.method === "POST")).toBe(true);
  expect(cards().map((row) => row.dataset.methodCard)).toContain("skill:weekly-report-checklist");
});

it("keeps save disabled until there is a bot reply to name and save", async () => {
  await render(makeBot([]));
  expect(host.querySelector<HTMLButtonElement>("[data-method-save]")!.disabled).toBe(true);
  expect(host.textContent).toContain("Reply once in chat first");
});
