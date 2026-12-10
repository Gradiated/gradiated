import { randomBytes, randomUUID } from "node:crypto";

import type {
  DemandSnapshot,
  GradInternalClient,
  TailscaleClient,
} from "./clients.js";
import { renderCloudInit } from "./cloud-init.js";
import {
  NebiusCapacityError,
  type BurstVm,
  type NebiusClient,
} from "./nebius.js";

export type AutoscalerConfig = {
  standingWorkers: number;
  maxBurst: number;
  maxLaunchesPerTick: number;
  regions: readonly string[];
  idleCooldownMs: number;
  bootTimeoutMs: number;
  maxVmAgeMs: number;
  platform: string;
  preset: string;
  gpuMemoryGb: number;
  diskGib: number;
  imageFamily: string;
  gradServerUrl: string;
  trainerImage: string;
  workerKinds: readonly string[];
  tailscaleTags: readonly string[];
  modelsMirror?: string | undefined;
};

export type ReconcileResult = {
  demand: { queued: number; open: number };
  burstCount: number;
  launched: Array<{ name: string; region: string; id: string }>;
  deleted: Array<{ name: string; region: string; id: string; reason: string }>;
  exhaustedRegions: string[];
};

export type ReconcilerDeps = {
  nebius: NebiusClient;
  grad: GradInternalClient;
  tailscale: TailscaleClient;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
};

const isDeleting = (vm: BurstVm): boolean =>
  vm.state.toUpperCase() === "DELETING";

// grad-trainer appends a random "-<6hex>" suffix to GRAD_WORKER_ID on each
// container start, so match both exact vm.name and `${vm.name}-*` entries.
const workerPhaseFor = (
  workerPhases: ReadonlyMap<string, string>,
  vmName: string,
): string | undefined => {
  const exact = workerPhases.get(vmName);
  const prefix = `${vmName}-`;
  let matched: string | undefined = exact;
  for (const [workerId, phase] of workerPhases) {
    if (!workerId.startsWith(prefix)) continue;
    // Prefer any active (non-idle) phase if old + new containers briefly overlap.
    if (!matched || matched === "idle") {
      matched = phase;
    }
  }
  return matched;
};

