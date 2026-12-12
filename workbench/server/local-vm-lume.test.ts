import { describe, expect, it, vi } from "vitest";

vi.mock("./bot-box/box.ts", () => ({
  botBox: { enabled: vi.fn(() => false) },
}));

import { botBox } from "./bot-box/box.ts";
import type { AppConfig } from "./config.ts";
import { setupCommands } from "./container-computer.ts";
import {
  localVmAttachable,
  createLocalVmBackend,
  localVmCommands,
  type LocalVmBackend,
  type LocalVmStatus,
} from "./local-vm-backend.ts";
import {
  createLumeLocalVmBackend,
  lumeRuntimeStatus,
  lumeSetupCommands,
  LUME_VM_NOT_INSTALLED_PROBLEM,
  LUME_MACOS_ONLY_PROBLEM,
  type LumeVmInfo,
} from "./local-vm-lume.ts";
import {
  DEFAULT_LUME_USER,
  DEFAULT_LUME_VM,
  lumeLocalVmTarget,
  lumeUserName,
  lumeVmName,
  localVmBackendName,
  localVmConfigSchema,
  localVmEffectiveMode,
} from "./local-vm-settings.ts";

const config = (localVm?: AppConfig["localVm"]) => ({ localVm } as AppConfig);
const TARGET = lumeLocalVmTarget(config({ backend: "lume" }));
const VM = "botmac";
const RUNNING: LumeVmInfo = { name: VM, status: "running", ipAddress: "192.168.64.2" };
const STOPPED: LumeVmInfo = { name: VM, status: "stopped" };
const READY_PROBE = "console=lume\ncua=installed\ncua-driver 0.45.4\ndaemon=running\n";
const target = { key: "lume:botmac", containerName: VM, workspaceDir: "", viewerPort: null, label: "lume" };

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(600),
  Buffer.from("IEND", "ascii"),
]);
const PNG64 = PNG.toString("base64");
const FRAME_REMOTE = `/usr/local/bin/cua-driver call get_desktop_state '{}' --socket ` +
  `/Users/lume/Library/Caches/cua-driver/cua-driver.sock --screenshot-out-file /tmp/openmausbot-lume-preview.png ` +
  `>/dev/null && base64 -i /tmp/openmausbot-lume-preview.png`;

type Machine = {
  calls: string[];
  run: (command: string, args: string[], timeout?: number) => Promise<{ stdout: string }>;
  state: { vm: LumeVmInfo | null; ssh: string | Error; frame: string | Error };
};

function machine(opts: {
  vm?: LumeVmInfo | null;
  ssh?: string | Error;
  frame?: string | Error;
  afterRun?: LumeVmInfo;
  afterStop?: LumeVmInfo;
  installed?: boolean;
  version?: string | Error;
} = {}): Machine {
  const state = {
    vm: opts.vm === undefined ? (RUNNING as LumeVmInfo | null) : opts.vm,
    ssh: opts.ssh ?? READY_PROBE,
    frame: opts.frame ?? PNG64,
  };
  const calls: string[] = [];
  const run = async (command: string, args: string[], _timeout?: number) => {
    calls.push([command, ...args].join(" "));
    if (command === "/usr/bin/which" && args[0] === "lume") {
      if (opts.installed === false) throw new Error("missing");
      return { stdout: "/opt/homebrew/bin/lume\n" };
    }
    if (command === "lume" && args[0] === "--version") {
      if (opts.version instanceof Error) throw opts.version;
      return { stdout: opts.version ?? "0.6.1\n" };
    }
    if (command === "lume" && args[0] === "get" && args[1] === VM) {
      if (!state.vm) throw Object.assign(new Error("Command failed: lume get botmac --format json\nError: Virtual machine not found: botmac"), { code: 1 });
      return { stdout: JSON.stringify([state.vm]) };
    }
    if (command === "lume" && args[0] === "run" && args[1] === VM) {
      state.vm = opts.afterRun ?? RUNNING;
      return { stdout: "" };
    }
    if (command === "lume" && args[0] === "stop" && args[1] === VM) {
      state.vm = opts.afterStop ?? STOPPED;
      return { stdout: "" };
    }
    if (command === "ssh" && args.at(-2) === "lume@192.168.64.2") {
      const remote = args.at(-1) ?? "";
      if (remote.includes("--screenshot-out-file")) {
        if (state.frame instanceof Error) throw state.frame;
        return { stdout: state.frame };
      }
      if (state.ssh instanceof Error) throw state.ssh;
      return { stdout: state.ssh };
    }
    throw new Error(`unexpected command: ${[command, ...args].join(" ")}`);
  };
  return { calls, run, state };
}

