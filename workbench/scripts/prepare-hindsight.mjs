// Stages the macOS arm64 Hindsight runtime helper into dist-native/hindsight/darwin-arm64.
// Pinned: uv 0.13.15, standalone CPython 3.12.16, hindsight-api/hindsight-embed 1.3.2,
// pg0-embedded 0.18.1 and the two local models (BAAI/bge-small-en-v1.5, hindsight-ai/hs-rerank-1).
// Output is a relocatable tree (standalone Python + site-packages via PYTHONPATH + pg0 binary +
// model cache + locked uv) that electron-builder copies to Resources/hindsight-helper.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const platformArch = `${process.platform}-${process.arch}`;
const HINDSIGHT_VERSION = "1.3.2";
const UV_VERSION = "0.13.15";
const PYTHON_VERSION = "3.12.16";
const HELPER_VERSION = "1.0.0";
const MODELS = [
  { repo: "BAAI/bge-small-en-v1.5", revision: "5c38ec7c405ec4b44b94cc5a9bb96e735b38267a", dir: "models--BAAI--bge-small-en-v1.5" },
  { repo: "hindsight-ai/hs-rerank-1", revision: "6bc7caf42bfcd5873ed76309cd0785cb1f550f51", dir: "models--hindsight-ai--hs-rerank-1" },
];
// Not used by the bundled OpenAI-compatible LLM + local embedding/rerank path; removing them cuts ~600 MB.
const UNUSED_PACKAGES = ["claude_agent_sdk", "mlx", "mlx_lm", "mlx_metal"];

if (platformArch !== "darwin-arm64") {
  console.error(`prepare-hindsight: only darwin-arm64 is supported in H8 (got ${platformArch})`);
  process.exit(1);
}

const cache = resolve(process.env.HINDSIGHT_HELPER_CACHE || join(homedir(), ".cache", "workbench-hindsight-helper"));
const outDir = join(root, "dist-native", "hindsight", platformArch);
const stage = join(root, "dist-native", "hindsight", `.stage-${process.pid}`);
const uvCache = join(cache, "uv-cache");
const pythonRoot = join(cache, "python");
const uvcacheBins = join(cache, "bin");
mkdirSync(cache, { recursive: true });
mkdirSync(uvCache, { recursive: true });

function run(file, args, options = {}) {
  return execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
}

function ensureUv() {
  const cached = join(uvcacheBins, `uv-${UV_VERSION}`);
  if (existsSync(cached)) return cached;
  mkdirSync(uvcacheBins, { recursive: true });
  const fromEnv = process.env.H8_UV_BIN?.trim() || process.env.UV_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) {
    cpSync(fromEnv, cached);
    chmodSync(cached, 0o755);
    return cached;
  }
  // Fetch the pinned uv wheel from PyPI's JSON API and extract the binary (no pip needed).
  const meta = JSON.parse(run("curl", ["-fsSL", `https://pypi.org/pypi/uv/${UV_VERSION}/json`]));
  const file = meta.urls?.find((entry) => typeof entry.filename === "string" && entry.filename.startsWith(`uv-${UV_VERSION}-py3-none-macosx_11_0_arm64.whl`));
  if (!file?.url) throw new Error(`uv ${UV_VERSION} arm64 wheel not found on PyPI`);
  const wheel = join(cache, `uv-${UV_VERSION}.whl`);
  run("curl", ["-fsSL", "-o", wheel, file.url]);
  const tempDir = join(cache, `.uv-extract-${process.pid}`);
  rmSync(tempDir, { recursive: true, force: true });
  mkdirSync(tempDir, { recursive: true });
  run("unzip", ["-q", wheel, "-d", tempDir]);
  const extracted = join(tempDir, `uv-${UV_VERSION}.data`, "scripts", "uv");
  if (!existsSync(extracted)) throw new Error("uv wheel did not contain the expected binary");
  cpSync(extracted, cached);
  chmodSync(cached, 0o755);
  rmSync(tempDir, { recursive: true, force: true });
  return cached;
}

function ensurePython(uv) {
  const env = { ...process.env, UV_CACHE_DIR: uvCache, UV_PYTHON_INSTALL_DIR: pythonRoot, UV_NO_CONFIG: "1" };
  if (!existsSync(pythonRoot) || !readdirSync(pythonRoot).some((entry) => entry.includes(PYTHON_VERSION))) {
    run(uv, ["python", "install", PYTHON_VERSION, "--no-bin"], { env });
  }
  const entry = readdirSync(pythonRoot).find((name) => name.includes(PYTHON_VERSION));
  if (!entry) throw new Error(`standalone Python ${PYTHON_VERSION} was not installed`);
  const pythonBin = join(pythonRoot, entry, "bin", "python3.12");
  if (!existsSync(pythonBin)) throw new Error(`python binary missing at ${pythonBin}`);
  return { dir: join(pythonRoot, entry), pythonBin };
}

