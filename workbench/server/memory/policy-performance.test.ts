import { afterEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertScopeIntegrity,
  botMemoryScope,
  createTurnMemoryScope,
  memoryTagGroups,
  userScope,
  type MemoryBankHost,
} from "./policy.ts";

const serverRoot = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");

function productionServerFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === "memory" || entry.name === "testing" || entry.name === "node_modules") continue;
      productionServerFiles(join(dir, entry.name), out);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
    out.push(join(dir, entry.name));
  }
  return out;
}

describe("policy performance and purity", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("keeps the full turn policy computation pure, lightweight and network-free", () => {
    let networkCalls = 0;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("policy must not call fetch");
    }) as typeof fetch;
    const host: MemoryBankHost = {
      team: { id: "team-1" },
      layer: (botId, threadId) => (threadId === "room" ? `${botId}--room-r1` : botId),
      memoryIds: (botId, threadId) => (threadId === "room" ? [`${botId}--room-r1`, botId] : [botId]),
      ownerOf: () => null,
    };
    const iterations = 10_000;
    const started = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      const threadId = i % 2 === 0 ? "room" : `t-${i % 16}`;
      const scope = createTurnMemoryScope(host, "scout", threadId, true);
      const groups = memoryTagGroups({ threadId, chatThreadIds: [threadId, "t-other"] });
      assertScopeIntegrity(botMemoryScope());
      assertScopeIntegrity(userScope());
      if (!scope.writeBank || scope.readBanks.length === 0 || groups.length === 0) throw new Error("unexpected empty policy output");
    }
    const elapsed = performance.now() - started;
    const perIterationUs = (elapsed * 1000) / iterations;
    console.log(
      `policy microbench: iterations=${iterations} elapsed_ms=${elapsed.toFixed(2)} us_per_iteration=${perIterationUs.toFixed(2)} network_calls=${networkCalls}`,
    );
    expect(networkCalls).toBe(0);
    expect(elapsed).toBeLessThan(1_000);
  });

  it("imports no networking, filesystem or process modules in policy.ts", () => {
    const source = readFileSync(new URL("./policy.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["'](?:node:)?(?:http|https|net|dns|fs|child_process|worker_threads)["']/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  it("is imported only by the 2a wiring modules, and no deleted legacy memory module remains imported", () => {
    const files = productionServerFiles(serverRoot);
    const importPattern = /(?:from\s+|import\s*\()\s*["'][^"']*(?:^|\/)memory\/[^"']*["']/;
    const importers = files.filter((file) => importPattern.test(readFileSync(file, "utf8"))).map((file) => relative(serverRoot, file).split("\\").join("/"));
    console.log(`runtime import guard: files_scanned=${files.length} memory_adapter_importers=${importers.length}`);
    expect(files.length).toBeGreaterThan(500);
    for (const required of ["index.ts", "host/turn-runner.ts", "host/room-turn-runner.ts", "routes/bot-memory.ts", "routes/internal/tools.ts", "routes/internal/checks.ts", "drivers/agents-catalog.ts", "drivers/agents-tool-groups.ts"]) {
      expect(importers, required).toContain(required);
    }
    const legacyImport = /from\s+["'][^"']*(?:memory-store|memory-journal|memory-upkeep|memory-capture|memory-dream|memory-tidy|memory-organize|memory-forget|memory-move|memory-fact-checks|profile-learned|about-me|recall|recall-disclosure|thread-notes|message-db-memory-index|person-preference|memory-search-text)\.ts["']/;
    const legacy = files.filter((file) => legacyImport.test(readFileSync(file, "utf8"))).map((file) => relative(serverRoot, file).split("\\").join("/"));
    expect(legacy).toEqual([]);
  });

  it("keeps legacy model-facing FTS recall and legacy About-me prompt injection out of production", () => {
    const files = productionServerFiles(serverRoot).map((file) => ({ file, rel: relative(serverRoot, file).split("\\").join("/"), source: readFileSync(file, "utf8") }));
    const legacyRecall = files.filter(({ source }) => /\b(?:recallMessages|recentMessages)\b/.test(source)).map(({ rel }) => rel);
    expect(legacyRecall).toEqual([]);
    const allowedFts = new Set(["message-db.ts", "message-db-sql.ts", "message-search-query.ts", "message-search-worker.ts", "message-search.worker.ts", "routes/threads-service.ts"]);
    const modelFts = files.filter(({ rel, source }) => !allowedFts.has(rel) && !rel.startsWith("email/") && /\bsearchMessages(?:Async)?\b/.test(source)).map(({ rel }) => rel);
    expect(modelFts).toEqual([]);
    const systemPrompt = readFileSync(join(serverRoot, "system-prompt.ts"), "utf8");
    expect(systemPrompt).not.toMatch(/profile\??\.aboutMe/);
    expect(systemPrompt).toContain("Hindsight user bank");
  });
});