const backendFor = (m: Machine, platform: NodeJS.Platform = "darwin", overrides: Record<string, unknown> = {}) =>
  createLumeLocalVmBackend({ cfg: () => config({ backend: "lume" }), runner: m.run, platform, ...overrides });

describe("the Lume private desktop's status", () => {
  it("reports a ready VM honestly: no container runtime, image, owner or viewer", async () => {
    const m = machine();
    const status = await backendFor(m).status(TARGET);

    expect(status).toMatchObject({
      backend: "lume",
      platform: "darwin",
      runtime: null,
      available: [],
      daemonUp: true,
      image: false,
      imageMatches: false,
      managed: false,
      container: "running",
      network: "unknown",
      security: "unknown",
      persistence: "unknown",
      desktopReady: true,
      desktop_error: null,
      resumable: false,
      create_supported: false,
      ready: true,
      problem: null,
      image_ref: "",
      base_image_ref: "",
      image_id: null,
      driver_version: "0.45.4",
      container_name: VM,
      target_key: "lume:botmac",
      workspace_path: "",
      workspace_guest_path: "",
      viewer_port: null,
      viewer_url: "",
      idleStoppable: false,
      lume: { vm: VM, user: DEFAULT_LUME_USER },
    });
    expect(m.calls).toContain("/usr/bin/which lume");
    expect(m.calls).toContain("lume --version");
    expect(m.calls).toContain("lume get botmac --format json");
    expect(m.calls.filter((call) => call.startsWith("ssh "))).toHaveLength(1);
  });

  it("says the VM is stopped, with Lume itself available, without probing SSH", async () => {
    const m = machine({ vm: STOPPED });
    const status = await backendFor(m).status(TARGET);

    expect(status).toMatchObject({
      container: "stopped",
      ready: false,
      resumable: true,
      daemonUp: true,
      runtime: null,
      problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    });
    expect(m.calls.some((call) => call.startsWith("ssh "))).toBe(false);
  });

  it("says the VM does not exist when Lume cannot find it", async () => {
    const m = machine({ vm: null });
    const status = await backendFor(m).status(TARGET);
    expect(status).toMatchObject({
      container: "missing",
      ready: false,
      resumable: false,
      daemonUp: true,
      problem: "The Lume VM botmac does not exist. Create it in Lume first.",
    });
  });

  it("says Lume is not installed before it reads any VM", async () => {
    const m = machine({ installed: false });
    const status = await backendFor(m).status(TARGET);
    expect(status).toMatchObject({ container: "missing", ready: false, daemonUp: false, problem: LUME_VM_NOT_INSTALLED_PROBLEM });
    expect(m.calls.some((call) => call.startsWith("lume get"))).toBe(false);
  });

  it("says Lume runs only on macOS, and runs no command elsewhere", async () => {
    const m = machine();
    const status = await backendFor(m, "linux").status(TARGET);
    expect(status).toMatchObject({ platform: "linux", container: "missing", ready: false, daemonUp: false, problem: LUME_MACOS_ONLY_PROBLEM });
    expect(m.calls).toEqual([]);
  });

  it("says SSH does not answer, naming the user and address", async () => {
    const m = machine({ ssh: Object.assign(new Error("ssh: connect to host 192.168.64.2 port 22: Connection refused"), { code: 255 }) });
    const status = await backendFor(m).status(TARGET);
    expect(status).toMatchObject({
      container: "running",
      ready: false,
      resumable: false,
      problem: "The Lume VM botmac is running, but SSH to lume@192.168.64.2 does not answer. Check Remote Login in the VM.",
    });
  });

  it("says no one is signed in when the console belongs to root", async () => {
    const m = machine({ ssh: READY_PROBE.replace("console=lume", "console=root") });
    const status = await backendFor(m).status(TARGET);
    expect(status).toMatchObject({
      container: "running",
      ready: false,
      problem: "No one is signed in on the Lume VM screen. Sign in as lume in the VM.",
    });
  });

  it("says Cua Driver is not running when the daemon is down", async () => {
    const m = machine({ ssh: READY_PROBE.replace("daemon=running", "daemon=stopped") });
    const status = await backendFor(m).status(TARGET);
    expect(status).toMatchObject({
      container: "running",
      ready: false,
      desktopReady: false,
      desktop_error: "SSH works, but Cua Driver is not running in the Lume VM.",
      problem: "SSH works, but Cua Driver is not running in the Lume VM.",
    });
  });

  it("reads the configured user on every probe, so a setting changed while running applies", async () => {
    let cfg: AppConfig = config({ backend: "lume", lumeUser: "lume" });
    const m = machine({ ssh: new Error("ssh: connect refused") });
    const backend = createLumeLocalVmBackend({ cfg: () => cfg, runner: m.run, platform: "darwin" });

    expect((await backend.status(TARGET)).problem).toContain("lume@192.168.64.2");
    expect((await backend.status(TARGET)).lume).toEqual({ vm: VM, user: "lume" });
    cfg = config({ backend: "lume", lumeUser: "otheruser" });
    expect((await backend.status(TARGET)).problem).toContain("otheruser@192.168.64.2");
    expect((await backend.status(TARGET)).lume).toEqual({ vm: VM, user: "otheruser" });
  });
});

