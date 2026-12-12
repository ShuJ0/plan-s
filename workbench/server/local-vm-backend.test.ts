import { describe, expect, it, vi } from "vitest";

vi.mock("./bot-box/box.ts", () => ({
  botBox: { enabled: vi.fn(() => false) },
}));

import {
  BASE_IMAGE_DIGEST,
  BASE_IMAGE_LABEL,
  CONTAINER,
  CUA_DRIVER_VERSION,
  CUA_EXECUTABLE,
  CUA_SOCKET,
  DRIVER_LABEL,
  IMAGE,
  IMAGE_LAYER_LABEL,
  IMAGE_LAYER_VERSION,
  MANAGED_LABEL,
  SHARED_LOCAL_VM_TARGET,
  VM_WORKSPACE_DIR,
  VM_WORKSPACE_GUEST,
  WORKSPACE_LABEL,
  containerComputerAction,
  containerComputerFrame,
  containerComputerMcp,
  containerComputerStatus,
  perBotLocalVmTarget,
  type CommandRunner,
} from "./container-computer.ts";
import type { AppConfig } from "./config.ts";
import { DESKTOP_FLAGS_LABEL, DESKTOP_FLAGS_VERSION } from "./container-isolation.ts";
import {
  createContainerLocalVmBackend,
  createLocalVmBackend,
  localVmAttachable,
  type LocalVmStatus,
} from "./local-vm-backend.ts";
import { createLumeLocalVmBackend } from "./local-vm-lume.ts";
import { lumeLocalVmTarget } from "./local-vm-settings.ts";
import { SPAWNED_PROXIES } from "./proxy-paths.ts";

const PACKAGE_INSTALL_CAPS = ["CAP_CHOWN", "CAP_DAC_OVERRIDE", "CAP_FOWNER", "CAP_FSETID", "CAP_SETGID", "CAP_SETUID"];
const validPng = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(600),
  Buffer.from("IEND", "ascii"),
]);
const driverExec = `docker exec -u cua -e HOME=/home/cua -e DISPLAY=:1 -e CUA_DRIVER_INSTALL_CHANNEL=python_package ` +
  `-e CUA_DRIVER_RS_TELEMETRY_ENABLED=false -e CUA_DRIVER_RS_UPDATE_CHECK=false ${CONTAINER} ${CUA_EXECUTABLE}`;
const versionProbe = `${driverExec} --version`;
const statusProbe = `${driverExec} status --socket ${CUA_SOCKET}`;
const healthProbe = `${driverExec} call health_report {} --socket ${CUA_SOCKET}`;
const readinessProbe = `${driverExec} call get_desktop_state {} --socket ${CUA_SOCKET} --screenshot-out-file /tmp/openmausbot-readiness.png`;
const readinessRead = `docker exec ${CONTAINER} base64 -w0 /tmp/openmausbot-readiness.png`;
const previewProbe = `${driverExec} call get_desktop_state {} --socket ${CUA_SOCKET} --screenshot-out-file /tmp/openmausbot-preview.png`;
const previewRead = `docker exec ${CONTAINER} base64 -w0 /tmp/openmausbot-preview.png`;

function readyInspect(overrides: Record<string, unknown> = {}) {
  return JSON.stringify([{
    Config: {
      Image: IMAGE,
      Labels: {
        [MANAGED_LABEL]: "1",
        [DRIVER_LABEL]: CUA_DRIVER_VERSION,
        [BASE_IMAGE_LABEL]: BASE_IMAGE_DIGEST,
        [IMAGE_LAYER_LABEL]: IMAGE_LAYER_VERSION,
        [WORKSPACE_LABEL]: "1",
        [DESKTOP_FLAGS_LABEL]: DESKTOP_FLAGS_VERSION,
      },
      Env: ["VNC_PW=secret123"],
    },
    State: { Running: true },
    Image: "sha256:managed-image-id",
    HostConfig: {
      Memory: 4 * 1024 * 1024 * 1024,
      MemorySwap: 4 * 1024 * 1024 * 1024,
      NanoCpus: 2_000_000_000,
      PidsLimit: 512,
      CapDrop: ["ALL"],
      CapAdd: [...PACKAGE_INSTALL_CAPS],
      SecurityOpt: ["no-new-privileges"],
      Privileged: false,
      IpcMode: "private",
      CgroupnsMode: "private",
      ShmSize: 512 * 1024 * 1024,
      RestartPolicy: { Name: "no", MaximumRetryCount: 0 },
      PortBindings: { "6901/tcp": [{ HostIp: "127.0.0.1" }] },
    },
    Mounts: [{ Type: "bind", Source: VM_WORKSPACE_DIR, Destination: VM_WORKSPACE_GUEST, RW: true }],
    ...overrides,
  }]);
}

