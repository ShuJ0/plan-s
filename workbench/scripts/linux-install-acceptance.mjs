// The portable half of the Linux package acceptance: the installed desktop
// entry, the package-manager records, the packaged launcher marker, and the user
// data folder that an install, upgrade or uninstall must not touch. Keeping it
// free of dpkg/rpm/Electron lets the same rules run as a unit test on the
// development machine; smoke-linux-install.mjs performs the Linux half.
export const PACKAGE_NAME = "openmausbot";
export const PRODUCT_NAME = "Workbench";
export const APP_ID = "com.shuj0.workbench";
export const APP_ROOT = "/opt/Workbench";
export const EXECUTABLE_PATH = `${APP_ROOT}/${PACKAGE_NAME}`;
export const DESKTOP_ENTRY_PATH = `/usr/share/applications/${APP_ID}.desktop`;
export const LEGACY_DESKTOP_ENTRY_PATH = `/usr/share/applications/${PACKAGE_NAME}.desktop`;
export const ICON_PATH = `/usr/share/icons/hicolor/scalable/apps/${PACKAGE_NAME}.svg`;
export const APP_ASAR_PATH = `${APP_ROOT}/resources/app.asar`;
export const LAUNCHER_MARKER_KEY = "X-Workbench-LocalApp";
export const LEGACY_LAUNCHER_MARKER_KEY = "X-OpenMausBot-LocalApp";
export const DATA_FOLDER = ".workbench";
export const LEGACY_DATA_FOLDER = ".openmausbot";

export function parseDesktopEntry(text) {
  const entry = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    entry[trimmed.slice(0, separator)] = trimmed.slice(separator + 1);
  }
  return entry;
}

const mimeTypes = (entry) => String(entry.MimeType ?? "").split(";").filter(Boolean);

export function desktopEntryProblems(text) {
  const entry = parseDesktopEntry(text);
  const problems = [];
  const expected = {
    Type: "Application",
    Name: PRODUCT_NAME,
    Exec: `${EXECUTABLE_PATH} %U`,
    Icon: PACKAGE_NAME,
    StartupWMClass: APP_ID,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (entry[key] !== value) {
      problems.push(`desktop entry ${key} is ${JSON.stringify(entry[key] ?? null)}, expected ${JSON.stringify(value)}`);
    }
  }
  if (!String(entry.Categories ?? "").split(";").includes("Utility")) {
    problems.push(`desktop entry Categories is ${JSON.stringify(entry.Categories ?? null)}, expected to include "Utility"`);
  }
  const schemes = mimeTypes(entry);
  if (!schemes.includes("x-scheme-handler/workbench")) {
    problems.push("desktop entry MimeType does not register x-scheme-handler/workbench");
  }
  if (!schemes.includes("x-scheme-handler/openmausbot")) {
    problems.push("desktop entry MimeType does not keep x-scheme-handler/openmausbot for old links");
  }
  return problems;
}

/** The installed records reported by `dpkg-query` (name, version, status) or `rpm -qa` (name, version). */
export function installedRecords(format, query) {
  const records = [];
  for (const line of String(query ?? "").split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/).filter(Boolean);
    if (fields.length === 0) continue;
    if (format === "deb") {
      if (fields.length < 3 || !fields[2].startsWith("ii")) continue;
      records.push({ name: fields[0], version: fields[1] });
    } else if (format === "rpm") {
      if (fields.length < 2) continue;
      records.push({ name: fields[0], version: fields[1] });
    } else {
      throw new Error(`unknown package format ${format}`);
    }
  }
  return records;
}

export function installedPackageProblems({ format, query, expectedVersion }) {
  const records = installedRecords(format, query);
  if (records.length === 0) {
    return [`${PACKAGE_NAME} is not installed after the package manager finished`];
  }
  if (records.length > 1) {
    return [
      `the upgrade left ${records.length} ${PACKAGE_NAME} packages installed; it must replace the old package, not add one`,
    ];
  }
  const [record] = records;
  if (record.name !== PACKAGE_NAME) {
    return [`the installed package is ${record.name}, expected ${PACKAGE_NAME}`];
  }
  if (record.version !== expectedVersion) {
    return [`${PACKAGE_NAME} is installed at ${record.version}, expected ${expectedVersion}`];
  }
  return [];
}

export function packageAbsentProblems({ format, query }) {
  const records = installedRecords(format, query);
  if (records.length === 0) return [];
  return [`${PACKAGE_NAME} is still installed after uninstall`];
}

export function launcherMarkerProblems(asarText) {
  const text = String(asarText ?? "");
  const problems = [];
  if (!new RegExp(`LINUX_ID_KEY\\s*=\\s*["']${LAUNCHER_MARKER_KEY}["']`).test(text)) {
    problems.push(`the packaged app does not write ${LAUNCHER_MARKER_KEY} as its launcher marker`);
  }
  if (!text.includes(LEGACY_LAUNCHER_MARKER_KEY)) {
    problems.push(`the packaged app no longer recognises ${LEGACY_LAUNCHER_MARKER_KEY} launchers`);
  }
  return problems;
}

/** `before` and `after` map a path relative to the data folder to its content hash. */
export function dataFolderProblems({ before, after }) {
  const problems = [];
  for (const [relative, hash] of Object.entries(before ?? {})) {
    if (!(relative in (after ?? {}))) {
      problems.push(`${DATA_FOLDER}/${relative} disappeared from the data folder`);
    } else if (after[relative] !== hash) {
      problems.push(`${DATA_FOLDER}/${relative} changed during install or upgrade`);
    }
  }
  return problems;
}

