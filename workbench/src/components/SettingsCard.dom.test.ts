// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
type CompanionState = any;

const f = vi.hoisted(() => ({ here: true, state: null as object | null, act: null as unknown }));
vi.mock("@/lib/companion-bridge", () => ({ pageIsThisComputer: () => f.here }));
vi.mock("@/state/store", () => ({ useStore: () => ({ state: { config: {} }, dispatch: () => {} }), api: async () => ({}) }));
vi.mock("./ServerPairingCard", async () => {
  const { createElement: h } = await import("react");
  return { ServerPairingCard: (props: { forComputer?: boolean }) => h("div", { "data-pairing-card": props.forComputer ? "computer" : "phone" }) };
});
vi.mock("./PhoneSetupFlow", () => ({
  companionBridge: () => ({}),
  companionAccountBridge: () => null,
  usePhoneSetupController: () => ({ state: f.state, busy: false, accountBusy: false, account: null, act: f.act, error: null }),
  PhoneSetupFlowView: () => null,
  companionAccountActionError: () => null,
  loadCompanionBridgeState: () => null,
  shouldHydrateCompanionEmail: () => false,
}));

const { RichMessageRow, richRowKind } = await import("./RichMessageRow");

const TEXT = "Let my other computers connect: this is turned on in Workbench on the computer itself, in Settings → Devices, with the switch on the Private network row.";
const message = { id: "m1", role: "bot", kind: "text", text: TEXT, settingsCard: { id: "other-computers" } } as unknown as Message;
const off = { on: false, since: null };
const state = (tailscale: object = off, extra: Partial<CompanionState> = {}) => ({ enabled: false, keepAwake: false, port: 8810, devices: [], pairing: null, notices: [], routes: { wifi: off, relay: off, https: off, tailscale }, ...extra });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  f.here = true;
  f.state = state();
  f.act = vi.fn(async () => null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

async function show(row: Message = message) {
  flushSync(() => root.render(createElement(RichMessageRow, { botId: "kiwi", botName: "Kiwi", threadId: "t-kiwi", message: row })));
  await vi.waitFor(() => expect(host.querySelector("[data-settings-card] [data-route-row], [data-settings-card-elsewhere], p")).not.toBeNull());
  return host;
}

describe("a settings card in chat", () => {
  it("is drawn as a card row, not as the bot's text", () => {
    expect(richRowKind(message)).toBe("widget");
  });




  it("falls back to the row's own words for a card this version does not know", async () => {
    const chat = await show({ ...message, settingsCard: { id: "phone-pairing" } } as unknown as Message);
    expect(chat.textContent).toBe(TEXT);
    expect(chat.querySelector('[role="switch"]')).toBeNull();
  });
});
