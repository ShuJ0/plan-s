import { z } from "zod";

import type { WindowPrefId } from "../../shared/app-settings.ts";
import type { CredentialConfig, CredentialTargetId } from "../../shared/credential-request.ts";
import type { SettingsPlaceId } from "../../shared/settings-places.ts";
import type { AppConfig } from "../config.ts";
import type { BotRecord } from "../store.ts";

/** Where the person changes it by hand: a real place in the app, which the bot names as placePath gives it. */
export type Where = SettingsPlaceId;

interface Base {
  id: string;
  label: string;
  help: string;
  where: Where;
  synonyms: string[];
  /** What a person or bot sees. Never a secret: a key reads as set or not set. */
  read(): string;
}

export interface BatchWriteResult {
  refusal?: string;
  change: string;
  before: unknown;
  skipped?: Array<{ botId: string; name: string; reason: string }>;
}

/** `value` checks what the bot sends at the boundary. `current`, read just before the write, is what Undo writes back to
 * put things as they were (typed as `write` takes it); undefined when the earlier state can't be set back. `describe` is
 * for a change that does not read as before → after: the one line its applied card shows, or why a bot may not make it. */
export interface Writable {
  tier: "safe";
  value: z.ZodType;
  allowed: string;
  /** The value's `path` names a picture file: `describe` sees the path, then the host stores the file and `current` and
   * `write` get the stored picture's `avatarUrl` in its place. An empty path stays, for taking the picture off. */
  fromFile?: true;
  current(value: unknown): unknown;
  write(value: unknown): Promise<string | null>;
  writeBatch?(value: unknown): Promise<BatchWriteResult>;
  describe?(value: unknown): { change: string } | { refusal: string };
  /** Optional snapshot key of targeted live fields for Undo staleness checks when `read()` returns constant text. */
  undoTag?(before: unknown): string;
}
interface Secret {
  tier: "secret";
  credentialId: CredentialTargetId;
}
interface OwnerOnly {
  tier: "owner-only";
}
export type SettingEntry = Base & (Writable | Secret | OwnerOnly);
export type WritableEntry = Base & Writable;

export type AppRoute = "starterAwake" | "skills";
export interface RegistryDeps {
  cfg(): AppConfig;
  /** PUT /api/config as Settings does; a refusal comes back as its text. */
  saveConfig(patch: Record<string, unknown>): Promise<string | null>;
  bots(): BotRecord[];
  sections(): string[];
  reorderBots(botIds: string[]): Promise<string | null>;
  /** Moves bots into a sidebar group, making it when new; an empty name ungroups them. */
  groupBots(name: string, botIds: string[]): Promise<string | null>;
  pinBot(botId: string, pinned: boolean): Promise<string | null>;
  /** PATCH /api/bots/:id as the bot's Settings panel does; a refusal comes back as its text. */
  patchBot(botId: string, body: Record<string, unknown>): Promise<string | null>;
  /** Another of the Settings window's routes, called as the window calls it. */
  call(route: AppRoute, method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: Record<string, unknown>): Promise<string | null>;
  /** GET on one of those routes, as the window reads it; null when it answers with an error. */
  read(route: AppRoute, path: string): Promise<Record<string, unknown> | null>;
  /** On a Starter Cloud, the bots paused past the plan's limit now. */
  paused(): string[];
  credentials(): CredentialConfig;
  window: { read(id: WindowPrefId): unknown; write(id: WindowPrefId, value: unknown): string | null };
  /** The engines Settings → AI lists; never a key. */
  engines(): Array<{ instanceId: string; name: string; working: boolean }>;
  /** POST /api/instances/<path> and DELETE /api/instances/<id>, as Settings does; a refusal comes back as its text. */
  addEngine(path: "openai-compat" | "claude-bedrock", body: Record<string, unknown>): Promise<string | null>;
  removeEngine(instanceId: string): Promise<string | null>;
}

/** A setting's value for a person or bot; empty when unset, so each edge can say "not set" in its own words. */
export const display = (value: unknown): string => (value === undefined || value === null || value === "" ? "" : typeof value === "string" ? value : JSON.stringify(value));

export type WritableSpec = Omit<Base, "read"> & Omit<Writable, "tier" | "current" | "write" | "describe" | "writeBatch" | "undoTag"> & {
  read?(): string; current(value: never): unknown; write(value: never): Promise<string | null>; writeBatch?(value: never): Promise<BatchWriteResult>; describe?(value: never): { change: string } | { refusal: string }; undoTag?(before: unknown): string;
};
/** `line` says what the new value does on the applied card; `refusal` names a value only the person sets, in Settings. */
export type WindowPref = (id: WindowPrefId, label: string, help: string, where: Where, synonyms: string[], allowed: string,
  line?: { says(value: never): string; refusal?(value: never): string | null }) => SettingEntry;

/** Security: a key never passes through the bot. A value naming a key, token, secret or password field is refused at
 * the boundary; `except` lets through a field that only names a saved key. */
export const withoutKeys = <T extends z.ZodType>(schema: T, except: readonly string[] = []) => z.record(z.string(), z.unknown())
  .refine((fields) => !Object.keys(fields).some((field) => !except.includes(field) && /key|token|secret|password/i.test(field)),
    "Never put a key or token in the value. Save it first with set on keys.<id> (a secure card asks the user), then name that id in keyFrom.")
  // The record check above already holds an object; the schema decides its shape.
  .pipe(schema as unknown as z.ZodType<z.output<T>, Record<string, unknown>>);
