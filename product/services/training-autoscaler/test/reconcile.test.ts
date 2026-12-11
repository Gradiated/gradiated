import { describe, expect, it, vi } from "vitest";

import { createBootstrapStore } from "../src/bootstrap.js";
import type {
  DemandSnapshot,
  GradInternalClient,
  TailscaleClient,
} from "../src/clients.js";
import {
  NebiusCapacityError,
  NebiusCreateError,
  type BurstVm,
  type NebiusClient,
} from "../src/nebius.js";
import { createReconciler, type AutoscalerConfig } from "../src/reconcile.js";

const baseConfig: AutoscalerConfig = {
  standingWorkers: 1,
  maxBurst: 100,
  maxLaunchesPerTick: 4,
  regions: ["us-central1", "eu-west1", "eu-north1"],
  idleCooldownMs: 5 * 60 * 1000,
  bootTimeoutMs: 15 * 60 * 1000,
  maxVmAgeMs: 24 * 60 * 60 * 1000,
  platform: "gpu-h200-sxm",
  preset: "1gpu-16vcpu-200gb",
  gpuMemoryGb: 141,
  diskGib: 500,
  imageFamily: "ubuntu24.04-cuda13.0",
  bootstrapUrl: "http://training-autoscaler.tail186117.ts.net",
  gradServerUrl: "http://grad.tail186117.ts.net",
  trainerImage: "docker.io/gradiated/grad-trainer:0.2.0-alpha.26-gpu",
  workerKinds: ["train", "trainer"],
  tailscaleTags: ["tag:grad-worker"],
  postRevokeConfirmMs: 0,
};

const makeMocks = () => {
  const created: Array<{ name: string; region: string; leaseId: string }> = [];
  const deleted: string[] = [];
  const revoked: string[] = [];
  const callOrder: string[] = [];

  const nebius: NebiusClient = {
    listBurstInstances: vi.fn(async () => ({ vms: [], failedRegions: [] })),
    createBurstInstance: vi.fn(async (input) => {
      created.push({
        name: input.name,
        region: input.region,
        leaseId: input.leaseId,
      });
      callOrder.push(`create:${input.region}:${input.name}`);
      return { id: `vm-${created.length}` };
    }),
    deleteInstance: vi.fn(async (id) => {
      deleted.push(id);
      callOrder.push(`delete:${id}`);
    }),
  };

  const grad: GradInternalClient = {
    mintWorkerToken: vi.fn(async ({ hostId, leaseId }) => {
      callOrder.push(`mint:${hostId}`);
      return { token: `gradwt_${leaseId}` };
    }),
    revokeWorkerToken: vi.fn(async (leaseId) => {
      revoked.push(leaseId);
      callOrder.push(`revoke:${leaseId}`);
    }),
  };

  const tailscale: TailscaleClient = {
    mintEphemeralAuthKey: vi.fn(async () => "tskey-auth-ephemeral"),
  };

  const bootstrap = createBootstrapStore({
    grad,
    signingSecret: async () => "test-orchestrator-secret",
    workerKinds: baseConfig.workerKinds,
    gpuMemoryGb: baseConfig.gpuMemoryGb,
    maxVmAgeMs: baseConfig.maxVmAgeMs,
  });

  return {
    nebius,
    grad,
    tailscale,
    bootstrap,
    created,
    deleted,
    revoked,
    callOrder,
  };
};

