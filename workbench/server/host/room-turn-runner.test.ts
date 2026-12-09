import { describe, expect, it, vi } from "vitest";

import { heldMemberLine } from "../room-holds.ts";
import { createRoomTurnRunner, type RoomTurnRunnerDeps } from "./room-turn-runner.ts";

/** The runner destructures its deps once; a branch a test names reads only its own members. */
function runnerWith(overrides: Record<string, unknown>) {
  const deps = new Proxy({ ...overrides }, {
    get: (target, key) => key in target ? target[key as string] : () => undefined,
  });
  return createRoomTurnRunner(deps as unknown as RoomTurnRunnerDeps);
}

const group = { id: "g1", dm: true, threadId: "room-1", name: "Room", memberIds: ["editor"] };
const bot = { id: "editor", name: "Editor", approvalGrant: false };

const beforeAdmission = {
  workspaceMaintenance: { active: false },
  moveFreeze: { frozen: () => false, refusal: () => null },
  store: { group: () => group, bot: () => bot },
};

describe("the room turn runner's admission branches", () => {
  it("passes over a member no group or bot record answers to, and still releases its claim", async () => {
    const lock = { release: vi.fn() };
    const runner = runnerWith({
      ...beforeAdmission,
      roomMemberLock: lock,
      store: { group: () => undefined, bot: () => undefined },
    });
    await expect(runner.runGroupMemberTurn("g1", "room-1", "editor", 0)).resolves.toBe(false);
    expect(lock.release).toHaveBeenCalledWith("editor", "room-1");
  });

  it("lets a linked member from another place pass the round on", async () => {
    const runner = runnerWith({
      ...beforeAdmission,
      roomMemberLock: { release() {} },
      store: { group: () => group, bot: () => undefined },
    });
    await expect(runner.runGroupMemberTurn("g1", "room-1", "link-peer", 0)).resolves.toBe(true);
  });

  it("holds a held member out of the round and reports it unavailable to the orchestration", async () => {
    const orchestration = { systemInstructions: "", followMentions: false, result: {} };
    const runner = runnerWith({
      ...beforeAdmission,
      roomMemberLock: { release() {} },
      roomHeld: () => true,
      botHolds: { held: () => true, text: () => null },
      noteHeldSkip: () => {},
      latestRoomTextId: () => undefined,
    });
    await expect(runner.runGroupMemberTurn("g1", "room-1", "editor", 0, new Set(), undefined, undefined, undefined, undefined, undefined, undefined, orchestration)).resolves.toBe(true);
    expect(orchestration.result).toMatchObject({ outcome: "unavailable", stopReason: heldMemberLine("Editor") });
  });

  it("skips a member whose approval level is still being confirmed", async () => {
    const told: string[] = [];
    const runner = runnerWith({
      ...beforeAdmission,
      roomMemberLock: { release() {} },
      store: { group: () => group, bot: () => ({ ...bot, approvalGrant: true }) },
      roomHeld: () => false,
      botHolds: { held: () => false, text: () => null },
      noteHeldSkip: () => {},
      latestRoomTextId: () => undefined,
      heldInterrupts: new Set<string>(),
      botLink: { rooms: { forwards: () => false } },
      revokeEarlierTurnCapabilities: () => {},
    });
    await expect(runner.runGroupMemberTurn("g1", "room-1", "editor", 0, new Set(), undefined, (message) => told.push(message))).resolves.toBe(true);
    expect(told).toEqual(["Editor's approval level is still being confirmed — skipped this round"]);
  });

  it("stops before reading a room when the turn was cancelled", async () => {
    const store = { group: vi.fn(), bot: vi.fn() };
    const runner = runnerWith({ ...beforeAdmission, roomMemberLock: { release() {} }, store });
    await expect(runner.runGroupMemberTurn("g1", "room-1", "editor", 0, new Set(), undefined, undefined, () => true)).resolves.toBe(false);
    expect(store.group).not.toHaveBeenCalled();
  });
});
