import { describe, expect, it } from "vitest";

import { isUseMyComputerUrl, LEGACY_USE_MY_COMPUTER_URL, USE_MY_COMPUTER_URL } from "./use-my-computer.ts";

describe("the Use my computer link", () => {
  it("is the workbench:// one, and older messages still open it", () => {
    expect(USE_MY_COMPUTER_URL).toBe("workbench://use-my-computer");
    expect(isUseMyComputerUrl(USE_MY_COMPUTER_URL)).toBe(true);
    expect(isUseMyComputerUrl(LEGACY_USE_MY_COMPUTER_URL)).toBe(true);
    expect(isUseMyComputerUrl(" openmausbot://use-my-computer ")).toBe(true);
    expect(isUseMyComputerUrl("https://example.com/use-my-computer")).toBe(false);
    expect(isUseMyComputerUrl("workbench://use-my-computer/extra")).toBe(false);
  });
});
