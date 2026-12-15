// Deterministic synthetic file-memory fixture for H3 #231 evidence; every fact carries the synthetic marker.
import { createMigrationFixture } from "../../../workbench/server/testing/memory-migration-fixture.ts";

const target = process.argv[2];
if (!target) throw new Error("usage: make-fixture.ts <empty-or-new-directory>");
createMigrationFixture(target);
process.stdout.write(`${JSON.stringify({ fixture: target, synthetic: true, marker: "（合成测试 #231）" }, null, 2)}\n`);
