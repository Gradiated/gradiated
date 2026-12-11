import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { createCluster } from "../src/cluster.js";
import { managementKey } from "../src/credentials.js";
import {
  GPU_HOSTS,
  isElastic,
  LEASE_ANNOTATION,
  nebiusBootstrapId,
  type GpuHost,
} from "../src/hosts.js";
import { createMetrics } from "../src/metrics.js";
import type { Pins } from "../src/pins.js";
import { createRollouts } from "../src/rollout.js";
import { hostStatus } from "../src/status.js";
import {
  NEW_BUNDLE,
  NEW_IMAGE,
  OLD_BUNDLE,
  OLD_IMAGE,
  pins,
  simulateFleet,
  type Simulation,
} from "./support/simulation.js";

const FIXED = "01a0f19d-1ff3-7613-8cbf-81b693c0f0d4";
const RUNPOD = "e1a571c0-0000-4000-8000-000000000001";
const NEBIUS = "e1a571c0-0000-4000-8000-000000000002";
const ELASTIC = [RUNPOD, NEBIUS];
const OLD = pins(OLD_IMAGE, OLD_BUNDLE);

const simulate = (fixed: Record<string, unknown> = {}) =>
  simulateFleet(
    [
      { instanceId: FIXED, podId: "yzno396wdsidu4", gpus: 1, ...fixed },
      { instanceId: RUNPOD, podId: "elasticpod", gpus: 1, elastic: "runpod" },
      {
        instanceId: NEBIUS,
        podId: nebiusBootstrapId(NEBIUS),
        gpus: 1,
        elastic: "nebius",
      },
    ],
    [],
  );

const run = async (
  fleet: Simulation,
  pinned: Pins,
  passes: number,
  { mode = "act" as "act" | "observe", elastic = true } = {},
) => {
  for (let pass = 0; pass < passes; pass++) {
    const rollouts = createRollouts({
      api: fleet.kube.api,
      cluster: createCluster(fleet.kube.api, () => {}),
      ping: fleet.ping,
      pins: async () => pinned,
      enrollment: async () => fleet.enrollment,
      modelStatuses: async () => new Map(),
      mode,
      leading: () => true,
      identity: "gpu-fleet-a",
      log: () => {},
      metrics: createMetrics(),
      now: fleet.now,
      limits: { soakFor: 60_000 },
    });
    await fleet.observe();
    await rollouts.pass().catch(() => {});
    if (elastic) await rollouts.elasticPass();
    fleet.tick();
  }
};

const rollout = (fleet: Simulation, id: string) =>
  fleet.host(id).status?.rollout;

