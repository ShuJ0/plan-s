import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { PrivateDesktopSetupCard, type PrivateDesktopSetupStatus } from "./PrivateDesktopSetup";

afterEach(() => setLocale("en"));

const commands = {
  install: "brew install podman",
  runtimeStart: "podman machine start",
  pull: "podman pull ghcr.io/openmausbot/computer:latest",
  run: "podman run openmausbot-computer",
  start: "podman start openmausbot-computer",
  stop: "podman stop openmausbot-computer",
  remove: "podman rm openmausbot-computer",
  view: "http://127.0.0.1:49152/vnc.html",
};

const CONTAINER: PrivateDesktopSetupStatus = {
  backend: "container",
  runtime: null,
  daemonUp: false,
  image: false,
  imageMatches: false,
  managed: false,
  container: "missing",
  network: "unknown",
  security: "unknown",
  persistence: "unknown",
  ready: false,
  problem: null,
  mode: "shared",
  container_name: "openmausbot-local-vm",
  commands,
};

const LUME: PrivateDesktopSetupStatus = {
  ...CONTAINER,
  backend: "lume",
  container: "running",
  ready: true,
  container_name: "botmac",
  lume: { vm: "botmac", user: "lume" },
  commands: {
    ...commands,
    install: null,
    runtimeStart: null,
    pull: null,
    run: "lume run botmac --detach --display none",
    start: "lume run botmac --detach --display none",
    stop: "lume stop botmac --timeout 60",
    remove: null,
    view: "",
  },
};

/** The markup's text as a person reads it, with the escapes renderToStaticMarkup writes. */
const text = (status: PrivateDesktopSetupStatus) => renderToStaticMarkup(
  createElement(PrivateDesktopSetupCard, { status, pending: null, act: async () => {} }),
).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

const CONTAINER_ONLY = ["Install a container runtime", "Start the container runtime", "Prepare the Cua desktop"];
const LUME_ONLY = [
  "Reach botmac over SSH",
  "Sign in on the VM's screen",
  "Start Cua Driver in the VM",
  "Start and stop the private desktop",
];
const NO_CONTAINER_LIMITS = ["4 GB", "2 CPU", "4,096", "Linux capabilities", "Docker", "Podman"];

describe("the setup steps each backend gets", () => {
  it("keeps the container runtime, daemon and image steps for a container desktop", () => {
    const markup = text(CONTAINER);
    for (const phrase of CONTAINER_ONLY) expect(markup).toContain(phrase);
    expect(markup).toContain("Create and start the private desktop");
    expect(markup).toContain("brew install podman");
    expect(markup).toContain("Show base-image download");
    for (const phrase of LUME_ONLY) expect(markup).not.toContain(phrase);
  });

  it("keeps the container steps for a ready container desktop", () => {
    const markup = text({ ...CONTAINER, runtime: "podman", daemonUp: true, image: true, imageMatches: true, managed: true, container: "running", ready: true });
    for (const phrase of CONTAINER_ONLY) expect(markup).toContain(phrase);
    expect(markup).toContain("Create and start the private desktop");
  });

  it("swaps the runtime and image steps for the Lume VM's own checks", () => {
    const markup = text({ ...LUME, container: "stopped", ready: false, problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it." });
    for (const phrase of LUME_ONLY) expect(markup).toContain(phrase);
    expect(markup).toContain("Create botmac in Lume and start it, then turn on Remote Login. Workbench connects as lume.");
    expect(markup).toContain("Sign in on botmac's screen as lume. A bot works in that signed-in session.");
    expect(markup).toContain("Cua Driver must be installed in botmac and running.");
    expect(markup).toContain("Your files and installed apps are still here. Start it to continue.");
    for (const phrase of CONTAINER_ONLY) expect(markup).not.toContain(phrase);
    for (const phrase of NO_CONTAINER_LIMITS) expect(markup).not.toContain(phrase);
  });

  it("shows the reason a running Lume desktop is not ready", () => {
    const noConsole = text({ ...LUME, ready: false, problem: "No one is signed in on the Lume VM screen. Sign in as lume in the VM." });
    expect(noConsole).toContain("No one is signed in on the Lume VM screen. Sign in as lume in the VM.");
    expect(noConsole).toContain("Cua Driver must be installed in botmac and running.");

    const missing = text({ ...LUME, container: "missing", ready: false, problem: "The Lume VM botmac does not exist. Create it in Lume first." });
    expect(missing).toContain("The Lume VM botmac does not exist. Create it in Lume first.");
  });

  it("translates the Lume steps and the reason, and leaves the container steps translated as before", () => {
    setLocale("zh");
    const lume = text({ ...LUME, container: "stopped", ready: false, problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it." });
    expect(lume).toContain("通过 SSH 连上 botmac");
    expect(lume).toContain("在虚拟机屏幕上登录");
    expect(lume).toContain("在虚拟机里启动 Cua Driver");
    expect(lume).toContain("启动和停止私有桌面");
    expect(lume).toContain("你的文件和已安装的应用仍在。启动它即可继续。");
    expect(lume).not.toContain("安装容器运行时");

    expect(text(CONTAINER)).toContain("安装容器运行时");
  });
});
