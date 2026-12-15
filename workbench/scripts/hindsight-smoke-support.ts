// Helpers for the real Hindsight 1.3.2 contract smoke (direct gateway matrix and token scan).
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { RunningLlmGateway } from "../server/memory/llm-gateway.ts";
import type { HttpResult } from "./hindsight-harness.ts";

export interface Check {
  id: string;
  status: "pass" | "fail" | "deviation";
  detail: string;
  latencyMs?: number;
  data?: unknown;
}

export interface DirectCallResult {
  model: string;
  format: "json_object" | "json_schema";
  stream: boolean;
  status: number;
  latencyMs: number;
  firstChunkMs?: number;
  contentType: string;
  parsedOk: boolean;
  contentPreview: string;
  error?: string;
  usage?: unknown;
}

export function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith("--")) continue;
    const raw = arg.slice(2);
    const eq = raw.indexOf("=");
    if (eq >= 0) {
      flags[raw.slice(0, eq)] = raw.slice(eq + 1);
    } else {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[raw] = next;
        index += 1;
      } else {
        flags[raw] = true;
      }
    }
  }
  return flags;
}

export function flag(flags: Record<string, string | boolean>, name: string, fallback: string): string {
  const value = flags[name];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function versionProbe(python: string): { hindsightApi: string; hindsightEmbed: string; python: string } {
  const probe = spawnSync(
    python,
    ["-c", "import importlib.metadata as m, sys; print(m.version('hindsight-api')); print(m.version('hindsight-embed')); print(sys.version.split()[0])"],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) throw new Error(`version probe failed: ${probe.stderr || probe.stdout}`);
  const [api, embed, py] = probe.stdout.trim().split(/\r?\n/);
  return { hindsightApi: api ?? "", hindsightEmbed: embed ?? "", python: py ?? "" };
}

export function truncateText(value: unknown, max = 300): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function factsFromList(result: HttpResult<{ items?: unknown[] }>): Record<string, unknown>[] {
  const items = result.json?.items;
  return Array.isArray(items) ? (items.filter((item) => item && typeof item === "object") as Record<string, unknown>[]) : [];
}

export function recallItems(result: HttpResult<{ results?: unknown[] }>): Record<string, unknown>[] {
  const results = result.json?.results;
  return Array.isArray(results) ? (results.filter((item) => item && typeof item === "object") as Record<string, unknown>[]) : [];
}

export function compactRecall(items: Record<string, unknown>[]): unknown[] {
  return items.map((item) => ({
    id: item.id,
    type: item.type,
    text: truncateText(item.text, 200),
    tags: item.tags,
    metadata: item.metadata,
    source_fact_ids: item.source_fact_ids,
    proof_count: item.proof_count,
  }));
}

export function bodyHasText(items: Record<string, unknown>[], needle: string): boolean {
  const lower = needle.toLowerCase();
  return items.some((item) => typeof item.text === "string" && item.text.toLowerCase().includes(lower));
}

async function finishResponseError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return `HTTP ${response.status}: ${text.slice(0, 300)}`;
}

export async function directGatewayCall(
  gateway: RunningLlmGateway,
  model: string,
  format: "json_object" | "json_schema",
  stream: boolean,
): Promise<DirectCallResult> {
  const responseFormat =
    format === "json_object"
      ? { type: "json_object" }
      : {
          type: "json_schema",
          json_schema: {
            name: "smoke_ok",
            strict: true,
            schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
          },
        };
  const body = {
    model,
    messages: [
      { role: "system", content: "Return only a JSON object." },
      { role: "user", content: 'Return {"ok": true} as JSON.' },
    ],
    response_format: responseFormat,
    max_tokens: 128,
    stream,
  };
  const started = performance.now();
  const response = await fetch(`${gateway.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${gateway.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const latencyMs = Math.round(performance.now() - started);
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    return {
      model,
      format,
      stream,
      status: response.status,
      latencyMs,
      contentType,
      parsedOk: false,
      contentPreview: "",
      error: await finishResponseError(response),
    };
  }
  let content = "";
  let usage: unknown;
  let firstChunkMs: number | undefined;
  if (!stream) {
    const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: unknown };
    content = typeof payload.choices?.[0]?.message?.content === "string" ? payload.choices[0]!.message!.content : "";
    usage = payload.usage;
  } else {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (firstChunkMs === undefined) firstChunkMs = Math.round(performance.now() - started);
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const event = JSON.parse(data) as { choices?: { delta?: { content?: unknown } }[]; usage?: unknown };
          const delta = event.choices?.[0]?.delta?.content;
          if (typeof delta === "string") content += delta;
          if (event.usage) usage = event.usage;
        } catch {
          // Keep reading; some providers send comment/keepalive lines.
        }
      }
    }
  }
  let parsedOk = false;
  try {
    const parsed = JSON.parse(content.trim()) as { ok?: unknown };
    parsedOk = parsed.ok === true;
  } catch {
    parsedOk = false;
  }
  return {
    model,
    format,
    stream,
    status: response.status,
    latencyMs,
    ...(firstChunkMs !== undefined ? { firstChunkMs } : {}),
    contentType,
    parsedOk,
    contentPreview: truncateText(content, 160),
    ...(usage !== undefined ? { usage } : {}),
  };
}

export function scanForTokens(roots: string[], dataDir: string, secrets: string[]): { filesScanned: number; skippedLarge: number; hits: Record<string, string[]> } {
  const hits: Record<string, string[]> = { grantToken: [], gatewayToken: [] };
  let filesScanned = 0;
  let skippedLarge = 0;
  const needles = secrets.map((secret) => Buffer.from(secret, "utf8"));
  const walk = (dir: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "venv" || entry.name === "models") continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      let size = 0;
      try {
        size = statSync(full).size;
      } catch {
        continue;
      }
      if (size > 64 * 1024 * 1024) {
        skippedLarge += 1;
        continue;
      }
      let content: Buffer;
      try {
        content = readFileSync(full);
      } catch {
        continue;
      }
      filesScanned += 1;
      needles.forEach((needle, index) => {
        if (needle.length > 0 && content.includes(needle)) {
          const key = index === 0 ? "grantToken" : "gatewayToken";
          hits[key]!.push(relative(dataDir, full));
        }
      });
    }
  };
  for (const root of roots) walk(root);
  return { filesScanned, skippedLarge, hits };
}
