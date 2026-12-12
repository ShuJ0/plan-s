import { describe, expect, it } from "vitest";

import { lumeDesktopChecks } from "./lume-setup";

const NOTHING = { ssh: false, signedIn: false, driver: false };

describe("the Lume setup checks a status proves", () => {
  it("lights up SSH, then the signed-in screen, then Cua Driver as each one is proven", () => {
    expect(lumeDesktopChecks({ container: "running", problem: null })).toEqual({ ssh: true, signedIn: true, driver: true });
    expect(lumeDesktopChecks({
      container: "running",
      problem: "SSH works, but Cua Driver is not running in the Lume VM.",
    })).toEqual({ ssh: true, signedIn: true, driver: false });
    expect(lumeDesktopChecks({
      container: "running",
      problem: "No one is signed in on the Lume VM screen. Sign in as lume in the VM.",
    })).toEqual({ ssh: true, signedIn: false, driver: false });
    expect(lumeDesktopChecks({
      container: "running",
      problem: "The Lume VM botmac is running, but SSH to lume@192.168.64.2 does not answer. Check Remote Login in the VM.",
    })).toEqual(NOTHING);
  });

  it("claims nothing until the VM is running", () => {
    expect(lumeDesktopChecks(null)).toEqual(NOTHING);
    expect(lumeDesktopChecks({ container: "missing", problem: "The Lume VM botmac does not exist. Create it in Lume first." })).toEqual(NOTHING);
    expect(lumeDesktopChecks({ container: "stopped", problem: "The Lume VM botmac is stopped. A turn that needs this desktop starts it." })).toEqual(NOTHING);
    expect(lumeDesktopChecks({ container: "running", problem: "Lume is not installed. Install Lume first." })).toEqual(NOTHING);
  });

  it("claims nothing for a problem it cannot place", () => {
    expect(lumeDesktopChecks({ container: "running", problem: "Something new" })).toEqual(NOTHING);
  });
});
