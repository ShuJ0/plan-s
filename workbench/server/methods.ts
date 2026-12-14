// The Method shelf: one read-only list over the existing skills, saved Skill Burgers, saved steps, automations and
// published apps stores. It creates no seventh store: a saved card is an ordinary learned skill staged in the existing
// skill store, and "last used" updates fields in those same stores. No shelf read or invoke deletes anything.
import { createHash } from "node:crypto";

import {
  COLD_AFTER_MS, methodHandle, methodIsCold, parseMethodHandle,
  type MethodCard, type MethodInvocation, type MethodShelfSnapshot, type MethodSource,
} from "../shared/methods.ts";
import { isSkillName } from "../shared/skill-md.ts";
import type { PublishedPageRecord } from "./pages/store.ts";
import type { Routine, RoutineRun } from "./routines.ts";
import type { Recipe } from "./saved-steps/rules.ts";
import { applyStagedSkillWrite, listStagedSkillWrites, readManifest, rejectStagedSkillWrite, stageSkillWrite, type SkillListing } from "./skills.ts";

export interface MethodSkillSource {
  name: string;
  description: string;
  source: string;
  enabled?: boolean;
  lastUsedAt?: number;
  importedAt?: string;
}

export interface MethodBurgerSource {
  name: string;
  summary: string;
  savedAt: string;
  lastUsedAt?: number;
}

export interface MethodShelfSources {
  skills: readonly MethodSkillSource[];
  burgers: readonly MethodBurgerSource[];
  recipes: readonly Recipe[];
  routines: readonly Routine[];
  runs: readonly RoutineRun[];
  pages: readonly PublishedPageRecord[];
  now: number;
}

interface Entry {
  card: MethodCard;
  invocation: MethodInvocation;
  /** How the bot calls this by name in chat. */
  promptLine: string;
}

export interface BuiltMethodShelf {
  snapshot: MethodShelfSnapshot;
  entries: Map<string, Entry>;
  prompt: string;
}

const timeOf = (value: string | number | undefined): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const clip = (text: string, max = 160): string => text.replace(/\s+/g, " ").trim().slice(0, max);

/** Which of the three source labels a skill carries: authored in chat, or brought in from outside. */
export function skillSourceLabel(source: string): MethodSource {
  return source.startsWith("learn:") ? "made" : "imported";
}

function latestRunTime(routineId: string, runs: readonly RoutineRun[]): number | null {
  let latest: number | null = null;
  for (const run of runs) {
    if (run.routineId !== routineId) continue;
    const at = run.startedAt ?? run.finishedAt ?? run.createdAt;
    if (latest === null || at > latest) latest = at;
  }
  return latest;
}

function routineScheduleText(routine: Routine): string {
  const schedule = routine.schedule;
  if (schedule.type === "cron") return schedule.expression;
  if (schedule.type === "daily") return schedule.time;
  if (schedule.type === "interval") return `${schedule.everyMinutes} min`;
  if (schedule.type === "once") return new Date(schedule.at).toISOString();
  return schedule.type;
}

