// The acceptance's portable half: what an installed Workbench package must look
// like on disk, what dpkg/rpm must report after an in-place upgrade, and what
// must survive an uninstall. The Linux-only half (dpkg, rpm, an installed
// Electron app) lives in smoke-linux-install.mjs and runs on an Ubuntu host or
// container; these portable rules run on macOS and Linux.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  APP_ROOT,
  APP_ID,
  DATA_FOLDER,
  DESKTOP_ENTRY_PATH,
  EXECUTABLE_PATH,
  ICON_PATH,
  LAUNCHER_MARKER_KEY,
  LEGACY_PACKAGE_VERSION,
  LEGACY_DESKTOP_ENTRY_PATH,
  LEGACY_LAUNCHER_MARKER_KEY,
  PACKAGE_NAME,
  dataFolderProblems,
  desktopEntryProblems,
  dpkgInstalledNames,
  installedPackageProblems,
  launcherMarkerProblems,
  legacyDebControl,
  legacyRpmSpec,
  missingDependencies,
  packageAbsentProblems,
  parseDebDepends,
  rpmDependencyProblems,
  removalProblems,
  upgradeLeftoverProblems,
} from "./linux-install-acceptance.mjs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

// electron-builder's LinuxTargetHelper writes this entry from electron-builder.yml:
// productName/desktopName/executableName plus the two registered protocols.
const installedDesktopEntry = [
  "[Desktop Entry]",
  "Name=Workbench",
  `Exec=${EXECUTABLE_PATH} %U`,
  "Terminal=false",
  "Type=Application",
  "Icon=openmausbot",
  "StartupWMClass=com.shuj0.workbench",
  "Comment=Your own team of AI bots, in a chat app",
  "MimeType=x-scheme-handler/workbench;x-scheme-handler/openmausbot;",
  "Categories=Utility;",
  "Keywords=AI;Agents;Chat;Productivity;",
  "",
].join("\n");

const asarWithMarkers = [
  'export const MAC_ID_KEY = "WorkbenchLocalApp";',
  `export const LINUX_ID_KEY = "${LAUNCHER_MARKER_KEY}";`,
  `export const LINUX_LEGACY_ID_KEYS = ["${LEGACY_LAUNCHER_MARKER_KEY}"];`,
].join("\n");

const dataFolder = {
  "config.json": "hash-config",
  "threads/example.ndjson": "hash-thread",
};

describe("installed desktop entry", () => {
  it("accepts the entry electron-builder writes for the Workbench package", () => {
    expect(desktopEntryProblems(installedDesktopEntry)).toEqual([]);
  });

  it("rejects the upstream display name and window class", () => {
    const oldBrand = installedDesktopEntry
      .replace("Name=Workbench", "Name=OpenMausBot")
      .replace("StartupWMClass=com.shuj0.workbench", "StartupWMClass=com.openmausbot.app");
    expect(desktopEntryProblems(oldBrand)).toEqual(
      expect.arrayContaining([
        `desktop entry Name is "OpenMausBot", expected "Workbench"`,
        'desktop entry StartupWMClass is "com.openmausbot.app", expected "com.shuj0.workbench"',
      ]),
    );
  });

  it("rejects an Exec that starts a second installation under another path", () => {
    const secondInstall = installedDesktopEntry.replace(
      `Exec=${EXECUTABLE_PATH} %U`,
      "Exec=/opt/openmausbot/openmausbot %U",
    );
    expect(desktopEntryProblems(secondInstall)).toContain(
      'desktop entry Exec is "/opt/openmausbot/openmausbot %U", expected "/opt/Workbench/openmausbot %U"',
    );
  });

  it("keeps the new deep link scheme registered beside the legacy one", () => {
    expect(desktopEntryProblems(installedDesktopEntry.replace(/^MimeType=.*$/m, "MimeType=x-scheme-handler/openmausbot;"))).toContain(
      "desktop entry MimeType does not register x-scheme-handler/workbench",
    );
    expect(desktopEntryProblems(installedDesktopEntry.replace(/^MimeType=.*$/m, "MimeType=x-scheme-handler/workbench;"))).toContain(
      "desktop entry MimeType does not keep x-scheme-handler/openmausbot for old links",
    );
  });

  it("names the exact paths the installed package is expected to own", () => {
    expect(PACKAGE_NAME).toBe("openmausbot");
    expect(APP_ID).toBe("com.shuj0.workbench");
    expect(APP_ROOT).toBe("/opt/Workbench");
    expect(EXECUTABLE_PATH).toBe("/opt/Workbench/openmausbot");
    expect(DESKTOP_ENTRY_PATH).toBe("/usr/share/applications/com.shuj0.workbench.desktop");
    expect(ICON_PATH).toBe("/usr/share/icons/hicolor/scalable/apps/openmausbot.svg");
    expect(DATA_FOLDER).toBe(".workbench");
  });
});