describe("the Lume private desktop's lifecycle", () => {
  it("starts a stopped VM with lume run, polls until ready, and records that this app started it", async () => {
    const m = machine({ vm: STOPPED });
    let clock = 0;
    const backend = createLumeLocalVmBackend({
      cfg: () => config({ backend: "lume" }), runner: m.run, platform: "darwin",
      now: () => clock, sleep: async (ms: number) => { clock += ms; },
    });

    const status = await backend.act("start", TARGET, { botId: "bot-1" });

    expect(status).toMatchObject({ backend: "lume", container: "running", ready: true, problem: null, idleStoppable: true });
    expect(m.calls).toContain("lume run botmac --detach --display none");
    expect(backend.mayStopWhenIdle(status)).toBe(true);
    expect(backend.mayStopWhenIdle({ ...status, container_name: "someone-else" })).toBe(false);
  });

  it("returns a running VM unchanged and never restarts one a person started", async () => {
    const m = machine();
    const backend = backendFor(m);

    const status = await backend.act("start", TARGET, { botId: "bot-1" });

    expect(status.ready).toBe(true);
    expect(m.calls.some((call) => call.startsWith("lume run"))).toBe(false);
    expect(status.idleStoppable).toBe(false);
    expect(backend.mayStopWhenIdle(status)).toBe(false);
  });

  it("refuses to start a VM that does not exist, and says to create it first", async () => {
    const m = machine({ vm: null });
    await expect(backendFor(m).act("start", TARGET, { botId: "bot-1" })).rejects.toMatchObject({
      status: 409,
      message: "The Lume VM botmac does not exist. Create it in Lume first.",
    });
    expect(m.calls.some((call) => call.startsWith("lume run"))).toBe(false);
  });

  it("runs one lume run when two turns race for the same stopped VM", async () => {
    const m = machine({ vm: STOPPED });
    let clock = 0;
    const backend = createLumeLocalVmBackend({
      cfg: () => config({ backend: "lume" }), runner: m.run, platform: "darwin",
      now: () => clock, sleep: async (ms: number) => { clock += ms; },
    });
    const [first, second] = await Promise.all([
      backend.act("start", TARGET, { botId: "bot-1" }),
      backend.act("start", TARGET, { botId: "bot-2" }),
    ]);
    expect(first.ready).toBe(true);
    expect(second.ready).toBe(true);
    expect(m.calls.filter((call) => call === "lume run botmac --detach --display none")).toHaveLength(1);
  });

  it("returns the last status at the readiness bound instead of waiting forever", async () => {
    const m = machine({ vm: STOPPED, ssh: Object.assign(new Error("ssh: connect to host 192.168.64.2 port 22: Operation timed out"), { code: 255 }) });
    let clock = 0;
    const backend = createLumeLocalVmBackend({
      cfg: () => config({ backend: "lume" }),
      runner: m.run,
      platform: "darwin",
      now: () => clock,
      sleep: async (ms: number) => { clock += ms; },
      waitMs: 4_000,
      pollMs: 2_000,
    });

    const status = await backend.act("start", TARGET, { botId: "bot-1" });

    expect(status.ready).toBe(false);
    expect(status.container).toBe("running");
    expect(m.calls.filter((call) => call.startsWith("lume get"))).toHaveLength(4);
  });

  it("does not claim a VM whose run never produced a running machine", async () => {
    const m = machine({ vm: STOPPED, afterRun: STOPPED });
    let clock = 0;
    const backend = createLumeLocalVmBackend({
      cfg: () => config({ backend: "lume" }), runner: m.run, platform: "darwin",
      now: () => clock, sleep: async (ms: number) => { clock += ms; }, waitMs: 2_000, pollMs: 2_000,
    });

    const status = await backend.act("start", TARGET, { botId: "bot-1" });

    expect(status.container).toBe("stopped");
    expect(backend.mayStopWhenIdle({ ...status, container: "running" })).toBe(false);
  });

  it("stops with lume stop, records the stop time, and gives up the right to stop it when idle", async () => {
    const m = machine();
    const backend = createLumeLocalVmBackend({ cfg: () => config({ backend: "lume" }), runner: m.run, platform: "darwin", now: () => Date.parse("2026-12-12T10:00:00Z") });

    expect((await backend.status(TARGET)).idleStoppable).toBe(false);
    await backend.act("start", TARGET, { botId: "bot-1" });
    const stopped = await backend.act("stop", TARGET);

    expect(m.calls).toContain("lume stop botmac --timeout 60");
    expect(stopped).toMatchObject({ container: "stopped", stopped_at: "2026-12-12T10:00:00.000Z", idleStoppable: false });
    expect(backend.mayStopWhenIdle({ ...stopped, container: "running", container_name: VM })).toBe(false);
  });

  it("refuses tools before a probe knows the address", async () => {
    const backend = createLumeLocalVmBackend({ cfg: () => config({ backend: "lume" }), runner: machine().run, platform: "darwin" });
    expect(() => backend.computerMcp({ backend: "lume" } as LocalVmStatus, undefined, TARGET))
      .toThrowError(expect.objectContaining({ status: 409 }));
  });

  it("mounts the tool bridge over SSH at the address its probe found, and keeps the address off the wire", async () => {
    const m = machine();
    const backend = backendFor(m);

    const status = await backend.status(TARGET);

    expect(status.ready).toBe(true);
    expect(JSON.stringify(status)).not.toContain("192.168.64.2");
    expect(backend.computerMcp(status, undefined, TARGET).args.slice(1)).toEqual([
      "ssh",
      "lume@192.168.64.2",
      "/Users/lume/Library/Caches/cua-driver/cua-driver.sock",
    ]);
  });

  it("takes the user and its guest socket from the config every time it mounts the bridge", async () => {
    const m = machine();
    let cfg: AppConfig = config({ backend: "lume" });
    const backend = createLumeLocalVmBackend({ cfg: () => cfg, runner: m.run, platform: "darwin" });
    await backend.status(TARGET);

    cfg = config({ backend: "lume", lumeUser: "otheruser" });

    expect(backend.computerMcp({ backend: "lume" } as LocalVmStatus, undefined, TARGET).args.slice(1)).toEqual([
      "ssh",
      "otheruser@192.168.64.2",
      "/Users/otheruser/Library/Caches/cua-driver/cua-driver.sock",
    ]);
  });

  it("mounts the Lume bridge with the bot box on, since this desktop needs no Docker socket", async () => {
    vi.mocked(botBox.enabled).mockReturnValue(true);
    try {
      const backend = backendFor(machine());
      const status = await backend.status(TARGET);
      expect(backend.computerMcp(status, undefined, TARGET).args.slice(1, 3)).toEqual(["ssh", "lume@192.168.64.2"]);
    } finally {
      vi.mocked(botBox.enabled).mockReturnValue(false);
    }
  });
});

