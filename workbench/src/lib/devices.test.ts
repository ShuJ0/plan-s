import { describe, expect, it } from "vitest";
import type { ServerStatus } from "../../electron/server-status.mjs";
import { vpsServerId, type BotComputerRow } from "../../shared/bot-computers";
import { withBots } from "./device-bots";
import { buildDevices, groupByKind, kindFromLabel, nameKey, type DeviceSources } from "./devices";
import { setLocale } from "./i18n";

const NOW = 1_800_000_000_000;
const here = { name: "This computer", kind: "computer" as const, version: "0.1.180", desktop: true };
const status = (id: string, over: Partial<ServerStatus> = {}): ServerStatus => ({ id, state: "connected", since: NOW, version: "0.1.180", behind: false, install: "npx", ...over });
const places = (environments: NonNullable<DeviceSources["places"]>["environments"]): NonNullable<DeviceSources["places"]> =>
  ({ localOrigin: "http://127.0.0.1:8799", remote: false, packaged: true, activeId: "local", environments });
const build = (over: Partial<DeviceSources>) => buildDevices({ here, now: NOW, ...over });

describe("the device list", () => {
  it("is this place alone when nothing else is connected", () => {
    const [self, ...rest] = build({});
    expect(rest).toEqual([]);
    expect(self).toMatchObject({ id: "here", kind: "laptop", status: "online", route: "here", here: true, canRunBots: true, canHostComputer: true, version: "0.1.180" });
    expect(buildDevices({ here: { name: "My Cloud", kind: "cloud", desktop: false } })[0]).toMatchObject({ kind: "cloud", canHostComputer: false });
  });

  it("reads each saved place as a Cloud or a server, with how it is reached and the one thing to do", () => {
    const devices = build({
      places: places([
        { id: "local", kind: "local", name: "This computer" },
        { id: "home", kind: "remote", name: "My Cloud", origin: "https://ada.mausbot.cloud", home: true },
        { id: "mini", kind: "remote", name: "Studio", origin: "http://studio-mini.tail1234.ts.net:8799" },
        { id: "vps", kind: "remote", name: "Hetzner box", origin: "https://maus.example.com" },
        { id: "lan", kind: "remote", name: "Old PC", origin: "http://192.168.1.40:8799" },
      ]),
      statuses: [status("mini", { behind: true, version: "0.1.170", install: "global" }), status("vps", { state: "cantReach" }), status("lan", { state: "signedOut" })],
      lending: [{ id: "mini", enabled: true }, { id: "lan", enabled: false }],
    });
    expect(devices.map((device) => device.id)).toEqual(["here", "place:home", "place:mini", "place:vps", "place:lan"]);
    const [, home, mini, vps, lan] = devices;
    expect(home).toMatchObject({ kind: "cloud", route: "cloud", status: "unknown", canRunBots: true, home: true });
    expect(devices.filter((device) => device.usesThisComputer).map((device) => device.id)).toEqual(["place:mini"]);
    expect(home!.address).toBeUndefined();
    expect(home!.actions.map((action) => action.type)).toEqual(["switch"]);
    expect(mini).toMatchObject({ kind: "server", route: "tailscale", status: "attention", note: "update", version: "0.1.170", address: "http://studio-mini.tail1234.ts.net:8799" });
    expect(mini!.actions).toContainEqual({ type: "copy-update", install: "global" });
    expect(vps).toMatchObject({ route: "internet", status: "offline", note: "unreachable" });
    expect(vps!.actions.map((action) => action.type)).toEqual(["switch", "retry", "copy-address", "remove"]);
    expect(lan).toMatchObject({ route: "local", status: "attention", note: "signed-out" });
    expect(lan!.actions.map((action) => action.type)).toEqual(["switch", "pair-again", "copy-address", "remove"]);
    expect(mini!.actions.some((action) => action.type === "pair-again" || action.type === "retry")).toBe(false);
  });

  it("reads a server set up over ssh by its tunnel first: Connecting… while it opens, whatever the last check said", () => {
    const garage = { id: "garage", kind: "remote" as const, name: "Garage", origin: "http://127.0.0.1:47011", ssh: { target: "ada@192.168.1.40", remotePort: 8799, localPort: 47011, folder: ".openmausbot-server" } };
    const row = (tunnel: NonNullable<DeviceSources["tunnels"]>[string], over: Partial<ServerStatus> = {}) =>
      build({ places: places([garage]), statuses: [status("garage", over)], tunnels: { garage: tunnel } })[1]!;
    const kinds = (device: ReturnType<typeof row>) => device.actions.map((action) => action.type);
    expect(row({ state: "connecting" })).toMatchObject({ route: "ssh", status: "offline", note: "connecting" });
    expect(row({ state: "connecting" }).live).toBeUndefined();
    expect(kinds(row({ state: "connecting" })), "nothing to press while it opens").toEqual(["switch", "uninstall", "remove"]);
    expect(row({ state: "connecting" }, { state: "cantReach", reach: "not-running" }).reach, "the old check's reason waits for the tunnel").toBeUndefined();
    expect(row({ state: "up" })).toMatchObject({ status: "online", live: true });
    expect(row({ state: "up" }, { behind: true })).toMatchObject({ status: "attention", note: "update" });
    expect(row({ state: "down", problem: "unreachable" })).toMatchObject({ status: "offline", note: "unreachable" });
    expect(kinds(row({ state: "down", problem: "unreachable" }))).toEqual(["switch", "reconnect", "uninstall", "remove"]);
  });

  it("leaves out the place on screen and this computer's own environments", () => {
    const devices = build({ places: { ...places([{ id: "home", kind: "remote", name: "My Cloud", origin: "https://a.mausbot.cloud", home: true }, { id: "env2", kind: "local", name: "Work", dataDir: "/x" }]), activeId: "home" } });
    expect(devices.map((device) => device.id)).toEqual(["here"]);
  });




  it("keeps two sessions with one label apart, and never joins a phone to a computer", () => {
    const sessions = [
      { id: "s1", label: "Chrome on Mac", scopes: ["admin"], lastSeenAt: NOW - 1_000 },
      { id: "s2", label: "Chrome on Mac", scopes: ["admin"], lastSeenAt: NOW - 86_400_000 },
      { id: "s3", label: "Pixel 9", scopes: ["admin"], lastSeenAt: NOW },
    ];
    const devices = build({ sessions: { current: null, sessions }, places: places([{ id: "p", kind: "remote", name: "Pixel 9", origin: "https://pixel.example.com" }]) });
    expect(devices.map((device) => device.id)).toEqual(["here", "place:p", "session:s1", "session:s2", "session:s3"]);
    expect(devices[2]).toMatchObject({ status: "online", kind: "laptop" });
    expect(devices[3]).toMatchObject({ status: "offline" });
    expect(devices[4]).toMatchObject({ kind: "phone" });
  });

  it("leaves out this browser, script tokens and, on a Cloud, chat-only sessions", () => {
    const sessions = [
      { id: "me", label: "Chrome on Mac", scopes: ["admin"], lastSeenAt: NOW },
      { id: "cli", label: "Script", scopes: ["admin"], lastSeenAt: NOW, token: true as const },
      { id: "mate", label: "Safari on iPhone", scopes: ["client"], lastSeenAt: NOW },
      { id: "mine", label: "Safari on iPad", scopes: ["admin", "client"], lastSeenAt: NOW - 600_000 },
    ];
    const cloud = buildDevices({ here: { name: "My Cloud", kind: "cloud", desktop: false }, now: NOW, sessions: { current: "me", sessions } });
    expect(cloud.map((device) => device.id)).toEqual(["here", "session:mine"]);
    expect(cloud[1]).toMatchObject({ route: "cloud", kind: "phone", status: "offline" });
    const server = buildDevices({ here: { name: "box", kind: "server", desktop: false }, now: NOW, sessions: { current: "me", sessions } });
    expect(server.map((device) => device.id)).toEqual(["here", "session:mate", "session:mine"]);
    expect(server[1]!.route).toBe("internet");
  });


  it("keeps an arbitrary computer name in Computers when deviceKind says laptop", () => {
    const devices = buildDevices({
      here: { name: "box", kind: "server", desktop: false },
      now: NOW,
      sessions: {
        current: null,
        sessions: [{ id: "pc", label: "Office-PC", deviceKind: "laptop", scopes: ["admin"], lastSeenAt: NOW }],
      },
    });
    expect(groupByKind(devices)).toEqual([{ group: "computers", devices: [expect.objectContaining({ kind: "laptop", name: "Office-PC" })] }]);
  });

  it("reads lent computers that still lend, and servers bots reach over SSH, as computers bots can use", () => {
    const devices = buildDevices({
      here: { name: "My Cloud", kind: "cloud", desktop: true }, now: NOW,
      lent: [{ id: "l1", name: "Ada's MacBook", platform: "darwin", online: true, lent: true, lastSeenAt: NOW }, { id: "l2", name: "Old", platform: "linux", online: false, lent: false, lastSeenAt: 0 }],
      vps: [{ alias: "my-vps" }, { alias: "my-vps", name: "Again" }, { alias: "gpu", name: "GPU box" }],
    });
    expect(devices.map((device) => device.id)).toEqual(["here", "lent:l1", vpsServerId("my-vps"), vpsServerId("gpu")]);
    expect(devices[3]!.name).toBe("GPU box");
    expect(devices[1]).toMatchObject({ route: "cloud", canHostComputer: true, canRunBots: false, status: "online" });
    expect(devices[2]).toMatchObject({ kind: "server", route: "ssh", status: "unknown", canHostComputer: true, actions: [] });
    expect(devices[1]!.live).toBe(true);
  });


});