/** Builds the shelf purely from already-read store records, so tests can run it without touching disks. */
export function buildMethodShelf(sources: MethodShelfSources): BuiltMethodShelf {
  const entries = new Map<string, Entry>();
  const burgerNames = new Set(sources.burgers.map((burger) => burger.name));
  const add = (entry: Entry) => entries.set(entry.card.handle, entry);

  for (const skill of sources.skills) {
    if (skill.enabled === false) continue;
    if (burgerNames.has(skill.name)) continue;
    if (!listableSkillName(skill.name)) continue;
    const lastUsedAt = timeOf(skill.lastUsedAt) ?? timeOf(skill.importedAt);
    const handle = methodHandle("skill", skill.name);
    add({
      card: {
        handle, kind: "skill", name: skill.name, description: clip(skill.description), source: skillSourceLabel(skill.source),
        lastUsedAt, cold: methodIsCold(lastUsedAt, sources.now),
      },
      invocation: { action: "chat", text: `/${skill.name}` },
      promptLine: `- ${skill.name} (skill, /${skill.name}): ${clip(skill.description, 120)} Run it with /${skill.name} and the person's request.`,
    });
  }

  for (const burger of sources.burgers) {
    if (!listableSkillName(burger.name)) continue;
    const lastUsedAt = timeOf(burger.lastUsedAt) ?? timeOf(burger.savedAt);
    const handle = methodHandle("burger", burger.name);
    add({
      card: {
        handle, kind: "burger", name: burger.name, description: clip(burger.summary), source: "made",
        lastUsedAt, cold: methodIsCold(lastUsedAt, sources.now),
      },
      invocation: { action: "chat", text: `/${burger.name}` },
      promptLine: `- ${burger.name} (multi-step skill, /${burger.name}): ${clip(burger.summary, 120)} Run it with the run_workflow tool (name "${burger.name}").`,
    });
  }

  for (const recipe of sources.recipes) {
    const lastUsedAt = timeOf(recipe.lastUsedAt);
    const handle = methodHandle("saved-step", recipe.id);
    const request = clip(recipe.request, 200);
    add({
      card: {
        handle, kind: "saved-step", name: request || recipe.id, description: request, source: "learned",
        lastUsedAt, cold: methodIsCold(lastUsedAt, sources.now), detail: request,
      },
      invocation: { action: "chat", text: recipe.request },
      promptLine: `- ${recipe.id} (saved steps, learned by the computer): ${request}. Ask for that exact request so the saved steps replay.`,
    });
  }

  for (const routine of sources.routines) {
    const lastUsedAt = latestRunTime(routine.id, sources.runs);
    const handle = methodHandle("routine", routine.id);
    const schedule = routineScheduleText(routine);
    add({
      card: {
        handle, kind: "routine", name: routine.name, description: clip(routine.prompt), source: "made",
        lastUsedAt, cold: methodIsCold(lastUsedAt, sources.now), detail: schedule,
      },
      invocation: { action: "routine", runId: routine.id },
      promptLine: `- ${routine.name} (automation, trigger_id ${routine.id}): run it now with trigger action=run_now trigger_id="${routine.id}".`,
    });
  }

  for (const page of sources.pages) {
    const lastUsedAt = timeOf(page.lastUsedAt) ?? timeOf(page.updatedAt);
    const handle = methodHandle("published-app", page.pageId);
    add({
      card: {
        handle, kind: "published-app", name: page.title || page.pageId, description: page.url, source: "made",
        lastUsedAt, cold: methodIsCold(lastUsedAt, sources.now), detail: page.url,
      },
      invocation: { action: "page", url: page.url },
      promptLine: `- ${page.title || page.pageId} (published app): ${page.url}. Open this address when the person names it.`,
    });
  }

  const list = [...entries.values()].map((entry) => entry.card)
    .sort((a, b) => (b.lastUsedAt ?? -1) - (a.lastUsedAt ?? -1) || a.name.localeCompare(b.name));
  const snapshot: MethodShelfSnapshot = {
    methods: list, coldCount: list.filter((card) => card.cold).length, coldAfterMs: COLD_AFTER_MS, now: sources.now,
  };
  const lines = [...entries.values()].sort((a, b) => a.card.name.localeCompare(b.card.name)).map((entry) => entry.promptLine);
  const prompt = lines.length
    ? `\n\nMethod shelf (the person can also call one of these by name):\n${lines.join("\n")}`
    : "";
  return { snapshot, entries, prompt };
}

function listableSkillName(name: string): boolean {
  // Saved workflows and skills share one valid-name space; keep the check here so a stray manifest key is not listed.
  return isSkillName(name);
}

export interface MethodShelfDeps {
  skills(botId: string): readonly MethodSkillSource[];
  burgers(): readonly MethodBurgerSource[];
  recipes(botId: string): readonly Recipe[];
  routines(botId: string): readonly Routine[];
  runs(): readonly RoutineRun[];
  pages(botId: string): readonly PublishedPageRecord[];
  touchSkill(botId: string, name: string, at: number): void;
  touchBurger(name: string, at: number): void;
  touchRecipe(botId: string, recipeId: string): void;
  touchPage(pageId: string, at: number): void;
  runRoutine(routineId: string): RoutineRun | null;
  now?: () => number;
}

export interface MethodShelf {
  list(botId: string, options?: { coldOnly?: boolean; now?: number }): MethodShelfSnapshot;
  card(botId: string, handle: string, now?: number): MethodCard | null;
  invoke(botId: string, handle: string): { status: number; body: Record<string, unknown> };
  /** `onlySkills` keeps the chat prompt to the skills this turn's engine already sees (no duplicate native/imported skills). */
  prompt(botId: string, onlySkills?: ReadonlySet<string>): string;
}

