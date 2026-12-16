// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";

vi.mock("@/state/store-select", () => ({ useStoreDispatch: () => vi.fn() }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true }));

const { MemorySection } = await import("./MemorySection");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (extra: Partial<Bot> = {}) => ({
  id: "scout", threadId: "t1", name: "Scout", title: "", description: "", notifications: true, color: "green",
  unread: false, messages: [], modelSelection: { instanceId: "x", model: "x" }, memoryEnabled: true, ...extra,
}) as unknown as Bot;

let host: HTMLDivElement;
let root: Root;
let coreBody: string;
let items: Array<{ id: string; text: string; state: "valid" | "invalidated"; tags: string[]; type: string }>;
let docs: Array<{ id: string; tags: string[]; memoryCount: number; updatedAt: string }>;
let docText: Record<string, string>;
let aboutMe: string;
let learned: Array<{ id: string; text: string; botName: string; at: number }>;
let calls: Array<{ method: string; path: string; body?: unknown }>;
let downloadName: string | null;
let anchorClicks: number;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  coreBody = "- lime tea";
  items = [{ id: "m1", text: "Likes lime tea", state: "valid", tags: ["scope:bot"], type: "world" }, { id: "m2", text: "Old fact", state: "invalidated", tags: ["scope:bot"], type: "world" }];
  docs = [{ id: "notes", tags: ["scope:bot"], memoryCount: 1, updatedAt: "2026-12-16T09:00:00.000Z" }];
  docText = { notes: "Likes lime tea" };
  aboutMe = "Synthetic About me";
  learned = [{ id: "l1", text: "Synthetic learned fact", botName: "Scout", at: Date.parse("2026-12-16T08:00:00.000Z") }];
  calls = [];
  downloadName = null;
  anchorClicks = 0;
  window.confirm = () => true;
  URL.createObjectURL = vi.fn(() => "blob:memory");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    anchorClicks += 1;
    downloadName = this.download;
  });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ method, path: url.pathname + url.search, ...(body ? { body } : {}) });
    const path = url.pathname;
    if (path === "/api/bots/scout/memory" && method === "GET") {
      return reply(200, {
        botId: "scout", bank: "mem-scout", backend: "hindsight", memoryEnabled: true, configured: true,
        status: { configured: true, metrics: { httpCalls: 7, errors: 0, timeouts: 0, decisions: {} }, suppressedTerms: 1, expiryEntries: 2, chatLedgerEntries: 3 },
        health: { ok: true, status: "ok" },
        counts: { memories: items.length, invalidated: items.filter((item) => item.state === "invalidated").length, documents: docs.length },
        corePage: { id: "page-1", name: "Core memory", body: coreBody },
      });
    }
    if (path === "/api/bots/scout/memory/items" && method === "GET") {
      const q = url.searchParams.get("q")?.toLowerCase();
      const state = url.searchParams.get("state");
      const filtered = items.filter((item) => (!q || item.text.toLowerCase().includes(q)) && (!state || item.state === state));
      return reply(200, { items: filtered.map((item) => ({ ...item, mentionedAt: "2026-12-16T09:00:00.000Z" })) });
    }
    const itemMatch = /^\/api\/bots\/scout\/memory\/items\/([^/]+)$/.exec(path);
    if (itemMatch) {
      const item = items.find((entry) => entry.id === decodeURIComponent(itemMatch[1]!));
      if (!item) return reply(404, { error: "no such item" });
      if (method === "PATCH") {
        item.state = body!.state as "valid" | "invalidated";
        return reply(200, { item });
      }
      if (method === "PUT") {
        item.text = String(body!.text);
        item.state = "valid";
        return reply(200, { item });
      }
      if (method === "DELETE") {
        items = items.filter((entry) => entry.id !== item.id);
        return reply(200, { deleted: true });
      }
    }
    if (path === "/api/bots/scout/memory/documents" && method === "GET") {
      const q = url.searchParams.get("q")?.toLowerCase();
      return reply(200, { items: docs.filter((doc) => !q || doc.id.includes(q) || (docText[doc.id] ?? "").toLowerCase().includes(q)) });
    }
    if (path === "/api/bots/scout/memory/documents" && method === "POST") {
      const id = String(body!.documentId);
      docText[id] = String(body!.text);
      docs.push({ id, tags: ["scope:bot"], memoryCount: 1, updatedAt: "2026-12-16T10:00:00.000Z" });
      return reply(201, { document: { id, text: docText[id], tags: ["scope:bot"], memoryCount: 1 } });
    }
    const docMatch = /^\/api\/bots\/scout\/memory\/documents\/([^/]+)$/.exec(path);
    if (docMatch) {
      const id = decodeURIComponent(docMatch[1]!);
      if (method === "GET") return docText[id] === undefined ? reply(404, { error: "no such document" }) : reply(200, { document: { id, text: docText[id], tags: ["scope:bot"], memoryCount: 1 } });
      if (method === "PUT") {
        docText[id] = String(body!.text);
        return reply(200, { document: { id, text: docText[id], tags: ["scope:bot"], memoryCount: 1 } });
      }
      if (method === "DELETE") {
        delete docText[id];
        docs = docs.filter((doc) => doc.id !== id);
        return reply(200, { deleted: true });
      }
    }
    if (path === "/api/bots/scout/memory/core/refresh" && method === "POST") {
      coreBody = "- lime tea\n- black tea";
      return reply(200, { corePage: { id: "page-1", name: "Core memory", body: coreBody } });
    }
    if (path === "/api/bots/scout/memory/export" && method === "GET") {
      return new Response(new Uint8Array([80, 75, 3, 4]), { status: 200, headers: { "content-type": "application/zip" } });
    }
    if (path === "/api/bots/scout/memory/import" && method === "POST") {
      return reply(200, { operationId: "op-import-1", status: "completed" });
    }
    if (path === "/api/profile/about-me" && method === "GET") return reply(200, { aboutMe });
    if (path === "/api/profile/about-me" && method === "PUT") {
      aboutMe = String(body!.aboutMe);
      return reply(200, { aboutMe });
    }
    if (path === "/api/profile/learned" && method === "GET") return reply(200, { learned });
    if (path === "/api/profile/learned/l1/remove" && method === "POST") {
      learned = [];
      return reply(200, { aboutMe, learned });
    }
    return reply(404, { error: `unhandled ${method} ${path}` });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const button = (text: string, scope: ParentNode = host) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((entry) => entry.textContent?.trim() === text) ?? null;