describe("the Lume private desktop's screen", () => {
  it("captures a frame in one ssh that writes and reads one file, then records the status the frame proved", async () => {
    const m = machine();
    const backend = backendFor(m);
    await backend.status(TARGET);
    m.calls.length = 0;

    const frame = await backend.frame(TARGET);

    expect(frame).toEqual({ png: PNG64, format: "png" });
    expect(m.calls).toEqual([`ssh -T -o BatchMode=yes -o ConnectTimeout=5 lume@192.168.64.2 ${FRAME_REMOTE}`]);
    expect(backend.lastStatus(TARGET)).toMatchObject({
      at: expect.any(Number),
      status: {
        backend: "lume", target_key: "lume:botmac", container_name: "botmac", container: "running",
        daemonUp: true, desktopReady: true, ready: true, problem: null, idleStoppable: false,
      },
    });
  });

  it("refuses to call a frame successful when ssh stdio carries anything but base64", async () => {
    const backend = backendFor(machine({ frame: `${PNG64}\nWarning: Permanently added 'botmac' to the list of known hosts.\n` }));
    await backend.status(TARGET);

    await expect(backend.frame(TARGET)).rejects.toMatchObject({
      status: 502,
      message: "Cua Driver returned an incomplete screenshot",
    });
    expect(backend.lastStatus(TARGET)).toBeNull();
  });

  it("refuses a truncated or short PNG even when the base64 characters are valid", async () => {
    const truncated = backendFor(machine({ frame: PNG64.slice(0, 600) }));
    await truncated.status(TARGET);
    await expect(truncated.frame(TARGET)).rejects.toMatchObject({ status: 502 });

    const tooShort = backendFor(machine({ frame: Buffer.from("hello").toString("base64") }));
    await tooShort.status(TARGET);
    await expect(tooShort.frame(TARGET)).rejects.toMatchObject({ status: 502 });
  });

  it("says the screen did not answer when ssh fails, and never claims a frame", async () => {
    const backend = backendFor(machine({ frame: Object.assign(new Error("ssh: connect refused"), { code: 255 }) }));
    await backend.status(TARGET);

    await expect(backend.frame(TARGET)).rejects.toMatchObject({
      status: 409,
      message: "The Lume VM did not return its screen. Check that it is running and Cua Driver is signed in.",
    });
    expect(backend.lastStatus(TARGET)).toBeNull();
  });

  it("learns the address with one probe when no status was read yet, and still sends one frame ssh", async () => {
    const m = machine();
    const backend = backendFor(m);

    const frame = await backend.frame(TARGET);

    expect(frame).toEqual({ png: PNG64, format: "png" });
    expect(m.calls.filter((call) => call.includes("--screenshot-out-file"))).toHaveLength(1);
    expect(m.calls.filter((call) => call.includes("console=%s"))).toHaveLength(1);
  });

  it("will not ask for a frame when the VM itself is not reachable, naming what to fix", async () => {
    const m = machine({ vm: STOPPED });
    const backend = backendFor(m);

    await expect(backend.frame(TARGET)).rejects.toMatchObject({
      status: 409,
      message: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    });
    expect(m.calls.some((call) => call.includes("--screenshot-out-file"))).toBe(false);
  });
});