export function createMethodShelf(deps: MethodShelfDeps): MethodShelf {
  const clock = deps.now ?? Date.now;
  const built = (botId: string, now = clock()): BuiltMethodShelf => buildMethodShelf({
    skills: deps.skills(botId), burgers: deps.burgers(), recipes: deps.recipes(botId),
    routines: deps.routines(botId), runs: deps.runs(), pages: deps.pages(botId), now,
  });
  return {
    list(botId, options = {}) {
      const now = options.now ?? clock();
      const snapshot = built(botId, now).snapshot;
      if (!options.coldOnly) return snapshot;
      const methods = snapshot.methods.filter((method) => method.cold);
      return { ...snapshot, methods, coldCount: methods.length };
    },
    card(botId, handle, now = clock()) {
      return built(botId, now).entries.get(handle)?.card ?? null;
    },
    invoke(botId, handle) {
      const now = clock();
      const shelf = built(botId, now);
      const entry = shelf.entries.get(handle);
      if (!entry) return { status: 404, body: { error: "No such method." } };
      const parsed = parseMethodHandle(handle);
      if (!parsed) return { status: 400, body: { error: "Invalid method handle." } };
      let result: Record<string, unknown> = { ...entry.invocation };
      if (parsed.kind === "skill") {
        deps.touchSkill(botId, parsed.key, now);
      } else if (parsed.kind === "burger") {
        deps.touchBurger(parsed.key, now);
      } else if (parsed.kind === "saved-step") {
        deps.touchRecipe(botId, parsed.key);
      } else if (parsed.kind === "routine") {
        const run = deps.runRoutine(parsed.key);
        if (!run) return { status: 409, body: { error: "This automation could not start." } };
        result = { action: "routine", runId: run.id };
      } else if (parsed.kind === "published-app") {
        deps.touchPage(parsed.key, now);
      }
      return { status: 200, body: { ...result, method: built(botId, now).entries.get(handle)?.card ?? null } };
    },
    prompt(botId, onlySkills) {
      if (!onlySkills) return built(botId).prompt;
      return buildMethodShelf({
        skills: deps.skills(botId).filter((skill) => onlySkills.has(skill.name)),
        burgers: deps.burgers(), recipes: deps.recipes(botId), routines: deps.routines(botId),
        runs: deps.runs(), pages: deps.pages(botId), now: clock(),
      }).prompt;
    },
  };
}

export interface MethodDraft {
  id: string;
  name: string;
  description: string;
  preview: string;
  handle: string;
  status: "pending";
}

function slugName(text: string): string {
  const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
  const words = first.toLowerCase().replace(/[`*_#]/g, " ").replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/).filter(Boolean).slice(0, 5).join("-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  if (words && isSkillName(words)) return words;
  const fallback = `method-${createHash("sha256").update(text).digest("hex").slice(0, 8)}`;
  return isSkillName(fallback) ? fallback : `method-${createHash("sha256").update(text).digest("hex").slice(0, 8)}`;
}

/** The bot names a new card before the person sees it. Only lowercase letters, digits and hyphens are valid skill names. */
export function proposeMethodName(text: string, taken: ReadonlySet<string>): string {
  const base = slugName(text);
  if (!taken.has(base)) return base;
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${base.slice(0, 56)}-${index}`;
    if (isSkillName(candidate) && !taken.has(candidate)) return candidate;
  }
  return `method-${createHash("sha256").update(`${text}\0${taken.size}`).digest("hex").slice(0, 12)}`;
}

export function buildMethodSkillMd(name: string, text: string): string {
  const first = text.split(/\r?\n/).map((line) => line.replace(/^#+\s*/, "").trim()).find(Boolean) ?? name;
  const title = clip(first, 80).replace(/[\r\n]/g, " ");
  const description = "Use when the person asks for this saved method.";
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${title}\n\n${text.trim()}\n`;
}

export interface MethodDraftDeps {
  existingNames(botId: string): Set<string>;
}

/** Stages a new card in the existing learned-skill store under the bot's proposed name. No category is accepted:
 * the person only confirms this card. */
export function createMethodDraft(botId: string, input: { text: string; title?: string }, deps: MethodDraftDeps): MethodDraft | { error: string; status: number } {
  const text = (input.text ?? "").trim();
  if (!text) return { error: "Reply once in chat before saving a method.", status: 422 };
  if (text.length > 60_000) return { error: "That reply is too long to save as a method.", status: 413 };
  const taken = new Set([
    ...deps.existingNames(botId),
    ...listStagedSkillWrites(botId).map((staged) => staged.name),
    ...Object.keys(readManifest(botId)),
  ]);
  const name = proposeMethodName(input.title ? `${input.title}\n${text}` : text, taken);
  const content = buildMethodSkillMd(name, text);
  const staged = stageSkillWrite(botId, {
    action: "create",
    files: [{ path: "SKILL.md", content }],
    source: "learn:conversation",
    gist: clip(input.title || `Saved method ${name}`, 160),
  });
  if ("error" in staged) return { error: staged.error, status: 422 };
  return {
    id: staged.id, name: staged.name, description: `Saved method ${staged.name}`, preview: content,
    handle: methodHandle("skill", staged.name), status: "pending",
  };
}

export function confirmMethodDraft(botId: string, stagedId: string): { skill: SkillListing; handle: string } | { error: string; status: number } {
  const applied = applyStagedSkillWrite(botId, stagedId);
  if ("error" in applied) return { error: applied.error, status: 404 };
  return { skill: applied, handle: methodHandle("skill", applied.name) };
}

export function cancelMethodDraft(botId: string, stagedId: string): { ok: true } | { error: string; status: number } {
  const rejected = rejectStagedSkillWrite(botId, stagedId);
  if ("error" in rejected) return { error: rejected.error, status: 404 };
  if ("applied" in rejected) return { error: "That card was already saved.", status: 409 };
  return { ok: true };
}