export const createReconciler = (
  config: AutoscalerConfig,
  deps: ReconcilerDeps,
) => {
  const idleSince = new Map<string, number>();
  const nowFn = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});

  const launchOne = async (
    preferredRegions: readonly string[],
    exhausted: Set<string>,
  ): Promise<{ name: string; region: string; id: string } | undefined> => {
    const candidateRegions = preferredRegions.filter((r) => !exhausted.has(r));
    if (candidateRegions.length === 0) return undefined;

    const shortId = randomBytes(4).toString("hex");
    const name = `grad-worker-h200-burst-${shortId}`;
    const leaseId = randomUUID();
    const expiresAt = new Date(
      nowFn() + Math.max(config.maxVmAgeMs, 60 * 60 * 1000),
    ).toISOString();

    const { token: workerToken } = await deps.grad.mintWorkerToken({
      hostId: name,
      leaseId,
      kinds: config.workerKinds,
      gpuMemoryGb: config.gpuMemoryGb,
      expiresAt,
    });

    try {
      const tailscaleAuthKey = await deps.tailscale.mintEphemeralAuthKey(
        config.tailscaleTags,
      );
      const cloudInitUserData = renderCloudInit({
        workerId: name,
        tailscaleAuthKey,
        workerToken,
        gradServerUrl: config.gradServerUrl,
        trainerImage: config.trainerImage,
        workerKinds: config.workerKinds,
        modelsMirror: config.modelsMirror,
      });

      for (const region of candidateRegions) {
        try {
          const { id } = await deps.nebius.createBurstInstance({
            name,
            region,
            leaseId,
            platform: config.platform,
            preset: config.preset,
            diskGib: config.diskGib,
            imageFamily: config.imageFamily,
            cloudInitUserData,
          });
          log({
            event: "burst_vm_launched",
            name,
            region,
            id,
            lease_id: leaseId,
          });
          return { name, region, id };
        } catch (error) {
          if (error instanceof NebiusCapacityError) {
            exhausted.add(region);
            log({
              event: "region_capacity_exhausted",
              region,
              message: error.message,
            });
            continue;
          }
          throw error;
        }
      }

      // All regions exhausted; revoke the unused lease token.
      await deps.grad.revokeWorkerToken(leaseId).catch(() => {});
      return undefined;
    } catch (error) {
      await deps.grad.revokeWorkerToken(leaseId).catch(() => {});
      throw error;
    }
  };

  const teardownOne = async (
    vm: BurstVm,
    reason: string,
  ): Promise<{ name: string; region: string; id: string; reason: string }> => {
    // Revoke the worker's lease token BEFORE deleting the VM so an idle worker
    // cannot claim a new job during teardown.
    if (vm.leaseId) {
      await deps.grad.revokeWorkerToken(vm.leaseId);
    }
    await deps.nebius.deleteInstance(vm.id);
    idleSince.delete(vm.id);
    log({
      event: "burst_vm_deleted",
      name: vm.name,
      region: vm.region,
      id: vm.id,
      lease_id: vm.leaseId,
      reason,
    });
    return { name: vm.name, region: vm.region, id: vm.id, reason };
  };

  return {
    async reconcile(
      demand: DemandSnapshot,
      burstVms: readonly BurstVm[],
    ): Promise<ReconcileResult> {
      const now = nowFn();
      const activeVms = burstVms.filter((vm) => !isDeleting(vm));
      const activeIds = new Set(activeVms.map((vm) => vm.id));

      // Prune idle tracker entries for VMs that no longer exist.
      for (const id of idleSince.keys()) {
        if (!activeIds.has(id)) idleSince.delete(id);
      }

      const launched: ReconcileResult["launched"] = [];
      const deleted: ReconcileResult["deleted"] = [];
      const exhausted = new Set<string>();

      // 1. Scale up when jobs are queued and open jobs exceed total capacity.
      const totalCapacity = config.standingWorkers + activeVms.length;
      if (
        demand.queued > 0 &&
        demand.open > totalCapacity &&
        activeVms.length < config.maxBurst
      ) {
        const deficit = demand.open - totalCapacity;
        const headroom = config.maxBurst - activeVms.length;
        const toLaunch = Math.min(deficit, headroom, config.maxLaunchesPerTick);
        for (let i = 0; i < toLaunch; i++) {
          const created = await launchOne(config.regions, exhausted);
          if (!created) break;
          launched.push(created);
        }
      }

      // 2. Track idle duration and tear down idle / stuck / expired burst VMs.
      for (const vm of activeVms) {
        const phase = workerPhaseFor(demand.workerPhases, vm.name);
        const ageMs =
          vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;

        // Stuck-boot cleanup: never appeared online past bootTimeoutMs.
        if (!phase && ageMs >= config.bootTimeoutMs) {
          deleted.push(await teardownOne(vm, "boot_timeout"));
          continue;
        }

        // Active (non-idle) worker or queued jobs present: reset idle timer.
        if (demand.queued > 0 || phase !== "idle") {
          idleSince.delete(vm.id);
          continue;
        }

        // Max-age TTL safety cleanup for idle workers.
        if (ageMs >= config.maxVmAgeMs) {
          deleted.push(await teardownOne(vm, "max_age"));
          continue;
        }

        // Worker is idle and queue is empty: enforce idle cooldown.
        const firstIdle = idleSince.get(vm.id);
        if (firstIdle === undefined) {
          idleSince.set(vm.id, now);
          continue;
        }
        if (now - firstIdle >= config.idleCooldownMs) {
          deleted.push(await teardownOne(vm, "idle_cooldown"));
        }
      }

      return {
        demand: { queued: demand.queued, open: demand.open },
        burstCount: activeVms.length + launched.length - deleted.length,
        launched,
        deleted,
        exhaustedRegions: [...exhausted],
      };
    },
  };
};
