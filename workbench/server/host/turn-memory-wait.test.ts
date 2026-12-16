import { describe, expect, it } from "vitest";

import { createTurnMemoryWait } from "./turn-memory-wait.ts";

describe("turn memory wait budget", () => {
  it("returns fallbacks and aborts reads that never settle within the shared budget", async () => {
    const wait = createTurnMemoryWait(60);
    let aborts = 0;
    wait.signal.addEventListener("abort", () => { aborts += 1; }, { once: true });
    const prompt = new Promise<string>(() => {});
    const recall = new Promise<string>(() => {});
    const started = Date.now();
    const first = await wait.within(prompt, "");
    const second = await wait.within(recall, "");
    const elapsed = Date.now() - started;
    expect(first).toBe("");
    expect(second).toBe("");
    expect(wait.signal.aborted).toBe(true);
    expect(aborts).toBe(1);
    expect(elapsed).toBeGreaterThanOrEqual(45);
    expect(elapsed).toBeLessThan(400);
  });

  it("keeps fast values, treats rejection as empty, and does not abort them", async () => {
    const wait = createTurnMemoryWait(120);
    const prompt = Promise.resolve("### Core memory — mem-bot\nsynthetic note");
    const recall = Promise.reject(new Error("synthetic recall failure"));
    const started = Date.now();
    const [promptText, recalled] = await Promise.all([wait.within(prompt, ""), wait.within(recall, "")]);
    expect(promptText).toContain("synthetic note");
    expect(recalled).toBe("");
    expect(Date.now() - started).toBeLessThan(100);
    expect(wait.signal.aborted).toBe(false);
  });

  it("lets a healthy read finish inside the budget and keeps its value", async () => {
    const wait = createTurnMemoryWait(150);
    const started = Date.now();
    const recalled = await wait.within(new Promise<string>((resolve) => setTimeout(() => resolve("Recalled for this message"), 40)), "");
    expect(recalled).toContain("Recalled for this message");
    expect(Date.now() - started).toBeLessThan(140);
    expect(wait.signal.aborted).toBe(false);
  });

  it("shares one deadline between sequential waits, so two slow reads cost one budget", async () => {
    const wait = createTurnMemoryWait(80);
    const started = Date.now();
    expect(await wait.within(new Promise<string>(() => {}), "")).toBe("");
    expect(await wait.within(new Promise<string>(() => {}), "")).toBe("");
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(65);
    expect(elapsed).toBeLessThan(300);
  });
});
