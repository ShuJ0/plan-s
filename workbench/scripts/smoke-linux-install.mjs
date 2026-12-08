// Proves the built Ubuntu packages install, upgrade in place under the retained
// package name, and uninstall without touching the user's data folder.
//
//   sudo node scripts/smoke-linux-install.mjs <Workbench-amd64.deb> <Workbench-x86_64.rpm>
//
// Needs root (dpkg and rpm write /opt and /usr), rpm + rpmbuild, desktop-file-utils,
// and Xvfb + dbus-x11 for the launch smoke. The portable rules also run on a
// development machine: pnpm exec vitest run scripts/linux-install-acceptance.test.ts
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  APP_ASAR_PATH,
  APP_ROOT,
  DATA_FOLDER,
  DESKTOP_ENTRY_PATH,
  ICON_PATH,
  LEGACY_DESKTOP_ENTRY_PATH,
  LEGACY_PACKAGE_VERSION,
  PACKAGE_NAME,
  PRODUCT_NAME,
  dataFolderProblems,
  desktopEntryProblems,
  dpkgInstalledNames,
  installedPackageProblems,
  launcherMarkerProblems,
  legacyDebControl,
  legacyDebDesktopEntry,
  legacyRpmSpec,
  missingDependencies,
  packageAbsentProblems,
  parseDebDepends,
  removalProblems,
  rpmDependencyProblems,
  upgradeLeftoverProblems,
} from "./linux-install-acceptance.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

const REQUIRED_TOOLS = [
  "desktop-file-validate",
  "dpkg",
  "dpkg-deb",
  "dpkg-query",
  "rpm",
  "rpmbuild",
  "dbus-run-session",
  "xvfb-run",
];

const USAGE = `usage: node scripts/smoke-linux-install.mjs <Workbench-amd64.deb> <Workbench-x86_64.rpm> [--dry-run]

Fresh-installs each package with dpkg -i / rpm -i, upgrades an old 0.1.7 package
of the same name in place, verifies the installed desktop entry, launcher
marker, and window title, then uninstalls and checks the data folder.

Runs only as root on Linux (Ubuntu 24.04 x86_64). Prepare a host or container:
  apt-get install -y apparmor rpm desktop-file-utils xvfb dbus-x11
  pnpm install --frozen-lockfile && pnpm build:cua:linux && pnpm package:linux
  sudo node scripts/smoke-linux-install.mjs release/Workbench-<version>-amd64.deb release/Workbench-<version>-x86_64.rpm

The DEB lane installs the artifact's own Depends with apt first. Ubuntu's rpm
database cannot resolve the RPM's Fedora dependencies, so the RPM lane uses
--nodeps after asserting the declarations; on Fedora set OMB_RPM_RESOLVE_DEPS=1
and let rpm resolve them.

--dry-run prints the plan and the tools this host is missing, without root;
the artifact paths need not exist.
On a development machine, run the portable half instead:
  pnpm exec vitest run scripts/linux-install-acceptance.test.ts`;

function fail(message) {
  throw new Error(`[smoke-linux-install] ${message}`);
}

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const dryRun = argv.includes("--dry-run");
const positional = argv.filter((argument) => argument !== "--dry-run");
if (positional.length !== 2) {
  console.error(USAGE);
  process.exit(1);
}
if (!dryRun && (process.platform !== "linux" || process.getuid?.() !== 0)) {
  fail("runs only as root on Linux; use sudo on an Ubuntu 24.04 host or in a disposable container");
}

const artifacts = { deb: path.resolve(positional[0]), rpm: path.resolve(positional[1]) };
for (const [format, artifact] of Object.entries(artifacts)) {
  if (!artifact.endsWith(`.${format}`)) {
    fail(`pass the built .${format} artifact; ${artifact} does not have the .${format} suffix`);
  }
  if (!dryRun && !fs.existsSync(artifact)) {
    fail(`pass the built .${format} artifact; ${artifact} does not exist`);
  }
}

const missingTools = REQUIRED_TOOLS.filter(
  (tool) => spawnSync(tool, ["--version"], { stdio: "ignore" }).error?.code === "ENOENT",
);