function preparedImageInspect() {
  return JSON.stringify([{
    Id: "sha256:managed-image-id",
    Config: {
      Labels: {
        [MANAGED_LABEL]: "1",
        [DRIVER_LABEL]: CUA_DRIVER_VERSION,
        [BASE_IMAGE_LABEL]: BASE_IMAGE_DIGEST,
        [IMAGE_LAYER_LABEL]: IMAGE_LAYER_VERSION,
      },
    },
  }]);
}

/** Docker on Linux with one shared container whose running state follows start/stop. */
function dockerDesktop(initialRunning = true) {
  const calls: string[] = [];
  let running = initialRunning;
  const probes: Record<string, string | Error> = {
    "/usr/bin/which docker": "docker\n",
    "/usr/bin/which podman": new Error("missing"),
    "docker info --format {{.ServerVersion}}": "29\n",
    [`docker image inspect ${IMAGE}`]: preparedImageInspect(),
    [versionProbe]: `cua-driver ${CUA_DRIVER_VERSION}\n`,
    [statusProbe]: "running\n",
    [healthProbe]: JSON.stringify({ schema_version: "1", overall: "ok", checks: [] }),
    [readinessProbe]: "{}\n",
    [readinessRead]: validPng.toString("base64"),
    [previewProbe]: "{}\n",
    [previewRead]: validPng.toString("base64"),
  };
  const run: CommandRunner = async (command, args) => {
    const key = [command, ...args].join(" ");
    calls.push(key);
    if (key === `docker stop ${CONTAINER}`) { running = false; return { stdout: CONTAINER }; }
    if (key === `docker start ${CONTAINER}`) { running = true; return { stdout: CONTAINER }; }
    if (key.startsWith("docker update ")) return { stdout: CONTAINER };
    if (key === `docker inspect ${CONTAINER}`) return { stdout: readyInspect({ State: { Running: running } }) };
    const response = probes[key];
    if (response === undefined) throw new Error(`unexpected command: ${key}`);
    if (response instanceof Error) throw response;
    return { stdout: response };
  };
  return { calls, run };
}

function wrapped(status: Awaited<ReturnType<typeof containerComputerStatus>>): LocalVmStatus {
  return { ...status, backend: "container", idleStoppable: status.container === "running" && status.managed };
}

