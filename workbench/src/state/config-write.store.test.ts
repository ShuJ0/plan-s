import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("./store", () => ({
  api: store.api,
  useStore: () => ({ state: {}, dispatch: vi.fn() }),
}));

import { readConfig, sendConfig } from "./config-write-store";
import type { ConfigStatus } from "./store";

const saved = { rooms: {} } as unknown as ConfigStatus;

describe("readConfig", () => {
  beforeEach(() => {
    store.api.mockReset();
    store.api.mockResolvedValue(saved);
  });

  it("reads through the store's api, so a mocked store answers it", async () => {
    await expect(readConfig()).resolves.toBe(saved);
    expect(store.api).toHaveBeenCalledExactlyOnceWith("/api/config");
  });
});
describe("sendConfig", () => {
  const signal = AbortSignal.timeout(10_000);

  beforeEach(() => {
    store.api.mockReset();
    store.api.mockResolvedValue(saved);
  });

  it("writes through the store's api and returns its status", async () => {
    await expect(sendConfig({ patch: { privacy: { usageData: false } }, signal })).resolves.toBe(saved);
    expect(store.api).toHaveBeenCalledExactlyOnceWith("/api/config", {
      method: "PUT",
      body: JSON.stringify({ privacy: { usageData: false } }),
      signal,
    });
  });
});
