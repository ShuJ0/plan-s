// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initialState, type AppState } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { StoreSourceContext, type StoreSource } from "./store-context";
import { useBotsStore, useChatStore, useDesktopStore, useRoutinesStore, useSettingsStore } from "./store-domains";

function testStore(initial: AppState = initialState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const dispatch = vi.fn();
  const source: StoreSource = {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispatch,
    flushBotPatches: async () => null,
    refreshInstances: async () => {},
    refreshModels: async () => {},
  };
  return {
    source,
    dispatch,
    set(patch: Partial<AppState>) {
      act(() => {
        state = { ...state, ...patch };
        for (const listener of listeners) listener();
      });
    },
  };
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;
function mount(source: StoreSource, node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(StoreSourceContext.Provider, { value: source }, node)));
}
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("store domains", () => {
  it("settings: reads config, instances and dispatch, and draws again only when its domain changes", () => {
    const store = testStore();
    let draws = 0;
    let seen: ReturnType<typeof useSettingsStore> | null = null;
    function Probe() { draws += 1; seen = useSettingsStore(); return null; }

    mount(store.source, createElement(Probe));
    expect(draws).toBe(1);
    expect(seen!.config).toBeNull();
    expect(seen!.dispatch).toBe(store.dispatch);

    store.set({ connected: !store.source.getState().connected });
    expect(draws).toBe(1);

    const config = { cloudHome: true } as AppState["config"];
    store.set({ config });
    expect(draws).toBe(2);
    expect(seen!.config).toBe(config);

    const instances = [...store.source.getState().instances];
    store.set({ instances });
    expect(draws).toBe(3);
    expect(seen!.instances).toBe(instances);
  });

  it("routines: draws again when routines, runs, or the cloud home change", () => {
    const store = testStore();
    let draws = 0;
    let seen: ReturnType<typeof useRoutinesStore> | null = null;
    function Probe() { draws += 1; seen = useRoutinesStore(); return null; }

    mount(store.source, createElement(Probe));
    expect(draws).toBe(1);
    expect(seen!.routines).toEqual([]);
    expect(seen!.routineRuns).toEqual([]);
    expect(seen!.cloudHome).toBe(false);
    expect(seen!.dispatch).toBe(store.dispatch);

    store.set({ selectedId: "someone" });
    expect(draws).toBe(1);

    const routines = [...store.source.getState().routines];
    store.set({ routines });
    expect(draws).toBe(2);
    expect(seen!.routines).toBe(routines);

    const routineRuns = [...store.source.getState().routineRuns];
    store.set({ routineRuns });
    expect(draws).toBe(3);
    expect(seen!.routineRuns).toBe(routineRuns);

    store.set({ config: { cloudHome: true } as AppState["config"] });
    expect(draws).toBe(4);
    expect(seen!.cloudHome).toBe(true);
  });

  it("bots: draws again when the bot list changes, not when another domain does", () => {
    const store = testStore();
    let draws = 0;
    let seen: ReturnType<typeof useBotsStore> | null = null;
    function Probe() { draws += 1; seen = useBotsStore(); return null; }

    mount(store.source, createElement(Probe));
    expect(draws).toBe(1);
    expect(seen!.bots).toEqual([]);
    expect(seen!.dispatch).toBe(store.dispatch);

    store.set({ selectedId: "someone" });
    expect(draws).toBe(1);

    const bots = [...store.source.getState().bots];
    store.set({ bots });
    expect(draws).toBe(2);
    expect(seen!.bots).toBe(bots);
  });

  it("chat: draws again when the open thread or the bots and rooms it reads change", () => {
    const store = testStore();
    let draws = 0;
    let seen: ReturnType<typeof useChatStore> | null = null;
    function Probe() { draws += 1; seen = useChatStore(); return null; }

    mount(store.source, createElement(Probe));
    expect(draws).toBe(1);
    expect(seen!.forkPanel).toBeNull();
    expect(seen!.activeView).toBe("chat");
    expect(seen!.dispatch).toBe(store.dispatch);

    store.set({ selectedId: "someone" });
    expect(draws).toBe(2);
    expect(seen!.selectedId).toBe("someone");

    store.set({ connected: !store.source.getState().connected });
    expect(draws).toBe(2);

    const forkPanel = { kind: "bot", ownerId: "b", threadId: "t", messages: [] } as unknown as AppState["forkPanel"];
    store.set({ forkPanel });
    expect(draws).toBe(3);
    expect(seen!.forkPanel).toBe(forkPanel);

    const bots = [...store.source.getState().bots];
    store.set({ bots });
    expect(draws).toBe(4);
    expect(seen!.bots).toBe(bots);

    const groups = [...store.source.getState().groups];
    store.set({ groups, activeView: "routines" });
    expect(draws).toBe(5);
    expect(seen!.groups).toBe(groups);
    expect(seen!.activeView).toBe("routines");
  });

  it("desktop: draws again when the computer panel or a sign-in focus changes", () => {
    const store = testStore();
    let draws = 0;
    let seen: ReturnType<typeof useDesktopStore> | null = null;
    function Probe() { draws += 1; seen = useDesktopStore(); return null; }

    mount(store.source, createElement(Probe));
    expect(draws).toBe(1);
    expect(seen!.computerControl).toEqual({});
    expect(seen!.signInFocus).toBeNull();
    expect(seen!.dispatch).toBe(store.dispatch);

    store.set({ selectedId: "someone" });
    expect(draws).toBe(1);

    const computerControl = { b: { held: true, helpReason: null } } as AppState["computerControl"];
    store.set({ computerControl });
    expect(draws).toBe(2);
    expect(seen!.computerControl).toBe(computerControl);

    const signInFocus = { botId: "b", messageId: "m", url: "https://example.test", site: "example", place: "desktop", requestId: 1, consumed: false } as unknown as AppState["signInFocus"];
    store.set({ signInFocus });
    expect(draws).toBe(3);
    expect(seen!.signInFocus).toBe(signInFocus);
  });
});