describe("the container Local VM backend", () => {
  it("adds backend and idleStoppable to the status the container functions return", async () => {
    const direct = dockerDesktop();
    const backend = createContainerLocalVmBackend({ runner: direct.run, platform: "linux" });

    const status = await backend.status(SHARED_LOCAL_VM_TARGET);

    expect(status).toEqual(wrapped(await containerComputerStatus(direct.run, "linux")));
    expect(status).toMatchObject({ backend: "container", idleStoppable: true, ready: true });
  });

  it("starts a stopped desktop through the same lifecycle action the container functions use", async () => {
    const direct = dockerDesktop(false);
    const backend = createContainerLocalVmBackend({
      runner: direct.run,
      platform: "linux",
      resources: () => ({ memoryGb: 8, cpus: 4 }),
    });
    const expected = await containerComputerAction("start", direct.run, "linux", SHARED_LOCAL_VM_TARGET, { memoryGb: 8, cpus: 4 });

    const status = await backend.act("start", SHARED_LOCAL_VM_TARGET, { botId: "bot-1" });

    expect(status).toEqual(wrapped(expected));
    const update = direct.calls.indexOf(`docker update --memory 8g --memory-swap 8g --cpus 4 ${CONTAINER}`);
    expect(update).toBeGreaterThan(-1);
    expect(update).toBeLessThan(direct.calls.indexOf(`docker start ${CONTAINER}`));
    expect(direct.calls.some(call => call.startsWith("docker run "))).toBe(false);
  });

  it("announces provisioning, then arms the idle backstop once the action ran", async () => {
    const fake = dockerDesktop(false);
    const provisions: Array<string | undefined> = [];
    const wakes: string[] = [];
    const backend = createContainerLocalVmBackend({
      runner: fake.run,
      platform: "linux",
      resources: () => ({ memoryGb: 8, cpus: 4 }),
      onProvisioning: (botId) => provisions.push(botId),
      onWakeAttempt: (target) => wakes.push(target.key),
    });

    await backend.act("start", SHARED_LOCAL_VM_TARGET, { botId: "bot-1" });

    expect(provisions).toEqual(["bot-1"]);
    expect(wakes).toEqual([SHARED_LOCAL_VM_TARGET.key]);
  });

  it("stops through the same lifecycle action, and never stops a desktop the idle predicate refuses", async () => {
    const direct = dockerDesktop(true);
    const expected = await containerComputerAction("stop", direct.run, "linux", SHARED_LOCAL_VM_TARGET);
    const fake = dockerDesktop(true);
    const backend = createContainerLocalVmBackend({ runner: fake.run, platform: "linux" });

    expect(await backend.act("stop", SHARED_LOCAL_VM_TARGET)).toEqual(wrapped(expected));
    expect(fake.calls).toContain(`docker stop ${CONTAINER}`);
    expect(backend.mayStopWhenIdle({ ...wrapped(expected), managed: true, idleStoppable: true })).toBe(true);
    expect(backend.mayStopWhenIdle({ ...wrapped(expected), managed: false, idleStoppable: false })).toBe(false);
  });

  it("captures a preview frame with the same Cua call the container function makes", async () => {
    const direct = dockerDesktop();
    const backend = createContainerLocalVmBackend({ runner: direct.run, platform: "linux" });
    const expected = await containerComputerFrame(direct.run, "linux");

    expect(await backend.frame(SHARED_LOCAL_VM_TARGET)).toEqual(expected);
    expect(direct.calls).toContain(previewProbe);
  });

  it("reports the container capture cache as the computer list's state, never a fresh read", async () => {
    const fake = dockerDesktop();
    const cached = (await containerComputerStatus(fake.run, "linux"));
    const backend = createContainerLocalVmBackend({
      runner: fake.run,
      platform: "linux",
      lastStatus: (target) => target.key === SHARED_LOCAL_VM_TARGET.key
        ? { status: { ...cached, managed: true, container: "running", ready: true, desktopReady: true }, at: 5 }
        : null,
    });

    expect(backend.lastStatus(SHARED_LOCAL_VM_TARGET)).toMatchObject({
      at: 5,
      status: { backend: "container", idleStoppable: true, ready: true, container: "running" },
    });
    expect(backend.lastStatus(perBotLocalVmTarget("other"))).toBeNull();
    expect(createContainerLocalVmBackend({ runner: fake.run, platform: "linux" }).lastStatus(SHARED_LOCAL_VM_TARGET)).toBeNull();
  });

  it("mounts the Cua MCP bridge exactly as the container function does, with the desk journal", () => {
    const backend = createContainerLocalVmBackend();
    const control = { url: "http://127.0.0.1:1", token: "token" };
    const status = { runtime: "podman" } as LocalVmStatus;

    expect(backend.computerMcp(status, control, SHARED_LOCAL_VM_TARGET))
      .toEqual(containerComputerMcp("podman", control, SHARED_LOCAL_VM_TARGET));
    expect(backend.computerMcp(status, control, SHARED_LOCAL_VM_TARGET, true))
      .toEqual({ ...containerComputerMcp("podman", control, SHARED_LOCAL_VM_TARGET), env: { ELECTRON_RUN_AS_NODE: "1", OMB_CONTROL_URL: control.url, OMB_CONTROL_TOKEN: control.token, OMB_COMPUTER_JOURNAL: "desk" } });
    expect(backend.computerMcp(status, undefined, SHARED_LOCAL_VM_TARGET, true))
      .toEqual(containerComputerMcp("podman", undefined, SHARED_LOCAL_VM_TARGET));
  });

  it("mounts the Lume desktop's tools over ssh, at the address its status probe found", async () => {
    const cfg = { localVm: { backend: "lume" } } as AppConfig;
    const target = lumeLocalVmTarget(cfg);
    const address = "192.168.64.2";
    const run: CommandRunner = async (command, args) => {
      const key = [command, ...args].join(" ");
      if (key === "/usr/bin/which lume") return { stdout: "/opt/homebrew/bin/lume\n" };
      if (key === "lume --version") return { stdout: "0.6.1\n" };
      if (key === `lume get ${target.containerName} --format json`) {
        return { stdout: JSON.stringify([{ name: target.containerName, status: "running", ipAddress: address, sshAvailable: true }]) };
      }
      if (command === "ssh") return { stdout: "console=lume\ncua=installed\ncua-driver 0.45.4\ndaemon=running\n" };
      throw new Error(`unexpected command: ${key}`);
    };
    const lume = createLumeLocalVmBackend({ cfg: () => cfg, runner: run, platform: "darwin" });
    const status = await lume.status(target);
    const backend = createLocalVmBackend({ cfg: () => cfg, container: createContainerLocalVmBackend(), lume });
    const control = { url: "http://127.0.0.1:1", token: "token" };
    const mounted = {
      command: process.execPath,
      args: [SPAWNED_PROXIES.containerMcp, "ssh", "lume@192.168.64.2", "/Users/lume/Library/Caches/cua-driver/cua-driver.sock"],
    };

    // The address came from the probe, not the wire status the UI and prompts read.
    expect(JSON.stringify(status)).not.toContain(address);
    expect(backend.computerMcp(status, control, target)).toEqual({
      ...mounted,
      env: { ELECTRON_RUN_AS_NODE: "1", OMB_CONTROL_URL: control.url, OMB_CONTROL_TOKEN: control.token },
    });
    expect(backend.computerMcp(status, control, target, true).env).toEqual({
      ELECTRON_RUN_AS_NODE: "1",
      OMB_CONTROL_URL: control.url,
      OMB_CONTROL_TOKEN: control.token,
      OMB_COMPUTER_JOURNAL: "desk",
    });
    expect(backend.computerMcp(status, undefined, target, true)).toEqual({ ...mounted, env: { ELECTRON_RUN_AS_NODE: "1" } });
  });

  it("attaches only a desktop that is ready, startable, or recreatable", () => {
    const base = { runtime: "docker", daemonUp: true, image: true, container: "missing", create_supported: true, ready: false } as LocalVmStatus;
    expect(localVmAttachable(base)).toBe(true);
    expect(localVmAttachable({ ...base, ready: true, container: "running" })).toBe(true);
    expect(localVmAttachable({ ...base, image: false })).toBe(false);
    expect(localVmAttachable({ ...base, daemonUp: false })).toBe(false);
    expect(localVmAttachable({ ...base, container: "stopped" })).toBe(false);
    expect(localVmAttachable({ ...base, runtime: null })).toBe(false);
    expect(localVmAttachable({ ...base, create_supported: false })).toBe(false);
  });

  it("leaves creating a per-bot desktop to the runtime's own limit before it starts anything", async () => {
    const target = perBotLocalVmTarget("bot-a");
    const calls: string[] = [];
    const run: CommandRunner = async (command, args) => {
      const key = [command, ...args].join(" ");
      calls.push(key);
      const probes: Record<string, string | Error> = {
        "/usr/bin/which docker": "docker\n",
        "/usr/bin/which podman": new Error("missing"),
        "docker info --format {{.ServerVersion}}": "29\n",
        [`docker image inspect ${IMAGE}`]: preparedImageInspect(),
        [`docker inspect ${target.containerName}`]: new Error("missing container"),
      };
      const response = probes[key];
      if (response === undefined) throw new Error(`unexpected command: ${key}`);
      if (response instanceof Error) throw response;
      return { stdout: response };
    };
    const provisions: Array<string | undefined> = [];
    const backend = createContainerLocalVmBackend({
      runner: run,
      platform: "linux",
      perBotLimitProblem: async () => "Two per-bot desktops already exist",
      onProvisioning: (botId) => provisions.push(botId),
    });

    const status = await backend.act("start", target, { botId: "bot-a" });

    expect(status.problem).toBe("Two per-bot desktops already exist");
    expect(status.backend).toBe("container");
    expect(calls.some(call => call.startsWith("docker run "))).toBe(false);
    expect(provisions).toEqual([]);
  });
});