describe("elastic hosts", () => {
  it("enroll on their own, without a re-image", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20);
    for (const id of ELASTIC) {
      expect(rollout(fleet, id)).toMatchObject({
        kind: "enroll",
        result: "Succeeded",
      });
      expect(fleet.sim(id)).toMatchObject({ state: "enrolled", resets: 0 });
    }
    expect(rollout(fleet, FIXED)).toBeUndefined();
  });

  it("enroll while a failed rollout holds the fixed fleet", async () => {
    const fleet = simulate();
    const failed = {
      kind: "reimage",
      target: {
        image: OLD.image,
        bundle: OLD.hostBundle,
      },
      step: "Join",
      result: "Failed",
      startedAt: fleet.now().toISOString(),
      stepStartedAt: fleet.now().toISOString(),
    };
    await fleet.kube.api.mergePatch(`${GPU_HOSTS}/gpu-${FIXED}/status`, {
      status: { rollout: failed },
    });
    await run(fleet, OLD, 20);
    for (const id of ELASTIC)
      expect(rollout(fleet, id)?.result).toBe("Succeeded");
    expect(rollout(fleet, FIXED)).toMatchObject(failed);
  });

  it("do not hold the fixed fleet when their enrollment fails", async () => {
    const fleet = simulate();
    for (const id of ELASTIC) fleet.sim(id).state = "silent";
    await run(fleet, OLD, 80);
    for (const id of ELASTIC)
      expect(rollout(fleet, id)).toMatchObject({
        step: "Join",
        result: "Failed",
      });
    await run(fleet, pins(NEW_IMAGE, NEW_BUNDLE), 40);
    expect(rollout(fleet, FIXED)).toMatchObject({
      kind: "reimage",
      result: "Succeeded",
    });
  });

  it("take a new bundle in place, one at a time, and never a new image", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20);
    let most = 0;
    for (let pass = 0; pass < 60; pass++) {
      await run(fleet, pins(NEW_IMAGE, NEW_BUNDLE), 1);
      most = Math.max(
        most,
        ELASTIC.filter(
          (id) =>
            rollout(fleet, id)?.kind === "bundle" &&
            rollout(fleet, id)?.result === "Running",
        ).length,
      );
    }
    expect(most).toBe(1);
    for (const id of ELASTIC)
      expect(fleet.sim(id)).toMatchObject({ bundle: NEW_BUNDLE, resets: 0 });
    expect(fleet.sim(FIXED).image).toBe(NEW_IMAGE);
  });

  it("take a new bundle while one is deleted in the middle of its own", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20);
    const next = pins(OLD_IMAGE, NEW_BUNDLE);
    await run(fleet, next, 1);
    const deleted = ELASTIC.find(
      (id) => rollout(fleet, id)?.result === "Running",
    )!;
    const other = ELASTIC.find((id) => id !== deleted)!;
    // Deleted, and held by a finalizer as a host with pods is.
    await fleet.kube.api.mergePatch(`${GPU_HOSTS}/gpu-${deleted}`, {
      metadata: {
        deletionTimestamp: fleet.now().toISOString(),
        finalizers: ["fleet.gradiated.com/drain"],
      },
    });
    await run(fleet, next, 40);
    expect(rollout(fleet, deleted)?.result).toBe("Running");
    expect(fleet.sim(other).bundle).toBe(NEW_BUNDLE);
  });

  it("are left alone when another GpuHost names the same machine", async () => {
    const fleet = simulate();
    await fleet.kube.api.mergePatch(`${GPU_HOSTS}/gpu-${RUNPOD}`, {
      spec: { provider: { podId: "yzno396wdsidu4" } },
    });
    await run(fleet, OLD, 20);
    expect(rollout(fleet, RUNPOD)).toBeUndefined();
    expect(rollout(fleet, NEBIUS)?.result).toBe("Succeeded");
  });

  it("stop at a bundle one of them rejects", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20);
    for (const id of ELASTIC) fleet.sim(id).rejects.add(NEW_BUNDLE);
    await run(fleet, pins(OLD_IMAGE, NEW_BUNDLE), 60);
    expect(
      ELASTIC.filter((id) => rollout(fleet, id)?.result === "Failed"),
    ).toHaveLength(1);
  });

  it("are never planned, re-imaged or leased with the fixed fleet", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20);
    const before = ELASTIC.map((id) => fleet.host(id).status?.rollout);
    for (const id of ELASTIC)
      await fleet.kube.api.mergePatch(`${GPU_HOSTS}/gpu-${id}`, {
        metadata: {
          annotations: {
            [LEASE_ANNOTATION]: JSON.stringify({
              holder: "josh",
              purpose: "test",
              until: new Date(fleet.now().getTime() + 86_400_000).toISOString(),
            }),
          },
        },
      });
    await run(fleet, pins(NEW_IMAGE, NEW_BUNDLE), 60, { elastic: false });
    expect(ELASTIC.map((id) => fleet.host(id).status?.rollout)).toEqual(before);
    for (const id of ELASTIC) {
      expect(fleet.host(id).status?.lease).toBeUndefined();
      expect(fleet.sim(id).resets).toBe(0);
    }
  });

  it("are not re-imaged even when asked directly", async () => {
    const fleet = simulate();
    await expect(
      fleet.enrollment.reimage(fleet.host(RUNPOD), NEW_IMAGE, "key"),
    ).rejects.toThrow("never re-imaged");
    expect(fleet.sim(RUNPOD).resets).toBe(0);
  });

  it("are not enrolled in observe mode", async () => {
    const fleet = simulate();
    await run(fleet, OLD, 20, { mode: "observe" });
    for (const id of ELASTIC) expect(rollout(fleet, id)).toBeUndefined();
  });

  it("are not Degraded while they boot", () => {
    const fleet = simulate();
    const phase = (id: string, lastSeen?: string) =>
      hostStatus(
        {
          ...fleet.host(id),
          status: { observed: { ...(lastSeen && { lastSeen }) } },
        },
        { observation: { reachable: false, error: "silent", silent: true } },
        fleet.now(),
      ).phase;
    expect(phase(RUNPOD)).toBe("Pending");
    expect(phase(FIXED)).toBe("Degraded");
    expect(phase(RUNPOD, "2026-10-22T11:00:00Z")).toBe("Degraded");
  });

  it("need both the annotation and the instance ID prefix", () => {
    const fleet = simulate();
    const host = fleet.host(RUNPOD);
    expect(isElastic(host)).toBe(true);
    expect(
      isElastic({ ...host, metadata: { ...host.metadata, annotations: {} } }),
    ).toBe(false);
    expect(
      isElastic({ ...host, spec: { ...host.spec, instanceId: FIXED } }),
    ).toBe(false);
  });

  // Falling through would create a different key in Secrets Manager.
  it("wait for their mounted management key", async () => {
    const host: GpuHost = simulate().host(RUNPOD);
    const keys = await mkdtemp(path.join(tmpdir(), "gpu-fleet-keys-"));
    try {
      await expect(managementKey(keys)(host)).rejects.toThrow(
        "not mounted yet",
      );
      await writeFile(path.join(keys, RUNPOD), "k".repeat(40));
      await expect(managementKey(keys)(host)).resolves.toBe("k".repeat(40));
    } finally {
      await rm(keys, { recursive: true });
    }
  });
});
