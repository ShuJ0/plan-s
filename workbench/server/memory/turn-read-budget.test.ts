import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryRuntime } from "./runtime.ts";
import type { MemoryBankHost } from "./policy.ts";
import { createTurnMemoryWait } from "../host/turn-memory-wait.ts";

function soloHost(): MemoryBankHost {
  return {
    team: { id: "team-turn-budget-test" },
    layer: (botId) => botId,
    memoryIds: (botId) => [botId],
    ownerOf: () => "p_turn_budget",
    hasAboutMe: () => true,
  };
}

describe("turn-scoped memory reads with a hanging helper", () => {
  let dataDir: string;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "memory-turn-budget-"));
    server = createServer((_req, _res) => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dataDir, { recursive: true, force: true });
  });

  function runtimeWith(timeoutMs: number, logs: string[] = []) {
    return createMemoryRuntime({
      dataDir,
      host: soloHost(),
      bots: () => [{ id: "bot-turn", memoryEnabled: true }],
      hindsight: { baseUrl, token: "turn-budget-token", autoRecallTimeoutMs: timeoutMs, requestTimeoutMs: timeoutMs },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: (line) => logs.push(line),
    });
  }

  it("bounds a hanging helper by the turn budget, aborts the reads and records timeouts", async () => {
    const logs: string[] = [];
    const runtime = runtimeWith(2_500, logs);
    const wait = createTurnMemoryWait(80);
    const started = Date.now();
    const promptTask = runtime.memoryPrompt({ botId: "bot-turn", threadId: "t1", signal: wait.signal });
    const recallTask = runtime.autoRecall({ botId: "bot-turn", threadId: "t1", message: "还记得我们讨论过什么吗？", chatThreadIds: ["t1"], signal: wait.signal });
    const [promptText, recalled] = await Promise.all([wait.within(promptTask, ""), wait.within(recallTask, null)]);
    const elapsed = Date.now() - started;
    expect(promptText).toBe("");
    expect(recalled).toBeNull();
    expect(wait.signal.aborted).toBe(true);
    expect(elapsed).toBeLessThan(600);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runtime.status().metrics.timeouts).toBeGreaterThan(0);
    expect(logs.some((line) => line.includes("decision=timeout"))).toBe(true);
  });

  it("reports a hanging helper's memory tools as explicitly unavailable after their own timeout", async () => {
    const runtime = runtimeWith(80);
    const ctx = { botId: "bot-turn", threadId: "t1" };
    const recall = await runtime.recall({ query: "synthetic hanging helper query" }, ctx);
    expect(recall.ok).toBe(false);
    expect(recall.error).toContain("Hindsight memory is unavailable");
    const searched = await runtime.sessionSearch({ query: "synthetic hanging helper query" }, ctx);
    expect(searched.ok).toBe(false);
    expect(searched.error).toContain("Hindsight memory is unavailable");
  });
});