describe("package records after install and upgrade", () => {
  it("accepts one installed DEB at the built version", () => {
    expect(installedPackageProblems({ format: "deb", query: `${PACKAGE_NAME} ${version} ii `, expectedVersion: version })).toEqual([]);
  });

  it("accepts one installed RPM at the built version", () => {
    expect(installedPackageProblems({ format: "rpm", query: `${PACKAGE_NAME} ${version}\n`, expectedVersion: version })).toEqual([]);
  });

  it("rejects an upgrade that leaves the old version installed", () => {
    expect(
      installedPackageProblems({ format: "deb", query: `${PACKAGE_NAME} 0.1.7 ii `, expectedVersion: version }),
    ).toEqual([`${PACKAGE_NAME} is installed at 0.1.7, expected ${version}`]);
  });

  it("rejects two installed copies of the same package", () => {
    expect(
      installedPackageProblems({
        format: "rpm",
        query: `${PACKAGE_NAME} 0.1.7\n${PACKAGE_NAME} ${version}\n`,
        expectedVersion: version,
      }),
    ).toEqual([`the upgrade left 2 ${PACKAGE_NAME} packages installed; it must replace the old package, not add one`]);
  });

  it("rejects a package that is only half configured", () => {
    expect(
      installedPackageProblems({ format: "deb", query: `${PACKAGE_NAME} ${version} iF `, expectedVersion: version }),
    ).toEqual([`${PACKAGE_NAME} is not installed after the package manager finished`]);
  });

  it("treats an empty query as not installed", () => {
    expect(installedPackageProblems({ format: "deb", query: "", expectedVersion: version })).toEqual([
      `${PACKAGE_NAME} is not installed after the package manager finished`,
    ]);
    expect(packageAbsentProblems({ format: "deb", query: "" })).toEqual([]);
    expect(packageAbsentProblems({ format: "rpm", query: "" })).toEqual([]);
  });

  it("reports a package that survived its own removal", () => {
    expect(packageAbsentProblems({ format: "rpm", query: `${PACKAGE_NAME} ${version}\n` })).toEqual([
      `${PACKAGE_NAME} is still installed after uninstall`,
    ]);
  });
});

describe("packaged launcher marker", () => {
  it("accepts a build that writes the Workbench marker and still reads the old one", () => {
    expect(launcherMarkerProblems(asarWithMarkers)).toEqual([]);
  });

  it("rejects a build that still writes the upstream marker", () => {
    const oldMarker = `export const LINUX_ID_KEY = "${LEGACY_LAUNCHER_MARKER_KEY}";`;
    expect(launcherMarkerProblems(`export const LINUX_LEGACY_ID_KEYS = ["${LEGACY_LAUNCHER_MARKER_KEY}"];\n${oldMarker}`)).toEqual([
      `the packaged app does not write ${LAUNCHER_MARKER_KEY} as its launcher marker`,
    ]);
  });

  it("rejects a build that forgot the legacy launcher keys", () => {
    expect(launcherMarkerProblems(`export const LINUX_ID_KEY = "${LAUNCHER_MARKER_KEY}";`)).toEqual([
      `the packaged app no longer recognises ${LEGACY_LAUNCHER_MARKER_KEY} launchers`,
    ]);
  });
});

