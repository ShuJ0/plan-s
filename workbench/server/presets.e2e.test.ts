import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";
import { createLibraryPackageExport } from "./package-export.ts";
import { ORG_PRESET_REMOVE_MESSAGE, PRESET_UNAVAILABLE_MESSAGE, presetFromDefaults } from "./presets.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const skill = (name: string) => `---\nname: ${name}\ndescription: ${name} steps.\n---\n\n# ${name}\n`;

it("creates bots from file and organization presets, and refuses the team-file import this build does not ship", async () => {
  const fixture = await launchVerificationServer();
  console.log(JSON.stringify({ fixture: fixture.info }));
  const url = fixture.info.url;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, {
      method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const ok = async (method: string, path: string, body?: unknown) => {
    const result = await call(method, path, body);
    if (result.status >= 300) throw new Error(`${method} ${path} → ${result.status} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  const presetsFile = join(fixture.info.dataDir, "org-library", "presets.json");
  try {
    expect(await ok("GET", "/api/bot-presets")).toEqual({ presets: [] });
    const defaults = {
      profile: { name: "Sky", title: "Support", soul: "Be kind. The portal password=Presets-Fixture-77 stays private.\n", color: "blue",
        approvalMode: "auto", composio: true, browser: true, mcpServers: [], alwaysAllow: ["Bash(*)"], parkDirectMessages: true },
      memory: { "MEMORY.md": "- Customers first.\n", "memory/tone.md": "Warm.\n" },
      skills: [{ name: "follow-up", description: "follow-up steps.", source: "fixture", text: skill("follow-up"), enabled: true, warnings: [] }],
      routines: [{ name: "Daily", prompt: "Check the inbox.", schedule: { type: "daily", time: "09:00", weekdays: [1] } }],
    };
    const built = presetFromDefaults(defaults as never, { name: "Support agent", includeNotes: true, avatar: { mime: "image/png", data: PNG } });
    const saved = createLibraryPackageExport({ name: "Support agent", published: null, preset: built.value, skipped: built.skipped });
    expect(JSON.stringify(saved.document)).not.toMatch(/Presets-Fixture-77|"approvalMode"|"composio"|"browser"|"alwaysAllow"|Bash\(|"modelSelection"|Check the inbox|"enabled"/);

    const pkg = saved.document.package;
    const [preset] = pkg.presets!;
    const installId = "preset-fixture-1";
    const fileId = "file-preset-1";
    mkdirSync(join(fixture.info.dataDir, "org-library"), { recursive: true });
    writeFileSync(presetsFile, JSON.stringify({ version: 1,
      content: { [installId]: { skills: pkg.skills?.entries ?? [], playbooks: [] } },
      presets: [{ id: fileId, source: "file", installId, packageId: pkg.id, packageName: pkg.name, release: pkg.release,
        key: preset.key, name: preset.name, ...(preset.description === undefined ? {} : { description: preset.description }), bot: preset.bot,
        ...(preset.skills === undefined ? {} : { skills: preset.skills }), ...(preset.seed === undefined ? {} : { seed: preset.seed }), addedAt: Date.now() }] }));
    expect(await call("POST", "/api/teams/import", { ...saved.document, trust: "org", org: { installId: "x" } }))
      .toEqual({ status: 404, body: { error: "no route: POST /api/teams/import" } });
    const listed = (await ok("GET", "/api/bot-presets")).presets;
    expect(listed).toEqual([expect.objectContaining({ id: fileId, source: "file", name: "Support agent", packageName: "Support agent", release: "1.0.0",
      skillsEnabled: false, skills: [{ name: "follow-up", description: "follow-up steps." }], notes: ["MEMORY.md", "memory/tone.md"] })]);
    expect(listed[0]).not.toHaveProperty("publisherName");

    const fromFile = await ok("POST", "/api/bots", { name: "Sky", title: "Support", useDefaults: false, preset: fileId });
    const fromFileSkills = (await ok("GET", `/api/bots/${fromFile.bot.id}/skills`)).skills;
    expect(fromFileSkills).toEqual([expect.objectContaining({ name: "follow-up", enabled: false })]);
    expect((await ok("GET", `/api/bots/${fromFile.bot.id}/memory`)).counts).toEqual({ memories: 0, invalidated: 0, documents: 0 });
    expect((await call("GET", `/api/bots/${fromFile.bot.id}/memory/file?path=${encodeURIComponent("memory/tone.md")}`)).status).toBe(404);
    const bots = (await ok("GET", "/api/bots")).bots as Array<{ id: string; installedPackage?: Record<string, unknown>; approvalMode?: string }>;
    const created = bots.find((bot) => bot.id === fromFile.bot.id)!;
    expect(created.installedPackage).toMatchObject({ id: "support-agent", source: "file", presetKey: "new-bot-defaults" });
    expect(created.approvalMode).toBe("full");
    const withDefaults = await ok("POST", "/api/bots", { name: "Sky 3", preset: fileId });
    expect((await ok("GET", `/api/bots/${withDefaults.bot.id}/skills`)).skills).toEqual([expect.objectContaining({ name: "follow-up", enabled: false })]);

    const stored = JSON.parse(readFileSync(presetsFile, "utf8"));
    const orgRow = { ...stored.presets[0], id: "org-preset-1", source: "org", installId: "0123456789abcdef0123456789abcdef", publisherName: "Acme Partners",
      publisher: { organizationId: "org-acme", slug: "acme", name: "Acme Partners" }, ref: "acme/support-agent", sha256: "a".repeat(64) };
    stored.presets.push(orgRow);
    stored.content[orgRow.installId] = stored.content[stored.presets[0].installId];
    writeFileSync(presetsFile, JSON.stringify(stored));
    expect((await ok("GET", "/api/bot-presets")).presets.map((entry: { source: string; publisherName?: string }) => [entry.source, entry.publisherName]))
      .toEqual([["org", "Acme Partners"], ["file", undefined]]);
    const fromOrg = await ok("POST", "/api/bots", { name: "Sky 2", useDefaults: false, preset: "org-preset-1" });
    expect((await ok("GET", `/api/bots/${fromOrg.bot.id}/skills`)).skills).toEqual([expect.objectContaining({ name: "follow-up", enabled: true, source: "org:acme/support-agent@1.0.0" })]);
    writeFileSync(join(fixture.info.dataDir, "org-library", "state.json"), JSON.stringify({ version: 1, installs: { [orgRow.installId]: { status: "withdrawn" } } }));
    expect((await ok("GET", "/api/bot-presets")).presets.map((entry: { source: string }) => entry.source)).toEqual(["org", "file"]);

    const before = (await ok("GET", "/api/bots")).bots.length;
    expect(await call("POST", "/api/bots", { name: "Nobody", preset: "missing" })).toEqual({ status: 404, body: { error: PRESET_UNAVAILABLE_MESSAGE } });
    expect((await call("POST", "/api/bots", { name: "Nobody", preset: 5 })).status).toBe(400);
    const skillsOnly = JSON.parse(readFileSync(join(FIXTURES, "library-only.v2.json"), "utf8"));
    delete skillsOnly.package.presets;
    expect(await call("POST", "/api/teams/import", skillsOnly)).toEqual({ status: 404, body: { error: "no route: POST /api/teams/import" } });
    expect((await ok("GET", "/api/bots")).bots.length).toBe(before);

    expect(await call("DELETE", "/api/bot-presets/org-preset-1")).toEqual({ status: 409, body: { error: ORG_PRESET_REMOVE_MESSAGE } });
    expect(await ok("DELETE", `/api/bot-presets/${fileId}`)).toEqual({ ok: true });
    expect((await call("DELETE", `/api/bot-presets/${fileId}`)).status).toBe(404);
    expect((await ok("GET", "/api/bot-presets")).presets.map((entry: { id: string }) => entry.id)).toEqual(["org-preset-1"]);
  } finally {
    await fixture.close();
  }
}, 120_000);

it("offers no organization library: its shelf and install routes are unknown and install nothing", async () => {
  const fixture = await launchVerificationServer();
  const call = async (method: string, path: string) => {
    const response = await fetch(`${fixture.info.url}${path}`, { method, headers: { "content-type": "application/json" } });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    for (const path of ["/api/org-library", "/api/org-library/skills", "/api/org-library/packages/44444444-4444-4444-8444-444444444444"]) {
      expect(await call("GET", path)).toEqual({ status: 404, body: { error: `no route: GET ${path}` } });
    }
    expect(await call("POST", "/api/org-library/add")).toEqual({ status: 404, body: { error: "no route: POST /api/org-library/add" } });
    expect((await call("GET", "/api/bot-presets")).body).toEqual({ presets: [] });
    expect((await call("GET", "/api/bots")).body.bots.some((bot: { section?: string }) => bot.section === "Sales desk")).toBe(false);
  } finally {
    await fixture.close();
  }
}, 60_000);