export function removalProblems({ appRootExists, desktopEntryExists, iconExists }) {
  const problems = [];
  if (appRootExists) problems.push(`${APP_ROOT} still exists after uninstall`);
  if (desktopEntryExists) problems.push(`${DESKTOP_ENTRY_PATH} still exists after uninstall`);
  if (iconExists) problems.push(`${ICON_PATH} still exists after uninstall`);
  return problems;
}

/** The old 0.1.7 package owned /opt/Workbench/openmausbot and an openmausbot.desktop entry; the upgrade must drop both. */
export function upgradeLeftoverProblems({ legacyDesktopEntryExists, legacyFixtureExists }) {
  const problems = [];
  if (legacyDesktopEntryExists) {
    problems.push(`${LEGACY_DESKTOP_ENTRY_PATH} from the old package survived the upgrade`);
  }
  if (legacyFixtureExists) {
    problems.push(`${APP_ROOT}/resources/legacy-upgrade-fixture from the old package survived the upgrade`);
  }
  return problems;
}
export const LEGACY_PACKAGE_VERSION = "0.1.7";

/** The synthetic old .deb's control file: same package name, older version, no dependencies. */
export function legacyDebControl(version) {
  return [
    `Package: ${PACKAGE_NAME}`,
    `Version: ${version}`,
    "Architecture: amd64",
    "Maintainer: Workbench CI <ci@openmausbot.invalid>",
    "Description: Legacy Workbench package upgrade fixture",
    "",
  ].join("\n");
}

/** The upstream desktop entry the old package shipped; the upgrade must remove it. */
export function legacyDebDesktopEntry() {
  return `[Desktop Entry]\nType=Application\nName=OpenMausBot\nExec=${EXECUTABLE_PATH}\n`;
}

/** The synthetic old .rpm's spec: same package name, older version, and an upstream desktop entry. */
export function legacyRpmSpec(version) {
  return [
    `Name: ${PACKAGE_NAME}`,
    `Version: ${version}`,
    "Release: 1",
    "Summary: Legacy Workbench package upgrade fixture",
    "License: Apache-2.0",
    "BuildArch: x86_64",
    "%description",
    "Legacy Workbench package upgrade fixture.",
    "%install",
    `mkdir -p %{buildroot}${APP_ROOT}/resources`,
    "mkdir -p %{buildroot}/usr/share/applications",
    `cat > %{buildroot}${APP_ROOT}/${PACKAGE_NAME} <<'SH'`,
    "#!/bin/sh",
    "exit 0",
    "SH",
    `chmod 0755 %{buildroot}${APP_ROOT}/${PACKAGE_NAME}`,
    `cat > %{buildroot}${APP_ROOT}/resources/legacy-upgrade-fixture <<'FIXTURE'`,
    version,
    "FIXTURE",
    `cat > %{buildroot}/usr/share/applications/${PACKAGE_NAME}.desktop <<'DESKTOP'`,
    "[Desktop Entry]",
    "Type=Application",
    "Name=OpenMausBot",
    `Exec=${EXECUTABLE_PATH}`,
    "DESKTOP",
    "%files",
    APP_ROOT,
    `${APP_ROOT}/${PACKAGE_NAME}`,
    `${APP_ROOT}/resources/legacy-upgrade-fixture`,
    `/usr/share/applications/${PACKAGE_NAME}.desktop`,
    "",
  ].join("\n");
}
/** The dependencies electron-builder's RPM target declares; Fedora's dnf resolves them, Ubuntu's rpm cannot. */
export const RPM_REQUIRED_DEPENDENCIES = [
  "gtk3",
  "libnotify",
  "nss",
  "libXScrnSaver",
  "(libXtst or libXtst6)",
  "xdg-utils",
  "at-spi2-core",
  "(libuuid or libuuid1)",
];

/** `dpkg-deb --field <deb> Depends` down to the package names apt can install. */
export function parseDebDepends(field) {
  return String(field ?? "")
    .replace(/^\s*Depends:\s*/i, "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.split("|")[0].trim().split(/\s+/)[0].replace(/:any$/, ""))
    .filter(Boolean);
}

export function missingDependencies({ depends, installed }) {
  const present = new Set(installed ?? []);
  return (depends ?? []).filter((name) => !present.has(name));
}

/**
 * `dpkg-query -W -f='${Package}\t${db:Status-Abbrev}\t${Provides}\n'` down to the
 * configured package names plus the virtual names their Provides satisfy.
 * Ubuntu 24.04's t64 transition renamed libraries (libgtk-3-0t64,
 * libatspi2.0-0t64) while the DEB still declares the pre-transition names.
 */
export function dpkgInstalledNames(query) {
  const names = new Set();
  for (const line of String(query ?? "").split(/\r?\n/)) {
    const [name, status, provides = ""] = line.split("\t");
    if (!name || !String(status ?? "").startsWith("ii")) continue;
    names.add(name);
    for (const entry of provides.split(",")) {
      const provided = entry.trim().split(/[\s(]/)[0].replace(/:any$/, "");
      if (provided) names.add(provided);
    }
  }
  return names;
}

export function rpmDependencyProblems(query) {
  const declared = new Set(
    String(query ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  const problems = [];
  for (const dependency of RPM_REQUIRED_DEPENDENCIES) {
    if (!declared.has(dependency)) {
      problems.push(`the RPM does not declare ${dependency}; Fedora installations would miss it`);
    }
  }
  return problems;
}
