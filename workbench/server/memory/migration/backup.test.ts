import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createMigrationFixture, FIXTURE_ABOUT_ME, FIXTURE_PERSON, FIXTURE_SECRET_SENTINEL } from "../../testing/memory-migration-fixture.ts";
import { createBackup, restoreBackup, verifyBackup } from "./backup.ts";
import { digestDataDir } from "./plan.ts";

const CREATED_AT = "2026-12-16T01:00:00.000Z";

describe("file-memory full backup and restore", () => {
  let root: string;
  let dataDir: string;
  let backupOut: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "omb-231-backup-"));
    dataDir = join(root, "data");
    backupOut = join(root, "backup-outside");
    createMigrationFixture(dataDir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates a tar.zst backup with SHA-256 outside the data dir and verifies every member", async () => {
    const report = await createBackup({ dataDir, outDir: backupOut, label: "fixture-231", createdAt: CREATED_AT });
    expect(report.archiveFile).toBe("memory-backup-20261216T010000Z.tar.zst");
    expect(report.archiveSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report.archiveBytes).toBeGreaterThan(0);
    expect(report.checksumFile).toBe(`${report.archiveFile}.sha256`);
    expect(report.counts).toEqual({
      bots: 2,
      layers: 3,
      workspaceFiles: 3,
      memoryFiles: 5,
      journalFiles: 1,
      upkeepFiles: 2,
      profileLearned: true,
      configProfile: true,
      aboutMeFiles: 1,
      messagesDb: true,
    });
    const paths = report.files.map((file) => file.path);
    expect(paths).toEqual(expect.arrayContaining([
      "workspaces/scout/MEMORY.md",
      "workspaces/scout/memory/travel.md",
      "workspaces/scout/memory/log/2026-12-13.md",
      "workspaces/scout/memory/threads/t-1.md",
      "workspaces/scout/memory/archive.md",
      "memory-journal/scout.ndjson",
      "memory-upkeep.json",
      "memory-capture-pending.json",
      "profile-learned.json",
      "messages.db",
      "config-profile.json",
      `people/${FIXTURE_PERSON}/about.json`,
    ]));
    expect(report.files.every((file) => file.sha256.length === 64)).toBe(true);
    expect(JSON.stringify(report)).not.toContain(FIXTURE_SECRET_SENTINEL);
    expect(readFileSync(join(backupOut, report.checksumFile), "utf8")).toBe(`${report.archiveSha256}  ${report.archiveFile}\n`);
    const verifyDir = join(root, "verify-extract");
    const verified = await verifyBackup({ archivePath: join(backupOut, report.archiveFile), extractDir: verifyDir });
    expect(verified.verification.ok).toBe(true);
    expect(verified.verification.checksumMatches).toBe(true);
    expect(verified.verification.filesChecked).toBe(report.files.length);
    expect(verified.verification.filesExpected).toBe(report.files.length);
    expect(verified.verification.mismatches).toEqual([]);
    const profilePayload = JSON.parse(readFileSync(join(verifyDir, "config-profile.json"), "utf8")) as { version: number; profile: { aboutMe: string } };
    expect(profilePayload.version).toBe(1);
    expect(profilePayload.profile.aboutMe).toBe(FIXTURE_ABOUT_ME);
    expect(JSON.stringify(profilePayload)).not.toContain(FIXTURE_SECRET_SENTINEL);
    expect(report.timings.sha256Ms).toBeGreaterThanOrEqual(0);
    expect(report.timings.totalMs).toBeGreaterThanOrEqual(0);
  });

  it("restores every backed-up file into a fresh data dir without data loss", async () => {
    const report = await createBackup({ dataDir, outDir: backupOut, label: "fixture-231", createdAt: CREATED_AT });
    const before = digestDataDir(dataDir);
    const target = join(root, "restored-data");
    const restore = await restoreBackup({ archivePath: join(backupOut, report.archiveFile), targetDataDir: target });
    expect(restore.ok).toBe(true);
    expect(restore.checksumMatches).toBe(true);
    expect(restore.profileMerged).toBe(true);
    expect(restore.restoredFiles).toBe(report.files.length);
    expect(restore.timings.totalMs).toBeGreaterThanOrEqual(0);
    const restored = digestDataDir(target);
    for (const [path, hash] of Object.entries(before.files)) {
      if (path.startsWith("workspaces/") || path === "profile-learned.json" || path === "memory-upkeep.json" || path === "memory-capture-pending.json" || path.startsWith("memory-journal/") || path.startsWith("people/") || path === "messages.db") {
        expect(restored.files[path]).toBe(hash);
      }
    }
    const restoredConfig = JSON.parse(readFileSync(join(target, "config.json"), "utf8")) as { profile: { aboutMe: string } };
    expect(restoredConfig.profile.aboutMe).toBe(FIXTURE_ABOUT_ME);
    expect(restoredConfig).not.toHaveProperty("openaiCompat");
    const db = new DatabaseSync(join(target, "messages.db"));
    try {
      const rows = db.prepare("SELECT text FROM messages").all() as Array<{ text: string }>;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.text).toContain("旧对话");
    } finally {
      db.close();
    }
    const mem = readFileSync(join(target, "workspaces/scout/MEMORY.md"), "utf8");
    expect(mem).toBe(readFileSync(join(dataDir, "workspaces/scout/MEMORY.md"), "utf8"));
  });

  it("rejects checksum tampering, missing checksum and backups written inside the data folder", async () => {
    const report = await createBackup({ dataDir, outDir: backupOut, label: "fixture-231", createdAt: CREATED_AT });
    const archivePath = join(backupOut, report.archiveFile);
    const tampered = join(root, "tampered.tar.zst");
    writeFileSync(tampered, Buffer.concat([readFileSync(archivePath), Buffer.from("x")]));
    writeFileSync(`${tampered}.sha256`, readFileSync(join(backupOut, report.checksumFile)));
    await expect(verifyBackup({ archivePath: tampered })).rejects.toThrow(/backup verification failed/);
    writeFileSync(join(backupOut, report.checksumFile), `${"0".repeat(64)}  ${report.archiveFile}\n`);
    await expect(verifyBackup({ archivePath })).rejects.toThrow(/backup verification failed/);
    rmSync(join(backupOut, report.checksumFile));
    await expect(verifyBackup({ archivePath })).rejects.toThrow(/checksum file does not exist/);
    await expect(createBackup({ dataDir, outDir: dataDir, createdAt: CREATED_AT })).rejects.toThrow(/outside the data directory/);
    await expect(createBackup({ dataDir, outDir: join(dataDir, "nested-backup"), createdAt: CREATED_AT })).rejects.toThrow(/outside the data directory/);
    expect(existsSync(join(dataDir, "nested-backup"))).toBe(false);
  });

  it("preserves unrelated target config keys and removes stale messages WAL sidecars on restore", async () => {
    const report = await createBackup({ dataDir, outDir: backupOut, label: "fixture-231", createdAt: CREATED_AT });
    const target = join(root, "restore-existing");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "config.json"), `${JSON.stringify({ profile: { name: "旧名字" }, customKey: "keep-me" })}\n`);
    writeFileSync(join(target, "messages.db-wal"), "stale");
    await restoreBackup({ archivePath: join(backupOut, report.archiveFile), targetDataDir: target });
    const config = JSON.parse(readFileSync(join(target, "config.json"), "utf8")) as { profile: { name: string; aboutMe: string }; customKey: string };
    expect(config.customKey).toBe("keep-me");
    expect(config.profile.aboutMe).toBe(FIXTURE_ABOUT_ME);
    expect(existsSync(join(target, "messages.db-wal"))).toBe(false);
  });
});