if (dryRun) {
  console.log(`[smoke-linux-install] plan (nothing is installed)`);
  console.log(`  package: ${PACKAGE_NAME} ${version}; upgrade fixture: ${LEGACY_PACKAGE_VERSION}`);
  console.log(`  DEB fresh install: dpkg -i ${artifacts.deb}`);
  console.log(`  DEB same-name upgrade: dpkg -i ${artifacts.deb} over ${LEGACY_PACKAGE_VERSION}`);
  console.log(`  RPM fresh install: rpm -i ${artifacts.rpm}`);
  console.log(`  RPM same-name upgrade: rpm -U ${artifacts.rpm} over ${LEGACY_PACKAGE_VERSION}`);
  console.log(`  uninstall: dpkg --purge ${PACKAGE_NAME} / rpm -e ${PACKAGE_NAME}`);
  console.log(
    missingTools.length > 0
      ? `  missing on this host: ${missingTools.join(", ")} (a real run needs them)`
      : "  every required tool is present; drop --dry-run to install",
  );
  process.exit(0);
}

const requestedBase = process.env.RUNNER_TEMP;
if (requestedBase !== undefined && (!path.isAbsolute(requestedBase) || !fs.existsSync(requestedBase))) {
  fail("RUNNER_TEMP must be an existing absolute path when it is set");
}
const base = path.resolve(requestedBase ?? os.tmpdir());

