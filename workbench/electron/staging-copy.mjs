import { randomUUID } from "node:crypto";
import { cpSync, existsSync, renameSync, rmSync } from "node:fs";

const quietly = (remove, path) => { try { remove(path); } catch {} };

/**
 * Copies `source` into a staging sibling of `destination`, then renames the completed copy into place, so a partial
 * copy is never mistaken for a complete folder. The staging folder is removed on every failure; `placed` says the
 * copy is at `destination`, `existing` says another process put a folder there meanwhile, and `error` is why not.
 */
export function copyFolderIntoPlace(source, destination, {
  copy = cpSync,
  rename = renameSync,
  exists = existsSync,
  remove = (path) => rmSync(path, { recursive: true, force: true }),
  staging = `${destination}.migrating-${process.pid}-${randomUUID()}`,
} = {}) {
  quietly(remove, staging);
  try {
    copy(source, staging, { recursive: true, errorOnExist: true, force: false });
  } catch (error) {
    quietly(remove, staging);
    return { placed: false, existing: exists(destination), error };
  }
  try {
    rename(staging, destination);
  } catch (error) {
    quietly(remove, staging);
    return { placed: false, existing: exists(destination), error };
  }
  return { placed: true, existing: false };
}
