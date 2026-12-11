import { describe, expect, it } from "vitest";

import type { TeamComputerRecord } from "../team-computers.ts";
import {
  autoPinAllowed, DIRECT_TURN, ROOM_MEMBER_TURN, planTurnPlace, returnedRejection, thrownRejection, type TurnPlaceFacts,
} from "./turn-place.ts";

describe("turn place policies", () => {
  it("writes the direct turn's fallback, pin, lease, claim and settlement rules as data", () => {
    expect(DIRECT_TURN).toEqual({
      kind: "direct",
      fallback: "works-on",
      pin: "auto",
      keepLeaseOn: [],
      rejectedClaim: "report-and-interrupt",
      settlement: { completed: "fold", failedStart: "runner" },
    });
  });

  it("writes the room member turn's narrower rules as data", () => {
    expect(ROOM_MEMBER_TURN).toEqual({
      kind: "room-member",
      fallback: "never",
      pin: "never",
      keepLeaseOn: ["timed_out", "stalled"],
      rejectedClaim: "record-for-outcome",
      settlement: { completed: "runner", failedStart: "room-outcome" },
    });
  });
});

const TEAM: TeamComputerRecord = { id: "00000000-0000-4000-8000-000000000000", name: "Team box", section: null, createdAt: 1 };

const BASE: TurnPlaceFacts = {
  surface: { computer: undefined, browser: false, pinned: null, note: "" },
  bot: { id: "bot-1", name: "Ada", computer: undefined, cloudBackend: "vps", autoStartVps: false },
  task: { surfaceSource: "auto" },
  teamComputer: undefined,
  skipped: undefined,
  incident: false,
  runOnCloud: false,
  automation: undefined,
  cloud: { configured: true, canWork: true },
  vps: { autoAllowed: true },
  provider: { computerMcp: true, localSupported: true },
  host: { connected: true, eligible: true },
  handoff: { ownCloud: false, ownCloudUnavailable: false },
};

const facts = (overrides: Partial<TurnPlaceFacts> = {}): TurnPlaceFacts => ({ ...BASE, ...overrides });
const mounts = (overrides: Partial<TurnPlaceFacts> = {}, policy = DIRECT_TURN) => planTurnPlace(policy, facts(overrides)).attempts.map((attempt) => attempt.mount);

