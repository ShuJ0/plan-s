import { describe, expect, it } from "vitest";

import { COLD_AFTER_MS, type MethodCard } from "../shared/methods.ts";
import { buildMethodShelf, buildMethodSkillMd, createMethodShelf, proposeMethodName, skillSourceLabel, type MethodShelfSources } from "./methods.ts";
import type { Recipe } from "./saved-steps/rules.ts";
import type { Routine, RoutineRun } from "./routines.ts";
import type { PublishedPageRecord } from "./pages/store.ts";

const NOW = Date.UTC(2026, 11, 15, 0, 0, 0);
const OLD = NOW - COLD_AFTER_MS - 1;
const RECENT = NOW - 1_000;

const routine = (over: Partial<Routine> = {}): Routine => ({
  id: "routine-1", name: "Morning brief", prompt: "Send the morning brief.", target: "bot", botId: "b1",
  runOn: "maus", enabled: true, schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] },
  durationMinutes: 10, nextRunAt: null, createdAt: 1, updatedAt: 2, ...over,
}) as Routine;

const run = (over: Partial<RoutineRun>): RoutineRun => ({
  id: "run-1", routineId: "routine-1", routineName: "Morning brief", target: "bot", botId: "b1", runOn: "maus",
  scheduledFor: 1, status: "completed", manual: true, createdAt: 1, ...over,
}) as RoutineRun;

const recipe: Recipe = {
  id: "recipe-1", key: "open notes", request: "open notes", createdAt: 1, lastUsedAt: OLD,
  steps: [{ tool: "launch_app", args: { name: "Notes" }, app: { name: "Notes" } }],
};

const page: PublishedPageRecord = {
  pageId: "abcdefghijklmnopqrstuvwxyz", url: "https://abcdefghijklmnopqrstuvwxyz.mausbot.page/", title: "Weekly report",
  botId: "b1", source: "report.html", cards: [], createdAt: 1, updatedAt: RECENT,
};

const sources = (over: Partial<MethodShelfSources> = {}): MethodShelfSources => ({
  skills: [
    { name: "standup", description: "Writes the weekly standup note.", source: "learn:conversation", importedAt: new Date(RECENT).toISOString() },
    { name: "order-audit", description: "Audits an order.", source: "github:owner/repo", importedAt: new Date(OLD).toISOString() },
  ],
  burgers: [{ name: "invoice-check", summary: "Checks an invoice.", savedAt: new Date(RECENT).toISOString() }],
  recipes: [recipe],
  routines: [routine()],
  runs: [run({ createdAt: RECENT, startedAt: RECENT })],
  pages: [page],
  now: NOW,
  ...over,
});

const card = (methods: MethodCard[], handle: string) => methods.find((method) => method.handle === handle)!;

