import { describe, expect, it } from "vitest";
import { audienceMember, layerId, mayRead, memberAudience, roomAudience, type Audience } from "../audience.ts";
import { personKey } from "../person-key.ts";
import {
  assertFilteredRecallRequest,
  assertScopeIntegrity,
  botMemoryScope,
  chatScope,
  chatTagGroups,
  createTurnMemoryScope,
  logScope,
  memBank,
  memoryTagGroups,
  readableChatThreads,
  threadCandidates,
  threadNoteScope,
  userBank,
  userScope,
  userTagGroups,
  type MemoryBankHost,
} from "./policy.ts";

const ADA = personKey({ id: "session-ada", email: "ada@example.com" });
const BEN = personKey({ id: "session-ben", email: "ben@example.com" });
const SHARE = "share_key_1";

function personalHost(): MemoryBankHost {
  return {
    team: null,
    layer: (botId) => botId,
    memoryIds: (botId) => [botId],
    ownerOf: () => null,
  };
}

function teamHost(audienceOf: (threadId: string) => Audience, shares: readonly string[] = []): MemoryBankHost {
  const isShareKey = (person: string) => shares.includes(person);
  return {
    team: { id: "team-1" },
    layer: (botId, threadId) => layerId(botId, audienceOf(threadId)),
    memoryIds: (botId, threadId) => {
      const own = layerId(botId, audienceOf(threadId));
      return own === botId ? [botId] : [own, botId];
    },
    ownerOf: (threadId) => {
      const person = audienceMember(audienceOf(threadId));
      return person && !isShareKey(person) ? person : null;
    },
  };
}

function collectLeaves(node: unknown, out: Array<{ tags: string[]; match: string }> = []): Array<{ tags: string[]; match: string }> {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectLeaves(child, out);
    return out;
  }
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.tags)) out.push({ tags: record.tags as string[], match: String(record.match) });
  for (const key of ["or", "and", "not"] as const) {
    if (Array.isArray(record[key])) for (const child of record[key] as unknown[]) collectLeaves(child, out);
    else if (record[key]) collectLeaves(record[key], out);
  }
  return out;
}

describe("bank mapping", () => {
  it("only builds mem-<memoryId> and user-<personKey> banks", () => {
    expect(memBank("scout")).toBe("mem-scout");
    expect(memBank("scout--room-r1")).toBe("mem-scout--room-r1");
    expect(memBank(`scout--member-${ADA}`)).toBe(`mem-scout--member-${ADA}`);
    expect(userBank()).toBe("user-owner");
    expect(userBank(null)).toBe("user-owner");
    expect(userBank(ADA)).toBe(`user-${ADA}`);
    expect(userBank(ADA)).toMatch(/^user-p_[A-Za-z0-9_-]{22}$/);
    expect(userBank(ADA)).not.toBe(userBank(BEN));
    expect(() => memBank("mem-scout")).toThrow();
    expect(() => memBank("user-owner")).toThrow();
    expect(() => memBank("")).toThrow();
    expect(() => userBank("")).not.toThrow();
    for (const bank of [memBank("scout"), userBank(), userBank(ADA)]) {
      expect(bank.startsWith("mem-") || bank.startsWith("user-")).toBe(true);
      expect(bank.startsWith("team:")).toBe(false);
    }
  });

  it("mirrors layer/memoryIds/profileFor for personal, team, room, member and share conversations", () => {
    const personal = createTurnMemoryScope(personalHost(), "scout", "t-personal");
    expect(personal).toMatchObject({
      enabled: true,
      layer: "scout",
      writeBank: "mem-scout",
      readBanks: ["mem-scout"],
      aboutBank: "user-owner",
    });

    const audiences: Record<string, Audience> = {
      "t-team": "team",
      "t-room": roomAudience("r1"),
      "t-ada": memberAudience(ADA),
      "t-ben": memberAudience(BEN),
      "t-share": memberAudience(SHARE),
    };
    const host = teamHost((threadId) => audiences[threadId] ?? "team", [SHARE]);
    const team = createTurnMemoryScope(host, "scout", "t-team");
    expect(team).toMatchObject({ writeBank: "mem-scout", readBanks: ["mem-scout"], aboutBank: null });

    const room = createTurnMemoryScope(host, "scout", "t-room");
    expect(room).toMatchObject({
      layer: "scout--room-r1",
      writeBank: "mem-scout--room-r1",
      readBanks: ["mem-scout--room-r1", "mem-scout"],
      aboutBank: null,
    });

    const ada = createTurnMemoryScope(host, "scout", "t-ada");
    expect(ada).toMatchObject({
      layer: `scout--member-${ADA}`,
      writeBank: `mem-scout--member-${ADA}`,
      readBanks: [`mem-scout--member-${ADA}`, "mem-scout"],
      aboutBank: `user-${ADA}`,
    });

    const ben = createTurnMemoryScope(host, "scout", "t-ben");
    expect(ben.aboutBank).toBe(`user-${BEN}`);
    expect(ben.writeBank).not.toBe(ada.writeBank);
    expect(ada.readBanks).not.toContain(ben.writeBank);
    expect(room.readBanks).not.toContain(ada.writeBank);
    expect(room.readBanks).not.toContain(`mem-scout--member-${ADA}`);

    const share = createTurnMemoryScope(host, "scout", "t-share");
    expect(share.aboutBank).toBeNull();
  });

  it("produces no banks at all when memory is disabled", () => {
    const scope = createTurnMemoryScope(personalHost(), "scout", "t-personal", false);
    expect(scope).toEqual({
      enabled: false,
      botId: "scout",
      threadId: "t-personal",
      layer: null,
      writeBank: null,
      readBanks: [],
      aboutBank: null,
    });
  });
});