function installSite(uv, pythonBin) {
  const venv = join(stage, ".venv-tmp");
  const env = { ...process.env, UV_CACHE_DIR: uvCache, UV_NO_CONFIG: "1", UV_LINK_MODE: "copy" };
  run(uv, ["venv", "--relocatable", "--python", pythonBin, venv], { env });
  run(uv, ["pip", "install", "--python", join(venv, "bin", "python"), `hindsight-api==${HINDSIGHT_VERSION}`, `hindsight-embed==${HINDSIGHT_VERSION}`], { env });
  const siteSrc = join(venv, "lib", "python3.12", "site-packages");
  if (!existsSync(siteSrc)) throw new Error("site-packages missing from the fresh venv");
  const siteDir = join(stage, "site");
  renameSync(siteSrc, siteDir);
  rmSync(venv, { recursive: true, force: true });
  for (const name of readdirSync(siteDir)) {
    const base = name.replace(/-\d.*$/, "");
    if (UNUSED_PACKAGES.includes(base)) rmSync(join(siteDir, name), { recursive: true, force: true });
  }
  return siteDir;
}

function stageModels(pythonBin, siteDir) {
  const modelsDir = join(stage, "models");
  const hubDir = join(modelsDir, "hub");
  mkdirSync(hubDir, { recursive: true });
  const provided = process.env.H8_HF_CACHE?.trim();
  if (provided) {
    const sourceHub = existsSync(join(provided, "hub")) ? join(provided, "hub") : provided;
    // HF's newer cache shares large blobs under hub/blobs and links model snapshots into them.
    // Copy the whole hub tree so those relative symlinks stay valid inside the bundle.
    cpSync(sourceHub, hubDir, { recursive: true, verbatimSymlinks: true });
    for (const model of MODELS) {
      if (!existsSync(join(hubDir, model.dir))) throw new Error(`H8_HF_CACHE is missing ${model.dir}`);
    }
    return;
  }
  const hfHome = join(cache, "hf");
  const script = `import json, sys
from huggingface_hub import snapshot_download
specs = json.loads(sys.argv[1])
for spec in specs:
    snapshot_download(repo_id=spec["repo"], revision=spec["revision"])
`;
  run(pythonBin, ["-c", script, JSON.stringify(MODELS)], {
    env: {
      ...process.env,
      PYTHONPATH: siteDir,
      PYTHONNOUSERSITE: "1",
      HF_HOME: hfHome,
      HUGGINGFACE_HUB_CACHE: join(hfHome, "hub"),
    },
  });
  cpSync(join(hfHome, "hub"), hubDir, { recursive: true, verbatimSymlinks: true });
  for (const model of MODELS) {
    if (!existsSync(join(hubDir, model.dir))) throw new Error(`downloaded HF cache is missing ${model.dir}`);
  }
}

function packageVersion(siteDir, distPrefix) {
  const entry = readdirSync(siteDir).find((name) => name.startsWith(`${distPrefix}-`) && name.endsWith(".dist-info"));
  return entry ? entry.slice(distPrefix.length + 1, -".dist-info".length) : undefined;
}

function main() {
  if (existsSync(outDir) && !process.argv.includes("--force")) {
    const manifest = join(outDir, "manifest.json");
    if (existsSync(manifest)) {
      console.log(`prepare-hindsight: ${outDir} already present (use --force to rebuild)`);
      return;
    }
  }
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const uv = ensureUv();
  const { dir: pythonDir, pythonBin } = ensurePython(uv);
  console.log(`prepare-hindsight: uv=${uv} python=${pythonBin}`);
  cpSync(pythonDir, join(stage, "python", pythonDir.split("/").pop()), { recursive: true, verbatimSymlinks: true });
  const siteDir = installSite(uv, pythonBin);
  const installedHindsight = packageVersion(siteDir, "hindsight_api");
  if (installedHindsight !== HINDSIGHT_VERSION) throw new Error(`hindsight-api version mismatch: ${installedHindsight}`);
  const pg0Version = packageVersion(siteDir, "pg0_embedded");
  stageModels(pythonBin, siteDir);
  mkdirSync(join(stage, "bin"), { recursive: true });
  cpSync(uv, join(stage, "bin", "uv"));
  chmodSync(join(stage, "bin", "uv"), 0o755);
  const bundledPython = join(stage, "python", pythonDir.split("/").pop(), "bin", "python3.12");
  const manifest = {
    schemaVersion: 1,
    helperVersion: HELPER_VERSION,
    hindsightVersion: HINDSIGHT_VERSION,
    pythonVersion: PYTHON_VERSION,
    uvVersion: run(uv, ["--version"]).trim().split(" ")[1] || UV_VERSION,
    ...(pg0Version ? { pg0Version } : {}),
    arch: platformArch,
    models: MODELS.map((model) => model.repo),
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // Smoke check that the portable tree imports without touching the host Python.
  run(bundledPython, ["-c", "import hindsight_api, pg0, torch, transformers; print('hindsight', hindsight_api.__version__ if hasattr(hindsight_api, '__version__') else 'ok')"], {
    env: { ...process.env, PYTHONPATH: join(stage, "site"), PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1" },
  });
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(dirname(outDir), { recursive: true });
  renameSync(stage, outDir);
  const size = run("du", ["-sh", outDir]).split("\t")[0];
  console.log(`prepare-hindsight: staged ${outDir} (${size}), hindsight=${HINDSIGHT_VERSION} pg0=${pg0Version ?? "?"} models=${MODELS.length}`);
}

try {
  main();
} catch (error) {
  rmSync(stage, { recursive: true, force: true });
  console.error(`prepare-hindsight failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