function installedQuery(format) {
  try {
    if (format === "deb") {
      return execFileSync(
        "dpkg-query",
        ["-W", "-f=${Package} ${Version} ${db:Status-Abbrev}\n", PACKAGE_NAME],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
    }
    return execFileSync("rpm", ["--dbpath", rpmdb, "-qa", "--queryformat", "%{NAME} %{VERSION}\n", PACKAGE_NAME], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

const workspace = fs.mkdtempSync(path.join(base, "omb-linux-install-"));
if (path.dirname(workspace) !== base) {
  fail(`the fixture escaped its temporary directory: ${workspace}`);
}
const home = path.join(workspace, "home");
// Debian/Ubuntu's rpm moves the default database to ~/.rpmdb
// (debian/patches/rpmdb-in-home.patch). Every command below runs with a
// fixture HOME, so pin one database path instead of letting install and query
// resolve different homes.
const rpmdb = path.join(workspace, "rpmdb");
const rpmDependencyArgs = process.env.OMB_RPM_RESOLVE_DEPS === "1" ? [] : ["--nodeps"];
let dataFolderBefore = {};

function command(name, args, description, extraEnv = {}) {
  try {
    execFileSync(name, args, { stdio: "inherit", env: { ...process.env, HOME: home, ...extraEnv } });
  } catch (error) {
    fail(`${description} (exit ${error.status ?? error.signal ?? error.code})`);
  }
}

function snapshotDataFolder() {
  const folder = path.join(home, DATA_FOLDER);
  const snapshot = {};
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else snapshot[path.relative(folder, full)] = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
    }
  };
  if (fs.existsSync(folder)) walk(folder);
  return snapshot;
}

function assertDataFolder(stage) {
  const problems = dataFolderProblems({ before: dataFolderBefore, after: snapshotDataFolder() });
  if (problems.length > 0) fail(`${stage} touched the user data folder:\n- ${problems.join("\n- ")}`);
}

function assertInstalled(format, expectedVersion, stage) {
  const problems = installedPackageProblems({ format, query: installedQuery(format), expectedVersion });
  if (problems.length > 0) fail(`${stage}: ${problems.join("; ")}`);
}

function assertRemoved(format, stage) {
  const problems = packageAbsentProblems({ format, query: installedQuery(format) });
  if (problems.length > 0) fail(`${stage}: ${problems.join("; ")}`);
  const removal = removalProblems({
    appRootExists: fs.existsSync(APP_ROOT),
    desktopEntryExists: fs.existsSync(DESKTOP_ENTRY_PATH),
    iconExists: fs.existsSync(ICON_PATH),
  });
  if (removal.length > 0) fail(`${stage}: ${removal.join("; ")}`);
}

function assertInstalledFiles(label) {
  for (const [file, description] of [
    [path.join(APP_ROOT, PACKAGE_NAME), "application executable"],
    [DESKTOP_ENTRY_PATH, "desktop entry"],
    [ICON_PATH, "icon"],
    [APP_ASAR_PATH, "app.asar"],
  ]) {
    if (!fs.existsSync(file)) fail(`${label}: the ${description} is missing at ${file}`);
  }
  if ((fs.statSync(path.join(APP_ROOT, PACKAGE_NAME)).mode & 0o111) === 0) {
    fail(`${label}: ${path.join(APP_ROOT, PACKAGE_NAME)} is not executable`);
  }
  const appRoot = fs.lstatSync(APP_ROOT);
  if (!appRoot.isDirectory() || appRoot.isSymbolicLink() || (appRoot.mode & 0o777) !== 0o755) {
    fail(`${label}: ${APP_ROOT} must be a real directory with mode 755`);
  }
  const chromiumSandbox = path.join(APP_ROOT, "chrome-sandbox");
  const sandboxMode = fs.statSync(chromiumSandbox).mode & 0o7777;
  if (sandboxMode !== 0o4755) {
    fail(`${label}: chrome-sandbox must be 4755, found ${sandboxMode.toString(8)}`);
  }
  const desktopProblems = desktopEntryProblems(fs.readFileSync(DESKTOP_ENTRY_PATH, "utf8"));
  if (desktopProblems.length > 0) fail(`${label}: ${desktopProblems.join("; ")}`);
  command("desktop-file-validate", [DESKTOP_ENTRY_PATH], `${label}: desktop-file-validate rejected ${DESKTOP_ENTRY_PATH}`);
  const markerProblems = launcherMarkerProblems(fs.readFileSync(APP_ASAR_PATH, "utf8"));
  if (markerProblems.length > 0) fail(`${label}: ${markerProblems.join("; ")}`);
  const leftovers = upgradeLeftoverProblems({
    legacyDesktopEntryExists: fs.existsSync(LEGACY_DESKTOP_ENTRY_PATH),
    legacyFixtureExists: fs.existsSync(path.join(APP_ROOT, "resources", "legacy-upgrade-fixture")),
  });
  if (leftovers.length > 0) fail(`${label}: ${leftovers.join("; ")}`);
}

function dpkgInstalled() {
  return dpkgInstalledNames(
    execFileSync("dpkg-query", ["-W", "-f=${Package}\t${db:Status-Abbrev}\t${Provides}\n"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
}

function assertDebDependencies(artifact) {
  const depends = parseDebDepends(execFileSync("dpkg-deb", ["--field", artifact, "Depends"], { encoding: "utf8" }));
  if (!depends.includes("apparmor")) {
    fail("the DEB does not declare apparmor; its post-install hook needs it on Ubuntu 24.04");
  }
  const missing = missingDependencies({ depends, installed: [...dpkgInstalled()] });
  if (missing.length === 0) return;
  console.log(`[smoke-linux-install] DEB: installing the artifact's declared dependencies: ${missing.join(" ")}`);
  command(
    "apt-get",
    ["install", "-y", "--no-install-recommends", ...missing],
    "apt-get could not install the DEB's declared dependencies",
    { DEBIAN_FRONTEND: "noninteractive" },
  );
  const installed = dpkgInstalled();
  const stillMissing = missing.filter((name) => !installed.has(name));
  if (stillMissing.length > 0) {
    fail(`apt-get did not install the DEB's declared dependencies: ${stillMissing.join(" ")}`);
  }
}

function assertRpmDependencies(artifact) {
  const problems = rpmDependencyProblems(execFileSync("rpm", ["-qpR", artifact], { encoding: "utf8" }));
  if (problems.length > 0) fail(`the RPM's declarations are incomplete: ${problems.join("; ")}`);
  console.log(
    "[smoke-linux-install] RPM: dependencies are declared; Ubuntu's rpm database cannot resolve Fedora packages, so this lane installs with --nodeps (set OMB_RPM_RESOLVE_DEPS=1 on Fedora to resolve them)",
  );
}

function buildLegacyDeb() {
  const tree = path.join(workspace, "legacy-deb");
  const control = path.join(tree, "DEBIAN");
  const app = path.join(tree, "opt", "Workbench");
  const applications = path.join(tree, "usr", "share", "applications");
  fs.mkdirSync(control, { recursive: true, mode: 0o755 });
  fs.mkdirSync(path.join(app, "resources"), { recursive: true, mode: 0o775 });
  fs.mkdirSync(applications, { recursive: true, mode: 0o755 });
  fs.chmodSync(app, 0o775);
  fs.chmodSync(path.join(app, "resources"), 0o775);
  fs.writeFileSync(path.join(control, "control"), legacyDebControl(LEGACY_PACKAGE_VERSION), { mode: 0o644 });
  fs.writeFileSync(path.join(app, PACKAGE_NAME), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(app, "resources", "legacy-upgrade-fixture"), `${LEGACY_PACKAGE_VERSION}\n`, { mode: 0o644 });
  fs.writeFileSync(path.join(applications, `${PACKAGE_NAME}.desktop`), legacyDebDesktopEntry(), { mode: 0o644 });
  const deb = path.join(workspace, `${PACKAGE_NAME}_${LEGACY_PACKAGE_VERSION}_amd64.deb`);
  command("dpkg-deb", ["--build", "--root-owner-group", tree, deb], "could not build the legacy DEB fixture");
  return deb;
}

function buildLegacyRpm() {
  const top = path.join(workspace, "rpmbuild");
  for (const directory of ["BUILD", "RPMS", "SOURCES", "SPECS", "SRPMS"]) {
    fs.mkdirSync(path.join(top, directory), { recursive: true });
  }
  const spec = path.join(top, "SPECS", `${PACKAGE_NAME}.spec`);
  fs.writeFileSync(spec, legacyRpmSpec(LEGACY_PACKAGE_VERSION));
  command(
    "rpmbuild",
    ["-bb", "--define", `_topdir ${top}`, "--define", "_build_id_links none", spec],
    "could not build the legacy RPM fixture",
  );
  const rpm = path.join(top, "RPMS", "x86_64", `${PACKAGE_NAME}-${LEGACY_PACKAGE_VERSION}-1.x86_64.rpm`);
  if (!fs.existsSync(rpm)) fail(`the legacy RPM fixture is missing at ${rpm}`);
  return rpm;
}

function launchInstalledApp() {
  const runtimeDirectory = fs.mkdtempSync(path.join(workspace, "runtime-"));
  fs.chmodSync(runtimeDirectory, 0o700);
  const smoke = spawnSync(
    "dbus-run-session",
    ["--", "xvfb-run", "-a", process.execPath, path.join(root, "scripts", "smoke-linux-package.mjs")],
    {
      cwd: root,
      env: {
        ...process.env,
        XDG_RUNTIME_DIR: runtimeDirectory,
        OMB_SMOKE_EXECUTABLE: path.join(APP_ROOT, PACKAGE_NAME),
        OMB_SMOKE_BUNDLED_CUA: "1",
      },
      stdio: "inherit",
    },
  );
  if (smoke.error) fail(`the installed-app launch smoke could not start: ${smoke.error.message}`);
  if (smoke.status !== 0) {
    fail(`the app installed from the package failed its launch smoke (exit ${smoke.status ?? smoke.signal})`);
  }
}

function acceptDeb(artifact) {
  assertDebDependencies(artifact);
  console.log("[smoke-linux-install] DEB: fresh install with dpkg -i");
  command("dpkg", ["--install", artifact], "dpkg -i could not install the Workbench DEB");
  assertInstalled("deb", version, "the fresh DEB install");
  assertInstalledFiles("DEB");
  assertDataFolder("the fresh DEB install");
  console.log("[smoke-linux-install] DEB: launch the installed app and check its window title");
  launchInstalledApp();
  command("dpkg", ["--purge", PACKAGE_NAME], "dpkg --purge could not remove the Workbench DEB");
  assertRemoved("deb", "the DEB purge");
  assertDataFolder("the DEB purge");

  console.log("[smoke-linux-install] DEB: same-name upgrade from 0.1.7 with dpkg -i");
  command("dpkg", ["--install", buildLegacyDeb()], "dpkg could not install the legacy DEB fixture");
  assertInstalled("deb", LEGACY_PACKAGE_VERSION, "the legacy DEB fixture");
  command("dpkg", ["--install", artifact], "dpkg -i could not upgrade the Workbench DEB");
  assertInstalled("deb", version, "the DEB upgrade");
  assertInstalledFiles("DEB after upgrade");
  assertDataFolder("the DEB upgrade");
  command("dpkg", ["--purge", PACKAGE_NAME], "dpkg --purge could not remove the upgraded Workbench DEB");
  assertRemoved("deb", "the DEB purge after upgrade");
  assertDataFolder("the DEB purge after upgrade");
}

function acceptRpm(artifact) {
  fs.mkdirSync(rpmdb, { recursive: true, mode: 0o755 });
  execFileSync("rpm", ["--dbpath", rpmdb, "--initdb"], { stdio: "ignore" });
  assertRpmDependencies(artifact);

  console.log("[smoke-linux-install] RPM: fresh install with rpm -i");
  command("rpm", ["--dbpath", rpmdb, "--install", ...rpmDependencyArgs, artifact], "rpm -i could not install the Workbench RPM");
  assertInstalled("rpm", version, "the fresh RPM install");
  assertInstalledFiles("RPM");
  assertDataFolder("the fresh RPM install");
  console.log("[smoke-linux-install] RPM: launch the installed app and check its window title");
  launchInstalledApp();
  command("rpm", ["--dbpath", rpmdb, "--erase", PACKAGE_NAME], "rpm -e could not remove the Workbench RPM");
  assertRemoved("rpm", "the RPM erase");
  assertDataFolder("the RPM erase");

  console.log("[smoke-linux-install] RPM: same-name upgrade from 0.1.7 with rpm -U");
  command("rpm", ["--dbpath", rpmdb, "--install", ...rpmDependencyArgs, buildLegacyRpm()], "rpm could not install the legacy RPM fixture");
  assertInstalled("rpm", LEGACY_PACKAGE_VERSION, "the legacy RPM fixture");
  command("rpm", ["--dbpath", rpmdb, "--upgrade", ...rpmDependencyArgs, artifact], "rpm -U could not upgrade the Workbench RPM");
  assertInstalled("rpm", version, "the RPM upgrade");
  assertInstalledFiles("RPM after upgrade");
  assertDataFolder("the RPM upgrade");
  command("rpm", ["--dbpath", rpmdb, "--erase", PACKAGE_NAME], "rpm -e could not remove the upgraded Workbench RPM");
  assertRemoved("rpm", "the RPM erase after upgrade");
  assertDataFolder("the RPM erase after upgrade");
}

try {
  for (const format of ["deb", "rpm"]) {
    const problems = packageAbsentProblems({ format, query: installedQuery(format) });
    if (problems.length > 0) fail(`refusing to replace an existing Workbench installation: ${problems.join("; ")}`);
  }
  fs.mkdirSync(path.join(home, DATA_FOLDER, "threads"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(home, DATA_FOLDER, "config.json"),
    JSON.stringify({ instances: { ghost: { driver: "not-a-real-driver", displayName: "Ghost" } } }),
    { mode: 0o600 },
  );
  fs.writeFileSync(path.join(home, DATA_FOLDER, "threads", "example.ndjson"), '{"event":"fixture"}\n', { mode: 0o600 });
  dataFolderBefore = snapshotDataFolder();

  acceptDeb(artifacts.deb);
  acceptRpm(artifacts.rpm);
  console.log(
    `[smoke-linux-install] OK: ${PACKAGE_NAME} ${version} fresh-installed, upgraded from ${LEGACY_PACKAGE_VERSION}, and uninstalled as ${PRODUCT_NAME}; ${DATA_FOLDER} survived`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  try {
    execFileSync("dpkg", ["--purge", PACKAGE_NAME], { stdio: "ignore" });
  } catch {}
  try {
    execFileSync("rpm", ["--dbpath", rpmdb, "--erase", PACKAGE_NAME], { stdio: "ignore" });
  } catch {}
  fs.rmSync(workspace, { recursive: true, force: true });
}