const buttonWithAction = (action: string, scope: ParentNode = host) => scope.querySelector<HTMLButtonElement>(`[data-memory-action="${action}"]`);
const setValue = (element: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
};
const click = async (element: HTMLElement | null) => {
  expect(element).not.toBeNull();
  await act(async () => { element!.click(); });
  await settle();
};
const render = async (props: Partial<Parameters<typeof MemorySection>[0]> = {}) => {
  await act(async () => root.render(createElement(MemorySection, { bot: bot(), onToggle: vi.fn(), ...props })));
  await settle();
};

it("shows health, counts, Core Page, facts, documents and About me from the Hindsight routes", async () => {
  await render();
  expect(host.querySelector("[data-memory-health]")?.getAttribute("data-memory-health")).toBe("ok");
  expect(host.querySelector("[data-memory-status]")?.textContent).toContain("mem-scout");
  expect(host.querySelector("[data-memory-status]")?.textContent).toContain("2 facts · 1 documents");
  expect(host.querySelector("[data-memory-status]")?.textContent).toContain("7 requests");
  expect(host.querySelector("[data-memory-core-body]")?.textContent).toContain("- lime tea");
  expect(host.querySelector("[data-memory-item=m1]")?.textContent).toContain("Likes lime tea");
  expect(host.querySelector("[data-memory-doc=notes]")?.textContent).toContain("notes");
  expect(host.querySelector<HTMLTextAreaElement>("[data-memory-about] textarea")?.value).toBe("Synthetic About me");
  expect(host.textContent).toContain("Synthetic learned fact");
});

it("searches, edits, invalidates, restores and deletes facts", async () => {
  await render();
  const search = host.querySelector<HTMLInputElement>('[aria-label="Search facts"]')!;
  await act(async () => { setValue(search, "Old"); });
  await settle();
  expect(host.querySelector("[data-memory-item=m1]")).toBeNull();
  expect(host.querySelector("[data-memory-item=m2]")?.textContent).toContain("Old fact");
  expect(calls.some((call) => call.path.includes("/memory/items?") && call.path.includes("q=Old"))).toBe(true);

  await act(async () => { setValue(search, ""); });
  await settle();
  await click(host.querySelector('[aria-label="Edit fact"]'));
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="Edit fact"]')!;
  await act(async () => { setValue(editor, "Likes black tea"); });
  await click(buttonWithAction("save-edit"));
  expect(calls.some((call) => call.method === "PUT" && call.path === "/api/bots/scout/memory/items/m1" && (call.body as { text: string }).text === "Likes black tea")).toBe(true);
  expect(host.querySelector("[data-memory-item=m1]")?.textContent).toContain("Likes black tea");

  await click(button("Invalidate"));
  expect(calls.some((call) => call.method === "PATCH" && call.path === "/api/bots/scout/memory/items/m1" && (call.body as { state: string }).state === "invalidated")).toBe(true);
  await click(button("Restore"));
  expect(calls.some((call) => call.method === "PATCH" && call.path === "/api/bots/scout/memory/items/m1" && (call.body as { state: string }).state === "valid")).toBe(true);
  await click(host.querySelector('[aria-label="Delete fact"]'));
  expect(calls.some((call) => call.method === "DELETE" && call.path === "/api/bots/scout/memory/items/m1")).toBe(true);
  expect(host.querySelector("[data-memory-item=m1]")).toBeNull();
});

