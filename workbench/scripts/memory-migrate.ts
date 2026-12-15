// CLI for the file-memory to Hindsight migration: dry-run packaging and real transfer/import verification.
import { resolve } from "node:path";
import { createHindsightClient } from "../server/memory/http-client.ts";
import { dryRunMigration } from "../server/memory/migration/plan.ts";
import { importMigration } from "../server/memory/migration/import.ts";

interface Args {
  command: string;
  options: Record<string, string>;
  flags: Set<string>;
}

function parseArgs(argv: readonly string[]): Args {
  const [command = "", ...rest] = argv;
  const options: Record<string, string> = {};
  const flags = new Set<string>();
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    const next = rest[index + 1];
    if (key === "skip-idempotency") {
      flags.add(key);
      continue;
    }
    if (next === undefined || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    options[key] = next;
    index += 1;
  }
  return { command, options, flags };
}

function required(options: Record<string, string>, key: string): string {
  const value = options[key];
  if (!value) throw new Error(`--${key} is required`);
  return value;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "dry-run") {
    const result = dryRunMigration({
      dataDir: resolve(required(args.options, "data-dir")),
      outDir: resolve(required(args.options, "out")),
      label: args.options.label,
      generatedAt: args.options["generated-at"],
    });
    process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
    return;
  }
  if (args.command === "import") {
    const token = process.env.HINDSIGHT_API_TOKEN ?? "";
    if (!token.trim()) throw new Error("HINDSIGHT_API_TOKEN must be set for import (the token is never printed or written)");
    const baseUrl = required(args.options, "base-url");
    const timeoutMs = args.options["timeout-ms"] ? Number(args.options["timeout-ms"]) : 600_000;
    const pollIntervalMs = args.options["poll-interval-ms"] ? Number(args.options["poll-interval-ms"]) : 250;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("--timeout-ms must be a positive number");
    const client = createHindsightClient({ baseUrl, token, timeoutMs: 30_000 });
    const result = await importMigration({
      client,
      dataDir: resolve(required(args.options, "data-dir")),
      outDir: resolve(required(args.options, "out")),
      label: args.options.label,
      generatedAt: args.options["generated-at"],
      timeoutMs,
      intervalMs: pollIntervalMs,
      verifyIdempotency: !args.flags.has("skip-idempotency"),
    });
    const output = {
      allOk: result.report.allOk,
      label: result.report.label,
      generatedAt: result.report.generatedAt,
      manifestSha256: result.report.manifestSha256,
      summary: result.report.manifestSummary,
      suppressed: result.report.suppressed,
      timings: result.report.timings,
      reportPath: result.reportPath,
      banks: result.report.banks.map((bank) => ({
        bank: bank.bank,
        expectedDocuments: bank.expectedDocuments,
        expectedFacts: bank.expectedFacts,
        first: { status: bank.first.status, actual: bank.first.actual, countsMatch: bank.first.countsMatch, elapsedMs: bank.first.elapsedMs },
        verification: {
          ok: bank.verification.ok,
          documents: bank.verification.checks.documents,
          facts: { expected: bank.verification.expectedFacts, actual: bank.verification.actualFacts },
          checks: bank.verification.checks,
          totalDifferences: bank.verification.totalDifferences,
        },
        second: { status: bank.second.status, actual: bank.second.actual, countsMatch: bank.second.countsMatch, elapsedMs: bank.second.elapsedMs },
        verificationAfterReimport: {
          ok: bank.verificationAfterReimport.ok,
          totalDifferences: bank.verificationAfterReimport.totalDifferences,
        },
        idempotent: bank.idempotent,
      })),
    };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    if (!result.report.allOk) process.exitCode = 1;
    return;
  }
  throw new Error("usage: memory-migrate.ts dry-run|import --data-dir <dir> --out <dir> ...");
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
