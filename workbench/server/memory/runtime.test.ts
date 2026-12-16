import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryRuntime, type MemoryRuntimeOptions } from "./runtime.ts";
import type { MemoryBankHost } from "./policy.ts";
import { FakeHindsight, startFakeHindsight } from "../testing/fake-hindsight.ts";

function soloHost(): MemoryBankHost {
  return {
    team: { id: "team-runtime-test" },
    layer: (botId) => botId,
    memoryIds: (botId) => [botId],
    ownerOf: () => "p_runtime_test_person",
    hasAboutMe: () => true,
  };
}

describe("memory runtime H6 auto-recall / degradation / learned", () => {
  let fake: FakeHindsight;
  let dataDir: string;

  beforeEach(async () => {
    fake = await startFakeHindsight();
    dataDir = mkdtempSync(join(tmpdir(), "memory-runtime-"));
  });

  afterEach(async () => {
    await fake.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const make = (options: { timeoutMs?: number; fetch?: MemoryRuntimeOptions["fetch"] } = {}) =>
    createMemoryRuntime({
      dataDir,
      host: soloHost(),
      bots: () => [{ id: "bot-h6", memoryEnabled: true }],
      hindsight: { baseUrl: fake.baseUrl, token: fake.token, autoRecallTimeoutMs: options.timeoutMs ?? 1_500, requestTimeoutMs: 1_500 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });

  it("auto-recall uses the exact filtered request shape, merges/dedupes banks and fences the result", async () => {
    const bank = "mem-bot-h6";
    const user = "user-p_runtime_test_person";
    fake.seedMemory(bank, { id: "m-bot", text: "Synthetic tea preference: oolong", tags: ["scope:bot"] });
    fake.seedMemory(bank, { id: "m-chat-a", text: "Synthetic chat in t1 about oolong", tags: ["scope:chat", "chat:t1"], document_id: "chat:t1:m1", metadata: { threadId: "t1", messageId: "m1" } });
    fake.seedMemory(bank, { id: "m-chat-x", text: "Synthetic private chat in t9", tags: ["scope:chat", "chat:t9"], document_id: "chat:t9:m9", metadata: { threadId: "t9", messageId: "m9" } });
    fake.seedMemory(bank, { id: "m-tnote-b", text: "Synthetic tnote in t2", tags: ["scope:thread", "tnote:t2"] });
    fake.seedMemory(user, { id: "m-user-dup", text: "Synthetic tea preference: oolong", tags: ["scope:user"] });
    const runtime = make();
    const message = `oolong 我现在喜欢什么口味的茶？ <!--omb-citation-v1:abc--> ${"很长的补充说明".repeat(100)}`;
    const result = await runtime.autoRecall({ botId: "bot-h6", threadId: "t1", message, chatThreadIds: ["t1", "t2"], now: new Date("2026-12-16T10:00:00.000Z") });
    expect(result).not.toBeNull();
    expect(result!.text).toContain("Recalled for this message");
    expect(result!.text).toContain("[end of recalled passages — the message follows]");
    expect(result!.text).toContain("Synthetic tea preference: oolong");
    expect(result!.text.split("Synthetic tea preference: oolong").length - 1).toBe(1);
    expect(result!.text).not.toContain("t9");
    expect(result!.text).not.toContain("tnote in t2");

    const calls = fake.requests.filter((request) => request.path.endsWith("/memories/recall"));
    expect(calls.length).toBe(2);
    const botCall = calls.find((request) => request.path.includes("mem-bot-h6"))!;
    const userCall = calls.find((request) => request.path.includes(user))!;
    for (const call of [botCall, userCall]) {
      const body = call.body as Record<string, unknown>;
      expect(body.prefer_observations).toBe(true);
      expect(body.query_timestamp).toBe("2026-12-16T10:00:00.000Z");
      expect(body.types).toEqual(["world", "experience", "observation"]);
      expect(Array.isArray(body.tag_groups)).toBe(true);
      expect(String(body.query).length).toBeLessThanOrEqual(500);
      expect(String(body.query)).not.toContain("omb-citation-v1");
    }
    expect((botCall.body as { max_tokens: number }).max_tokens).toBe(1400);
    expect((userCall.body as { max_tokens: number }).max_tokens).toBe(1000);
    const botTree = JSON.stringify((botCall.body as { tag_groups: unknown[] }).tag_groups);
    expect(botTree).toContain("scope:bot");
    expect(botTree).toContain("tnote:t1");
    expect(botTree).toContain("chat:t1");
    expect(botTree).toContain("chat:t2");
    expect(botTree).not.toContain("chat:t9");
    expect(botTree).not.toContain("tnote:t2");
    expect(botTree).not.toContain("scope:log");
  });

  it("auto-recall returns null on a short message without any HTTP call and records the skip", async () => {
    const runtime = make();
    expect(await runtime.autoRecall({ botId: "bot-h6", threadId: "t1", message: "好的", chatThreadIds: ["t1"] })).toBeNull();
    expect(fake.requests.length).toBe(0);
    expect(runtime.status().metrics.decisions["auto_recall:skipped"]).toBe(1);
  });

  it("auto-recall fires banks in parallel and skips failed banks while recording errors", async () => {
    let active = 0;
    let maxActive = 0;
    const server = createServer((req, res) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      req.resume();
      req.on("end", () => {
        setTimeout(() => {
          active -= 1;
          if (req.url?.includes("/mem-fail/")) {
            res.writeHead(500, { "content-type": "application/json" });
            res.end(JSON.stringify({ detail: "bank down" }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ results: [{ id: "r1", text: req.url?.includes("/mem-bot-h6/") ? "ok synthetic note" : "user synthetic note", type: "world" }] }));
        }, 80);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const runtime = createMemoryRuntime({
      dataDir,
      host: soloHost(),
      bots: () => [{ id: "bot-h6", memoryEnabled: true }],
      hindsight: { baseUrl: `http://127.0.0.1:${port}`, token: "test-token", autoRecallTimeoutMs: 1_500, requestTimeoutMs: 1_500 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
    });
    const started = Date.now();
    const result = await runtime.autoRecall({ botId: "bot-h6", threadId: "t1", message: "Parallel bank recall long enough", chatThreadIds: ["t1"] });
    const elapsed = Date.now() - started;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(maxActive).toBe(2);
    expect(elapsed).toBeLessThan(150);
    expect(result?.text).toContain("ok synthetic note");
    expect(runtime.status().metrics.httpCalls).toBe(2);
  });

  it("auto-recall timeout is bounded, returns null and records timeout metrics", async () => {
    const server = createServer((_req, _res) => { /* never respond */ });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const logs: string[] = [];
    const runtime = createMemoryRuntime({
      dataDir,
      host: soloHost(),
      bots: () => [{ id: "bot-h6", memoryEnabled: true }],
      hindsight: { baseUrl: `http://127.0.0.1:${port}`, token: "test-token", autoRecallTimeoutMs: 150, requestTimeoutMs: 150 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: (line) => logs.push(line),
    });
    const started = Date.now();
    const result = await runtime.autoRecall({ botId: "bot-h6", threadId: "t1", message: "Timeout test message long enough", chatThreadIds: ["t1"] });
    const elapsed = Date.now() - started;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(result).toBeNull();
    expect(elapsed).toBeGreaterThanOrEqual(120);
    expect(elapsed).toBeLessThan(800);
    expect(runtime.status().metrics.timeouts).toBeGreaterThan(0);
    expect(runtime.status().metrics.errors).toBeGreaterThan(0);
    expect(logs.some((line) => line.includes("timeout"))).toBe(true);
  });

  it("dead helper degrades tools with an explicit unavailable error and chat retain without throwing", async () => {
    const deadPort = await new Promise<number>((resolve) => {
      const probe = createServer();
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        const port = typeof address === "object" && address ? address.port : 0;
        probe.close(() => resolve(port));
      });
    });
    const runtime = createMemoryRuntime({
      dataDir,
      host: soloHost(),
      bots: () => [{ id: "bot-h6", memoryEnabled: true }],
      hindsight: { baseUrl: `http://127.0.0.1:${deadPort}`, token: "test-token", autoRecallTimeoutMs: 200, requestTimeoutMs: 200 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
    });
    const ctx = { botId: "bot-h6", threadId: "t1" };
    for (const result of [
      await runtime.remember({ content: "synthetic dead note" }, ctx),
      await runtime.recall({ query: "synthetic dead note" }, ctx),
      await runtime.reflect({ query: "synthetic dead note" }, ctx),
      await runtime.forget({ about: "synthetic dead note" }, ctx),
    ]) {
      expect(result.ok).toBe(false);
      expect(result.error).toContain("Hindsight memory is unavailable");
    }
    expect(await runtime.autoRecall({ botId: "bot-h6", threadId: "t1", message: "Synthetic message long enough", chatThreadIds: ["t1"] })).toBeNull();
    expect(await runtime.memoryPrompt({ botId: "bot-h6", threadId: "t1" })).toBe("");
    const chat = await runtime.retainChat({ botId: "bot-h6", threadId: "t1", messages: [{ messageId: "m1", role: "user", content: "synthetic message" }] });
    expect(chat.retained).toBe(0);
    expect(chat.error).toContain("Hindsight memory is unavailable");
    expect(runtime.status().metrics.errors).toBeGreaterThan(0);
  });

  it("lists and removes learned facts from the Hindsight user bank with suppression", async () => {
    const user = "user-p_runtime_test_person";
    fake.seedMemory(user, {
      id: "learned-mem",
      text: "Synthetic learned fact: likes yuzu",
      tags: ["scope:user", "kind:learned"],
      document_id: "learned:l1",
      metadata: { learned_id: "l1", bot_name: "Scout", learned_at: "2026-12-15T10:00:00.000Z" },
    });
    fake.seedDocument(user, { id: "learned:l1", original_text: "Synthetic learned fact: likes yuzu", tags: ["scope:user", "kind:learned"], created_at: "", updated_at: "", memory_unit_count: 1 });
    const runtime = make();
    const learned = await runtime.listLearned(user);
    expect(learned).toEqual([{ id: "l1", text: "Synthetic learned fact: likes yuzu", botName: "Scout", at: Date.parse("2026-12-15T10:00:00.000Z") }]);
    const removed = await runtime.removeLearned("l1", user);
    expect(removed.ok).toBe(true);
    expect(await runtime.listLearned(user)).toEqual([]);
    expect(fake.requests.filter((request) => request.method === "DELETE" && decodeURIComponent(request.path).includes("/documents/learned:l1")).length).toBe(1);
    expect(runtime.suppressed.matches("Synthetic learned fact: likes yuzu")).toBe(true);
    const blocked = await runtime.remember({ content: "Synthetic learned fact: likes yuzu", scope: "user" }, { botId: "bot-h6", threadId: "t1" });
    expect(blocked.ok).toBe(false);
    expect(blocked.blocked).toBe(true);
  });

  it("preferences supersede across bots and survive a runtime restart; disabled stays zero-call", async () => {
    const host: MemoryBankHost = {
      team: null,
      layer: (botId) => botId,
      memoryIds: (botId) => [botId],
      ownerOf: () => null,
    };
    const options = (fetch?: MemoryRuntimeOptions["fetch"]) => ({
      dataDir,
      host,
      bots: () => [{ id: "bot-a", memoryEnabled: true }, { id: "bot-b", memoryEnabled: true }],
      hindsight: { baseUrl: fake.baseUrl, token: fake.token, autoRecallTimeoutMs: 1_500, requestTimeoutMs: 1_500 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
      ...(fetch ? { fetch } : {}),
    });
    const runtime = createMemoryRuntime(options());
    const wroteA = await runtime.remember({ content: "饮食偏好：不吃香菜。", kind: "preference" }, { botId: "bot-a", threadId: "t-a" });
    expect(wroteA.ok).toBe(true);
    const wroteB = await runtime.remember({ content: "饮食偏好：现在吃香菜。", kind: "preference" }, { botId: "bot-b", threadId: "t-b" });
    expect(wroteB.ok).toBe(true);
    expect(wroteB.preference?.superseded).toEqual(["饮食偏好：不吃香菜。"]);
    await runtime.remember({ content: "回复语言：中文。", kind: "preference" }, { botId: "bot-a", threadId: "t-a" });
    await runtime.remember({ content: "回复语言：英文。", kind: "preference" }, { botId: "bot-b", threadId: "t-b" });

    const promptA = await runtime.memoryPrompt({ botId: "bot-a", threadId: "t-a" });
    expect(promptA).toContain("饮食偏好：现在吃香菜。");
    expect(promptA).toContain("回复语言：英文。");
    expect(promptA).not.toContain("不吃香菜");
    expect(promptA).not.toContain("回复语言：中文。");
    const autoB = await runtime.autoRecall({ botId: "bot-b", threadId: "t-b", message: "饮食 偏好 回复语言 香菜 英文", chatThreadIds: ["t-b"] });
    expect(autoB?.text).toContain("现在吃香菜");
    expect(autoB?.text).toContain("英文");
    expect(autoB?.text).not.toContain("不吃香菜");
    expect(autoB?.text).not.toContain("中文");

    const restarted = createMemoryRuntime(options());
    const promptRestarted = await restarted.memoryPrompt({ botId: "bot-b", threadId: "t-b" });
    expect(promptRestarted).toContain("饮食偏好：现在吃香菜。");
    expect(promptRestarted).toContain("回复语言：英文。");
    expect(promptRestarted).not.toContain("不吃香菜");
    expect(promptRestarted).not.toContain("回复语言：中文。");

    let disabledCalls = 0;
    const disabledRuntime = createMemoryRuntime(options(async (input, init) => {
      disabledCalls += 1;
      return fetch(input, init);
    }));
    const disabled = await disabledRuntime.remember({ content: "饮食偏好：不吃香菜。", kind: "preference" }, { botId: "bot-a", threadId: "t-a", memoryEnabled: false });
    expect(disabled).toMatchObject({ ok: false, disabled: true });
    expect(await disabledRuntime.memoryPrompt({ botId: "bot-a", threadId: "t-a", memoryEnabled: false })).toBe("");
    expect(await disabledRuntime.autoRecall({ botId: "bot-a", threadId: "t-a", message: "饮食偏好是什么？", chatThreadIds: ["t-a"], memoryEnabled: false })).toBeNull();
    expect(disabledCalls).toBe(0);
  });
});
