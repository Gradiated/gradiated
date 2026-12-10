import { randomBytes, randomUUID } from "node:crypto";

import type { BootstrapStore } from "./bootstrap.js";
import type {
  DemandSnapshot,
  GradInternalClient,
  TailscaleClient,
} from "./clients.js";
import { renderCloudInit } from "./cloud-init.js";
import {
  NebiusCapacityError,
  NebiusCreateError,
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
  bootstrapUrl: string;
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
  errors: string[];
};

export type ReconcilerDeps = {
  nebius: NebiusClient;
  grad: GradInternalClient;
  tailscale: TailscaleClient;
  bootstrap: BootstrapStore;
  queryDemand?: () => Promise<DemandSnapshot>;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
};

const PENDING_LAUNCH_TTL_MS = 3 * 60 * 1000;
const SILENT_CAPACITY_GRACE_MS = 2 * 60 * 1000;

const isDeleting = (vm: BurstVm): boolean =>
  vm.state.toUpperCase() === "DELETING";

const isErrorState = (vm: BurstVm): boolean =>
  vm.state.toUpperCase() === "ERROR";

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
  // Track VMs that have ever reported a phase in Prometheus so a transient
  // scrape blip or API restart can never immediately delete a busy VM.
  const seenOnline = new Set<string>();
  // Track how long a previously-online VM has been missing from Prometheus
  // so permanently dead/rebooted VMs are cleaned up after bootTimeoutMs.
  const missingSince = new Map<string, number>();
  // Remember recently launched VM names until they show up in Nebius list
  // results so eventual consistency cannot cause duplicate launches.
  const pendingLaunches = new Map<string, number>();
  const nowFn = deps.now ?? Date.now;
  const startedAtMs = nowFn();
  const log = deps.log ?? (() => {});

  const launchOne = async (
    preferredRegions: readonly string[],
    exhausted: Set<string>,
  ): Promise<{ name: string; region: string; id: string } | undefined> => {
    const candidateRegions = preferredRegions.filter((r) => !exhausted.has(r));
    if (candidateRegions.length === 0) return undefined;

    for (const region of candidateRegions) {
      // Fresh worker name, lease ID, bootstrap nonce, and Tailscale key per
      // region attempt so a failed attempt can never share identity with a
      // later successful spill to another region.
      const shortId = randomBytes(4).toString("hex");
      const name = `grad-worker-h200-burst-${shortId}`;
      const leaseId = randomUUID();
      const bootstrapProof = await deps.bootstrap.issue(name, leaseId);

      try {
        const tailscaleAuthKey = await deps.tailscale.mintEphemeralAuthKey(
          config.tailscaleTags,
        );
        const cloudInitUserData = renderCloudInit({
          workerId: name,
          tailscaleAuthKey,
          bootstrapUrl: config.bootstrapUrl,
          bootstrapProof,
          gradServerUrl: config.gradServerUrl,
          trainerImage: config.trainerImage,
          workerKinds: config.workerKinds,
          maxVmAgeSeconds: Math.floor(config.maxVmAgeMs / 1000),
          modelsMirror: config.modelsMirror,
        });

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
        pendingLaunches.set(name, nowFn());
        log({
          event: "burst_vm_launched",
          name,
          region,
          id,
          lease_id: leaseId,
        });
        return { name, region, id };
      } catch (error) {
        deps.bootstrap.cancel(name);
        const failedInstanceId =
          error instanceof NebiusCapacityError ||
          error instanceof NebiusCreateError
            ? error.instanceId
            : undefined;
        if (failedInstanceId) {
          await deps.nebius.deleteInstance(failedInstanceId).catch(() => {});
        }
        if (error instanceof NebiusCapacityError) {
          exhausted.add(region);
          log({
            event: "region_capacity_exhausted",
            region,
            message: error.message,
          });
          continue;
        }
        exhausted.add(region);
        log({
          level: "error",
          event: "region_launch_error",
          region,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return undefined;
  };

  const teardownOne = async (
    vm: BurstVm,
    allActiveVms: readonly BurstVm[],
    reason: string,
    requireStillIdle: boolean,
  ): Promise<
    { name: string; region: string; id: string; reason: string } | undefined
  > => {
    if (requireStillIdle && deps.queryDemand) {
      const fresh = await deps.queryDemand();
      const freshPhase = workerPhaseFor(fresh.workerPhases, vm.name);
      if (
        freshPhase !== "idle" ||
        (reason === "idle_cooldown" && fresh.queued > 0)
      ) {
        idleSince.delete(vm.id);
        log({
          event: "teardown_aborted_worker_busy",
          name: vm.name,
          id: vm.id,
          phase: freshPhase ?? "missing",
          queued: fresh.queued,
        });
        return undefined;
      }
    }

    deps.bootstrap.cancel(vm.name);
    // Only revoke the lease token if no other active VM shares it.
    if (
      vm.leaseId &&
      !allActiveVms.some(
        (other) => other.id !== vm.id && other.leaseId === vm.leaseId,
      )
    ) {
      await deps.grad.revokeWorkerToken(vm.leaseId);
    }
    await deps.nebius.deleteInstance(vm.id);
    idleSince.delete(vm.id);
    seenOnline.delete(vm.id);
    missingSince.delete(vm.id);
    pendingLaunches.delete(vm.name);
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
      const activeNames = new Set(activeVms.map((vm) => vm.name));

      // Prune tracking state for VMs that no longer exist or are now visible.
      for (const id of idleSince.keys()) {
        if (!activeIds.has(id)) idleSince.delete(id);
      }
      for (const id of seenOnline) {
        if (!activeIds.has(id)) seenOnline.delete(id);
      }
      for (const id of missingSince.keys()) {
        if (!activeIds.has(id)) missingSince.delete(id);
      }
      for (const [name, launchedAt] of pendingLaunches) {
        if (
          activeNames.has(name) ||
          now - launchedAt >= PENDING_LAUNCH_TTL_MS
        ) {
          pendingLaunches.delete(name);
        }
      }

      // Update online/missing state for active burst VMs.
      let idleBurstCount = 0;
      let healthyListedBurstCount = 0;
      for (const vm of activeVms) {
        if (isErrorState(vm)) continue;
        const phase = workerPhaseFor(demand.workerPhases, vm.name);
        if (phase) {
          seenOnline.add(vm.id);
          missingSince.delete(vm.id);
          healthyListedBurstCount += 1;
          if (phase === "idle") idleBurstCount += 1;
        } else if (seenOnline.has(vm.id) && demand.workerPhases.size > 0) {
          const firstMissing = missingSince.get(vm.id) ?? now;
          missingSince.set(vm.id, firstMissing);
          // Stop counting silently-dead VMs as healthy capacity after 2 min.
          if (now - firstMissing < SILENT_CAPACITY_GRACE_MS) {
            healthyListedBurstCount += 1;
          }
        } else {
          // Newly booting VM: only count as healthy capacity while within bootTimeoutMs.
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;
          if (ageMs < config.bootTimeoutMs) {
            healthyListedBurstCount += 1;
          }
        }
      }

      const launched: ReconcileResult["launched"] = [];
      const deleted: ReconcileResult["deleted"] = [];
      const exhausted = new Set<string>();
      const errors: string[] = [];

      // 1. Scale up when jobs are queued, open jobs exceed healthy capacity,
      //    and no existing burst VM is already sitting idle (prevents thrashing
      //    when queued jobs are unclaimable due to backoff / limits / fit).
      //    Enforce maxBurst against ALL provisioned (non-deleting) VMs so silent
      //    or ERROR VMs never allow total Nebius VMs to exceed maxBurst.
      const healthyBurstCount = healthyListedBurstCount + pendingLaunches.size;
      const provisionedBurstCount = activeVms.length + pendingLaunches.size;
      const totalCapacity = config.standingWorkers + healthyBurstCount;
      if (
        demand.queued > 0 &&
        idleBurstCount === 0 &&
        demand.open > totalCapacity &&
        provisionedBurstCount < config.maxBurst
      ) {
        const deficit = demand.open - totalCapacity;
        const headroom = config.maxBurst - provisionedBurstCount;
        const toLaunch = Math.min(deficit, headroom, config.maxLaunchesPerTick);
        for (let i = 0; i < toLaunch; i++) {
          try {
            const created = await launchOne(config.regions, exhausted);
            if (!created) break;
            launched.push(created);
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(`launch: ${msg}`);
            log({ level: "error", event: "launch_failed", message: msg });
            break;
          }
        }
      }

      // 2. Track idle duration and tear down error / stuck / dead / expired / idle VMs.
      for (const vm of activeVms) {
        try {
          if (isErrorState(vm)) {
            const removed = await teardownOne(
              vm,
              activeVms,
              "error_state",
              false,
            );
            if (removed) deleted.push(removed);
            continue;
          }

          const phase = workerPhaseFor(demand.workerPhases, vm.name);
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;

          if (!phase) {
            if (!seenOnline.has(vm.id)) {
              // Apply boot_timeout even when workerPhases is empty (Prometheus
              // up check already succeeded), after a brief startup grace window
              // so a pod restart right as a worker recycles doesn't false-fire.
              const pastStartupGrace =
                demand.workerPhases.size > 0 ||
                now - startedAtMs >= SILENT_CAPACITY_GRACE_MS;
              if (pastStartupGrace && ageMs >= config.bootTimeoutMs) {
                const removed = await teardownOne(
                  vm,
                  activeVms,
                  "boot_timeout",
                  false,
                );
                if (removed) deleted.push(removed);
              }
            } else if (demand.workerPhases.size > 0) {
              const firstMissing = missingSince.get(vm.id) ?? now;
              if (now - firstMissing >= config.bootTimeoutMs) {
                const removed = await teardownOne(
                  vm,
                  activeVms,
                  "worker_missing",
                  false,
                );
                if (removed) deleted.push(removed);
              }
            }
            continue;
          }

          if (phase !== "idle") {
            idleSince.delete(vm.id);
            continue;
          }

          // Worker is idle: retire if past maxVmAgeMs regardless of queue state.
          if (ageMs >= config.maxVmAgeMs) {
            const removed = await teardownOne(vm, activeVms, "max_age", true);
            if (removed) deleted.push(removed);
            continue;
          }

          const firstIdle = idleSince.get(vm.id);
          if (firstIdle === undefined) {
            idleSince.set(vm.id, now);
            continue;
          }
          const idleDuration = now - firstIdle;

          const threshold =
            demand.queued === 0
              ? config.idleCooldownMs
              : config.idleCooldownMs * 2;
          if (idleDuration >= threshold) {
            const removed = await teardownOne(
              vm,
              activeVms,
              "idle_cooldown",
              true,
            );
            if (removed) deleted.push(removed);
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          errors.push(`teardown(${vm.name}): ${msg}`);
          log({
            level: "error",
            event: "teardown_failed",
            name: vm.name,
            id: vm.id,
            message: msg,
          });
        }
      }

      return {
        demand: { queued: demand.queued, open: demand.open },
        burstCount: activeVms.length + launched.length - deleted.length,
        launched,
        deleted,
        exhaustedRegions: [...exhausted],
        errors,
      };
    },
  };
};