describe("the Lume private desktop's config and commands", () => {
  it("defaults to the container backend, botmac and lume, and takes a Lume config", () => {
    expect(DEFAULT_LUME_VM).toBe("botmac");
    expect(DEFAULT_LUME_USER).toBe("lume");
    expect(localVmBackendName(config())).toBe("containers");
    expect(localVmBackendName(config({}))).toBe("containers");
    expect(localVmBackendName(config({ backend: "lume" }))).toBe("lume");
    expect(lumeVmName(config())).toBe("botmac");
    expect(lumeUserName(config())).toBe("lume");
    expect(localVmConfigSchema.parse({ backend: "lume", lumeVm: "other-vm", lumeUser: "neil" })).toEqual({ backend: "lume", lumeVm: "other-vm", lumeUser: "neil" });
    expect(() => localVmConfigSchema.parse({ backend: "docker" })).toThrow();
    expect(() => localVmConfigSchema.parse({ lumeUser: "not a user" })).toThrow();
  });

  it("collapses every isolation mode into one Lume desktop", () => {
    const lume = config({ backend: "lume", mode: "per-bot", lumeVm: "studio" });
    expect(lumeLocalVmTarget(lume)).toEqual({ key: "lume:studio", containerName: "studio", workspaceDir: "", viewerPort: null, label: "lume" });
    expect(localVmEffectiveMode(lume)).toBe("shared");
    expect(localVmEffectiveMode(config({ mode: "pool" }))).toBe("pool");
  });

  it("shows Lume's own commands in the panel instead of installing a container runtime", () => {
    const lumeTarget = lumeLocalVmTarget(config({ backend: "lume" }));
    const commands = { install: null, runtimeStart: null, pull: null, run: "lume run botmac --detach --display none", start: "lume run botmac --detach --display none", stop: "lume stop botmac --timeout 60", remove: null, view: "" };
    expect(lumeSetupCommands(lumeTarget)).toEqual(commands);
    expect(localVmCommands({ backend: "lume", runtime: null }, "darwin", lumeTarget)).toEqual(commands);
    expect(JSON.stringify(commands)).not.toMatch(/install podman|container runtime/i);
    expect(localVmCommands({ runtime: "docker" }, "linux", target)).toEqual(setupCommands("docker", "linux", target));
  });

  it("checks just the lume CLI for availability, never a container runtime", async () => {
    const m = machine();
    expect(await lumeRuntimeStatus(m.run, "darwin")).toEqual({ available: ["lume"], daemonUp: true });
    expect(m.calls).toEqual(["/usr/bin/which lume", "lume --version"]);

    expect(await lumeRuntimeStatus(machine({ installed: false }).run, "darwin")).toEqual({ available: [], daemonUp: false });
    expect(await lumeRuntimeStatus(machine({ version: new Error("bad") }).run, "darwin")).toEqual({ available: [], daemonUp: false });
    const other = machine();
    expect(await lumeRuntimeStatus(other.run, "linux")).toEqual({ available: [], daemonUp: false });
    expect(other.calls).toEqual([]);
  });
});