describe("training-autoscaler reconciler", () => {
  it("scales up when jobs are queued beyond the standing worker", async () => {
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, mocks);
    const demand: DemandSnapshot = {
      queued: 2,
      open: 3, // 1 running on standing worker + 2 queued
      workerPhases: new Map([["grad-worker-us-h200-1", "running"]]),
    };

    const result = await reconciler.reconcile(demand, []);

    expect(result.launched).toHaveLength(2);
    expect(result.launched.every((v) => v.region === "us-central1")).toBe(true);
    expect(result.burstCount).toBe(2);
    expect(mocks.created).toHaveLength(2);
  });

  it("respects maxLaunchesPerTick and maxBurst caps", async () => {
    const mocks = makeMocks();
    const reconciler = createReconciler(
      { ...baseConfig, maxBurst: 5, maxLaunchesPerTick: 3 },
      mocks,
    );
    const existing: BurstVm[] = [
      {
        id: "vm-a",
        name: "grad-worker-h200-burst-aaaa",
        region: "us-central1",
        state: "RUNNING",
        createdAtMs: 1_000,
        leaseId: "lease-a",
      },
      {
        id: "vm-b",
        name: "grad-worker-h200-burst-bbbb",
        region: "us-central1",
        state: "RUNNING",
        createdAtMs: 1_000,
        leaseId: "lease-b",
      },
      {
        id: "vm-c",
        name: "grad-worker-h200-burst-cccc",
        region: "us-central1",
        state: "RUNNING",
        createdAtMs: 1_000,
        leaseId: "lease-c",
      },
    ];
    const demand: DemandSnapshot = {
      queued: 10,
      open: 14,
      workerPhases: new Map([
        ["grad-worker-h200-burst-aaaa", "running"],
        ["grad-worker-h200-burst-bbbb", "running"],
        ["grad-worker-h200-burst-cccc", "running"],
      ]),
    };

    const result = await reconciler.reconcile(demand, existing);

    // maxBurst=5, 3 already active -> headroom is 2 (even though deficit=10 and maxLaunchesPerTick=3)
    expect(result.launched).toHaveLength(2);
    expect(result.burstCount).toBe(5);
  });

  it("spills across ordered regions when preferred region has no capacity", async () => {
    const mocks = makeMocks();
    mocks.nebius.createBurstInstance = vi.fn(async (input) => {
      if (input.region === "us-central1") {
        throw new NebiusCapacityError("us-central1", 429, "RESOURCE_EXHAUSTED");
      }
      mocks.created.push({
        name: input.name,
        region: input.region,
        leaseId: input.leaseId,
      });
      return { id: `vm-${mocks.created.length}` };
    });

    const reconciler = createReconciler(baseConfig, mocks);
    const demand: DemandSnapshot = {
      queued: 2,
      open: 3,
      workerPhases: new Map(),
    };

    const result = await reconciler.reconcile(demand, []);

    expect(result.exhaustedRegions).toEqual(["us-central1"]);
    expect(result.launched).toHaveLength(2);
    expect(result.launched.every((v) => v.region === "eu-west1")).toBe(true);
  });

  it("cancels bootstrap tickets and deletes failed instances when all regions are exhausted", async () => {
    const mocks = makeMocks();
    mocks.nebius.createBurstInstance = vi.fn(async (input) => {
      throw new NebiusCapacityError(
        input.region,
        503,
        "no capacity",
        `failed-${input.region}`,
      );
    });

    const reconciler = createReconciler(baseConfig, mocks);
    const result = await reconciler.reconcile(
      { queued: 1, open: 2, workerPhases: new Map() },
      [],
    );

    expect(result.launched).toHaveLength(0);
    expect(result.exhaustedRegions).toEqual([
      "us-central1",
      "eu-west1",
      "eu-north1",
    ]);
    expect(mocks.deleted).toEqual([
      "failed-us-central1",
      "failed-eu-west1",
      "failed-eu-north1",
    ]);
  });

  it("redeems HMAC bootstrap proof across restarts, retries transient mint failures, caches within delivery window, and rejects later replays", async () => {
    let now = 10_000_000;
    const mocks = makeMocks();
    const issuer = createBootstrapStore({
      grad: mocks.grad,
      signingSecret: async () => "test-orchestrator-secret",
      workerKinds: baseConfig.workerKinds,
      gpuMemoryGb: baseConfig.gpuMemoryGb,
      maxVmAgeMs: baseConfig.maxVmAgeMs,
      now: () => now,
    });
    const proof = await issuer.issue("vm-x", "lease-x");

    // Simulate pod restart: brand-new BootstrapStore with same signing secret.
    let failOnce = true;
    mocks.grad.mintWorkerToken = vi.fn(async ({ leaseId }) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("503 transient");
      }
      return { token: `gradwt_${leaseId}` };
    });
    const restartedStore = createBootstrapStore({
      grad: mocks.grad,
      signingSecret: async () => "test-orchestrator-secret",
      workerKinds: baseConfig.workerKinds,
      gpuMemoryGb: baseConfig.gpuMemoryGb,
      maxVmAgeMs: baseConfig.maxVmAgeMs,
      now: () => now,
    });

    // First attempt fails transiently -> proof stays redeemable.
    await expect(restartedStore.redeem(proof)).rejects.toThrow("503 transient");
    // Retry succeeds and mints once.
    const redeemed = await restartedStore.redeem(proof);
    expect(redeemed).toEqual({ token: "gradwt_lease-x" });
    // Retry within 2m delivery window returns the cached token without re-minting.
    now += 30_000;
    expect(await restartedStore.redeem(proof)).toEqual({
      token: "gradwt_lease-x",
    });
    expect(mocks.grad.mintWorkerToken).toHaveBeenCalledTimes(2); // 1 failed + 1 succeeded
    // After 2m delivery window, replay is rejected.
    now += 2 * 60 * 1000;
    expect(await restartedStore.redeem(proof)).toBeUndefined();
  });

  it("computes scale-up deficit without double-subtracting idle burst VMs", async () => {
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, mocks);
    const idleVm: BurstVm = {
      id: "vm-idle",
      name: "grad-worker-h200-burst-idle",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: Date.now() - 60_000,
      leaseId: "lease-idle",
    };

    const result = await reconciler.reconcile(
      {
        queued: 5,
        open: 6,
        workerPhases: new Map([[`${idleVm.name}-abc123`, "idle"]]),
      },
      [idleVm],
    );
    // open=6, totalCapacity=2 (standing 1 + idleVm 1) -> deficit 4
    expect(result.launched).toHaveLength(4);
  });

  it("deletes a previously-seen VM if it stays silently missing past bootTimeoutMs", async () => {
    let now = 20_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const deadVm: BurstVm = {
      id: "vm-dead",
      name: "grad-worker-h200-burst-dead",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 30 * 60 * 1000,
      leaseId: "lease-dead",
    };

    // Seen running on tick 1
    await reconciler.reconcile(
      {
        queued: 0,
        open: 1,
        workerPhases: new Map([[`${deadVm.name}-111111`, "running"]]),
      },
      [deadVm],
    );

    // Disappears on tick 2 (not deleted yet)
    now += 30_000;
    const r1 = await reconciler.reconcile(
      {
        queued: 0,
        open: 0,
        workerPhases: new Map([["grad-worker-us-h200-1", "idle"]]),
      },
      [deadVm],
    );
    expect(r1.deleted).toHaveLength(0);

    // Still missing after 15m -> deleted as worker_missing
    now += 15 * 60 * 1000 + 1_000;
    const r2 = await reconciler.reconcile(
      {
        queued: 0,
        open: 0,
        workerPhases: new Map([["grad-worker-us-h200-1", "idle"]]),
      },
      [deadVm],
    );
    expect(r2.deleted).toEqual([
      {
        id: "vm-dead",
        name: deadVm.name,
        region: "us-central1",
        reason: "worker_missing",
      },
    ]);
  });

  it("scales down idle burst VM only after idleCooldownMs and revokes token before deleting VM", async () => {
    let now = 10_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });

    const vm: BurstVm = {
      id: "vm-1",
      name: "grad-worker-h200-burst-1111",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 60_000,
      leaseId: "lease-1111",
    };
    const idleDemand: DemandSnapshot = {
      queued: 0,
      open: 0,
      workerPhases: new Map([[vm.name, "idle"]]),
    };

    // First observation starts the cooldown timer.
    const r1 = await reconciler.reconcile(idleDemand, [vm]);
    expect(r1.deleted).toHaveLength(0);

    // 4m59s later: still within cooldown.
    now += 4 * 60 * 1000 + 59_000;
    const r2 = await reconciler.reconcile(idleDemand, [vm]);
    expect(r2.deleted).toHaveLength(0);

    // Past 5m cooldown: revoke lease token BEFORE deleting VM.
    now += 2_000;
    const r3 = await reconciler.reconcile(idleDemand, [vm]);
    expect(r3.deleted).toEqual([
      {
        id: "vm-1",
        name: vm.name,
        region: "us-central1",
        reason: "idle_cooldown",
      },
    ]);
    expect(mocks.callOrder).toEqual(["revoke:lease-1111", "delete:vm-1"]);
  });

  it("resets idle timer if a job starts or queue becomes non-empty", async () => {
    let now = 10_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const vm: BurstVm = {
      id: "vm-1",
      name: "grad-worker-h200-burst-1111",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 60_000,
      leaseId: "lease-1111",
    };

    await reconciler.reconcile(
      { queued: 0, open: 0, workerPhases: new Map([[vm.name, "idle"]]) },
      [vm],
    );
    now += 4 * 60 * 1000;

    // Worker becomes busy -> resets idle timer.
    await reconciler.reconcile(
      { queued: 0, open: 1, workerPhases: new Map([[vm.name, "running"]]) },
      [vm],
    );
    now += 2 * 60 * 1000;

    // Back to idle -> cooldown restarts from here, so not deleted yet.
    const r = await reconciler.reconcile(
      { queued: 0, open: 0, workerPhases: new Map([[vm.name, "idle"]]) },
      [vm],
    );
    expect(r.deleted).toHaveLength(0);
  });

  it("cleans up burst VMs that never come online past bootTimeoutMs", async () => {
    let now = 20_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const stuckVm: BurstVm = {
      id: "vm-stuck",
      name: "grad-worker-h200-burst-dead",
      region: "eu-north1",
      state: "RUNNING",
      createdAtMs: now - 60_000,
      leaseId: "lease-dead",
    };

    // First observation starts missingSince (protects existing VMs on restart).
    const r0 = await reconciler.reconcile(
      {
        queued: 1,
        open: 1,
        busyWorkers: 0,
        onlineWorkers: 1,
        workerPhases: new Map(),
      },
      [stuckVm],
    );
    expect(r0.deleted).toHaveLength(0);

    // After bootTimeoutMs of sustained missing phase (even with empty workerPhases): deleted.
    now += 15 * 60 * 1000 + 1_000;
    const r = await reconciler.reconcile(
      {
        queued: 1,
        open: 1,
        busyWorkers: 0,
        onlineWorkers: 1,
        workerPhases: new Map(),
      },
      [stuckVm],
    );
    expect(r.deleted).toEqual([
      {
        id: "vm-stuck",
        name: stuckVm.name,
        region: "eu-north1",
        reason: "boot_timeout",
      },
    ]);
    expect(mocks.callOrder).toEqual(["revoke:lease-dead", "delete:vm-stuck"]);
  });

  it("scales down after idleCooldownMs in aggregate-metrics mode when open=0 and busyWorkers=0", async () => {
    let now = 30_000_000;
    const mocks = makeMocks();
    let freshDemand: DemandSnapshot = {
      queued: 0,
      open: 0,
      busyWorkers: 0,
      onlineWorkers: 2,
      workerPhases: new Map(),
    };
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      queryDemand: async () => freshDemand,
      now: () => now,
    });
    const vm: BurstVm = {
      id: "vm-agg",
      name: "grad-worker-h200-burst-agg1",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 120_000,
      leaseId: "lease-agg1",
    };

    // Active pool: does not start idle timer.
    await reconciler.reconcile(
      {
        queued: 0,
        open: 2,
        busyWorkers: 2,
        onlineWorkers: 2,
        workerPhases: new Map(),
      },
      [vm],
    );
    now += 10 * 60 * 1000;

    // Pool drains to open=0, busyWorkers=0: starts idle timer.
    const r0 = await reconciler.reconcile(freshDemand, [vm]);
    expect(r0.deleted).toHaveLength(0);

    // After idleCooldownMs, fresh demand check confirms idle -> revokes and deletes.
    now += 5 * 60 * 1000 + 1_000;
    const r1 = await reconciler.reconcile(freshDemand, [vm]);
    expect(r1.deleted).toEqual([
      {
        id: "vm-agg",
        name: vm.name,
        region: "us-central1",
        reason: "idle_cooldown",
      },
    ]);
    expect(mocks.callOrder).toEqual(["revoke:lease-agg1", "delete:vm-agg"]);
  });

  it("never deletes a previously-seen busy VM on a missing phase sample", async () => {
    let now = 20_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const busyVm: BurstVm = {
      id: "vm-busy",
      name: "grad-worker-h200-burst-busy",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 30 * 60 * 1000,
      leaseId: "lease-busy",
    };

    // Tick 1: VM is seen running.
    await reconciler.reconcile(
      {
        queued: 0,
        open: 1,
        workerPhases: new Map([[`${busyVm.name}-abc123`, "running"]]),
      },
      [busyVm],
    );

    // Tick 2: Prometheus briefly drops workerPhases (e.g. grad-server restart).
    now += 30_000;
    const r = await reconciler.reconcile(
      {
        queued: 0,
        open: 1,
        workerPhases: new Map([["grad-worker-us-h200-1", "idle"]]),
      },
      [busyVm],
    );
    expect(r.deleted).toHaveLength(0);
  });

  it("counts recently launched VMs before Nebius list catches up", async () => {
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, mocks);
    const demand: DemandSnapshot = {
      queued: 2,
      open: 3,
      workerPhases: new Map([["grad-worker-us-h200-1", "running"]]),
    };

    const r1 = await reconciler.reconcile(demand, []);
    expect(r1.launched).toHaveLength(2);

    // Nebius list still lags and returns []: must NOT launch duplicates!
    const r2 = await reconciler.reconcile(demand, []);
    expect(r2.launched).toHaveLength(0);
  });

  it("aborts teardown if worker becomes busy on fresh phase re-check", async () => {
    let now = 10_000_000;
    const mocks = makeMocks();
    const vm: BurstVm = {
      id: "vm-race",
      name: "grad-worker-h200-burst-race",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 60_000,
      leaseId: "lease-race",
    };
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
      queryDemand: async () => ({
        queued: 0,
        open: 1,
        workerPhases: new Map([[`${vm.name}-111111`, "running"]]),
      }),
    });

    const staleIdle: DemandSnapshot = {
      queued: 0,
      open: 0,
      workerPhases: new Map([[`${vm.name}-111111`, "idle"]]),
    };
    await reconciler.reconcile(staleIdle, [vm]);
    now += 5 * 60 * 1000 + 1_000;
    const r = await reconciler.reconcile(staleIdle, [vm]);
    expect(r.deleted).toHaveLength(0);
    expect(mocks.revoked).toHaveLength(0);
  });

  it("matches grad-trainer worker_id suffixes and prefers active phases on overlap", async () => {
    let now = 10_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const vm: BurstVm = {
      id: "vm-1",
      name: "grad-worker-h200-burst-1111",
      region: "us-central1",
      state: "RUNNING",
      createdAtMs: now - 20 * 60 * 1000, // older than bootTimeoutMs
      leaseId: "lease-1111",
    };

    // Old container reports idle while new container reports running: must NOT delete.
    const r1 = await reconciler.reconcile(
      {
        queued: 0,
        open: 1,
        workerPhases: new Map([
          [`${vm.name}-a1b2c3`, "idle"],
          [`${vm.name}-d4e5f6`, "running"],
        ]),
      },
      [vm],
    );
    expect(r1.deleted).toHaveLength(0);

    // Once only idle suffixed worker remains past cooldown, scales down cleanly.
    const idleOnly: DemandSnapshot = {
      queued: 0,
      open: 0,
      workerPhases: new Map([[`${vm.name}-d4e5f6`, "idle"]]),
    };
    await reconciler.reconcile(idleOnly, [vm]);
    now += 5 * 60 * 1000 + 1_000;
    const r2 = await reconciler.reconcile(idleOnly, [vm]);
    expect(r2.deleted).toEqual([
      {
        id: "vm-1",
        name: vm.name,
        region: "us-central1",
        reason: "idle_cooldown",
      },
    ]);
  });

  it("deletes STOPPED burst VMs and spills over to the next region", async () => {
    let now = 50_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const stoppedVm: BurstVm = {
      id: "vm-stopped",
      name: "grad-worker-h200-burst-stopped1",
      region: "us-central1",
      state: "STOPPED",
      createdAtMs: now - 10_000,
      leaseId: "lease-stopped1",
    };

    const r1 = await reconciler.reconcile(
      {
        queued: 1,
        open: 2,
        busyWorkers: 1,
        onlineWorkers: 1,
        workerPhases: new Map(),
      },
      [stoppedVm],
    );
    expect(r1.deleted).toEqual([
      {
        id: "vm-stopped",
        name: stoppedVm.name,
        region: "us-central1",
        reason: "error_state",
      },
    ]);
    expect(r1.launched).toHaveLength(1);
    expect(r1.launched[0]?.region).toBe("eu-west1");
  });

  it("prefers H200 across all regions and falls back to H100 in the same regions when H200s are exhausted", async () => {
    const mocks = makeMocks();
    const attempts: Array<{
      region: string;
      platform: string;
      gpuMemoryGb?: number | undefined;
    }> = [];
    mocks.nebius.createBurstInstance = async (input) => {
      attempts.push({
        region: input.region,
        platform: input.platform,
        gpuMemoryGb: input.gpuMemoryGb,
      });
      if (input.platform === "gpu-h200-sxm") {
        throw new NebiusCapacityError(input.region, 503, "out of H200");
      }
      if (input.region !== "eu-north1") {
        throw new NebiusCreateError(
          input.region,
          "platform gpu-h100-sxm not supported",
        );
      }
      return { id: `vm-${input.region}-h100` };
    };

    const reconciler = createReconciler(
      {
        ...baseConfig,
        fallbackPlatforms: [
          {
            platform: "gpu-h100-sxm",
            preset: "1gpu-16vcpu-200gb",
            gpuMemoryGb: 80,
          },
        ],
      },
      mocks,
    );

    const r = await reconciler.reconcile(
      {
        queued: 1,
        open: 2,
        busyWorkers: 1,
        onlineWorkers: 1,
        workerPhases: new Map(),
      },
      [],
    );

    expect(attempts).toEqual([
      { region: "us-central1", platform: "gpu-h200-sxm", gpuMemoryGb: 141 },
      { region: "eu-west1", platform: "gpu-h200-sxm", gpuMemoryGb: 141 },
      { region: "eu-north1", platform: "gpu-h200-sxm", gpuMemoryGb: 141 },
      { region: "us-central1", platform: "gpu-h100-sxm", gpuMemoryGb: 80 },
      { region: "eu-west1", platform: "gpu-h100-sxm", gpuMemoryGb: 80 },
      { region: "eu-north1", platform: "gpu-h100-sxm", gpuMemoryGb: 80 },
    ]);
    expect(r.launched).toHaveLength(1);
    expect(r.launched[0]?.region).toBe("eu-north1");
    expect(r.launched[0]?.name).toMatch(/^grad-worker-h100-burst-/);
  });

  it("scales down idle burst VMs via activeWorkerIds even when other workers are busy", async () => {
    let now = 20_000_000;
    const mocks = makeMocks();
    const reconciler = createReconciler(baseConfig, {
      ...mocks,
      now: () => now,
    });
    const idleVm: BurstVm = {
      id: "vm-idle",
      name: "grad-worker-h200-burst-idle",
      region: "eu-north1",
      state: "RUNNING",
      createdAtMs: now - 10 * 60 * 1000,
      leaseId: "lease-idle",
    };
    const busyVm: BurstVm = {
      id: "vm-busy",
      name: "grad-worker-h200-burst-busy",
      region: "eu-north1",
      state: "RUNNING",
      createdAtMs: now - 10 * 60 * 1000,
      leaseId: "lease-busy",
    };
    const demand: DemandSnapshot = {
      queued: 0,
      open: 2,
      busyWorkers: 2,
      onlineWorkers: 3,
      workerPhases: new Map(),
      activeWorkerIds: new Set([
        "grad-worker-us-h200-1-8f4e1b",
        `${busyVm.name}-abc123`,
      ]),
    };

    const r1 = await reconciler.reconcile(demand, [idleVm, busyVm]);
    expect(r1.deleted).toHaveLength(0);

    now += 5 * 60 * 1000 + 1_000;
    const r2 = await reconciler.reconcile(demand, [idleVm, busyVm]);
    expect(r2.deleted.map((d) => d.id)).toEqual(["vm-idle"]);
    expect(mocks.revoked).toEqual(["lease-idle"]);
  });
});
