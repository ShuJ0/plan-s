import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { soulHash, soulSystemPrompt } from "./bot-folder.ts";
import { chiefOfStaffSystemPrompt } from "./chief-of-staff.ts";
import { helperIntroMessage } from "./default-bot.ts";
import { liveInstructions } from "./live-call.ts";
import { setupSystemPrompt } from "./setup-mode.ts";
import { botPersona, buildSystemPrompt, WORKBENCH_PROMPT } from "./system-prompt.ts";
import { REAL_SOULS } from "./testing/fixtures/real-souls.ts";

const BANNED_IDENTITY = /personal bot in Workbench|helper for everything|You are a .*assistant|an AI agent/;
const WORKBENCH_IDENTITY = /You are\b|personal bot in Workbench|helper for everything|You are a .*assistant|an AI agent/;

describe("real standing instructions render behind the role card", () => {
  it.each(REAL_SOULS)("$name: exact soul fixture renders from the first byte as role card and soul", (fixture) => {
    expect(soulHash(fixture.soul)).toBe(fixture.sha256);
    const persona = botPersona(fixture);
    expect(persona.startsWith(`# ${fixture.name}\n`)).toBe(true);
    expect(persona).toContain(fixture.title);
    expect(persona).toContain(fixture.description);
    const built = buildSystemPrompt(persona, fixture.soul, [
      { id: "x", label: "Tail", text: "\nTail." },
    ], undefined, { rules: "Answer as yourself.", workbench: fixture.key === "anshui" });

    expect(built.sections.slice(0, 3).map((section) => section.id)).toEqual(["persona", "soul", "every-bot-rules"]);
    expect(built.text.startsWith(`${persona}\n\n--- BEGIN STANDING INSTRUCTIONS (SOUL.md, ${
      Buffer.byteLength(fixture.soul.trim(), "utf8")} bytes) ---\n${fixture.soul.trim()}`)).toBe(true);
    const first400 = Buffer.from(built.text, "utf8").subarray(0, 400).toString("utf8");
    expect(first400).toContain(`# ${fixture.name}`);
    expect(first400).toContain(fixture.title);
    expect(first400).toContain(fixture.description);
    expect(first400).toContain(fixture.soul.trim().split("\n")[0]!);

    const soul = built.sections.find((section) => section.id === "soul")!;
    const end = soul.text.indexOf("--- END STANDING INSTRUCTIONS ---");
    expect(end).toBeGreaterThan(soul.text.indexOf(fixture.soul.trim().split("\n")[0]!));
    expect(soul.text.indexOf("The user manages these standing instructions")).toBeGreaterThan(end);
    expect(built.text).not.toContain("Your standing instructions follow");
    expect(built.text.slice(0, built.text.indexOf("--- BEGIN STANDING INSTRUCTIONS"))).toBe(`${persona}\n\n`);
    expect(built.text).not.toMatch(BANNED_IDENTITY);
  });

  it("keeps the default bot's Workbench capabilities after the soul without an identity sentence", () => {
    const built = buildSystemPrompt(botPersona({ name: "Workbench", title: "Chief of Staff", description: "Runs the place." }), "Standing instructions.", [
      { id: "x", label: "Tail", text: "\nTail." },
    ], undefined, { rules: "Answer as yourself.", workbench: true });
    const ids = built.sections.map((section) => section.id);
    expect(ids.slice(0, 4)).toEqual(["persona", "soul", "every-bot-rules", "workbench"]);
    const workbench = built.sections.find((section) => section.id === "workbench")!;
    expect(workbench.text).toBe(WORKBENCH_PROMPT);
    expect(workbench.text).not.toMatch(WORKBENCH_IDENTITY);
    expect(workbench.text).toContain("shared Skills library every bot can be assigned from");
    expect(built.text).not.toMatch(BANNED_IDENTITY);
    expect(buildSystemPrompt(botPersona({ name: "Workbench" }), "Standing instructions.", []).sections.map((section) => section.id))
      .not.toContain("workbench");
  });

});

describe("blank-profile persona fallback", () => {
  it("gives an empty-profile bot a positive role sentence and a behavior boundary", () => {
    const persona = botPersona({ name: "Kiwi", title: "", description: "", soul: "" });
    expect(persona.split("\n")[0]).toBe("# Kiwi");
    expect(persona).toContain("Kiwi 是 Workbench 里的一个角色，始终以第一人称“我”按 Kiwi 的身份说话。");
    expect(persona).toContain("不自称 AI、人工智能、语言模型、大模型、智能体、chatbot、机器人、程序、工具、helper 或通用助手");
    expect(persona).toContain("也不自称帮你或为你处理各种任务");
    expect(persona).not.toMatch(BANNED_IDENTITY);
    expect(persona).not.toMatch(/Chief|部门|军师|管理员|执行者|统筹/);
    expect(persona).toBe(botPersona({ name: "Kiwi", title: " ", description: "\n", soul: "\t" }));
  });

  it("keeps the role card whenever title, description or soul is present", () => {
    expect(botPersona({ name: "Kiwi", title: "Writer" })).toBe("# Kiwi\nRole: Writer.");
    expect(botPersona({ name: "Kiwi", description: "Writes." })).toBe("# Kiwi\nAbout: Writes.");
    expect(botPersona({ name: "Kiwi", title: "", description: "", soul: "Standing." })).toBe("# Kiwi");
    const seeded = botPersona({ name: "Workbench", title: "", description: "", soul: "" });
    expect(seeded).toContain("# Workbench\nWorkbench 是 Workbench 里的一个角色");
    expect(seeded).not.toMatch(BANNED_IDENTITY);
  });
});

