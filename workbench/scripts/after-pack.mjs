import { chmod, lstat, readFile, readdir } from "node:fs/promises";
import { statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { LICENSE_FILES } from "./cua-linux-release.mjs";
import {
  executableTarget,
  verifyCloudflaredExecutable,
} from "./prepare-cloudflared.mjs";
import { fileURLToPath } from "node:url";
import { verifyBrowserBundle } from "./prepare-browser.mjs";
import { pinnedClaudeSdkVersion, pinnedCursorSdkVersion, pinnedDuckdbVersion, pinnedOnePasswordVersion, pinnedResvgVersion, verifyDuckdbTree } from "./prepare-duckdb.mjs";
import { LIPO_ARCH, isMachO, writeThinMachO } from "./mac-thin.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

async function requireRealDirectory(directory, mode = 0o755) {
  const details = await lstat(directory);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error(`Package resource must be a real directory: ${directory}`);
  }
  if (mode !== undefined) await chmod(directory, mode);
}

async function requireRegularFile(file, mode) {
  const details = await lstat(file);
  if (!details.isFile() || details.isSymbolicLink()) {
    throw new Error(`Package resource must be a regular file: ${file}`);
  }
  if (mode !== undefined) await chmod(file, mode);
}

async function validateCloudflared(resources, platform, required) {
  const root = path.join(resources, "cloudflared");
  try {
    await lstat(root);
  } catch (error) {
    // Unit fixtures for the older CUA-only hook do not carry every packaged
    // resource. A real electron-builder context must fail closed because its
    // copier only warns when an extraResources `from` path is missing.
    if (error?.code === "ENOENT" && !required) return;
    throw error;
  }

  const unixMode = platform === "win32" ? undefined : 0o755;
  await requireRealDirectory(root, unixMode);
  const executable = path.join(root, platform === "win32" ? "cloudflared.exe" : "cloudflared");
  if (JSON.stringify(await readdir(root)) !== JSON.stringify([path.basename(executable)])) {
    throw new Error(`Unexpected entries in packaged cloudflared resource: ${root}`);
  }
  await requireRegularFile(executable, unixMode);
  const target = executableTarget(await readFile(executable));
  const allowed = {
    darwin: new Set(["darwin-arm64", "darwin-x64"]),
    linux: new Set(["linux-x64"]),
    win32: new Set(["win32-x64"]),
  }[platform];
  if (!allowed?.has(target)) {
    throw new Error(`Packaged ${platform} app contains the wrong cloudflared target: ${target}`);
  }
  // A freshly copied binary can miss the 10 s version check while macOS assesses
  // it for the first time. One long-timeout run here absorbs that delay; the
  // real check below stays unchanged.
  if (target === `${process.platform}-${process.arch}`) {
    spawnSync(executable, ["version"], { timeout: 30_000, stdio: "ignore" });
  }
  verifyCloudflaredExecutable(executable, target);

  const licenses = path.join(resources, "licenses");
  await requireRealDirectory(licenses, unixMode);
  await requireRegularFile(
    path.join(licenses, "cloudflared-LICENSE.txt"),
    platform === "win32" ? undefined : 0o644,
  );
  await requireRegularFile(
    path.join(licenses, "cloudflared-README.md"),
    platform === "win32" ? undefined : 0o644,
  );
}

// The DuckDB binding the server requires at runtime (server/data/engine.ts):
// the pinned packages, the native binding beside its library, and on macOS
// only this app's slice, so an Intel Mac never gets an arm64-only dylib.
async function validateDuckdb(resources, platform, arch, required) {
  const duckdb = path.join(resources, "duckdb");
  const present = await lstat(duckdb).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  // Unit fixtures carry only the resources they test; a real build fails
  // closed because electron-builder only warns about a missing `from`.
  if (!present && !required) return;
  if (!arch) throw new Error(`Unsupported DuckDB package architecture: ${arch}`);
  await requireRealDirectory(duckdb, platform === "win32" ? undefined : 0o755);
  await verifyDuckdbTree(duckdb, platform, arch, pinnedDuckdbVersion(root), pinnedResvgVersion(root), pinnedOnePasswordVersion(root), pinnedCursorSdkVersion(root), pinnedClaudeSdkVersion(root));
}

// Google ships macOS Platform Tools universal, and the shared top-level
// extraResources entry copies that tree into both single-arch apps. Keep only
// this app's slice, before electron-builder signs the nested code.
async function thinMacPlatformTools(resources, arch) {
  const root = path.join(resources, "android-platform-tools", "darwin");
  let entries;
  try {
    entries = await readdir(root, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (!arch) throw new Error("Unsupported macOS package architecture for Android Platform Tools");
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && await isMachO(file)) await writeThinMachO(file, file, LIPO_ARCH[arch]);
  }
}

