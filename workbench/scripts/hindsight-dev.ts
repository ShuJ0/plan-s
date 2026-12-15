// Dev entry for the local Hindsight 1.3.2 stack (setup pinned venv; start daemon behind the loopback LLM gateway).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { startLlmGateway } from "../server/memory/llm-gateway.ts";
import { HINDSIGHT_API_VERSION, hindsightPaths, startEmbeddedPg, startHindsightDaemon } from "./hindsight-harness.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const requirementsFile = join(scriptDir, "..", "server", "memory", "hindsight", "requirements.txt");

function parseArgs(argv: string[]): { command: string; flags: Record<string, string | boolean> } {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) {
      const raw = arg.slice(2);
      const eq = raw.indexOf("=");
      if (eq >= 0) {
        flags[raw.slice(0, eq)] = raw.slice(eq + 1);
      } else {
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[raw] = next;
          index += 1;
        } else {
          flags[raw] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { command: positional[0] ?? "start", flags };
}

function flag(flags: Record<string, string | boolean>, name: string, fallback: string): string {
  const value = flags[name];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function run(command: string, args: string[], label: string): void {
  const result = spawnSync(command, args, { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status ?? result.signal}`);
}

function versions(python: string): { hindsightApi: string; hindsightEmbed: string } {
  const probe = spawnSync(
    python,
    ["-c", "import importlib.metadata as m; print(m.version('hindsight-api')); print(m.version('hindsight-embed'))"],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) throw new Error(`could not read installed Hindsight versions: ${probe.stderr || probe.stdout}`);
  const [api, embed] = probe.stdout.trim().split(/\r?\n/);
  return { hindsightApi: api ?? "", hindsightEmbed: embed ?? "" };
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const dataDir = resolve(flag(flags, "data-dir", process.env.HINDSIGHT_DATA_DIR || join(homedir(), ".workbench", "hindsight")));
  const venvDir = resolve(flag(flags, "venv", join(dataDir, "venv")));
  const python = resolve(flag(flags, "python-bin", join(venvDir, "bin", "python")));
  const hindsightBin = resolve(flag(flags, "hindsight-bin", join(venvDir, "bin", "hindsight-api")));
  const uv = flag(flags, "uv", process.env.UV_BIN || "uv");

  if (command === "setup") {
    const pythonVersion = flag(flags, "python", "3.12");
    run(uv, ["venv", "--python", pythonVersion, venvDir], "uv venv");
    run(uv, ["pip", "install", "--python", python, "-r", requirementsFile], "uv pip install");
    const found = versions(python);
    if (found.hindsightApi !== HINDSIGHT_API_VERSION || found.hindsightEmbed !== HINDSIGHT_API_VERSION) {
      throw new Error(`pinned version mismatch: hindsight-api=${found.hindsightApi} hindsight-embed=${found.hindsightEmbed}`);
    }
    process.stdout.write(`${JSON.stringify({ ok: true, dataDir, venvDir, requirements: readFileSync(requirementsFile, "utf8").trim().split(/\r?\n/), versions: found }, null, 2)}\n`);
    return;
  }

  if (command !== "start") {
    process.stderr.write("usage: hindsight-dev.ts [setup|start] [--data-dir DIR] [--venv DIR] [--hindsight-bin PATH] [--uv PATH]\n");
    process.exitCode = 2;
    return;
  }
  if (!existsSync(hindsightBin)) throw new Error(`hindsight-api not found at ${hindsightBin}; run setup first`);
  const paths = hindsightPaths(dataDir);
  const found = versions(python);
  if (found.hindsightApi !== HINDSIGHT_API_VERSION || found.hindsightEmbed !== HINDSIGHT_API_VERSION) {
    throw new Error(`expected Hindsight ${HINDSIGHT_API_VERSION}, found api=${found.hindsightApi} embed=${found.hindsightEmbed}`);
  }
  const workbenchDataDir = process.env.OMB_DATA_DIR || join(homedir(), ".workbench");
  const gatewayStarted = performance.now();
  const gateway = await startLlmGateway({
    upstream: { kind: "deepseek-grant", env: process.env, dataDir: workbenchDataDir },
  });
  const gatewayMs = Math.round(performance.now() - gatewayStarted);
  const pg = await startEmbeddedPg({ paths, pythonBin: python, baseEnv: process.env });
  const daemon = await startHindsightDaemon({
    paths,
    hindsightBin,
    databaseUrl: pg.databaseUrl,
    gatewayBaseUrl: gateway.baseUrl,
    gatewayToken: gateway.token,
    model: flag(flags, "model", "deepseek-flash"),
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        ready: true,
        hindsightBaseUrl: daemon.baseUrl,
        gatewayBaseUrl: gateway.baseUrl,
        dataDir,
        logFile: daemon.logFile,
        versions: found,
        startup: { gatewayMs, postgresMs: pg.startedMs, hindsightMs: daemon.startedMs },
        note: "Tokens stay in memory and are never printed or written to config.",
      },
      null,
      2,
    )}\n`,
  );
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await daemon.stop().catch(() => {});
    await pg.stop().catch(() => {});
    await gateway.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  await new Promise<void>(() => {});
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
