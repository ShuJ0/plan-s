import { afterEach, describe, expect, it } from "vitest";

import { localizeComputerProblem, lumeProblemStage } from "./computer-messages";
import { setLocale } from "./i18n";

afterEach(() => setLocale("en"));

// The fixed sentences the Lume backend reports (#152). English must keep the server's own words; Chinese is the copy a
// person reads. Each line is: the server's sentence, the same sentence in English, and the Chinese it should show.
const LUME_PROBLEMS = [
  {
    problem: "The Lume VM botmac does not exist. Create it in Lume first.",
    stage: "missing",
    zh: "Lume 虚拟机 botmac 不存在。请先在 Lume 中创建它。",
  },
  {
    problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it.",
    stage: "stopped",
    zh: "Lume 虚拟机 botmac 已停止。需要这台桌面的回合会启动它。",
  },
  {
    problem: "The Lume VM botmac is running, but SSH to lume@192.168.64.2 does not answer. Check Remote Login in the VM.",
    stage: "ssh",
    zh: "Lume 虚拟机 botmac 正在运行，但 SSH 连不上 lume@192.168.64.2。请在虚拟机中检查「远程登录」。",
  },
  {
    problem: "No one is signed in on the Lume VM screen. Sign in as lume in the VM.",
    stage: "console",
    zh: "Lume 虚拟机的屏幕上还没有人登录。请在虚拟机中以 lume 身份登录。",
  },
  {
    problem: "SSH works, but Cua Driver is not running in the Lume VM.",
    stage: "driver",
    zh: "SSH 已通，但 Lume 虚拟机里的 Cua Driver 没有运行。",
  },
  {
    problem: "Lume is not installed. Install Lume first.",
    stage: "lume",
    zh: "还没有安装 Lume。请先安装 Lume。",
  },
  {
    problem: "Lume runs only on macOS.",
    stage: "macos",
    zh: "Lume 只能在 macOS 上运行。",
  },
] as const;

it("words the container runtime problems the server reports, and keeps any other text", () => {
  expect(localizeComputerProblem("Install a supported container runtime first")).toBe("Install a supported container runtime first");
  expect(localizeComputerProblem("Start docker first")).toBe("Start docker first");
  setLocale("pt-br");
  expect(localizeComputerProblem("Install a supported container runtime first")).toBe("Instale primeiro um ambiente de execução de contêineres compatível");
  expect(localizeComputerProblem("Start podman first")).toBe("Inicie podman primeiro");
  expect(localizeComputerProblem("Something new")).toBe("Something new");
});

describe("the Lume backend's fixed sentences", () => {
  it("keeps each one in English and translates it in Chinese", () => {
    for (const { problem, zh } of LUME_PROBLEMS) {
      expect(localizeComputerProblem(problem), problem).toBe(problem);
      setLocale("zh");
      expect(localizeComputerProblem(problem), problem).toBe(zh);
      setLocale("en");
    }
  });

  it("names the stage each sentence proves, so the setup checks can follow it", () => {
    for (const { problem, stage } of LUME_PROBLEMS) expect(lumeProblemStage(problem), problem).toBe(stage);
    expect(lumeProblemStage(null)).toBe("ready");
    expect(lumeProblemStage("")).toBe("ready");
    expect(lumeProblemStage("Something new")).toBeNull();
  });
});