describe("turn place planning", () => {
  it("walks Auto from the VPS to the Local VM to this computer", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts());
    expect(plan.attempts.map((attempt) => attempt.mount)).toEqual(["vps", "vm", "host"]);
    expect(plan.attempts.map((attempt) => attempt.why)).toEqual(["works-on", "works-on", "works-on"]);
    expect(plan.wants).toBeUndefined();
    expect(plan.wantedKind).toBeNull();
  });

  it("starts an Auto walk without a VPS when the bot's backend is the cloud box", () => {
    expect(mounts({ bot: { ...BASE.bot, cloudBackend: "box" } })).toEqual(["vm", "host"]);
  });

  it("does not walk Auto for a room member", () => {
    const plan = planTurnPlace(ROOM_MEMBER_TURN, facts());
    expect(plan.attempts).toEqual([]);
    expect(plan.pin).toBe(false);
    expect(plan.wantedKind).toBeNull();
  });

  it("mounts the inherited team computer and nothing else", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ teamComputer: TEAM }));
    expect(plan.attempts).toHaveLength(1);
    expect(plan.attempts[0]).toMatchObject({ mount: "team", computer: TEAM, why: "chosen", onFailure: "fail" });
    expect(plan.wantedKind).toBe("box");
    expect(plan.pin).toBe(false);
    expect(mounts({ teamComputer: TEAM }, ROOM_MEMBER_TURN)).toEqual(["team"]);
  });

  it("mounts a chosen Local VM strictly and an Auto Local VM lazily", () => {
    const chosen = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    expect(chosen.attempts.map((attempt) => attempt.mount)).toEqual(["vm"]);
    expect(chosen.attempts[0]).toMatchObject({ mount: "vm", why: "chosen", onFailure: "fail", lazy: false });
    expect(chosen.wantedKind).toBe("localVm");

    const auto = planTurnPlace(DIRECT_TURN, facts());
    expect(auto.attempts.find((attempt) => attempt.mount === "vm")).toMatchObject({ why: "works-on", onFailure: "next", lazy: true });
  });

  it("mounts a chosen cloud on the backend that backs this bot", () => {
    const vps = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "cloud" } }));
    expect(vps.attempts.map((attempt) => attempt.mount)).toEqual(["vps"]);
    expect(vps.attempts[0]).toMatchObject({ mount: "vps", why: "chosen", onFailure: "fail", start: true });
    expect(vps.wantedKind).toBe("vps");
    expect(vps.cloudBackend).toBe("vps");

    const box = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "cloud" }, bot: { ...BASE.bot, cloudBackend: "box" } }));
    expect(box.attempts.map((attempt) => attempt.mount)).toEqual(["cloud"]);
    expect(box.attempts[0]).toMatchObject({ mount: "cloud", why: "chosen", onFailure: "fail", source: "works-on", existingOnly: false });
    expect(box.wantedKind).toBe("box");
  });

  it("mounts a chosen this computer, and an inherited own cloud as an existing-only box", () => {
    const local = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "local" } }));
    expect(local.attempts.map((attempt) => attempt.mount)).toEqual(["host"]);
    expect(local.wantedKind).toBe("thisComputer");

    const handoff = planTurnPlace(DIRECT_TURN, facts({
      handoff: { ownCloud: true, ownCloudUnavailable: false },
      bot: { ...BASE.bot, cloudBackend: "box" },
    }));
    expect(handoff.wants).toBe("cloud");
    expect(handoff.attempts[0]).toMatchObject({ mount: "cloud", existingOnly: true, source: "works-on" });
  });

  it("mounts nothing when Works on is Off or admission skipped the computer", () => {
    const off = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "off" } }));
    expect(off.attempts).toEqual([]);
    expect(off.wants).toBe("off");

    const skipped = planTurnPlace(DIRECT_TURN, facts({ skipped: "the provider is changing", teamComputer: TEAM }));
    expect(skipped.attempts).toEqual([]);
    expect(skipped.wants).toBe("off");
    expect(skipped.placeSource).toBeUndefined();
    expect(skipped.pin).toBe(false);
  });

  it("never plans this computer for a VPS-backed unattended turn", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ automation: "schedule" }));
    expect(plan.attempts.map((attempt) => attempt.mount)).toEqual(["vps", "vm"]);
    expect(plan.attempts[0]).toMatchObject({ start: true });
  });

  it("plans this computer for a box-backed unattended turn", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ automation: "schedule", bot: { ...BASE.bot, cloudBackend: "box" } }));
    expect(plan.attempts.map((attempt) => attempt.mount)).toEqual(["vm", "host"]);
  });

  it("omits the Auto VPS when policy forbids it or the model cannot work there", () => {
    expect(mounts({ vps: { autoAllowed: false } })).toEqual(["vm", "host"]);
    expect(mounts({ cloud: { configured: true, canWork: false } })).toEqual(["vm", "host"]);
  });

  it("omits the Auto Local VM when the model cannot mount one", () => {
    expect(mounts({ provider: { computerMcp: false, localSupported: true } })).toEqual(["vps", "host"]);
  });

  it("marks where a chosen place came from: pin, auto-pin, routine or room", () => {
    const pinned = planTurnPlace(DIRECT_TURN, facts({
      surface: { ...BASE.surface, computer: "local", pinned: "local" },
      bot: { ...BASE.bot, computer: "local" },
      task: { surfaceSource: "user" },
    }));
    expect(pinned.placeSource).toBe("pin");

    const autoPinned = planTurnPlace(DIRECT_TURN, facts({
      surface: { ...BASE.surface, computer: "local", pinned: "local" },
      task: { surfaceSource: "auto" },
    }));
    expect(autoPinned.placeSource).toBe("auto-pin");

    const routine = planTurnPlace(DIRECT_TURN, facts({
      surface: { ...BASE.surface, computer: "cloud" },
      bot: { ...BASE.bot, cloudBackend: "box" },
      runOnCloud: true,
    }));
    expect(routine.placeSource).toBe("routine");

    const room = planTurnPlace(ROOM_MEMBER_TURN, facts({ surface: { ...BASE.surface, computer: "local" } }));
    expect(room.placeSource).toBe("room");
    expect(planTurnPlace(DIRECT_TURN, facts()).placeSource).toBeUndefined();
  });
});