describe("tag and observation-scope matrix", () => {
  const matrix = [
    ["bot", botMemoryScope(), ["scope:bot"], [["scope:bot"]]],
    ["log", logScope("2026-12-15"), ["scope:log", "day:2026-12-15"], [["scope:log", "day:*"]]],
    ["thread note", threadNoteScope("t1"), ["scope:thread", "tnote:t1"], [["scope:thread", "tnote:*"]]],
    ["chat", chatScope("t1"), ["scope:chat", "chat:t1"], [["scope:chat", "chat:*"]]],
    ["user", userScope(), ["scope:user"], [["scope:user"]]],
    ["learned user", userScope({ learned: true }), ["scope:user", "kind:learned"], [["scope:user"]]],
  ] as const;

  it("matches the five v4 data kinds exactly", () => {
    for (const [label, scope, tags, observationScopes] of matrix) {
      expect(scope.tags, label).toEqual([...tags]);
      expect(scope.observationScopes, label).toEqual(observationScopes.map((entry) => [...entry]));
      expect(() => assertScopeIntegrity(scope), label).not.toThrow();
      expect(scope.tags.length).toBeGreaterThan(0);
      expect(scope.tags).not.toContain("shared");
      expect(JSON.stringify(scope.observationScopes)).not.toContain("shared");
    }
  });

  it("rejects untagged, shared and malformed scopes", () => {
    const bad = [
      { tags: [], observationScopes: [["scope:bot"]] },
      { tags: ["scope:bot"], observationScopes: [[]] },
      { tags: ["scope:bot"], observationScopes: [] },
      { tags: ["shared"], observationScopes: [["scope:bot"]] },
      { tags: ["scope:shared"], observationScopes: [["scope:bot"]] },
      { tags: ["scope:bot"], observationScopes: ["shared"] },
      { tags: ["scope:bot"], observationScopes: [["shared"]] },
      { tags: ["scope:bot", "scope:log"], observationScopes: [["scope:bot"]] },
      { tags: ["scope:log", "day:not-a-day"], observationScopes: [["scope:log", "day:*"]] },
      { tags: ["scope:thread"], observationScopes: [["scope:thread", "tnote:*"]] },
      { tags: ["scope:chat", "chat:t1"], observationScopes: [["scope:thread", "tnote:*"]] },
      { tags: ["scope:user"], observationScopes: [["scope:user", "day:*"]] },
    ];
    for (const scope of bad) {
      expect(() => assertScopeIntegrity(scope as never)).toThrow();
    }
  });
});