describe("the backend facade and attachment rule", () => {
  const fake = (backend: "container" | "lume"): LocalVmBackend => ({
    status: vi.fn(async () => ({ backend } as LocalVmStatus)),
    act: vi.fn(async () => ({ backend } as LocalVmStatus)),
    frame: vi.fn(async () => ({ png: "", format: "png" as const })),
    lastStatus: vi.fn(() => ({ status: { backend } as LocalVmStatus, at: backend === "lume" ? 2 : 1 })),
    computerMcp: vi.fn(() => ({ command: "", args: [], env: {} })),
    mayStopWhenIdle: vi.fn(() => true),
  });

  it("sends each call to the configured backend, and each predicate to the status's own backend", async () => {
    const container = fake("container");
    const lume = fake("lume");
    let cfg: AppConfig = config();
    const backend = createLocalVmBackend({ cfg: () => cfg, container, lume });

    await backend.status(TARGET);
    expect(container.status).toHaveBeenCalledOnce();
    expect(lume.status).not.toHaveBeenCalled();

    cfg = config({ backend: "lume" });
    await backend.status(TARGET);
    expect(lume.status).toHaveBeenCalledOnce();

    const lumeStatus = { backend: "lume" } as LocalVmStatus;
    expect(backend.mayStopWhenIdle(lumeStatus)).toBe(true);
    expect(lume.mayStopWhenIdle).toHaveBeenCalledWith(lumeStatus);

    // The computer list's state comes from the same backend the config names.
    expect(backend.lastStatus(TARGET)?.at).toBe(2);
    cfg = config();
    expect(backend.lastStatus(TARGET)?.at).toBe(1);
    expect(container.lastStatus).toHaveBeenCalledOnce();
    expect(lume.lastStatus).toHaveBeenCalledOnce();
  });

  it("attaches a stopped Lume VM for a turn to wake, but never one this app cannot start", () => {
    const lume = (over: Partial<LocalVmStatus>) => ({ backend: "lume", runtime: null, image: false, imageMatches: false, managed: false, daemonUp: true, ...over }) as LocalVmStatus;
    expect(localVmAttachable(lume({ container: "stopped", resumable: true }))).toBe(true);
    expect(localVmAttachable(lume({ container: "running", ready: true }))).toBe(true);
    expect(localVmAttachable(lume({ container: "running", ready: false }))).toBe(false);
    expect(localVmAttachable(lume({ container: "missing", problem: "not here" }))).toBe(false);
  });
});