describe("the bots on each device", () => {
  const row = (botId: string, kind: BotComputerRow["kind"], computerId: string | null, state: BotComputerRow["state"], over: Partial<BotComputerRow> = {}): BotComputerRow =>
    ({ botId, kind, computerId, name: null, state, stateAt: state === "unknown" ? null : NOW, ...over });
  const names: Record<string, string> = { b1: "Scout", b2: "Writer", b3: "Builder" };
  const named = (id: string) => names[id] ?? null;
  const devices = () => build({ vps: [{ alias: "gpu", name: "GPU box" }] });
  setLocale("en");

  it("puts each bot on the device it works on, once, and makes a device of each cloud desktop", () => {
    const out = withBots(devices(), [
      row("b1", "local", "local", "ready"), row("b1", "local", "local", "ready", { threadId: "t1" }), row("b2", "vm", "vm:b2", "asleep"),
      row("b3", "vps", "vps:gpu/omb-b3", "ready", { vps: { serverId: vpsServerId("gpu"), alias: "gpu", container: "omb-b3" } }),
      row("b2", "cloud", "cloud:b2", "asleep"), row("b3", "browser", null, "unknown"), row("b1", "auto", null, "unknown"),
    ], "computer", named);
    expect(Object.fromEntries(out.map((device) => [device.id, device.bots ?? []]))).toEqual({ here: ["b1", "b2"], "vps:gpu": ["b3"], "cloud:b2": ["b2"] });
    expect(out.at(-1)).toMatchObject({ kind: "vm", name: "Writer’s cloud desktop", status: "offline", desktop: "asleep", route: "cloud" });
  });

  it("shows no state for a cloud desktop nothing knows about, and no device for a computer the server cannot name", () => {
    const out = withBots(devices(), [row("b1", "cloud", "cloud:team-1", "unknown", { name: "Team desktop" }), row("b2", "cloud", "cloud:b2", "none"), row("b3", "auto", null, "unknown")], "computer", () => null);
    expect(out.slice(-2).map((device) => [device.name, device.status, device.desktop])).toEqual([["Team desktop", "unknown", undefined], ["Cloud desktop", "unknown", undefined]]);
  });

  it("follows Auto to the place it settled on, and leaves a bot on this computer out on a Cloud's page", () => {
    const out = withBots(devices(), [row("b1", "auto", "local", "ready", { autoKind: "local" }), row("b2", "local", "local", "ready")], "cloud", named);
    expect(out.find((device) => device.here)?.bots).toBeUndefined();
    expect(withBots(devices(), [row("b1", "auto", "local", "ready", { autoKind: "local" })], "computer", named)[0]!.bots).toEqual(["b1"]);
  });

  it("draws nothing extra when the list is empty, refused or missing", () => {
    expect(withBots(devices(), [], "computer", named)).toEqual(devices());
    expect(withBots(devices(), null, "computer", named)).toEqual(devices());
  });
});