it("opens, edits, creates and deletes documents", async () => {
  await render();
  await click(host.querySelector<HTMLButtonElement>("[data-memory-doc=notes] button"));
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="Edit document"]')!;
  await act(async () => { setValue(editor, "Prefers black tea"); });
  await click(buttonWithAction("save-document"));
  expect(calls.some((call) => call.method === "PUT" && call.path === "/api/bots/scout/memory/documents/notes")).toBe(true);

  await click(buttonWithAction("new-document"));
  const created = host.querySelector<HTMLTextAreaElement>('[aria-label="Edit document"]')!;
  await act(async () => { setValue(created, "New synthetic document"); });
  await click(buttonWithAction("save-document"));
  expect(calls.some((call) => call.method === "POST" && call.path === "/api/bots/scout/memory/documents" && (call.body as { text: string }).text === "New synthetic document")).toBe(true);
  const newDoc = docs.find((doc) => doc.id.startsWith("note-"));
  expect(newDoc).toBeTruthy();
  expect(host.querySelector(`[data-memory-doc="${newDoc!.id}"]`)).not.toBeNull();

  await click(host.querySelector(`[data-memory-doc="${newDoc!.id}"] [aria-label^="Delete"]`));
  expect(calls.some((call) => call.method === "DELETE" && call.path === `/api/bots/scout/memory/documents/${newDoc!.id}`)).toBe(true);
  await click(host.querySelector('[data-memory-doc="notes"] [aria-label^="Delete"]'));
  expect(host.querySelector("[data-memory-doc=notes]")).toBeNull();
});

it("refreshes the Core Page, saves About me, removes learned facts, exports and imports archives", async () => {
  await render();
  await click(buttonWithAction("refresh-core"));
  expect(calls.some((call) => call.method === "POST" && call.path === "/api/bots/scout/memory/core/refresh")).toBe(true);
  expect(host.querySelector("[data-memory-core-body]")?.textContent).toContain("black tea");

  const about = host.querySelector<HTMLTextAreaElement>("[data-memory-about] textarea")!;
  await act(async () => { setValue(about, "Updated About me"); });
  await click(buttonWithAction("save-about"));
  expect(calls.some((call) => call.method === "PUT" && call.path === "/api/profile/about-me" && (call.body as { aboutMe: string }).aboutMe === "Updated About me")).toBe(true);

  await click(host.querySelector("[data-memory-learned=l1] button"));
  expect(calls.some((call) => call.method === "POST" && call.path === "/api/profile/learned/l1/remove")).toBe(true);
  expect(host.querySelector("[data-memory-learned=l1]")).toBeNull();

  await click(buttonWithAction("export"));
  expect(calls.some((call) => call.method === "GET" && call.path === "/api/bots/scout/memory/export")).toBe(true);
  expect(anchorClicks).toBe(1);
  expect(downloadName).toBe("mem-scout.zip");

  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  const file = new File([new Uint8Array([80, 75, 3, 4])], "mem-scout.zip", { type: "application/zip" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  const imported = calls.find((call) => call.method === "POST" && call.path === "/api/bots/scout/memory/import");
  expect(imported).toBeTruthy();
  expect((imported!.body as { archiveBase64: string }).archiveBase64).toBe("UEsDBA==");
  expect(host.textContent).toContain("Imported memory archive.");
});

it("uses the signed-in person's own layer routes when mine is set", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    calls.push({ method: "GET", path: url.pathname });
    if (url.pathname === "/api/bots/scout/memory/mine") {
      return reply(200, {
        botId: "scout", bank: "mem-scout--member-p", backend: "hindsight", memoryEnabled: true, configured: true,
        status: null, health: { ok: true, status: "ok" }, counts: { memories: 0, invalidated: 0, documents: 0 }, corePage: null,
      });
    }
    if (url.pathname === "/api/bots/scout/memory/mine/items" || url.pathname === "/api/bots/scout/memory/mine/documents") return reply(200, { items: [] });
    if (url.pathname === "/api/profile/about-me") return reply(200, { aboutMe: "" });
    if (url.pathname === "/api/profile/learned") return reply(200, { learned: [] });
    return reply(404, { error: `unexpected ${url.pathname}` });
  }));
  await render({ mine: true });
  expect(calls.some((call) => call.path === "/api/bots/scout/memory/mine")).toBe(true);
  expect(calls.some((call) => call.path === "/api/bots/scout/memory/mine/items")).toBe(true);
  expect(calls.some((call) => call.path === "/api/bots/scout/memory/mine/documents")).toBe(true);
  expect(calls.every((call) => !call.path.endsWith("/memory/items") && !call.path.endsWith("/memory/documents") || call.path.includes("/mine/"))).toBe(true);
});