describe("the Method shelf reads the five existing stores", () => {
  it("lists skills, saved Skill Burgers, saved steps, automations and published apps with source and last use", () => {
    const built = buildMethodShelf(sources());
    expect(built.snapshot.methods.map((method) => method.handle).sort()).toEqual([
      "burger:invoice-check", "published-app:abcdefghijklmnopqrstuvwxyz", "routine:routine-1", "saved-step:recipe-1", "skill:order-audit", "skill:standup",
    ]);
    expect(card(built.snapshot.methods, "skill:standup")).toMatchObject({ kind: "skill", source: "made", lastUsedAt: RECENT, cold: false });
    expect(card(built.snapshot.methods, "skill:order-audit")).toMatchObject({ kind: "skill", source: "imported", lastUsedAt: OLD, cold: true });
    expect(card(built.snapshot.methods, "burger:invoice-check")).toMatchObject({ kind: "burger", source: "made", lastUsedAt: RECENT, cold: false });
    expect(card(built.snapshot.methods, "saved-step:recipe-1")).toMatchObject({ kind: "saved-step", source: "learned", lastUsedAt: OLD, cold: true });
    expect(card(built.snapshot.methods, "routine:routine-1")).toMatchObject({ kind: "routine", source: "made", lastUsedAt: RECENT, cold: false });
    expect(card(built.snapshot.methods, "published-app:abcdefghijklmnopqrstuvwxyz")).toMatchObject({ kind: "published-app", source: "made", lastUsedAt: RECENT, cold: false });
    expect(built.snapshot.coldCount).toBe(2);
    expect(built.snapshot.coldAfterMs).toBe(COLD_AFTER_MS);
  });

  it("does not list disabled skills or duplicate a saved Skill Burger as an ordinary skill", () => {
    const built = buildMethodShelf(sources({
      skills: [
        { name: "disabled-skill", description: "Off", source: "learn:conversation", enabled: false, importedAt: new Date(RECENT).toISOString() },
        { name: "invoice-check", description: "Same one from the skills list", source: "skill-burger:b1", importedAt: new Date(RECENT).toISOString() },
      ],
    }));
    expect(built.snapshot.methods.map((method) => method.handle)).not.toContain("skill:disabled-skill");
    expect(built.snapshot.methods.map((method) => method.handle)).not.toContain("skill:invoice-check");
    expect(built.snapshot.methods.map((method) => method.handle)).toContain("burger:invoice-check");
  });

  it("carries all five stores into the bot's chat-by-name prompt", () => {
    const prompt = buildMethodShelf(sources()).prompt;
    expect(prompt).toContain("Method shelf");
    expect(prompt).toContain("standup (skill, /standup)");
    expect(prompt).toContain('invoice-check (multi-step skill, /invoice-check)');
    expect(prompt).toContain("run_workflow");
    expect(prompt).toContain("recipe-1 (saved steps");
    expect(prompt).toContain('trigger action=run_now trigger_id="routine-1"');
    expect(prompt).toContain("Weekly report (published app)");
    expect(prompt).not.toContain("preview board");
  });

  it("maps skill sources to the three labels as the store records them", () => {
    expect(skillSourceLabel("learn:conversation")).toBe("made");
    expect(skillSourceLabel("github:owner/repo")).toBe("imported");
    expect(skillSourceLabel("local-folder")).toBe("imported");
  });

  it("cold filter returns only cold cards and never deletes anything", () => {
    const calls: string[] = [];
    const shelf = createMethodShelf({
      skills: () => sources().skills, burgers: () => sources().burgers, recipes: () => sources().recipes,
      routines: () => sources().routines, runs: () => sources().runs, pages: () => sources().pages,
      touchSkill: (botId, name) => calls.push(`skill:${botId}:${name}`),
      touchBurger: (name) => calls.push(`burger:${name}`),
      touchRecipe: (botId, id) => calls.push(`recipe:${botId}:${id}`),
      touchPage: (id) => calls.push(`page:${id}`),
      runRoutine: (id) => run({ id: "run-new", routineId: id, createdAt: RECENT }),
      now: () => NOW,
    });
    const all = shelf.list("b1");
    const cold = shelf.list("b1", { coldOnly: true });
    expect(all.methods).toHaveLength(6);
    expect(cold.methods.map((method) => method.handle).sort()).toEqual(["saved-step:recipe-1", "skill:order-audit"]);
    expect(cold.coldCount).toBe(2);
    expect(calls).toEqual([]);
    // Listing again still sees every card: the shelf is read-only and does no automatic deletion.
    expect(shelf.list("b1").methods).toHaveLength(6);
  });

  it("invokes each kind by its handle without opening a preview board and touches only that store's last-used field", () => {
    const touched: string[] = [];
    let ranRoutine = "";
    const shelf = createMethodShelf({
      skills: () => sources().skills, burgers: () => sources().burgers, recipes: () => sources().recipes,
      routines: () => sources().routines, runs: () => sources().runs, pages: () => sources().pages,
      touchSkill: (botId, name, at) => touched.push(`skill:${botId}:${name}:${at}`),
      touchBurger: (name, at) => touched.push(`burger:${name}:${at}`),
      touchRecipe: (botId, id) => touched.push(`recipe:${botId}:${id}`),
      touchPage: (id, at) => touched.push(`page:${id}:${at}`),
      runRoutine: (id) => { ranRoutine = id; return run({ id: "run-now", routineId: id, createdAt: NOW }); },
      now: () => NOW,
    });
    expect(shelf.invoke("b1", "skill:standup")).toMatchObject({ status: 200, body: { action: "chat", text: "/standup" } });
    expect(shelf.invoke("b1", "burger:invoice-check")).toMatchObject({ status: 200, body: { action: "chat", text: "/invoice-check" } });
    expect(shelf.invoke("b1", "saved-step:recipe-1")).toMatchObject({ status: 200, body: { action: "chat", text: "open notes" } });
    expect(shelf.invoke("b1", "routine:routine-1")).toMatchObject({ status: 200, body: { action: "routine", runId: "run-now" } });
    expect(shelf.invoke("b1", "published-app:abcdefghijklmnopqrstuvwxyz")).toMatchObject({ status: 200, body: { action: "page", url: page.url } });
    expect(touched).toEqual([
      `skill:b1:standup:${NOW}`, `burger:invoice-check:${NOW}`, "recipe:b1:recipe-1", `page:abcdefghijklmnopqrstuvwxyz:${NOW}`,
    ]);
    expect(ranRoutine).toBe("routine-1");
    expect(shelf.invoke("b1", "skill:missing")).toMatchObject({ status: 404 });
  });

  it("keeps the chat prompt to the skills the turn's engine already sees when filtered", () => {
    const shelf = createMethodShelf({
      skills: () => sources().skills, burgers: () => sources().burgers, recipes: () => sources().recipes,
      routines: () => sources().routines, runs: () => sources().runs, pages: () => sources().pages,
      touchSkill: () => {}, touchBurger: () => {}, touchRecipe: () => {}, touchPage: () => {},
      runRoutine: () => null, now: () => NOW,
    });
    const prompt = shelf.prompt("b1", new Set(["standup"]));
    expect(prompt).toContain("standup (skill, /standup)");
    expect(prompt).not.toContain("order-audit");
    expect(prompt).toContain("invoice-check (multi-step skill");
    expect(prompt).toContain("trigger_id routine-1");
  });
});

describe("saving a card uses the bot's proposed name and no category", () => {
  it("proposes a fresh valid name from the reply and avoids existing names", () => {
    expect(proposeMethodName("Weekly report checklist\nRead notes.", new Set())).toBe("weekly-report-checklist");
    expect(proposeMethodName("Weekly report checklist\nRead notes.", new Set(["weekly-report-checklist"]))).toBe("weekly-report-checklist-2");
    expect(proposeMethodName("把本周对话整理成一页要点", new Set())).toMatch(/^method-[a-f0-9]{8}$/);
  });

  it("writes a SKILL.md under that name with the saved reply", () => {
    const md = buildMethodSkillMd("weekly-report-checklist", "Weekly report checklist\nRead the notes and write five bullets.");
    expect(md).toContain("name: weekly-report-checklist");
    expect(md).toContain("description: Use when the person asks for this saved method.");
    expect(md).toContain("Read the notes and write five bullets.");
  });
});
