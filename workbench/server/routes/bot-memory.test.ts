import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBotMemoryRoutes } from "./bot-memory.ts";
import { dispatchRoutes } from "./table.ts";
import { createMemoryRuntime } from "../memory/runtime.ts";
import type { MemoryBankHost } from "../memory/policy.ts";
import { startFakeHindsight, type FakeHindsight } from "../testing/fake-hindsight.ts";

const auth = { kind: "loopback", scopes: ["admin"] } as never;

function host(): MemoryBankHost {
  return { team: { id: "team-route-test" }, layer: (botId) => botId, memoryIds: (botId) => [botId], ownerOf: () => "p_route", hasAboutMe: () => true };
}

describe("Hindsight memory routes", () => {
  let fake: FakeHindsight;
  let dataDir: string;
  let runtime: ReturnType<typeof createMemoryRuntime>;
  let routes: ReturnType<typeof createBotMemoryRoutes>;
  let mineLayer: string | null = null;
  let learnedBank = "user-owner";

  beforeEach(async () => {
    fake = await startFakeHindsight();
    dataDir = mkdtempSync(join(tmpdir(), "memory-routes-"));
    runtime = createMemoryRuntime({
      dataDir,
      host: host(),
      bots: () => [{ id: "scout", memoryEnabled: true }],
      hindsight: { baseUrl: fake.baseUrl, token: fake.token, requestTimeoutMs: 3_000 },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
    });
    mineLayer = null;
    learnedBank = "user-owner";
    routes = createBotMemoryRoutes({
      bot: (id) => (id === "scout" ? { id, memoryEnabled: true } : undefined),
      memoryRuntime: runtime,
      ownLayer: () => mineLayer,
      learnedBank: () => learnedBank,
    });
  });

  afterEach(async () => {
    await fake.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function call(method: string, path: string, body?: unknown) {
    const url = new URL(path, "http://localhost");
    let status = 0;
    let payload: unknown;
    let raw: string | Buffer | undefined;
    const headers: Record<string, string> = {};
    const res = {
      headersSent: false,
      writableEnded: false,
      writeHead(code: number, values: Record<string, string>) { status = code; Object.assign(headers, values); this.headersSent = true; },
      end(data?: string | Buffer) { raw = data; this.writableEnded = true; },
    };
    const json = ((_res: unknown, code: number, value: unknown) => { status = code; payload = value; (res as { headersSent?: boolean }).headersSent = true; }) as never;
    const ctx = {
      req: {} as never, res: res as never, url, path: url.pathname, method, auth, json,
      readBody: (async () => body) as never,
    };
    const handled = await dispatchRoutes(routes, ctx as never);
    return { handled, status, body: payload, raw, headers };
  }

  it("serves overview, status, Core Page refresh, facts and documents CRUD", async () => {
    const bank = "mem-scout";
    fake.seedMemory(bank, { id: "m1", text: "Synthetic lime tea", tags: ["scope:bot"], document_id: "notes" });
    fake.seedPage(bank, { name: "Core memory", tags: ["scope:bot"], body: "- lime tea" });

    const overview = await call("GET", "/api/bots/scout/memory");
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      botId: "scout", bank, backend: "hindsight", memoryEnabled: true, configured: true,
      health: { ok: true, status: "ok" },
      counts: { memories: 1, invalidated: 0, documents: 1 },
      corePage: { body: "- lime tea" },
    });

    const status = await call("GET", "/api/bots/scout/memory/status");
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ bank, backend: "hindsight", health: { ok: true } });

    const refreshed = await call("POST", "/api/bots/scout/memory/core/refresh");
    expect(refreshed.status).toBe(200);
    expect((refreshed.body as { corePage: { body: string } }).corePage.body).toContain("Synthetic lime tea");

    const items = await call("GET", "/api/bots/scout/memory/items?q=lime");
    expect(items.status).toBe(200);
    expect((items.body as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual(["m1"]);

    const invalidated = await call("PATCH", "/api/bots/scout/memory/items/m1", { state: "invalidated" });
    expect(invalidated.status).toBe(200);
    expect((invalidated.body as { item: { state: string } }).item.state).toBe("invalidated");
    const restored = await call("PATCH", "/api/bots/scout/memory/items/m1", { state: "valid" });
    expect((restored.body as { item: { state: string } }).item.state).toBe("valid");

    const edited = await call("PUT", "/api/bots/scout/memory/items/m1", { text: "Synthetic black tea" });
    expect(edited.status).toBe(200);
    expect((edited.body as { item: { text: string } }).item.text).toBe("Synthetic black tea");

    const created = await call("POST", "/api/bots/scout/memory/documents", { documentId: "handover", text: "Synthetic handover" });
    expect(created.status).toBe(201);
    const listed = await call("GET", "/api/bots/scout/memory/documents?q=handover");
    expect((listed.body as { items: Array<{ id: string }> }).items.map((doc) => doc.id)).toEqual(["handover"]);
    const document = await call("GET", "/api/bots/scout/memory/documents/handover");
    expect((document.body as { document: { text: string } }).document.text).toBe("Synthetic handover");
    const saved = await call("PUT", "/api/bots/scout/memory/documents/handover", { text: "Synthetic handover v2" });
    expect((saved.body as { document: { text: string } }).document.text).toBe("Synthetic handover v2");
    const deletedDoc = await call("DELETE", "/api/bots/scout/memory/documents/handover");
    expect(deletedDoc.status).toBe(200);

    const deletedItem = await call("DELETE", "/api/bots/scout/memory/items/m1");
    expect(deletedItem.status).toBe(200);
    expect(fake.memory(bank, "m1")?.state).toBe("invalidated");
  });

  it("exports a zip and imports base64 archives", async () => {
    fake.seedMemory("mem-scout", { id: "m1", text: "Synthetic lime tea", tags: ["scope:bot"], document_id: "notes" });
    const exported = await call("GET", "/api/bots/scout/memory/export");
    expect(exported.status).toBe(200);
    expect(Buffer.from(exported.raw!).toString("utf8")).toContain("PK-fake-hindsight-export");
    expect(exported.headers["content-type"]).toBe("application/zip");

    const imported = await call("POST", "/api/bots/scout/memory/import", { archiveBase64: Buffer.from("PK-import").toString("base64"), documentConflict: "skip" });
    expect(imported.status).toBe(200);
    expect(imported.body).toEqual({ operationId: "import-mem-scout", status: "completed" });
  });

  it("serves About me and learned facts from the user bank and removes a learned fact", async () => {
    const about = await call("GET", "/api/profile/about-me");
    expect(about.status).toBe(200);
    expect(about.body).toEqual({ aboutMe: "" });
    const saved = await call("PUT", "/api/profile/about-me", { aboutMe: "Synthetic About me" });
    expect(saved.body).toEqual({ aboutMe: "Synthetic About me" });
    expect(fake.documents("user-owner").some((doc) => doc.id === "about-me")).toBe(true);

    fake.seedMemory("user-owner", {
      id: "learned-1", text: "Synthetic learned fact", tags: ["scope:user", "kind:learned"],
      document_id: "learned:l1", metadata: { learned_id: "l1", bot_name: "Scout", learned_at: "2026-12-16T09:00:00.000Z" },
    });
    const listed = await call("GET", "/api/profile/learned");
    expect((listed.body as { learned: Array<{ id: string }> }).learned.map((fact) => fact.id)).toEqual(["l1"]);
    const removed = await call("POST", "/api/profile/learned/l1/remove");
    expect(removed.status).toBe(200);
    expect((removed.body as { learned: unknown[] }).learned).toEqual([]);
    expect(fake.documents("user-owner").some((doc) => doc.id === "learned:l1")).toBe(false);
  });

  it("keeps the person's own layer behind the mine permission and no longer serves legacy memory routes", async () => {
    const denied = await call("GET", "/api/bots/scout/memory/mine");
    expect(denied.status).toBe(404);
    mineLayer = "scout--member-p_route";
    fake.seedMemory("mem-scout--member-p_route", { id: "mine-1", text: "Synthetic own layer fact", tags: ["scope:bot"], document_id: "own" });
    const allowed = await call("GET", "/api/bots/scout/memory/mine");
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ bank: "mem-scout--member-p_route", counts: { memories: 1, documents: 1 } });

    for (const [method, path] of [
      ["PUT", "/api/bots/scout/memory"],
      ["GET", "/api/bots/scout/memory/file"],
      ["GET", "/api/bots/scout/memory/journal"],
      ["GET", "/api/bots/scout/memory/upkeep"],
      ["POST", "/api/bots/scout/memory/tidy"],
      ["POST", "/api/bots/scout/memory/reviewed"],
      ["GET", "/api/bots/scout/memory/mine/file"],
      ["GET", "/api/bots/scout/memory/thread/t1"],
    ] as const) {
      const legacy = await call(method, path);
      expect(legacy.handled, `${method} ${path}`).toBe(false);
    }
  });

  it("returns 404 for an unknown bot and handles disabled Hindsight without throwing", async () => {
    expect((await call("GET", "/api/bots/unknown/memory")).status).toBe(404);
    const plain = { configured: false, client: null, admin: null, suppressed: runtime.suppressed, status: () => runtime.status(), readUserText: async () => "", writeUserDocument: async () => false, listLearned: async () => [], removeLearned: async () => ({ ok: false, error: "unconfigured", learned: [], aboutMe: "" }) } as never;
    const offline = createBotMemoryRoutes({ bot: (id) => (id === "scout" ? { id } : undefined), memoryRuntime: plain });
    const ctx = (path: string) => {
      const url = new URL(path, "http://localhost");
      let status = 0; let payload: unknown;
      const res = { headersSent: false, writableEnded: false, writeHead() {}, end() {} };
      const json = ((_res: unknown, code: number, value: unknown) => { status = code; payload = value; res.headersSent = true; }) as never;
      return { ctx: { req: {} as never, res: res as never, url, path: url.pathname, method: "GET", auth, json, readBody: async () => ({}) as never } as never, get: () => ({ status, body: payload }) };
    };
    const probe = ctx("/api/bots/scout/memory");
    await dispatchRoutes(offline, probe.ctx);
    expect(probe.get()).toMatchObject({ status: 200, body: { configured: false, health: { ok: false }, counts: { memories: 0, invalidated: 0, documents: 0 }, corePage: null } });
  });

  it("returns a clear healthy-down overview while the helper is unavailable and recovers to ready", async () => {
    const bank = "mem-scout";
    fake.seedMemory(bank, { id: "m1", text: "Synthetic lime tea", tags: ["scope:bot"], document_id: "notes" });
    fake.seedPage(bank, { name: "Core memory", tags: ["scope:bot"], body: "- lime tea" });
    let offline = true;
    const offlineDir = mkdtempSync(join(tmpdir(), "memory-routes-offline-"));
    const flaky = createMemoryRuntime({
      dataDir: offlineDir,
      host: host(),
      bots: () => [{ id: "scout", memoryEnabled: true }],
      hindsight: { baseUrl: fake.baseUrl, token: fake.token, requestTimeoutMs: 3_000 },
      fetch: async (input, init) => {
        if (offline) throw new TypeError("fetch failed");
        return fetch(input, init);
      },
      now: () => new Date("2026-12-16T10:00:00.000Z"),
      log: () => {},
    });
    routes = createBotMemoryRoutes({
      bot: (id) => (id === "scout" ? { id, memoryEnabled: true } : undefined),
      memoryRuntime: flaky,
      ownLayer: () => mineLayer,
      learnedBank: () => learnedBank,
    });
    try {
      const down = await call("GET", "/api/bots/scout/memory");
      expect(down.status).toBe(200);
      expect(down.body).toMatchObject({
        configured: true, health: { ok: false },
        counts: { memories: 0, invalidated: 0, documents: 0 }, corePage: null,
      });
      expect((down.body as { health: { error: string } }).health.error).toContain("Hindsight memory is unavailable");

      const status = await call("GET", "/api/bots/scout/memory/status");
      expect(status.status).toBe(200);
      expect(status.body).toMatchObject({ health: { ok: false } });
      expect((status.body as { health: { error: string } }).health.error).toContain("Hindsight memory is unavailable");

      offline = false;
      const recovered = await call("GET", "/api/bots/scout/memory");
      expect(recovered.status).toBe(200);
      expect(recovered.body).toMatchObject({
        configured: true, health: { ok: true, status: "ok" },
        counts: { memories: 1, invalidated: 0, documents: 1 }, corePage: { body: "- lime tea" },
      });
    } finally {
      rmSync(offlineDir, { recursive: true, force: true });
    }
  });
});
