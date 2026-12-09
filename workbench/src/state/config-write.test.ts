import { describe, expect, it, vi } from "vitest";
import { writeConfig } from "./config-write";
import type { ConfigStatus } from "./store";

const saved = { rooms: {} } as unknown as ConfigStatus;
const put = { method: "PUT" as const, body: JSON.stringify({ tts: { everyReply: true } }) };

describe("writeConfig", () => {
  it("sends the patch as one PUT and dispatches the server's status", async () => {
    const send = vi.fn(async () => saved);
    const dispatch = vi.fn();
    await expect(writeConfig(send, dispatch, { patch: { tts: { everyReply: true } } })).resolves.toBe(saved);
    expect(send).toHaveBeenCalledExactlyOnceWith("/api/config", put);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: "configStatus", config: saved });
  });

  it("passes a PATCH method and timeout through", async () => {
    const send = vi.fn(async () => saved);
    await writeConfig(send, vi.fn(), { patch: { features: { a: true } }, method: "PATCH", timeoutMs: 10_000 });
    expect(send).toHaveBeenCalledWith("/api/config", {
      method: "PATCH",
      body: JSON.stringify({ features: { a: true } }),
      timeoutMs: 10_000,
    });
  });

  it("does not dispatch a failed write", async () => {
    const send = vi.fn(async () => { throw new Error("nope"); });
    const dispatch = vi.fn();
    await expect(writeConfig(send, dispatch, { patch: {} })).rejects.toThrow("nope");
    expect(dispatch).not.toHaveBeenCalled();
  });
});
