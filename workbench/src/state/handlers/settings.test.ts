// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSettingsHandlers } from "./settings";

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

afterEach(() => { vi.unstubAllGlobals(); });

describe("settings action handlers", () => {
  it("shares one status read between callers asking at the same time and applies it once", async () => {
    let resolve!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));
    vi.stubGlobal("fetch", fetchMock);
    const rawDispatch = vi.fn();
    const { refreshInstances } = createSettingsHandlers({ rawDispatch });

    const first = refreshInstances({ reportErrors: true });
    const second = refreshInstances({ reportErrors: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(answer({ instances: [{ id: "ai" }], claudeSignIn: "terminal" }));
    await Promise.all([first, second]);

    expect(rawDispatch).toHaveBeenCalledExactlyOnceWith({
      type: "instances",
      instances: [{ id: "ai" }],
      claudeSignIn: "terminal",
    });
  });

  it("reads the cached answer on one path and a fresh one on the other", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer({ instances: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { refreshInstances } = createSettingsHandlers({ rawDispatch: vi.fn() });

    await refreshInstances({ cached: true });
    await refreshInstances();

    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/instances", expect.anything());
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/instances?fresh=1", expect.objectContaining({ signal: expect.anything() }));
  });

  it("reports a failed status read to the caller that asked for errors, and keeps it quiet otherwise", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "offline" }), { status: 503 })));
    const { refreshInstances } = createSettingsHandlers({ rawDispatch: vi.fn() });

    await expect(refreshInstances({ reportErrors: true })).rejects.toThrow("offline");
    await expect(refreshInstances()).resolves.toBeUndefined();
  });

  it("refreshes one instance's models and applies the whole list", async () => {
    const instances = [{ id: "ai" }];
    const fetchMock = vi.fn().mockResolvedValue(answer({ instances }));
    vi.stubGlobal("fetch", fetchMock);
    const rawDispatch = vi.fn();
    const { refreshModels } = createSettingsHandlers({ rawDispatch });

    await refreshModels("ai/one");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/instances/ai%2Fone/refresh-models",
      expect.objectContaining({ method: "POST" }),
    );
    expect(rawDispatch).toHaveBeenCalledWith({ type: "instances", instances });
  });
});