describe("data folder survival", () => {
  it("accepts an unchanged data folder", () => {
    expect(dataFolderProblems({ before: dataFolder, after: { ...dataFolder } })).toEqual([]);
  });

  it("rejects a lost or rewritten file", () => {
    expect(dataFolderProblems({ before: dataFolder, after: { "config.json": "hash-config" } })).toEqual([
      `${DATA_FOLDER}/threads/example.ndjson disappeared from the data folder`,
    ]);
    expect(
      dataFolderProblems({ before: dataFolder, after: { ...dataFolder, "config.json": "rewritten" } }),
    ).toEqual([`${DATA_FOLDER}/config.json changed during install or upgrade`]);
  });
});

describe("package removal", () => {
  it("accepts a clean uninstall", () => {
    expect(
      removalProblems({ appRootExists: false, desktopEntryExists: false, iconExists: false }),
    ).toEqual([]);
  });

  it("names every path the package failed to remove", () => {
    expect(removalProblems({ appRootExists: true, desktopEntryExists: true, iconExists: true })).toEqual([
      `${APP_ROOT} still exists after uninstall`,
      `${DESKTOP_ENTRY_PATH} still exists after uninstall`,
      `${ICON_PATH} still exists after uninstall`,
    ]);
  });

  it("rejects the upstream desktop entry the upgrade should have replaced", () => {
    expect(upgradeLeftoverProblems({ legacyDesktopEntryExists: true, legacyFixtureExists: false })).toEqual([
      `${LEGACY_DESKTOP_ENTRY_PATH} from the old package survived the upgrade`,
    ]);
  });
});

describe("legacy package fixture", () => {
  it("writes a control file for an old build under the retained package name", () => {
    const control = legacyDebControl(LEGACY_PACKAGE_VERSION);
    expect(control).toContain(`Package: ${PACKAGE_NAME}`);
    expect(control).toContain(`Version: ${LEGACY_PACKAGE_VERSION}`);
    expect(control).toContain("Architecture: amd64");
    expect(control.endsWith("\n")).toBe(true);
  });

  it("owns the same /opt tree and an upstream desktop entry the upgrade must drop", () => {
    const spec = legacyRpmSpec(LEGACY_PACKAGE_VERSION);
    expect(spec).toContain(`Name: ${PACKAGE_NAME}`);
    expect(spec).toContain(`Version: ${LEGACY_PACKAGE_VERSION}`);
    expect(spec).toContain(`${APP_ROOT}/${PACKAGE_NAME}`);
    expect(spec).toContain(`${APP_ROOT}/resources/legacy-upgrade-fixture`);
    expect(spec).toContain(`/usr/share/applications/${PACKAGE_NAME}.desktop`);
    expect(spec).toContain("%files");
    // rpm expands unknown %-sequences while parsing the spec, so the fixture must not use Exec's %U.
    expect(spec).not.toContain("%U");
  });
});

const runner = fileURLToPath(new URL("./smoke-linux-install.mjs", import.meta.url));

function runRunner(args: string[]) {
  return spawnSync(process.execPath, [runner, ...args], {
    encoding: "utf8",
    timeout: 10_000,
  });
}

