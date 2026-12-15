import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

export const jsonBytes = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function readTextLf(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

export function normalizeValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === undefined) return { $type: "undefined" };
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return { $type: "bigint", value: String(value) };
  if (typeof value === "function") return { $type: "function" };
  if (typeof value === "symbol") return { $type: "symbol", value: String(value) };
  if (value instanceof Error) return { $type: "Error", name: value.name, message: value.message };
  if (value instanceof RegExp) return { $type: "RegExp", source: value.source, flags: value.flags };
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView;
    return { $type: value.constructor.name, bytes: [...new Uint8Array(view.buffer, view.byteOffset, view.byteLength)] };
  }
  if (value instanceof ArrayBuffer) return { $type: "ArrayBuffer", bytes: [...new Uint8Array(value)] };
  if (seen.has(value)) return { $type: "circular" };
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item, seen));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    out[key] = normalizeValue((value as Record<string, unknown>)[key], seen);
  }
  return out;
}

export function errorFields(error: unknown): { name: string; message: string } {
  const err = error as { name?: unknown; message?: unknown } | null;
  return { name: typeof err?.name === "string" ? err.name : "Error", message: String(err?.message ?? error) };
}
