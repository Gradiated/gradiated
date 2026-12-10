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
  errors: string[];
};

export type ReconcilerDeps = {
  nebius: NebiusClient;
  grad: GradInternalClient;
  tailscale: TailscaleClient;
  queryDemand?: () => Promise<DemandSnapshot>;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
};

const PENDING_LAUNCH_TTL_MS = 3 * 60 * 1000;
const TOKEN_GRACE_MARGIN_MS = 6 * 60 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 1000;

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
  // scrape blip or API restart can never trigger boot_timeout on a busy VM.
  const seenOnline = new Set<string>();
  // Remember recently launched VMs until they show up in Nebius list results
  // so list eventual consistency cannot cause duplicate launches.
  const pendingLaunches = new Map<string, number>();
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
    // Mint lease token with headroom beyond maxVmAgeMs so a long-running job
    // started near maxVmAgeMs never loses auth mid-run (capped at grad's 7d max).
    const tokenTtlMs = Math.min(
      Math.max(config.maxVmAgeMs, 60 * 60 * 1000) + TOKEN_GRACE_MARGIN_MS,
      MAX_TOKEN_TTL_MS,
    );
    const expiresAt = new Date(nowFn() + tokenTtlMs).toISOString();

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
          pendingLaunches.set(id, nowFn());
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
          // Non-capacity regional error: log and spill to next region.
          exhausted.add(region);
          log({
            level: "error",
            event: "region_launch_error",
            region,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // All candidate regions failed; revoke the unused lease token.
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
    requireStillIdle: boolean,
  ): Promise<
    { name: string; region: string; id: string; reason: string } | undefined
  > => {
    // Re-check worker phase immediately before revoking its token to minimize
    // the race window where an idle worker claims a job during VM listing.
    if (requireStillIdle && deps.queryDemand) {
      const fresh = await deps.queryDemand();
      const freshPhase = workerPhaseFor(fresh.workerPhases, vm.name);
      if (freshPhase && freshPhase !== "idle") {
        idleSince.delete(vm.id);
        log({
          event: "teardown_aborted_worker_busy",
          name: vm.name,
          id: vm.id,
          phase: freshPhase,
        });
        return undefined;
      }
    }

    // Revoke the worker's lease token BEFORE deleting the VM so an idle worker
    // cannot claim a new job during teardown.
    if (vm.leaseId) {
      await deps.grad.revokeWorkerToken(vm.leaseId);
    }
    await deps.nebius.deleteInstance(vm.id);
    idleSince.delete(vm.id);
    seenOnline.delete(vm.id);
    pendingLaunches.delete(vm.id);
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

      // Prune tracking state for VMs that no longer exist or are now visible.
      for (const id of idleSince.keys()) {
        if (!activeIds.has(id)) idleSince.delete(id);
      }
      for (const id of seenOnline) {
        if (!activeIds.has(id)) seenOnline.delete(id);
      }
      for (const [id, launchedAt] of pendingLaunches) {
        if (activeIds.has(id) || now - launchedAt >= PENDING_LAUNCH_TTL_MS) {
          pendingLaunches.delete(id);
        }
      }

      // Record any burst VMs currently reporting a phase in Prometheus.
      for (const vm of activeVms) {
        if (workerPhaseFor(demand.workerPhases, vm.name)) {
          seenOnline.add(vm.id);
        }
      }

      const launched: ReconcileResult["launched"] = [];
      const deleted: ReconcileResult["deleted"] = [];
      const exhausted = new Set<string>();
      const errors: string[] = [];

      // 1. Scale up when jobs are queued and open jobs exceed healthy capacity.
      const healthyBurstCount =
        activeVms.filter((vm) => !isErrorState(vm)).length +
        pendingLaunches.size;
      const totalCapacity = config.standingWorkers + healthyBurstCount;
      if (
        demand.queued > 0 &&
        demand.open > totalCapacity &&
        healthyBurstCount < config.maxBurst
      ) {
        const deficit = demand.open - totalCapacity;
        const headroom = config.maxBurst - healthyBurstCount;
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

      // 2. Track idle duration and tear down error / stuck / expired / idle VMs.
      for (const vm of activeVms) {
        try {
          // Failed Nebius VM: clean up immediately.
          if (isErrorState(vm)) {
            const removed = await teardownOne(vm, "error_state", false);
            if (removed) deleted.push(removed);
            continue;
          }

          const phase = workerPhaseFor(demand.workerPhases, vm.name);
          const ageMs =
            vm.createdAtMs > 0 ? Math.max(0, now - vm.createdAtMs) : 0;

          // Stuck-boot cleanup: ONLY for VMs that have NEVER reported a phase
          // online, and only when Prometheus has worker phase data (preventing
          // teardown during a grad-server-api restart or empty scrape).
          if (!phase) {
            if (
              !seenOnline.has(vm.id) &&
              demand.workerPhases.size > 0 &&
              ageMs >= config.bootTimeoutMs
            ) {
              const removed = await teardownOne(vm, "boot_timeout", false);
              if (removed) deleted.push(removed);
            }
            continue;
          }

          // Busy worker: reset idle timer and never interrupt.
          if (phase !== "idle") {
            idleSince.delete(vm.id);
            continue;
          }

          // Worker is idle: retire immediately if past maxVmAgeMs regardless
          // of queue state so continuously busy queues still rotate VMs safely.
          if (ageMs >= config.maxVmAgeMs) {
            const removed = await teardownOne(vm, "max_age", true);
            if (removed) deleted.push(removed);
            continue;
          }

          // Track how long this worker has been idle.
          const firstIdle = idleSince.get(vm.id);
          if (firstIdle === undefined) {
            idleSince.set(vm.id, now);
            continue;
          }
          const idleDuration = now - firstIdle;

          // Normal scale-down when queue is empty; also allow scale-down after
          // 2x idleCooldownMs if jobs are queued but unclaimable by this worker.
          const threshold =
            demand.queued === 0
              ? config.idleCooldownMs
              : config.idleCooldownMs * 2;
          if (idleDuration >= threshold) {
            const removed = await teardownOne(vm, "idle_cooldown", true);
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
