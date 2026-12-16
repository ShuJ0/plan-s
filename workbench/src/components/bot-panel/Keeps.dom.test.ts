// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";

vi.mock("@/state/store-select", () => ({ useStoreSelector: () => false }));
vi.mock("@/lib/memory", () => ({ fetchMemoryOverview: async () => ({ counts: { memories: 0, invalidated: 0, documents: 0 } }) }));

const { BotKeeps } = await import("./Keeps");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { id: "scout", threadId: "t1", name: "Scout", messages: [], modelSelection: { instanceId: "x", model: "x" } } as unknown as Bot;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = async (onOpen: (page: string) => void = () => {}) => {
  await act(async () => root.render(createElement(BotKeeps, { bot, onOpen })));
};

it("lists what the bot keeps itself — its memory and its folder — and each opens its page", async () => {
  const opened: string[] = [];
  await render((page) => opened.push(page));
  const rows = [...host.querySelectorAll<HTMLButtonElement>("[data-panel-page]")];
  expect(rows.map((row) => row.dataset.panelPage)).toEqual(["memory", "folder"]);
  for (const row of rows) await act(async () => row.click());
  expect(opened).toEqual(["memory", "folder"]);
});
