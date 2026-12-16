// The memory page in a real browser against a real server while Hindsight is unreachable, then after it returns.
// Runs where a Chromium, playwright-core and a Vite build are named:
//   OMB_UI_CHROMIUM=<chrome or headless shell> OMB_UI_PLAYWRIGHT_CORE=<playwright-core dir> OMB_UI_DIST=<vite build dir>
//   [OMB_UI_SHOTS=<folder for screenshots>] [OMB_UI_REPORT=<path for the raw report>] vitest run server/memory-health.ui.e2e.test.ts
import { createRequire } from "node:module";
import { createServer, request, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { startFakeHindsight, type FakeHindsight } from "./testing/fake-hindsight.ts";

const { OMB_UI_CHROMIUM: chromiumPath, OMB_UI_PLAYWRIGHT_CORE: playwrightPath, OMB_UI_DIST: dist } = process.env;
const shots = process.env.OMB_UI_SHOTS ?? join(process.cwd(), "docs", "screenshots", "memory-health");
const reportPath = process.env.OMB_UI_REPORT;
const ready = Boolean(chromiumPath && playwrightPath && dist);

let fake: FakeHindsight;
let fixture: Awaited<ReturnType<typeof launchVerificationServer>>;
let browser: any;
let proxyPort: number;
let proxy: Server | null = null;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

async function startProxy(port: number, upstreamBase: string): Promise<Server> {
  const target = new URL(upstreamBase);
  const server = createServer((req, res) => {
    const upstream = request({
      hostname: target.hostname,
      port: Number(target.port),
      path: req.url,
      method: req.method,
      headers: req.headers,
    }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end('{"detail":"proxy unavailable"}');
    });
    req.pipe(upstream);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return server;
}

beforeAll(async () => {
  if (!ready) return;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fake = await startFakeHindsight();
  proxyPort = await freePort();
  fixture = await launchVerificationServer({
    ...process.env,
    OMB_HINDSIGHT_URL: `http://127.0.0.1:${proxyPort}`,
    OMB_HINDSIGHT_TOKEN: fake.token,
    OMB_HINDSIGHT_HELPER_DISABLE: "1",
  }, undefined, undefined, undefined, undefined, undefined, [], undefined, dist);
  const { chromium } = createRequire(join(playwrightPath!, "package.json"))("playwright-core");
  browser = await chromium.launch({ executablePath: chromiumPath, headless: true, args: ["--use-mock-keychain"] });
  mkdirSync(shots, { recursive: true });
}, 90_000);

afterAll(async () => {
  await browser?.close();
  if (proxy) await new Promise<void>((resolve) => proxy!.close(() => resolve()));
  await fixture?.close();
  await fake?.stop();
  vi.restoreAllMocks();
});

it.skipIf(!ready)("shows a clear unavailable state while Hindsight is unreachable and returns to ready after refresh", async () => {
  const url = fixture.info.url;
  const headers = { "content-type": "application/json", origin: url };
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  await api("PATCH", "/api/config", { language: "en" });
  const created = await runControlOmb(["new-bot", "--name", "Scout", "--url", url]) as { bot: { id: string } };
  const botId = created.bot.id;
  await api("PATCH", `/api/bots/${botId}`, { welcomed: true });
  fake.seedMemory(`mem-${botId}`, { id: "m1", text: "Synthetic lime tea fact", tags: ["scope:bot"], document_id: "notes" });
  fake.seedPage(`mem-${botId}`, { name: "Core memory", tags: ["scope:bot"], body: "- Synthetic lime tea" });

  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 }, deviceScaleFactor: 1 });
  page.on("dialog", (dialog: any) => dialog.accept());
  const shot = async (name: string) => {
    await page.evaluate(`(() => {
      document.querySelectorAll("[data-memory-core-body], [data-memory-item] p, [data-memory-doc] .truncate").forEach((el) => { el.textContent = "●●●● synthetic redacted ●●●●"; });
    })()`);
    await page.screenshot({ path: join(shots, name), fullPage: true });
  };
  try {
    await page.addInitScript(`localStorage.setItem('omb-advanced-mode','1');localStorage.setItem('omb-analytics-opt-out','1');localStorage.setItem('omb-email-gate','skipped');localStorage.setItem('grok-move-2026-11','1');localStorage.setItem('teams-2026-11b','1');localStorage.setItem('modelgo-offer-2026-11','1');localStorage.setItem('whats-new-2026-11b','1');localStorage.setItem('whats-new-2026-11c','1');localStorage.setItem('whats-new-2026-12','1');localStorage.setItem('modelgo-offer-2026-12','1');window.confirm=()=>true;`);
    await page.goto(url);
    await page.getByText("Scout", { exact: true }).first().waitFor({ timeout: 30_000 });
    const skipTour = page.getByRole("button", { name: "Skip tour" });
    if (await skipTour.isVisible().catch(() => false)) await skipTour.click();
    await page.getByText("Scout", { exact: true }).first().click();
    await page.getByRole("button", { name: "Open Scout's profile" }).first().click();
    const memorySection = page.locator('[data-bot-settings-section="memory"]');
    await memorySection.locator("button").first().waitFor({ timeout: 20_000 });
    if (await memorySection.locator("button").first().getAttribute("aria-expanded") !== "true") {
      await memorySection.locator("button").first().click();
    }
    const badge = page.locator("[data-memory-health]");
    await badge.waitFor({ state: "visible", timeout: 20_000 });
    await expect.poll(() => badge.getAttribute("data-memory-health"), { timeout: 20_000 }).toBe("down");
    await expect.poll(() => badge.textContent(), { timeout: 5_000 }).toContain("Hindsight unavailable");
    const alert = page.locator('[data-memory-unavailable][role="alert"]');
    await alert.waitFor({ state: "visible", timeout: 10_000 });
    expect(await alert.textContent()).toContain("Hindsight memory service is unavailable");
    expect(await memorySection.locator("[data-memory-core-unavailable]").textContent()).toContain("Hindsight memory service is unavailable");
    const downText = await memorySection.innerText();
    expect(downText).not.toContain("Checking…");
    expect(downText).not.toContain("fetch failed");
    const downOverview = await api("GET", `/api/bots/${botId}/memory`);
    expect(downOverview.status).toBe(200);
    expect(downOverview.body.health).toMatchObject({ ok: false });
    expect(String(downOverview.body.health.error)).toContain("Hindsight memory is unavailable");
    await shot("helper-unavailable.png");
    const downState = {
      healthAttr: await badge.getAttribute("data-memory-health"),
      healthText: await badge.textContent(),
      alertText: await alert.textContent(),
      coreUnavailableText: await memorySection.locator("[data-memory-core-unavailable]").textContent(),
      showsChecking: downText.includes("Checking…"),
      showsRawFetchFailed: downText.includes("fetch failed"),
      screenshot: "helper-unavailable.png",
    };

    proxy = await startProxy(proxyPort, fake.baseUrl);
    await page.locator('[data-memory-action="refresh-memory"]').click();
    await expect.poll(() => badge.getAttribute("data-memory-health"), { timeout: 30_000 }).toBe("ok");
    await expect.poll(() => badge.textContent(), { timeout: 5_000 }).toContain("Hindsight ready");
    await expect.poll(() => page.locator("[data-memory-unavailable]").count(), { timeout: 10_000 }).toBe(0);
    await expect.poll(() => page.locator("[data-memory-core-body]").textContent(), { timeout: 20_000 }).toContain("Synthetic lime tea");
    await expect.poll(() => page.locator('[data-memory-item="m1"]').textContent(), { timeout: 20_000 }).toContain("Synthetic lime tea fact");
    const upOverview = await api("GET", `/api/bots/${botId}/memory`);
    expect(upOverview.status).toBe(200);
    expect(upOverview.body.health).toMatchObject({ ok: true, status: "ok" });
    expect(upOverview.body.counts).toMatchObject({ memories: 1, documents: 1 });
    await shot("helper-recovered.png");
    const upState = {
      healthAttr: await badge.getAttribute("data-memory-health"),
      healthText: await badge.textContent(),
      coreBody: await page.locator("[data-memory-core-body]").textContent(),
      factText: await page.locator('[data-memory-item="m1"]').textContent(),
      screenshot: "helper-recovered.png",
    };
    if (reportPath) {
      const sanitize = (value: unknown): unknown => JSON.parse(JSON.stringify(value).split(botId).join("synthetic-bot")) as unknown;
      mkdirSync(join(reportPath, ".."), { recursive: true });
      writeFileSync(reportPath, JSON.stringify(sanitize({
        version: 1, ticket: 253, ranAt: new Date().toISOString(), headless: true, desktopVisibleWindowOperations: 0,
        scenario: "real built server + real built UI + headless Chromium + loopback Hindsight-compatible fixture behind a controllable proxy",
        checks: {
          helperUnavailableShown: downState.healthAttr === "down" && downState.healthText?.includes("Hindsight unavailable"),
          noInfiniteChecking: !downState.showsChecking,
          noRawFetchFailedOnly: !downState.showsRawFetchFailed,
          recoveryReadyAfterRefresh: upState.healthAttr === "ok" && upState.healthText?.includes("Hindsight ready"),
        },
        details: {
          botId: "synthetic-bot",
          down: { ...downState, overview: downOverview },
          up: { ...upState, overview: upOverview },
        },
      }), null, 2) + "\n", { mode: 0o644 });
    }
  } finally {
    await page.close();
  }
}, 180_000);