describe("smoke-linux-install.mjs guards", () => {
  it("prints usage for --help", () => {
    const result = runRunner(["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("smoke-linux-install.mjs");
    expect(result.stdout).toContain("as root on Linux");
  });

  it("refuses to run without both artifacts", () => {
    const result = runRunner([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("usage: node scripts/smoke-linux-install.mjs");
  });

  it("refuses to run on a development machine, before touching any artifact", () => {
    const result = runRunner(["release/Workbench-amd64.deb", "release/Workbench-x86_64.rpm"]);
    expect(result.status).toBe(1);
    // root on Linux would get past the guard and hit the missing artifact; every other host stops here.
    expect(result.stderr).toMatch(/as root on Linux|does not exist/);
  });
});

describe("package manager dependency declarations", () => {
  // electron-builder's FpmTarget default DEB dependencies plus this repo's apparmor.
  const debDependsField =
    "Depends: libgtk-3-0 (>= 3.0), libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0, apparmor";

  it("parses the DEB's declared dependencies down to package names", () => {
    expect(parseDebDepends(debDependsField)).toEqual([
      "libgtk-3-0",
      "libnotify4",
      "libnss3",
      "libxss1",
      "libxtst6",
      "xdg-utils",
      "libatspi2.0-0",
      "libuuid1",
      "libsecret-1-0",
      "apparmor",
    ]);
  });

  it("lists only the dependencies the host is missing", () => {
    expect(missingDependencies({ depends: ["a", "b", "c"], installed: ["a", "c"] })).toEqual(["b"]);
  });

  it("counts an installed t64 package's Provides as the pre-transition dependency", () => {
    // Ubuntu 24.04 renamed these libraries in the time_t transition; the DEB
    // still declares the names electron-builder emits, and the t64 packages
    // Provide them, so dpkg-query by the declared name alone would call them missing.
    const query = [
      "libgtk-3-0t64\tii \tlibgtk-3-0 (= 3.24.41-4ubuntu1.3)",
      "libatspi2.0-0t64\tii \tlibatspi2.0-0 (= 2.52.0-1build1), libatspi2.0-0 (= 2.52.0-1build1)",
      "libnotify4\tii \t",
      "libsecret-1-0\trc \t",
    ].join("\n");
    const installed = dpkgInstalledNames(query);
    expect(installed.has("libgtk-3-0")).toBe(true);
    expect(installed.has("libatspi2.0-0")).toBe(true);
    expect(installed.has("libnotify4")).toBe(true);
    expect(installed.has("libsecret-1-0")).toBe(false);
    expect(missingDependencies({ depends: ["libgtk-3-0", "libatspi2.0-0"], installed: [...installed] })).toEqual([]);
  });

  it("accepts the RPM dependency declarations Fedora resolves", () => {
    const requires = [
      "gtk3",
      "libnotify",
      "nss",
      "libXScrnSaver",
      "(libXtst or libXtst6)",
      "xdg-utils",
      "at-spi2-core",
      "(libuuid or libuuid1)",
    ].join("\n");
    expect(rpmDependencyProblems(requires)).toEqual([]);
  });

  it("names an RPM dependency the package forgot to declare", () => {
    const requires = ["gtk3", "libnotify", "nss", "libXScrnSaver", "(libXtst or libXtst6)", "xdg-utils"].join("\n");
    expect(rpmDependencyProblems(requires)).toEqual([
      "the RPM does not declare at-spi2-core; Fedora installations would miss it",
      "the RPM does not declare (libuuid or libuuid1); Fedora installations would miss it",
    ]);
  });
});


const runnerSource = readFileSync(runner, "utf8");

describe("smoke-linux-install.mjs imports", () => {
  it("imports every portable rule the runner enforces", () => {
    const imported = /import \{([\s\S]*?)\} from "\.\/linux-install-acceptance\.mjs";/.exec(runnerSource)?.[1];
    expect(imported, "the runner must import its portable rules").toBeDefined();
    for (const name of [
      "dataFolderProblems",
      "desktopEntryProblems",
      "dpkgInstalledNames",
      "installedPackageProblems",
      "launcherMarkerProblems",
      "legacyDebControl",
      "legacyRpmSpec",
      "missingDependencies",
      "packageAbsentProblems",
      "parseDebDepends",
      "removalProblems",
      "rpmDependencyProblems",
      "upgradeLeftoverProblems",
    ]) {
      expect(imported, name).toContain(name);
    }
  });
});


describe("installed-app launch smoke", () => {
  it("lets Electron start as root, where the acceptance installs the packages", () => {
    // Chromium refuses to run as root without --no-sandbox; the launch smoke is
    // reused from inside the root-only acceptance.
    const smoke = readFileSync(new URL("./smoke-linux-package.mjs", import.meta.url), "utf8");
    expect(smoke).toMatch(/getuid\?\.\(\) === 0/);
    expect(smoke).toContain('"--no-sandbox"');
  });
});

describe("smoke-linux-install.mjs dry run", () => {
  it("accepts artifact names whose paths do not exist, and prints the install/upgrade plan on any host", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "omb-install-plan-"));
    try {
      const deb = path.join(directory, "Workbench-amd64.deb");
      const rpm = path.join(directory, "Workbench-x86_64.rpm");
      const result = runRunner(["--dry-run", deb, rpm]);
      expect(result.stderr, result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${PACKAGE_NAME} ${version}`);
      expect(result.stdout).toContain(`${LEGACY_PACKAGE_VERSION}`);
      expect(result.stdout).toContain("dpkg -i");
      expect(result.stdout).toContain("rpm -i");
      expect(result.stdout).toContain("rpm -U");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});