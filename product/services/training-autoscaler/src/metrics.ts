import { Counter, Gauge, Registry } from "prom-client";

import type { BurstVm } from "./nebius.js";
import type { ReconcileResult } from "./reconcile.js";

export const createMetrics = () => {
  const registry = new Registry();

  const burstVms = new Gauge({
    name: "grad_training_autoscaler_burst_vms",
    help: "Current Nebius burst H200 VMs managed by the training autoscaler",
    labelNames: ["region", "state"] as const,
    registers: [registry],
  });

  const demandJobs = new Gauge({
    name: "grad_training_autoscaler_demand_jobs",
    help: "Observed grad training job counts from Prometheus",
    labelNames: ["state"] as const,
    registers: [registry],
  });

  const events = new Counter({
    name: "grad_training_autoscaler_events_total",
    help: "Training autoscaler scale events",
    labelNames: ["action", "region"] as const,
    registers: [registry],
  });

  const errors = new Counter({
    name: "grad_training_autoscaler_errors_total",
    help: "Training autoscaler reconcile errors",
    labelNames: ["stage"] as const,
    registers: [registry],
  });

  return {
    registry,
    recordSnapshot(vms: readonly BurstVm[], result: ReconcileResult) {
      burstVms.reset();
      const counts = new Map<string, number>();
      for (const vm of vms) {
        const key = `${vm.region}\0${vm.state.toLowerCase()}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const [key, count] of counts) {
        const [region, state] = key.split("\0");
        burstVms.set({ region: region!, state: state! }, count);
      }

      demandJobs.set({ state: "queued" }, result.demand.queued);
      demandJobs.set({ state: "open" }, result.demand.open);

      for (const item of result.launched) {
        events.inc({ action: "launch", region: item.region });
      }
      for (const item of result.deleted) {
        events.inc({ action: `delete_${item.reason}`, region: item.region });
      }
      for (const region of result.exhaustedRegions) {
        events.inc({ action: "capacity_exhausted", region });
      }
    },
    recordError(stage: string) {
      errors.inc({ stage });
    },
  };
};
