// CLI for isolated memory backups: create tar.zst + SHA-256, verify checksums, and restore outside the live folder.
import { resolve } from "node:path";
import { createBackup, restoreBackup, verifyBackup } from "../server/memory/migration/backup.ts";

interface Args {
  command: string;
  options: Record<string, string>;
}

function parseArgs(argv: readonly string[]): Args {
  const [command = "", ...rest] = argv;
  const options: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    const next = rest[index + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    options[key] = next;
    index += 1;
  }
  return { command, options };
}

function required(options: Record<string, string>, key: string): string {
  const value = options[key];
  if (!value) throw new Error(`--${key} is required`);
  return value;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "create") {
    const report = await createBackup({
      dataDir: resolve(required(args.options, "data-dir")),
      outDir: resolve(required(args.options, "out")),
      label: args.options.label,
      createdAt: args.options["created-at"],
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (args.command === "verify") {
    const result = await verifyBackup({
      archivePath: resolve(required(args.options, "archive")),
      checksumPath: args.options.checksum ? resolve(args.options.checksum) : undefined,
    });
    process.stdout.write(`${JSON.stringify(result.verification, null, 2)}\n`);
    return;
  }
  if (args.command === "restore") {
    const result = await restoreBackup({
      archivePath: resolve(required(args.options, "archive")),
      checksumPath: args.options.checksum ? resolve(args.options.checksum) : undefined,
      targetDataDir: resolve(required(args.options, "target-data-dir")),
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  throw new Error("usage: memory-backup.ts create|verify|restore ...");
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
