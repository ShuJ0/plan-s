// The Local VM's settings, read from the config the server loaded.
import { z } from "zod";

import type { AppConfig } from "./config.ts";
import type { LocalVmTarget } from "./container-computer.ts";
import {
  DEFAULT_DESKTOP_RESOURCES,
  MAX_DESKTOP_CPUS,
  MAX_DESKTOP_MEMORY_GB,
  MIN_DESKTOP_CPUS,
  MIN_DESKTOP_MEMORY_GB,
  type DesktopResources,
} from "./container-limits.ts";

export const DEFAULT_LOCAL_VM_MODE = "shared" as const;
/** Which implementation backs the private desktop; "containers" unless the person chose their Lume VM. */
export const DEFAULT_LOCAL_VM_BACKEND = "containers" as const;
export const DEFAULT_LUME_VM = "botmac" as const;
export const DEFAULT_LUME_USER = "lume" as const;
export const DEFAULT_LOCAL_VM_MAX_INSTANCES = 2;
export const MIN_LOCAL_VM_MAX_INSTANCES = 1;
export const MAX_LOCAL_VM_MAX_INSTANCES = 8;
export const DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 480;
export const MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 5;
export const MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 1_440;

/** Bot desktop isolation, default "shared"; `maxInstances` caps per-bot desktops or pool seats. Switching modes cold-starts every desktop. */
export const localVmConfigSchema = z.object({
  mode: z.enum(["shared", "per-bot", "pool"]).optional(),
  /** "containers" runs a Cua Linux container; "lume" runs the person's own macOS VM through the lume CLI. */
  backend: z.enum(["containers", "lume"]).optional(),
  /** The Lume VM this desktop is, by name in lume's own list. */
  lumeVm: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).optional(),
  /** The macOS account signed in on that VM's screen and reachable over SSH. */
  lumeUser: z.string().trim().regex(/^[a-z_][a-z0-9_-]*$/i).max(64).optional(),
  maxInstances: z
    .number()
    .int()
    .min(MIN_LOCAL_VM_MAX_INSTANCES)
    .max(MAX_LOCAL_VM_MAX_INSTANCES)
    .optional(),
  idleTimeoutMinutes: z
    .number()
    .int()
    .min(MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES)
    .max(MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES)
    .optional(),
  preserveInstalledApps: z.boolean().optional(),
  /** Each desktop's memory limit in GiB, with no swap beyond it; 4 when unset. New desktops take a change; on Docker and Podman a stopped one takes it when it next starts. */
  memoryGb: z.number().int().min(MIN_DESKTOP_MEMORY_GB).max(MAX_DESKTOP_MEMORY_GB).optional(),
  /** Each desktop's CPU limit; 2 when unset. Docker refuses more CPUs than its engine has. */
  cpus: z.number().int().min(MIN_DESKTOP_CPUS).max(MAX_DESKTOP_CPUS).optional(),
});

export const perBotLocalVmConfigSchema = z.object({
  keepDesktopRunning: z.boolean().optional(),
});

export function localVmMode(cfg: AppConfig): "shared" | "per-bot" | "pool" {
  return cfg.localVm?.mode ?? DEFAULT_LOCAL_VM_MODE;
}

export function localVmMaxInstances(cfg: AppConfig): number {
  return cfg.localVm?.maxInstances ?? DEFAULT_LOCAL_VM_MAX_INSTANCES;
}

/** Why another per-bot desktop can't be created, or null while there is room. */
export function perBotLocalVmLimitProblem(cfg: AppConfig, existing: number): string | null {
  const max = localVmMaxInstances(cfg);
  const raise = max < MAX_LOCAL_VM_MAX_INSTANCES ? " or raise the limit in App Settings" : "";
  return existing >= max ? `The per-bot Local VM limit is ${max} — delete an unused bot VM${raise}` : null;
}

export function localVmIdleTimeoutMinutes(cfg: AppConfig): number {
  return cfg.localVm?.idleTimeoutMinutes ?? DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES;
}

/** App preservation is deliberately opt-in: a normal image replacement keeps its existing small, predictable footprint. */
export function localVmPreservesInstalledApps(cfg: AppConfig): boolean {
  return cfg.localVm?.preserveInstalledApps === true;
}

export function localVmResources(cfg: AppConfig): DesktopResources {
  return {
    memoryGb: cfg.localVm?.memoryGb ?? DEFAULT_DESKTOP_RESOURCES.memoryGb,
    cpus: cfg.localVm?.cpus ?? DEFAULT_DESKTOP_RESOURCES.cpus,
  };
}

/** The backend's wire name: settings say "containers", one desktop says "container". */
export function localVmBackendKind(cfg: AppConfig): "container" | "lume" {
  return cfg.localVm?.backend === "lume" ? "lume" : "container";
}

export function localVmBackendName(cfg: AppConfig): "containers" | "lume" {
  return cfg.localVm?.backend === "lume" ? "lume" : DEFAULT_LOCAL_VM_BACKEND;
}

export function lumeVmName(cfg: AppConfig): string {
  return cfg.localVm?.lumeVm ?? DEFAULT_LUME_VM;
}

export function lumeUserName(cfg: AppConfig): string {
  return cfg.localVm?.lumeUser ?? DEFAULT_LUME_USER;
}

/** Lume runs one VM at a time, so every isolation mode collapses to the shared desktop. */
export function localVmEffectiveMode(cfg: AppConfig): "shared" | "per-bot" | "pool" {
  return localVmBackendKind(cfg) === "lume" ? "shared" : localVmMode(cfg);
}

/** The one target every Lume path resolves to: the configured VM, with no container workspace or viewer. */
export function lumeLocalVmTarget(cfg: AppConfig): LocalVmTarget {
  const vm = lumeVmName(cfg);
  return { key: `lume:${vm}`, containerName: vm, workspaceDir: "", viewerPort: null, label: "lume" };
}