describe("turn place failure handling", () => {
  it("fails a chosen place instead of falling back", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } }));
    expect(plan.attempts).toHaveLength(1);
    expect(plan.attempts[0].onFailure).toBe("fail");
  });

  it("tries the next Auto attempt on an unavailable place", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts());
    expect(plan.attempts.map((attempt) => attempt.onFailure)).toEqual(["next", "next", "next"]);
    // An Auto rejection ends the walk: its adapter returns "mounted nothing" to continue.
    expect(thrownRejection(plan.attempts[0], "unavailable")).toBe("fail");
    expect(returnedRejection(plan.attempts[0])).toBe("next");
  });

  it("skips a chosen place on an incident turn, and lets Auto's attempts go on trying", () => {
    const auto = planTurnPlace(DIRECT_TURN, facts({ incident: true }));
    expect(auto.attempts.map((attempt) => attempt.onFailure)).toEqual(["next", "next", "next"]);
    expect(auto.onRefusal).toBe("skip");
    const chosen = planTurnPlace(DIRECT_TURN, facts({ incident: true, surface: { ...BASE.surface, computer: "vm" } }));
    expect(chosen.attempts.map((attempt) => attempt.onFailure)).toEqual(["skip"]);
  });

  it("never turns a parked or cancelled attempt into a fallback", () => {
    const auto = planTurnPlace(DIRECT_TURN, facts()).attempts[0];
    expect(thrownRejection(auto, "parked")).toBe("fail");
    expect(thrownRejection(auto, "cancelled")).toBe("fail");
    const incident = planTurnPlace(DIRECT_TURN, facts({ incident: true })).attempts[0];
    expect(thrownRejection(incident, "unavailable")).toBe("fail");
    expect(thrownRejection(incident, "parked")).toBe("fail");
  });

  it("makes a chosen place that mounted nothing follow its own policy", () => {
    const chosenVm = planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, computer: "vm" } })).attempts[0];
    expect(returnedRejection(chosenVm)).toBe("fail");
    const incidentVm = planTurnPlace(DIRECT_TURN, facts({ incident: true, surface: { ...BASE.surface, computer: "vm" } })).attempts[0];
    expect(returnedRejection(incidentVm)).toBe("skip");
  });
});

describe("turn place pinning", () => {
  it("pins an Auto direct turn while its task is still Auto", () => {
    expect(planTurnPlace(DIRECT_TURN, facts()).pin).toBe(true);
  });

  it("never pins a room member", () => {
    expect(planTurnPlace(ROOM_MEMBER_TURN, facts()).pin).toBe(false);
  });

  it("does not pin for a Works on setting, a pin, a routine, admission or an unavailable own cloud", () => {
    expect(planTurnPlace(DIRECT_TURN, facts({ bot: { ...BASE.bot, computer: "local" }, surface: { ...BASE.surface, computer: "local" } })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ surface: { ...BASE.surface, pinned: "local" } })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ task: { surfaceSource: "user" } })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ task: undefined })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ runOnCloud: true })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ teamComputer: TEAM })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ skipped: "no computer" })).pin).toBe(false);
    expect(planTurnPlace(DIRECT_TURN, facts({ handoff: { ownCloud: false, ownCloudUnavailable: true } })).pin).toBe(false);
  });

  it("pins a handoff that mounted the bot's own cloud while that cloud is available", () => {
    const plan = planTurnPlace(DIRECT_TURN, facts({
      handoff: { ownCloud: true, ownCloudUnavailable: false },
      bot: { ...BASE.bot, cloudBackend: "box" },
    }));
    expect(plan.wants).toBe("cloud");
    expect(plan.attempts[0]).toMatchObject({ mount: "cloud", existingOnly: true });
    expect(plan.pin).toBe(true);
  });

  it("reads the same pin rule the runner re-reads live", () => {
    const pinFacts = {
      botComputer: undefined, teamComputer: false, runOnCloud: false, pinned: false, skipped: false,
      ownCloudUnavailable: false, task: { surfaceSource: "auto" as const },
    };
    expect(autoPinAllowed(pinFacts)).toBe(true);
    expect(autoPinAllowed({ ...pinFacts, ownCloudUnavailable: true })).toBe(false);
  });
});
