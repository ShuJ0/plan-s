// The app's own folder (Electron userData) moved from the upstream product name to Workbench. Credentials,
// preferences and the launcher list live there, so the first start under the new name must carry the old folder
// over, and a failed move must keep the person's data reachable rather than start empty.
import { cpSync, existsSync as realExists, renameSync as realRename, rmSync as realRemove } from "node:fs";
import { join } from "node:path";

export const USER_DATA_NAME = "workbench";
export const LEGACY_USER_DATA_NAMES = ["openmausbot"];

const reason = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The folder to give Electron as userData. The legacy folder is moved only when the new one does not exist; when it
 * cannot be moved, it is copied and kept, and when that fails too the old folder stays in use so no data is lost.
 */
export function resolveUserDataDir(appData, { fs = { existsSync: realExists, renameSync: realRename, cpSync, rmSync: realRemove }, log = () => {} } = {}) {
  const next = join(appData, USER_DATA_NAME);
  const legacy = LEGACY_USER_DATA_NAMES.map((name) => join(appData, name)).find((dir) => fs.existsSync(dir));
  if (!legacy || fs.existsSync(next)) return next;
  try {
    fs.renameSync(legacy, next);
    return next;
  } catch (renameError) {
    // Copy into a staging sibling and rename it into place: a failed copy must never leave a partial
    // "workbench" folder that the next launch would mistake for a complete migration.
    const staging = `${next}.migrating-${process.pid}`;
    try {
      fs.rmSync(staging, { recursive: true, force: true });
      fs.cpSync(legacy, staging, { recursive: true, errorOnExist: true, force: false });
      fs.renameSync(staging, next);
      log(`[user-data] copied ${legacy} to ${next} after the move failed (${reason(renameError)}); the old folder was kept`);
      return next;
    } catch (copyError) {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
      if (fs.existsSync(next)) return next;
      log(`[user-data] could not move or copy ${legacy} to ${next} (${reason(renameError)}; ${reason(copyError)}); using the old folder`);
      return legacy;
    }
  }
}