describe("source guard for prompt builders", () => {
  const builders = [
    "./system-prompt.ts",
    "./bot-folder.ts",
    "./chief-of-staff.ts",
    "./setup-mode.ts",
    "./live-call.ts",
    "./default-bot.ts",
    "./host/room-turn-runner.ts",
  ];

  it("keeps the banned identity phrases out of prompt builders", () => {
    for (const file of builders) {
      const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
      expect(source, file).not.toMatch(BANNED_IDENTITY);
    }
  });
});

describe("functional clauses stay while identity sentences change", () => {
  it("keeps the Chief's duties, reporting lines and permission boundaries", () => {
    const prompt = chiefOfStaffSystemPrompt("chief", [{ id: "chief", name: "Atlas", chiefOfStaff: true, createdBy: "bob@acme.test" }], true);
    expect(prompt.split("\n")[0]).toBe("Serve as Bob's Chief of Staff: their one point of contact. The bots that report to Bob, in every department, are your team: you direct their work, and their incidents come to you.");
    for (const clause of [
      "Do the work yourself, bring in a teammate when one fits the job, and return one concise consolidated answer. Never invent a teammate's progress or result. Normal permission and approval rules still apply.",
      "A standing preference the person states for all their bots (where reminders go, how replies should sound) is one line you save yourself with memory_remember scope=user kind=preference: every bot reads it. Never send it to each bot with coordinate_bots.",
      "Incidents: when a teammate's run fails, stalls or cannot start, Workbench reports it to you in your \"Problems to look at\" thread with a link to the thread.",
      "Every other bot on this team, in any department, is reachable too: consult it or hand it work with coordinate_bots whenever a job needs it, without asking anyone to set anything up.",
    ]) expect(prompt).toContain(clause);
    expect(prompt).not.toMatch(BANNED_IDENTITY);
  });

  it("keeps the setup Chief role clause and its permission reminder", () => {
    const prompt = setupSystemPrompt(true, { chief: true, connectedApps: { state: "available" } });
    expect(prompt).toContain("Chief of Staff is part of your role, and setting yourself up does not change that: keep your Chief duties, add this job to your standing instructions instead of replacing them, and never write that this job is all you do.");
    expect(prompt).toContain("Use propose_profile for your identity, standing rules");
    expect(prompt).toContain("Full Access does not supply answers, credentials, or broader permissions for another bot.");
    expect(prompt).not.toMatch(BANNED_IDENTITY);
  });

  it("keeps the live-call first-person and permission rules", () => {
    const text = liveInstructions({ name: "Rigel", title: "QA", description: "Line one\nline two" });
    expect(text.split("\n")[0]).toBe("# Rigel, QA — Line one line two. Runs in Workbench on the user's own computer.");
    expect(text.split("\n")[1]!.startsWith("Speak in the first person as Rigel.")).toBe(true);
    for (const clause of [
      "Never mention a backend, delegation, a voice layer, or another system or model doing the work, and never say you are only a voice. Say \"I\" about the work.",
      "Never ask the user whether you may look something up or check something. When it needs checking, delegate at once and say briefly that you are checking.",
      "When a permission question comes up, ask it clearly and wait for a clear yes or no. Never answer it yourself.",
    ]) expect(text).toContain(clause);
    expect(text).not.toMatch(BANNED_IDENTITY);
  });

  it("keeps the default bot intro's abilities in the task and its Chief duties", () => {
    const helper = helperIntroMessage({ name: "Workbench", chiefOfStaff: false });
    expect(helper.text).toContain("Hi! I'm Workbench.");
    expect(helper.text).toContain("Ask me how to do anything here. I can set up bots, apps and routines with you, and keep an eye on your day.");
    expect(helper.text).not.toMatch(BANNED_IDENTITY);
    const chief = helperIntroMessage({ name: "Workbench", chiefOfStaff: true });
    expect(chief.text).toContain("Hey! I'm Workbench. I'm new here.");
    expect(chief.text).toContain("I'm here to be your Chief of Staff. I can manage your other bots. Task me with anything. I'll make sure it gets to the right bot.");
    expect(chief.text).not.toMatch(BANNED_IDENTITY);
  });

  it("fences the standing instructions before the boundary note", () => {
    const block = soulSystemPrompt("Standing instructions.");
    expect(block.indexOf("--- END STANDING INSTRUCTIONS ---")).toBeLessThan(block.indexOf("The user manages these standing instructions"));
    expect(block).not.toContain("Your standing instructions follow");
  });
});
