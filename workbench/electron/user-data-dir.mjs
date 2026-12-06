// The app's own folder (Electron userData) is `<appData>/workbench`. Credentials, preferences and the launcher list
// live there, so a first start after an upgrade copies a legacy folder over; the legacy folder stays in place for a
// rolled-back release, and a failed copy leaves the person's data reachable in the legacy folder.
import { cpSync, existsSync as realExists, rmSync as realRemove, renameSync as realRename } from "node:fs";
import { join } from "node:path";

import { copyFolderIntoPlace } from "./staging-copy.mjs";

export const USER_DATA_NAME = "workbench";
export const LEGACY_USER_DATA_NAMES = ["openmausbot"];

const reason = (error) => (error instanceof Error ? error.message : String(error));

/** The folder to give Electron as userData. The legacy folder is copied only when the new one does not exist; when
 * the copy cannot be put in place, the old folder stays in use so no data is lost. */
export function resolveUserDataDir(appData, { fs = { existsSync: realExists, renameSync: realRename, cpSync, rmSync: realRemove }, log = () => {} } = {}) {
  const next = join(appData, USER_DATA_NAME);
  const legacy = LEGACY_USER_DATA_NAMES.map((name) => join(appData, name)).find((dir) => fs.existsSync(dir));
  if (!legacy || fs.existsSync(next)) return next;
  const copied = copyFolderIntoPlace(legacy, next, { copy: fs.cpSync, rename: fs.renameSync, exists: fs.existsSync, remove: fs.rmSync });
  if (copied.placed) {
    log(`[user-data] copied ${legacy} to ${next}; the old folder was kept`);
    return next;
  }
  if (copied.existing) return next;
  log(`[user-data] could not copy ${legacy} to ${next} (${reason(copied.error)}); using the old folder`);
  return legacy;
}