it("shows a clear Hindsight unavailable state after a fetch failure and recovers to ready on refresh", async () => {
  let offline = true;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    calls.push({ method: "GET", path: url.pathname });
    if (url.pathname === "/api/bots/scout/memory") {
      if (offline) return reply(500, { error: "fetch failed" });
      return reply(200, {
        botId: "scout", bank: "mem-scout", backend: "hindsight", memoryEnabled: true, configured: true,
        status: null, health: { ok: true, status: "ok" },
        counts: { memories: 1, invalidated: 0, documents: 0 },
        corePage: { id: "page-1", name: "Core memory", body: "- lime tea" },
      });
    }
    if (url.pathname === "/api/bots/scout/memory/items" || url.pathname === "/api/bots/scout/memory/documents") return reply(200, { items: [] });
    if (url.pathname === "/api/profile/about-me") return reply(200, { aboutMe: "" });
    if (url.pathname === "/api/profile/learned") return reply(200, { learned: [] });
    return reply(404, { error: `unexpected ${url.pathname}` });
  }));
  await render();
  const badge = host.querySelector("[data-memory-health]")!;
  expect(badge.getAttribute("data-memory-health")).toBe("down");
  expect(badge.textContent).toContain("Hindsight unavailable");
  expect(host.querySelector("[data-memory-unavailable]")?.getAttribute("role")).toBe("alert");
  expect(host.querySelector("[data-memory-unavailable]")?.textContent).toContain("Hindsight memory service is unavailable");
  expect(host.querySelector("[data-memory-core-unavailable]")?.textContent).toContain("Hindsight memory service is unavailable");
  expect(host.textContent).not.toContain("Checking…");
  expect(host.textContent).not.toContain("fetch failed");
  expect(calls.some((call) => call.path.endsWith("/memory/items") || call.path.endsWith("/memory/documents"))).toBe(false);

  offline = false;
  await click(host.querySelector('[data-memory-action="refresh-memory"]'));
  expect(host.querySelector("[data-memory-health]")?.getAttribute("data-memory-health")).toBe("ok");
  expect(host.querySelector("[data-memory-health]")?.textContent).toContain("Hindsight ready");
  expect(host.querySelector("[data-memory-unavailable]")).toBeNull();
  expect(host.querySelector("[data-memory-core-body]")?.textContent).toContain("- lime tea");
});

it("shows unavailable from a health-down overview without fetching memory lists", async () => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    calls.push({ method: "GET", path: url.pathname });
    if (url.pathname === "/api/bots/scout/memory") {
      return reply(200, {
        botId: "scout", bank: "mem-scout", backend: "hindsight", memoryEnabled: true, configured: true,
        status: null, health: { ok: false, error: "Hindsight memory is unavailable: fetch failed" },
        counts: { memories: 0, invalidated: 0, documents: 0 }, corePage: null,
      });
    }
    if (url.pathname === "/api/profile/about-me") return reply(200, { aboutMe: "" });
    if (url.pathname === "/api/profile/learned") return reply(200, { learned: [] });
    return reply(404, { error: `unexpected ${url.pathname}` });
  }));
  await render();
  expect(host.querySelector("[data-memory-health]")?.getAttribute("data-memory-health")).toBe("down");
  expect(host.querySelector("[data-memory-health]")?.textContent).toContain("Hindsight unavailable");
  expect(host.querySelector("[data-memory-unavailable]")?.textContent).toContain("Hindsight memory service is unavailable");
  expect(host.textContent).not.toContain("fetch failed");
  expect(calls.some((call) => call.path.endsWith("/memory/items") || call.path.endsWith("/memory/documents"))).toBe(false);
});
