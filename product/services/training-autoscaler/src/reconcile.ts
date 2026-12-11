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
import {
  RunPodCapacityError,
  RunPodCreateError,
  type RunPodClient,
} from "./runpod.js";
import { buildRunPodEnv, renderRunPodDockerArgs } from "./runpod-entrypoint.js";

export type GpuPlatformTier = {
  provider?: "nebius" | "runpod" | undefined;
  platform: string;
  preset: string;
  gpuMemoryGb: number;
};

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
  fallbackPlatforms?: readonly GpuPlatformTier[] | undefined;
  tiers?: readonly GpuPlatformTier[] | undefined;
  diskGib: number;
  runpodContainerDiskGib?: number | undefined;
  imageFamily: string;
  imageIds?: Readonly<Record<string, string>> | undefined;
  bootstrapUrl: string;
  gradServerUrl: string;
  trainerImage: string;
  workerKinds: readonly string[];
  tailscaleTags: readonly string[];
  modelsMirror?: string | undefined;
  // Minimum non-blocking wait across reconcile ticks between revoking a lease
  // token and deleting the VM (defaults to 20s in prod, 0ms in tests).
  postRevokeConfirmMs?: number | undefined;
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
  runpod?: RunPodClient | undefined;
  grad: GradInternalClient;
  tailscale: TailscaleClient;
  bootstrap: BootstrapStore;
  queryDemand?: () => Promise<DemandSnapshot>;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
};

const PENDING_LAUNCH_TTL_MS = 3 * 60 * 1000;
const SILENT_CAPACITY_GRACE_MS = 2 * 60 * 1000;
const REGION_COOLDOWN_MS = 5 * 60 * 1000;
const UNSUPPORTED_PLATFORM_COOLDOWN_MS = 15 * 60 * 1000;
const DEFAULT_POST_REVOKE_CONFIRM_MS = 20_000;

const targetKey = (region: string, platform: string): string =>
  `${region}:${platform}`;

const platformSlug = (platform: string): string => {
  const match = platform.match(/h\d+|b\d+|l\d+|a\d+/i);
  return match ? match[0].toLowerCase() : "gpu";
};

const isDeleting = (vm: BurstVm): boolean =>
  vm.state.toUpperCase() === "DELETING";

const isStoppedState = (vm: BurstVm): boolean =>
  vm.state.toUpperCase() === "STOPPED";

const isErrorState = (vm: BurstVm): boolean => {
  const s = vm.state.toUpperCase();
  return s === "ERROR" || s === "STOPPED";
};

