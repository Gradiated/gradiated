import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ControlDatabaseClient } from "@gradiated/control";
import { parseRegistration } from "../../src/instances/command.js";
import {
  createRegistrationDatabase,
  withRegistrationLock,
} from "../../src/instances/production.js";

const args = ["--provider", "runpod", "--instance-id", "pod1"];
const reset = ["--reset-running-pod", "--confirm-instance-id", "pod1"];
const request = parseRegistration(args);

describe("register-instance", () => {
  it.each([
    ["aws", "i-0123456789abcdef0"],
    ["runpod", "pod1"],
  ])("requires exact reset confirmation for %s", (provider, id) => {
    const base = ["--provider", provider, "--instance-id", id];
    expect(parseRegistration(base)).toEqual({
      provider,
      providerInstanceId: id,
      resetRunningPod: false,
    });
    expect(
      parseRegistration([...base, ...reset.slice(0, 2), id]).resetRunningPod,
    ).toBe(true);
    for (const flags of [
      ["--reset-running-pod"],
      ["--confirm-instance-id", id],
      [...reset.slice(0, 2), "other"],
    ])
      expect(() => parseRegistration([...base, ...flags])).toThrow();
  });

  it("rejects wrong provider IDs, ambiguous options, unknown flags and positional arguments", () => {
    for (const input of [
      [],
      ["--provider", "aws", "--instance-id", "pod1"],
      ["--provider", "other", "--instance-id", "pod1"],
      [...args.slice(0, -1), "i-01234567"],
      [...args, "--provider", "runpod"],
      [...args, ...reset, "--confirm-instance-id", "pod1"],
      [...args, "--unknown"],
      [...args, "extra"],
    ])
      expect(() => parseRegistration(input)).toThrow();
  });

  it("handles idle pool errors without losing a healthy lock or logging database details", async () => {
    const { pool } = createRegistrationDatabase(
      "postgresql://localhost/unused",
    );
    const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(pool.options).toMatchObject({
        keepAlive: true,
        keepAliveInitialDelayMillis: 30_000,
      });
      // No pool connection is opened.
      pool.emit("error", new Error("private connection details"), {});
      expect(log).toHaveBeenCalledWith(
        '{"event":"instance_registration_idle_connection_lost"}\n',
      );
    } finally {
      log.mockRestore();
      await pool.end();
    }
  });

  it("interrupts registration and runs cleanup when its lock session disconnects", async () => {
    const stop = new AbortController();
    const session = Object.assign(new EventEmitter(), {
      release: vi.fn(),
      query: async () => ({ rows: [{ acquired: true }] }),
    });
    const pool = {
      connect: async () => session,
    } as unknown as ControlDatabaseClient["pool"];
    const cleanup = vi.fn();
    const work = async () => {
      try {
        session.emit("error", new Error("private connection details"));
        stop.signal.throwIfAborted();
      } finally {
        cleanup();
      }
    };
    await expect(
      withRegistrationLock(pool, request, work, () => stop.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cleanup).toHaveBeenCalledOnce();
    expect(session.release).toHaveBeenCalledWith(true);
    expect(session.listenerCount("error")).toBe(0);
  });

  it.each([true, false])(
    "ends its lock session even on failure (acquired=%s)",
    async (acquired) => {
      const release = vi.fn();
      const query = vi.fn(async () => ({ rows: [{ acquired }] }));
      const session = Object.assign(new EventEmitter(), { release, query });
      const pool = {
        connect: async () => session,
      } as unknown as ControlDatabaseClient["pool"];
      const work = vi.fn(async () => {
        throw new Error("failed");
      });
      await expect(
        withRegistrationLock(pool, request, work, vi.fn()),
      ).rejects.toThrow(acquired ? "failed" : "already running");
      expect(work).toHaveBeenCalledTimes(acquired ? 1 : 0);
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("pg_try_advisory_lock"),
        ["register-instance/runpod/pod1"],
      );
      expect(release).toHaveBeenCalledWith(true);
      expect(session.listenerCount("error")).toBe(0);
    },
  );
});
