import { afterEach, describe, expect, it } from "vitest";

import {
  STATUS_CACHE_MS,
  parseSystemStatus,
  readCachedSystemStatus,
  writeCachedSystemStatus,
} from "@/lib/system-status";

const installMemoryStorage = () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: { localStorage: storage },
    configurable: true,
    writable: true,
  });

  return store;
};

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

describe("system status", () => {
  it("reads the status page's overall indicator", () => {
    expect(
      parseSystemStatus({
        status: { indicator: "none", description: "All Systems Operational" },
      }),
    ).toEqual({ level: "ok", description: "All systems normal." });
    expect(
      parseSystemStatus({
        status: { indicator: "critical", description: "Major System Outage" },
      }),
    ).toEqual({ level: "major", description: "Major System Outage" });
    expect(
      parseSystemStatus({ status: { indicator: "minor" } })?.description,
    ).toBe("Some systems are affected.");
  });

  it("shows nothing it cannot read", () => {
    expect(parseSystemStatus({})).toBeUndefined();
    expect(parseSystemStatus(null)).toBeUndefined();
    expect(parseSystemStatus({ status: { indicator: "odd" } })).toBeUndefined();
  });

  it("caches a fetched status for 5 minutes and ignores stale or damaged entries", () => {
    const store = installMemoryStorage();
    const t0 = 1_700_000_000_000;
    const status = { level: "ok" as const, description: "All systems normal." };

    writeCachedSystemStatus(status, t0);
    expect(readCachedSystemStatus(t0 + STATUS_CACHE_MS - 1)).toEqual({
      status,
      fetchedAt: t0,
    });
    expect(readCachedSystemStatus(t0 + STATUS_CACHE_MS)).toBeUndefined();
    expect(readCachedSystemStatus(t0 - 1)).toBeUndefined();

    store.set("gradiated:system-status", "{not-json");
    expect(readCachedSystemStatus(t0)).toBeUndefined();
  });
});