// grad-trainer appends a random "-<6hex>" suffix to GRAD_WORKER_ID on each
// container start, so match both exact vm.name and `${vm.name}-*` entries.
const isWorkerActiveInSet = (
  activeWorkerIds: ReadonlySet<string>,
  vmName: string,
): boolean => {
  if (activeWorkerIds.has(vmName)) return true;
  const prefix = `${vmName}-`;
  for (const id of activeWorkerIds) {
    if (id.startsWith(prefix)) return true;
  }
  return false;
};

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
  // Non-blocking drain tracker: VMs whose lease token has been revoked and are
  // waiting >= postRevokeConfirmMs before VM deletion so ticks never block.
  const draining = new Map<string, { sinceMs: number; reason: string }>();
  // Unified missing-phase timer for every VM currently absent from Prometheus:
  // - New VMs get bootTimeoutMs to finish cloud-init and register.
  // - Existing VMs after an autoscaler restart get a fresh bootTimeoutMs window
  //   so a transient scrape gap never triggers immediate deletion.
  // - Permanently silent/dead VMs are deleted once missing for bootTimeoutMs.
  const missingSince = new Map<string, number>();
  const pendingLaunches = new Map<string, number>();
  // Nebius can return 200 OK and create a STOPPED VM when a region lacks GPUs.
  // Keyed by `${region}:${platform}` so H200 exhaustion in a region still allows
  // H100 fallback in the same region.
  const targetCooldownUntil = new Map<string, number>();
  const seenStoppedVms = new Map<string, string>(); // vmId -> region
  const nowFn = deps.now ?? Date.now;
  const postRevokeConfirmMs =
    config.postRevokeConfirmMs ?? DEFAULT_POST_REVOKE_CONFIRM_MS;
  const log = deps.log ?? (() => {});
  const gpuTiers: readonly GpuPlatformTier[] = config.tiers ?? [
    {
      provider: "nebius",
      platform: config.platform,
      preset: config.preset,
      gpuMemoryGb: config.gpuMemoryGb,
    },
    ...(config.fallbackPlatforms ?? []),
  ];

  const launchOne = async (
    preferredRegions: readonly string[],
    skipTargets: Set<string>,
    newlyExhaustedRegions: Set<string>,
  ): Promise<
    { name: string; region: string; id: string; platform: string } | undefined
  > => {
    for (const tier of gpuTiers) {
      if (tier.provider === "runpod") {
        if (!deps.runpod) continue;
        let dcs: string[];
        try {
          dcs = await deps.runpod.listAvailableDatacenters(tier.platform);
        } catch (error) {
          log({
            level: "error",
            event: "runpod_list_datacenters_failed",
            platform: tier.platform,
            message: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        const candidateDcs = dcs.filter(
          (dc) => !skipTargets.has(targetKey(`runpod:${dc}`, tier.platform)),
        );
        for (const dc of candidateDcs) {
          const region = `runpod:${dc}`;
          const key = targetKey(region, tier.platform);
          const shortId = randomBytes(4).toString("hex");
          const name = `grad-worker-${platformSlug(tier.platform)}-runpod-burst-${shortId}`;
          const leaseId = randomUUID();
          const tailscaleAuthKey = await deps.tailscale.mintEphemeralAuthKey(
            config.tailscaleTags,
          );
          const bootstrapProof = await deps.bootstrap.issue(name, leaseId);
          const dockerArgs = renderRunPodDockerArgs({
            workerId: name,
            bootstrapUrl: config.bootstrapUrl,
            gradServerUrl: config.gradServerUrl,
            workerKinds: config.workerKinds,
            maxVmAgeSeconds: Math.floor(config.maxVmAgeMs / 1000),
            modelsMirror: config.modelsMirror,
          });
          const env = buildRunPodEnv({
            leaseId,
            gpuMemoryGb: tier.gpuMemoryGb,
            platform: tier.platform,
            createdAtMs: nowFn(),
            tailscaleAuthKey,
            bootstrapProof,
          });
          try {
            const { id } = await deps.runpod.createBurstPod({
              name,
              dataCenterId: dc,
              gpuTypeId: tier.platform,
              gpuMemoryGb: tier.gpuMemoryGb,
              imageName: config.trainerImage,
              containerDiskGib: config.runpodContainerDiskGib ?? 300,
              dockerArgs,
              env,
            });
            pendingLaunches.set(name, nowFn());
            log({
              event: "burst_vm_launched",
              provider: "runpod",
              name,
              region,
              platform: tier.platform,
              gpu_memory_gb: tier.gpuMemoryGb,
              id,
              lease_id: leaseId,
            });
            return { name, region, id, platform: tier.platform };
          } catch (error) {
            if (error instanceof RunPodCapacityError) {
              deps.bootstrap.cancel(name);
              skipTargets.add(key);
              targetCooldownUntil.set(key, nowFn() + REGION_COOLDOWN_MS);
              newlyExhaustedRegions.add(region);
              log({
                event: "region_capacity_exhausted",
                provider: "runpod",
                region,
                platform: tier.platform,
                message: error.message,
              });
              continue;
            }
            if (error instanceof RunPodCreateError) {
              deps.bootstrap.cancel(name);
              skipTargets.add(key);
              targetCooldownUntil.set(
                key,
                nowFn() + UNSUPPORTED_PLATFORM_COOLDOWN_MS,
              );
              log({
                level: "error",
                event: "region_launch_error",
                provider: "runpod",
                region,
                platform: tier.platform,
                message: error.message,
              });
              continue;
            }
            pendingLaunches.set(name, nowFn());
            throw error;
          }
        }
        continue;
      }

      const candidateRegions = preferredRegions.filter(
        (r) => !skipTargets.has(targetKey(r, tier.platform)),
      );
      for (const region of candidateRegions) {
        const key = targetKey(region, tier.platform);
        const shortId = randomBytes(4).toString("hex");
        const name = `grad-worker-${platformSlug(tier.platform)}-burst-${shortId}`;
        const leaseId = randomUUID();
        // Mint Tailscale key outside the Nebius catch so a Tailscale outage
        // aborts cleanly instead of misclassifying regions as exhausted.
        const tailscaleAuthKey = await deps.tailscale.mintEphemeralAuthKey(
          config.tailscaleTags,
        );
        const bootstrapProof = await deps.bootstrap.issue(name, leaseId);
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

        try {
          const { id } = await deps.nebius.createBurstInstance({
            name,
            region,
            leaseId,
            platform: tier.platform,
            preset: tier.preset,
            gpuMemoryGb: tier.gpuMemoryGb,
            diskGib: config.diskGib,
            imageFamily: config.imageFamily,
            imageId: config.imageIds?.[region],
            cloudInitUserData,
          });
          pendingLaunches.set(name, nowFn());
          log({
            event: "burst_vm_launched",
            name,
            region,
            platform: tier.platform,
            gpu_memory_gb: tier.gpuMemoryGb,
            id,
            lease_id: leaseId,
          });
          return { name, region, id, platform: tier.platform };
        } catch (error) {
          if (error instanceof NebiusCapacityError) {
            deps.bootstrap.cancel(name);
            if (error.instanceId) {
              await deps.nebius
                .deleteInstance(error.instanceId)
                .catch(() => {});
            }
            skipTargets.add(key);
            newlyExhaustedRegions.add(region);
            log({
              event: "region_capacity_exhausted",
              region,
              platform: tier.platform,
              message: error.message,
            });
            continue;
          }
          if (error instanceof NebiusCreateError) {
            deps.bootstrap.cancel(name);
            if (error.instanceId) {
              await deps.nebius
                .deleteInstance(error.instanceId)
                .catch(() => {});
            }
            // Skip this (region, platform) pair (e.g. H100 not offered in
            // us-central1/eu-west1) without reporting capacity_exhausted.
            skipTargets.add(key);
            targetCooldownUntil.set(
              key,
              nowFn() + UNSUPPORTED_PLATFORM_COOLDOWN_MS,
            );
            log({
              level: "error",
              event: "region_launch_error",
              region,
              platform: tier.platform,
              message: error.message,
            });
            continue;
          }
          // Ambiguous transport/timeout error: do NOT cancel the proof or spill
          // to another region, because Nebius may have accepted the create; let
          // the next tick's Nebius list resolve whether the VM exists.
          pendingLaunches.set(name, nowFn());
          throw error;
        }
      }
    }

    return undefined;
  };

  const deleteVm = async (
    vm: BurstVm,
    reason: string,
  ): Promise<{ name: string; region: string; id: string; reason: string }> => {
    if (vm.provider === "runpod") {
      if (!deps.runpod) {
        throw new Error(
          `Cannot terminate RunPod worker ${vm.name}: runpod client not configured`,
        );
      }
      await deps.runpod.terminatePod(vm.id);
    } else {
      await deps.nebius.deleteInstance(vm.id);
    }
    idleSince.delete(vm.id);
    draining.delete(vm.id);
    missingSince.delete(vm.id);
    pendingLaunches.delete(vm.name);
    log({
      event: "burst_vm_deleted",
      provider: vm.provider ?? "nebius",
      name: vm.name,
      region: vm.region,
      id: vm.id,
      lease_id: vm.leaseId,
      reason,
    });
    return { name: vm.name, region: vm.region, id: vm.id, reason };
  };

  const hasPerWorkerPhases = (d: DemandSnapshot): boolean =>
    d.workerPhases.size > 0;
  const isPoolCompletelyIdle = (d: DemandSnapshot): boolean =>
    d.open === 0 && (d.busyWorkers ?? 0) === 0;
  const isIdleByActiveWorkers = (
    d: DemandSnapshot,
    vmName: string,
  ): boolean => {
    if (d.activeWorkerIds === undefined || d.queued > 0) return false;
    if (d.activeWorkerIds.size < (d.busyWorkers ?? 0)) return false;
    return !isWorkerActiveInSet(d.activeWorkerIds, vmName);
  };
  const isAggregateIdle = (d: DemandSnapshot, vmName: string): boolean => {
    if (
      d.activeWorkerIds !== undefined &&
      isWorkerActiveInSet(d.activeWorkerIds, vmName)
    ) {
      return false;
    }
    return isPoolCompletelyIdle(d) || isIdleByActiveWorkers(d, vmName);
  };

  const teardownOne = async (
    vm: BurstVm,
    allActiveVms: readonly BurstVm[],
    reason: string,
    mode: "idle" | "missing" | "immediate",
  ): Promise<
    { name: string; region: string; id: string; reason: string } | undefined
  > => {
    if (mode !== "immediate" && deps.queryDemand) {
      const fresh = await deps.queryDemand();
      if (hasPerWorkerPhases(fresh)) {
        const freshPhase = workerPhaseFor(fresh.workerPhases, vm.name);
        if (mode === "idle" && freshPhase !== "idle") {
          idleSince.delete(vm.id);
          log({
            event: "teardown_aborted_worker_busy",
            name: vm.name,
            id: vm.id,
            phase: freshPhase ?? "missing",
          });
          return undefined;
        }
        if (mode === "missing" && freshPhase) {
          missingSince.delete(vm.id);
          log({
            event: "teardown_aborted_worker_recovered",
            name: vm.name,
            id: vm.id,
            phase: freshPhase,
          });
          return undefined;
        }
      } else {
        if (mode === "idle" && !isAggregateIdle(fresh, vm.name)) {
          idleSince.delete(vm.id);
          log({
            event: "teardown_aborted_worker_busy",
            name: vm.name,
            id: vm.id,
            phase: `open=${fresh.open},busy=${fresh.busyWorkers ?? 0}`,
          });
          return undefined;
        }
        if (
          mode === "missing" &&
          (fresh.onlineWorkers ?? 0) > config.standingWorkers
        ) {
          missingSince.delete(vm.id);
          log({
            event: "teardown_aborted_worker_recovered",
            name: vm.name,
            id: vm.id,
            phase: `online=${fresh.onlineWorkers ?? 0}`,
          });
          return undefined;
        }
      }
    }

    deps.bootstrap.cancel(vm.name);
    // Fence FIRST: revoke the worker's lease token so grad-server immediately
    // refuses any new claims (grad-server has no separate drain endpoint;
    // revocation is checked uncached on every request).
    if (
      vm.leaseId &&
      !allActiveVms.some(
        (other) => other.id !== vm.id && other.leaseId === vm.leaseId,
      )
    ) {
      await deps.grad.revokeWorkerToken(vm.leaseId);
    }

    // For idle teardowns with postRevokeConfirmMs > 0, defer VM deletion to a
    // subsequent tick (non-blocking) so we never stall the reconcile loop and
    // give Prometheus a full scrape interval to confirm no active job exists.
    if (mode === "idle" && postRevokeConfirmMs > 0) {
      draining.set(vm.id, { sinceMs: nowFn(), reason });
      log({
        event: "burst_vm_fenced_for_delete",
        name: vm.name,
        region: vm.region,
        id: vm.id,
        reason,
      });
      return undefined;
    }

    return deleteVm(vm, reason);
  };

  return {
    async reconcile(
      demand: DemandSnapshot,
      burstVms: readonly BurstVm[],
      options?: { skipScaleUp?: boolean },
    ): Promise<ReconcileResult> {
      const now = nowFn();
      const activeVms = burstVms.filter((vm) => !isDeleting(vm));
      const activeIds = new Set(activeVms.map((vm) => vm.id));
      const activeNames = new Set(activeVms.map((vm) => vm.name));

      for (const id of idleSince.keys()) {
        if (!activeIds.has(id)) idleSince.delete(id);
      }
      for (const id of draining.keys()) {
        if (!activeIds.has(id)) draining.delete(id);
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

      // Classify active burst VMs into online vs missing/booting.
      let healthyListedBurstCount = 0;
      let aggregateOnlineBurstRemaining = hasPerWorkerPhases(demand)
        ? 0
        : Math.max(0, (demand.onlineWorkers ?? 0) - config.standingWorkers);
      for (const vm of activeVms) {
        if (isErrorState(vm)) continue;
        const phase = workerPhaseFor(demand.workerPhases, vm.name);
        if (phase) {
          missingSince.delete(vm.id);
          healthyListedBurstCount += 1;
        } else if (aggregateOnlineBurstRemaining > 0) {
          aggregateOnlineBurstRemaining -= 1;
          missingSince.delete(vm.id);
          healthyListedBurstCount += 1;
        } else {
          const firstMissing = missingSince.get(vm.id) ?? now;
          missingSince.set(vm.id, firstMissing);
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;
          const isFreshBoot = ageMs < config.bootTimeoutMs;
          const isBrieflySilent = now - firstMissing < SILENT_CAPACITY_GRACE_MS;
          if (isFreshBoot || isBrieflySilent) {
            healthyListedBurstCount += 1;
          }
        }
      }

      const launched: ReconcileResult["launched"] = [];
      const deleted: ReconcileResult["deleted"] = [];
      const newlyExhausted = new Set<string>();
      const skipTargets = new Set<string>();
      for (const [key, until] of targetCooldownUntil) {
        if (now < until) {
          skipTargets.add(key);
        } else {
          targetCooldownUntil.delete(key);
        }
      }
      if (!options?.skipScaleUp) {
        for (const id of seenStoppedVms.keys()) {
          if (!activeIds.has(id)) {
            seenStoppedVms.delete(id);
          }
        }
      }
      for (const vm of activeVms) {
        if (isStoppedState(vm) && !seenStoppedVms.has(vm.id)) {
          seenStoppedVms.set(vm.id, vm.region);
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;
          if (ageMs < config.bootTimeoutMs) {
            const key = targetKey(vm.region, vm.platform ?? config.platform);
            skipTargets.add(key);
            newlyExhausted.add(vm.region);
            targetCooldownUntil.set(key, now + REGION_COOLDOWN_MS);
          }
        }
      }
      const errors: string[] = [];

      // 1. Scale up when claimable jobs are queued and open jobs exceed healthy
      //    capacity. Enforce maxBurst against ALL provisioned (non-deleting) VMs.
      const healthyBurstCount = healthyListedBurstCount + pendingLaunches.size;
      const provisionedBurstCount = activeVms.length + pendingLaunches.size;
      const totalCapacity = config.standingWorkers + healthyBurstCount;
      const deficit = Math.max(0, demand.open - totalCapacity);
      if (
        !options?.skipScaleUp &&
        demand.queued > 0 &&
        deficit > 0 &&
        provisionedBurstCount < config.maxBurst
      ) {
        const headroom = config.maxBurst - provisionedBurstCount;
        const toLaunch = Math.min(deficit, headroom, config.maxLaunchesPerTick);
        for (let i = 0; i < toLaunch; i++) {
          try {
            const created = await launchOne(
              config.regions,
              skipTargets,
              newlyExhausted,
            );
            if (!created) {
              log({
                event: "all_targets_unavailable",
                skipped: [...skipTargets],
              });
              break;
            }
            launched.push({
              name: created.name,
              region: created.region,
              id: created.id,
            });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            errors.push(`launch: ${msg}`);
            log({ level: "error", event: "launch_failed", message: msg });
            break;
          }
        }
      }

      // 2. Track idle duration and tear down error / draining / stuck / dead / expired / idle VMs.
      for (const vm of activeVms) {
        try {
          const drainState = draining.get(vm.id);
          if (drainState) {
            if (now - drainState.sinceMs < postRevokeConfirmMs) continue;
            const drainIdle = hasPerWorkerPhases(demand)
              ? (() => {
                  const p = workerPhaseFor(demand.workerPhases, vm.name);
                  return !p || p === "idle";
                })()
              : isAggregateIdle(demand, vm.name);
            // Delete once confirmed not active (idle or offline), or after
            // 2m drain grace if a pre-revoke job is checkpointing.
            if (drainIdle || now - drainState.sinceMs >= 2 * 60 * 1000) {
              deleted.push(await deleteVm(vm, drainState.reason));
            }
            continue;
          }

          if (isErrorState(vm)) {
            const removed = await teardownOne(
              vm,
              activeVms,
              "error_state",
              "immediate",
            );
            if (removed) deleted.push(removed);
            continue;
          }

          const phase = workerPhaseFor(demand.workerPhases, vm.name);
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;

          if (!phase) {
            if (!hasPerWorkerPhases(demand)) {
              if (isAggregateIdle(demand, vm.name)) {
                // Aggregate-metrics mode (grad_worker_phase has no worker_id):
                // zero open jobs and zero busy workers means every burst VM is idle.
                if (ageMs >= config.maxVmAgeMs) {
                  const removed = await teardownOne(
                    vm,
                    activeVms,
                    "max_age",
                    "idle",
                  );
                  if (removed) deleted.push(removed);
                  continue;
                }
                const firstIdle = idleSince.get(vm.id);
                if (firstIdle === undefined) {
                  idleSince.set(vm.id, now);
                  continue;
                }
                if (now - firstIdle >= config.idleCooldownMs) {
                  const removed = await teardownOne(
                    vm,
                    activeVms,
                    "idle_cooldown",
                    "idle",
                  );
                  if (removed) deleted.push(removed);
                }
                continue;
              }
              // Pool is busy in aggregate mode: never risk deleting a busy burst
              // VM on missing per-worker phase; only clean up stuck boots when
              // zero workers are busy and onlineWorkers <= standingWorkers.
              idleSince.delete(vm.id);
              if (
                (demand.busyWorkers ?? 0) === 0 &&
                (demand.onlineWorkers ?? 0) <= config.standingWorkers
              ) {
                const firstMissing = missingSince.get(vm.id) ?? now;
                if (now - firstMissing >= config.bootTimeoutMs) {
                  const removed = await teardownOne(
                    vm,
                    activeVms,
                    "boot_timeout",
                    "missing",
                  );
                  if (removed) deleted.push(removed);
                }
              }
              continue;
            }
            idleSince.delete(vm.id);
            const firstMissing = missingSince.get(vm.id) ?? now;
            if (now - firstMissing >= config.bootTimeoutMs) {
              const reason =
                ageMs <= config.bootTimeoutMs + 2 * 60_000
                  ? "boot_timeout"
                  : "worker_missing";
              const removed = await teardownOne(
                vm,
                activeVms,
                reason,
                "missing",
              );
              if (removed) deleted.push(removed);
            }
            continue;
          }

          if (phase !== "idle") {
            idleSince.delete(vm.id);
            continue;
          }

          // Worker is idle: retire if past maxVmAgeMs regardless of queue state.
          if (ageMs >= config.maxVmAgeMs) {
            const removed = await teardownOne(vm, activeVms, "max_age", "idle");
            if (removed) deleted.push(removed);
            continue;
          }

          // Scale down idle burst VMs only when the claimable queue is empty.
          if (demand.queued > 0) {
            idleSince.delete(vm.id);
            continue;
          }

          const firstIdle = idleSince.get(vm.id);
          if (firstIdle === undefined) {
            idleSince.set(vm.id, now);
            continue;
          }
          if (now - firstIdle >= config.idleCooldownMs) {
            const removed = await teardownOne(
              vm,
              activeVms,
              "idle_cooldown",
              "idle",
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
        exhaustedRegions: [...newlyExhausted],
        errors,
      };
    },
  };
};
