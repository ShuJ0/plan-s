import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHindsightClient, HindsightHttpError, HindsightRequestError } from "./http-client.ts";
import { createSuppressedFileStore, createSuppressedPolicy, retainMissionFor } from "./suppressed.ts";
import { botMemoryScope, logScope, memoryTagGroups } from "./policy.ts";
import { readdirSync } from "node:fs";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

describe("HTTP-only client", () => {
  let fake: FakeHindsight;

  beforeEach(async () => {
    fake = await startFakeHindsight();
  });

  afterEach(async () => {
    await fake.stop();
  });

  it("sends baseUrl + bearer and never leaks or bypasses scopes", async () => {
    const client = createHindsightClient({ baseUrl: `${fake.baseUrl}/`, token: fake.token });
    await client.retain("mem-bot-http", {
      items: [{ content: "Ada likes tea", document_id: "bot:1", tags: botMemoryScope().tags, observation_scopes: botMemoryScope().observationScopes, metadata: { botId: "bot" } }],
    });
    expect(fake.requests.length).toBe(1);
    expect(fake.requests[0]!.headers.authorization).toBe(`Bearer ${fake.token}`);
    expect(fake.requests[0]!.path).toBe("/v1/default/banks/mem-bot-http/memories");

    const bad = createHindsightClient({ baseUrl: fake.baseUrl, token: "wrong-token" });
    await expect(bad.listMemories("mem-bot-http")).rejects.toBeInstanceOf(HindsightHttpError);
    expect(() => createHindsightClient({ baseUrl: "ftp://127.0.0.1", token: "x" })).toThrow(HindsightRequestError);
    expect(() => createHindsightClient({ baseUrl: fake.baseUrl, token: "   " })).toThrow(HindsightRequestError);

    fake.resetRequests();
    await expect(client.recall("mem-bot-http", { query: "tea", tag_groups: [] })).rejects.toBeInstanceOf(HindsightRequestError);
    await expect(client.reflect("mem-bot-http", { query: "tea", tag_groups: [] })).rejects.toBeInstanceOf(HindsightRequestError);
    expect(fake.requests.length).toBe(0);

    await expect(client.retain("mem-bot-http", {
      items: [{ content: "untagged", document_id: "bad:1", tags: [], observation_scopes: [["scope:bot"]] }],
    })).rejects.toBeInstanceOf(HindsightRequestError);
    await expect(client.retain("mem-bot-http", {
      items: [{ content: "shared", document_id: "bad:2", tags: ["scope:bot"], observation_scopes: ["shared" as never] }],
    })).rejects.toBeInstanceOf(HindsightRequestError);
    expect(fake.requests.length).toBe(0);

    const good = await client.recall("mem-bot-http", {
      query: "tea",
      tag_groups: memoryTagGroups({ threadId: "t1", chatThreadIds: ["t1"] }),
      prefer_observations: true,
      query_timestamp: "2026-12-15T12:00:00.000Z",
    });
    expect(good.results.some((item) => item.text === "Ada likes tea")).toBe(true);
  });

  it("supports strict scoped logs and exposes no Python bridge", async () => {
    const client = createHindsightClient({ baseUrl: fake.baseUrl, token: fake.token });
    const scope = logScope("2026-12-15");
    await client.retain("mem-bot-http", {
      items: [{ content: "deploy log", document_id: "log:2026-12-15", tags: scope.tags, observation_scopes: scope.observationScopes, update_mode: "append" }],
    });
    expect(fake.memories("mem-bot-http")[0]!.tags).toEqual(["scope:log", "day:2026-12-15"]);
    const source = readFileSync(new URL("./http-client.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/child_process|spawn\(|python|execFile/);
  });
});

describe("suppressed policy storage", () => {
  it("persists only terms and keeps them out of missions and log text", () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-suppressed-"));
    try {
      const path = join(dir, "suppressed.json");
      const store = createSuppressedFileStore(path);
      const policy = createSuppressedPolicy({ store });
      expect(policy.add("Bluebird")).toBe(true);
      expect(policy.add("bluebird")).toBe(false);
      expect(policy.add("  ")).toBe(false);
      expect(policy.terms()).toEqual(["Bluebird"]);
      const saved = JSON.parse(readFileSync(path, "utf8")) as { terms: string[] };
      expect(saved).toEqual({ version: 1, terms: ["Bluebird"] });
      expect(JSON.stringify(saved)).not.toContain("content");
      const reloaded = createSuppressedPolicy({ store: createSuppressedFileStore(path) });
      expect(reloaded.terms()).toEqual(["Bluebird"]);
      expect(reloaded.filterText("Bluebird appears with sk-test-ABCDEFGHIJKLMNOPQRSTUV")).not.toContain("Bluebird");
      expect(reloaded.filterText("Bluebird appears with sk-test-ABCDEFGHIJKLMNOPQRSTUV")).not.toContain("sk-test");
      expect(retainMissionFor(reloaded)).not.toContain("Bluebird");
      expect(reloaded.scrubLog("Bluebird log line")).not.toContain("Bluebird");
      expect(reloaded.remove("Bluebird")).toBe(true);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ version: 1, terms: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
      expect(existsSync(dir)).toBe(false);
    }
  });
});

describe("server/memory source guard", () => {
  it("contains no legacy memory tool names or sessions API usage", () => {
    const dir = new URL(".", import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "fake-hindsight.ts");
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = readFileSync(new URL(file, dir), "utf8");
      expect(source, file).not.toMatch(/memory_update|memory_log|old_text|sessions\/search|ENABLE_SESSIONS/);
    }
  });
});