describe("tag_groups", () => {
  it("builds the v4 example tree for a turn reading bot, thread and two chat threads", () => {
    expect(memoryTagGroups({ threadId: "A", chatThreadIds: ["A", "B"] })).toEqual([
      {
        or: [
          { tags: ["scope:bot"], match: "any_strict" },
          { tags: ["scope:thread", "tnote:A"], match: "all_strict" },
          { tags: ["scope:chat", "chat:A"], match: "all_strict" },
          { tags: ["scope:chat", "chat:B"], match: "all_strict" },
        ],
      },
    ]);
  });

  it("excludes logs by default and includes only requested log days", () => {
    const groups = memoryTagGroups({ threadId: "A", chatThreadIds: ["A"] });
    expect(JSON.stringify(groups)).not.toContain("scope:log");
    const withLogs = memoryTagGroups({ threadId: "A", chatThreadIds: ["A"], logDays: ["2026-12-15"] });
    expect((withLogs[0] as { or: unknown[] }).or).toContainEqual({ tags: ["scope:log", "day:2026-12-15"], match: "all_strict" });
  });

  it("never emits an unfiltered or permissive leaf", () => {
    const all = [
      ...memoryTagGroups({ threadId: "A", chatThreadIds: ["A", "B"], logDays: ["2026-12-15"] }),
      ...userTagGroups(),
      ...chatTagGroups(["A", "B"]),
    ];
    const leaves = collectLeaves(all);
    expect(leaves.length).toBeGreaterThan(0);
    for (const leaf of leaves) {
      expect(leaf.tags.length).toBeGreaterThan(0);
      expect(leaf.match).toMatch(/_strict$/);
    }
    expect(JSON.stringify(all)).not.toContain("shared");
    expect(() => chatTagGroups([])).toThrow();
    expect(() => assertFilteredRecallRequest({})).toThrow();
    expect(() => assertFilteredRecallRequest({ tag_groups: [] })).toThrow();
    expect(() => assertFilteredRecallRequest({ tag_groups: memoryTagGroups({ threadId: "A", chatThreadIds: ["A"] }) })).not.toThrow();
  });
});

describe("allowed chat threads", () => {
  const audiences: Record<string, Audience> = {
    team: "team",
    "r1-a": roomAudience("r1"),
    "r1-b": roomAudience("r1"),
    "r2-a": roomAudience("r2"),
    ada: memberAudience(ADA),
    ada2: memberAudience(ADA),
    ben: memberAudience(BEN),
  };

  it("keeps team/room/member visibility and drops outside-driven threads", () => {
    const currentRoom = audiences["r1-a"]!;
    const readableFromRoom = (other: string) => mayRead(audiences[other] ?? "team", currentRoom);
    const candidates = threadCandidates({
      threadId: "r1-a",
      tasks: [{ threadId: "r1-b" }],
      roomThreadIds: ["r1-a", "r1-b", "r2-a", "ada", "team"],
    });
    const allowed = readableChatThreads({
      threadId: "r1-a",
      candidates,
      readableFrom: readableFromRoom,
      mayReach: (other) => other !== "team",
    });
    expect(allowed).toEqual(["r1-a", "r1-b"]);
  });

  it("lets a member read their own threads and team, not another member's, and excludes confined", () => {
    const current = audiences.ada!;
    const readable = (other: string) => !other.startsWith("confined:") && mayRead(audiences[other] ?? "team", current);
    const allowed = readableChatThreads({
      threadId: "ada",
      candidates: ["ada", "ada2", "team", "ben", "r1-a", "confined:ada"],
      readableFrom: readable,
      mayReach: () => true,
    });
    expect(allowed).toEqual(["ada", "ada2", "team"]);
  });

  it("always includes the current thread and never duplicates candidates", () => {
    const allowed = readableChatThreads({
      threadId: "here",
      candidates: ["here", "here", "other"],
      readableFrom: () => true,
      mayReach: () => true,
    });
    expect(allowed).toEqual(["here", "other"]);
  });
});