// The local Hindsight runtime helper: an independent, non-asar component in
// Resources/hindsight-helper. Only macOS arm64 ships it in H8.
async function validateHindsightHelper(resources, platform, arch, required) {
  if (platform !== "darwin" || arch !== "arm64") return;
  const root = path.join(resources, "hindsight-helper");
  let present = true;
  try {
    await lstat(root);
  } catch (error) {
    if (error?.code === "ENOENT") present = false;
    else throw error;
  }
  if (!present && !required) return;
  if (!present) throw new Error(`Packaged macOS arm64 app is missing Resources/hindsight-helper`);
  await requireRealDirectory(root, 0o755);
  const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
  if (manifest?.schemaVersion !== 1 || manifest?.hindsightVersion !== "1.3.2" || typeof manifest?.helperVersion !== "string") {
    throw new Error(`Packaged hindsight-helper manifest is invalid: ${root}/manifest.json`);
  }
  const pythonEntries = await readdir(path.join(root, "python"));
  const python = pythonEntries.map((entry) => path.join(root, "python", entry, "bin", "python3.12")).find((file) => fsExistsSync(file));
  if (!python) throw new Error("Packaged hindsight-helper is missing its standalone python3.12 binary");
  await requireRegularFile(python, 0o755);
  await requireRealDirectory(path.join(root, "site"), 0o755);
  await requireRealDirectory(path.join(root, "site", "hindsight_api"), 0o755);
  await requireRealDirectory(path.join(root, "site", "pg0"), 0o755);
  await requireRegularFile(path.join(root, "site", "pg0", "bin", "pg0"), 0o755);
  await requireRegularFile(path.join(root, "bin", "uv"), 0o755);
  for (const model of ["models--BAAI--bge-small-en-v1.5", "models--hindsight-ai--hs-rerank-1"]) {
    const ref = path.join(root, "models", "hub", model, "refs", "main");
    await requireRegularFile(ref, 0o644);
    const revision = (await readFile(ref, "utf8")).trim();
    if (!fsExistsSync(path.join(root, "models", "hub", model, "snapshots", revision, "config.json"))) {
      throw new Error(`Packaged hindsight-helper model snapshot is unreadable: ${model}`);
    }
  }
}

function fsExistsSync(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// electron-builder normalizes copied resource directories to 0775. That is
// unsafe for a root-owned executable path after DEB/AppImage installation, so
// repair and revalidate the exact tree after resources are copied and before
// either artifact target is assembled.
export default async function afterPack(context) {
  const resources = context.packager?.getResourcesDir?.(context.appOutDir) ?? (
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, "Workbench.app", "Contents", "Resources")
      : path.join(context.appOutDir, "resources")
  );
  await validateCloudflared(resources, context.electronPlatformName, Boolean(context.packager));
  const browserRoot = path.join(resources, "browser-engine");
  const hasBrowser = await lstat(browserRoot).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  const arch = { 1: "x64", 3: "arm64" }[context.arch];
  // electron-builder warns and skips missing extraResources. A real package
  // must fail here, before signing, rather than silently ship without Chrome.
  if (hasBrowser || context.packager) {
    if (!arch) throw new Error(`Unsupported desktop browser package architecture: ${context.arch}`);
    await verifyBrowserBundle(browserRoot, `${context.electronPlatformName}-${arch}`);
  }
  await validateDuckdb(resources, context.electronPlatformName, arch, Boolean(context.packager));
  await validateHindsightHelper(resources, context.electronPlatformName, arch, Boolean(context.packager));
  if (context.electronPlatformName === "darwin") await thinMacPlatformTools(resources, arch);

  if (context.electronPlatformName !== "linux") return;

  const cuaRoot = path.join(resources, "cua-linux-x64");
  const licenses = path.join(cuaRoot, "licenses");
  for (const directory of [context.appOutDir, resources, cuaRoot, licenses]) {
    await requireRealDirectory(directory);
  }
  for (const executable of ["cua-driver", "cua-cursor-theme"]) {
    await requireRegularFile(path.join(cuaRoot, executable), 0o755);
  }
  await requireRegularFile(path.join(cuaRoot, "release.json"), 0o644);
  for (const license of LICENSE_FILES) {
    await requireRegularFile(path.join(licenses, license), 0o644);
  }
}