describe("names", () => {
  it("compare without case, punctuation or a .local suffix", () => {
    expect(nameKey("Ada’s MacBook-Pro.local")).toBe(nameKey("ads macbook pro".replace("ads", "adas")));
    expect(kindFromLabel("Safari on iPhone")).toBe("phone");
    expect(kindFromLabel("22081212UG")).toBe("phone");
    expect(kindFromLabel("SM-S918B")).toBe("phone");
    expect(kindFromLabel("Studio Mac mini")).toBe("desktop");
    expect(kindFromLabel("Custom-Desktop")).toBe("desktop");
    expect(kindFromLabel("Office-PC")).toBe("laptop");
    expect(kindFromLabel("Chrome on Windows")).toBe("laptop");
  });
});


describe("canonical device identity and multi-tailnet detection", () => {
  it("merges a saved place and a lent computer by shared environment ID even when display names differ, and keeps disjoint IDs separate", () => {
    const devices = build({
      places: places([
        { id: "env-a", kind: "remote", name: "Studio Box", origin: "http://studio.tail1234.ts.net:8799" },
        { id: "env-b", kind: "remote", name: "MacBook Pro", origin: "http://mbp.tail1234.ts.net:8799" },
      ]),
      lent: [
        { id: "lent-1", name: "Renamed Studio", platform: "darwin", online: true, lent: true, lastSeenAt: NOW, environments: ["env-a"] },
        { id: "lent-2", name: "MacBook Pro", platform: "darwin", online: true, lent: true, lastSeenAt: NOW, environments: ["env-c"] },
      ],
    });
    expect(devices.map((d) => d.id)).toEqual(["here", "place:env-a", "place:env-b", "lent:lent-2"]);
    expect(devices[1]!.sources).toEqual([{ type: "place", id: "env-a" }, { type: "lent", id: "lent-1" }]);
  });

  it("annotates MagicDNS tailnet and flags tailnetMismatch when the active tailnet differs", () => {
    const devices = build({
      places: places([
        { id: "work", kind: "remote", name: "Work Mini", origin: "https://mini.tail1234.ts.net" },
        { id: "home", kind: "remote", name: "Home Mini", origin: "https://home.tail9999.ts.net" },
      ]),
      activeTailnet: "tail9999.ts.net",
    });
    const work = devices.find((d) => d.id === "place:work")!;
    const home = devices.find((d) => d.id === "place:home")!;
    expect(work.tailnet).toBe("tail1234.ts.net");
    expect(work.tailnetMismatch).toEqual({ targetTailnet: "tail1234.ts.net", activeTailnet: "tail9999.ts.net" });
    expect(home.tailnet).toBe("tail9999.ts.net");
    expect(home.tailnetMismatch).toBeUndefined();
  });
});
