import { randomUUID } from "node:crypto";
import {
  NebiusCapacityError,
  NebiusCreateError,
  type BurstVm,
  type NebiusClient,
} from "@gradiated/training-autoscaler/nebius";
import {
  RunPodCapacityError,
  RunPodCreateError,
  RUNPOD_H200_GPU_ID,
  type RunPodClient,
} from "@gradiated/training-autoscaler/runpod";

import { ELASTIC_ID_PREFIX, type GpuHost } from "../hosts.js";
import { renderCloudInit } from "./cloud-init.js";

// Both mark a machine as this autoscaler's, and it deletes only machines with
// both: the purpose label (an environment variable on RunPod) and the name
// prefix. Training's machines and hand-made pods share the accounts.
export const PURPOSE = "gradiated-serving-autoscaler";
export const NAME_PREFIX = "elastic-gpu-";
export const NEBIUS_LABELS = {
  purpose: PURPOSE,
  service: "gpu-inference",
  "managed-by": PURPOSE,
};
export const RUNPOD_OWNER = {
  namePrefix: NAME_PREFIX,
  env: { name: "GRADIATED_PURPOSE", value: PURPOSE },
};

// The machine's name carries all the autoscaler must remember about it, so a
// restart reads its machines back from the providers.
const NAME = new RegExp(
  `^${NAME_PREFIX}([a-z0-9]+(?:-[a-z0-9]+)*)-(${ELASTIC_ID_PREFIX}[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
);
export const machineName = (reservation: string, instanceId: string) =>
  `${NAME_PREFIX}${reservation}-${instanceId}`;
export const parseMachineName = (name: string) => {
  const match = NAME.exec(name);
  return match && { reservation: match[1]!, instanceId: match[2]! };
};
export const newInstanceId = () =>
  `${ELASTIC_ID_PREFIX}${randomUUID().slice(ELASTIC_ID_PREFIX.length)}`;

export type Machine = {
  id: string;
  name: string;
  instanceId: string;
  reservation: string;
  provider: "nebius" | "runpod";
  state: string;
};

type Provider = GpuHost["spec"]["provider"];
export type Rented = {
  id: string;
  provider: Provider;
  cpu: number;
  memoryGiB: number;
};

export type RentRequest = {
  reservation: string;
  instanceId: string;
  bootstrapKey: string;
  nebiusImage: string;
  runpodImage: string;
};

export interface Machines {
  // Every machine of this autoscaler; throws unless every provider answered.
  list(): Promise<Machine[]>;
  // Undefined when no provider has capacity. An error thrown means a machine
  // may or may not have been created; the next list shows which.
  rent(request: RentRequest): Promise<Rented | undefined>;
  remove(machine: Machine): Promise<void>;
}

export type MachineSettings = {
  nebius: NebiusClient;
  runpod: RunPodClient;
  nebiusProjects: Readonly<Record<string, string>>;
  // In the order they are tried; the us- ones come before any RunPod.
  nebiusRegions: readonly string[];
  nebiusImageFamily: string;
  nebiusImageIds: Readonly<Record<string, string>>;
  runpodAccountId: string;
  runpodCudaVersions: readonly string[];
  nebiusDiskGib: number;
  runpodDiskGib: number;
  // A fresh ECR login password for the registry the pinned image is in.
  registryPassword: () => Promise<string>;
  log: (event: Record<string, unknown>) => void;
  now?: () => number;
};

const NEBIUS_PLATFORM = "gpu-h200-sxm";
const NEBIUS_PRESET = "1gpu-16vcpu-200gb";
// What pods may use of what is rented, held back as enrollment measures a host
// (gradiated_host/enroll.py): a tenth of the CPUs and 16 GiB.
const NEBIUS_CAPACITY = { cpu: 14, memoryGiB: 176 };
const RUNPOD_MINIMUM = { minVcpuCount: 16, minMemoryInGb: 180 };
const RUNPOD_CAPACITY = { cpu: 14, memoryGiB: 151 };
const CAPACITY_COOLDOWN_MS = 5 * 60_000;

export const createMachines = (settings: MachineSettings): Machines => {
  const { nebius, runpod, log } = settings;
  const now = settings.now ?? Date.now;
  // Where there was no capacity, and until when it is not asked again.
  const cooldowns = new Map<string, number>();

  const mine = (provider: Machine["provider"]) => (vm: BurstVm) => {
    const parsed = parseMachineName(vm.name);
    return parsed
      ? [{ id: vm.id, name: vm.name, ...parsed, provider, state: vm.state }]
      : [];
  };

  const onNebius = async (
    region: string,
    request: RentRequest,
  ): Promise<Rented> => {
    const { id } = await nebius.createBurstInstance({
      name: machineName(request.reservation, request.instanceId),
      region,
      leaseId: request.instanceId,
      platform: NEBIUS_PLATFORM,
      preset: NEBIUS_PRESET,
      diskGib: settings.nebiusDiskGib,
      imageFamily: settings.nebiusImageFamily,
      imageId: settings.nebiusImageIds[region],
      cloudInitUserData: renderCloudInit({
        instanceId: request.instanceId,
        image: request.nebiusImage,
        bootstrapKey: request.bootstrapKey,
        registryPassword: await settings.registryPassword(),
      }),
    });
    return {
      id,
      provider: {
        name: "nebius",
        accountId: settings.nebiusProjects[region]!,
        region,
        nebiusInstanceId: id,
      },
      ...NEBIUS_CAPACITY,
    };
  };

  const onRunPod = async (
    dataCenterId: string,
    request: RentRequest,
  ): Promise<Rented> => {
    const { id } = await runpod.createBurstPod({
      name: machineName(request.reservation, request.instanceId),
      dataCenterId,
      gpuTypeId: RUNPOD_H200_GPU_ID,
      gpuMemoryGb: 141,
      imageName: request.runpodImage,
      containerDiskGib: settings.runpodDiskGib,
      dockerArgs: "",
      env: [
        { key: RUNPOD_OWNER.env.name, value: RUNPOD_OWNER.env.value },
        {
          key: "GRADIATED_TAILSCALE_BOOTSTRAP_KEY",
          value: request.bootstrapKey,
        },
      ],
      allowedCudaVersions: settings.runpodCudaVersions,
      ...RUNPOD_MINIMUM,
    });
    return {
      id,
      provider: {
        name: "runpod",
        accountId: settings.runpodAccountId,
        podId: id,
      },
      ...RUNPOD_CAPACITY,
    };
  };

  return {
    list: async () => {
      const [vms, pods] = await Promise.all([
        // Every region, so dropping one from nebiusRegions loses no machine in it.
        nebius.listBurstInstances(Object.keys(settings.nebiusProjects)),
        runpod.listBurstPods(),
      ]);
      if (vms.failedRegions.length)
        throw new Error(
          `Nebius could not list ${vms.failedRegions.join(", ")}`,
        );
      return [
        ...vms.vms.flatMap(mine("nebius")),
        ...pods.flatMap(mine("runpod")),
      ];
    },

    // US before EU; within each, Nebius before RunPod.
    rent: async (request) => {
      const attempt = async (
        place: string,
        create: () => Promise<Rented>,
      ): Promise<Rented | undefined> => {
        if ((cooldowns.get(place) ?? 0) > now()) return undefined;
        try {
          const rented = await create();
          log({
            event: "machine_rented",
            place,
            id: rented.id,
            instance_id: request.instanceId,
            reservation: request.reservation,
          });
          return rented;
        } catch (error) {
          // A refusal, such as no GPU or Nebius's public IP quota: try the
          // next place. A VM it left behind has no GpuHost, so the next
          // reconcile deletes it. Anything else may have made a machine.
          if (
            !(error instanceof NebiusCapacityError) &&
            !(error instanceof NebiusCreateError) &&
            !(error instanceof RunPodCapacityError) &&
            !(error instanceof RunPodCreateError)
          )
            throw error;
          cooldowns.set(place, now() + CAPACITY_COOLDOWN_MS);
          log({ event: "machine_refused", place, error: error.message });
          return undefined;
        }
      };
      // Creates nothing, so its failure only leaves RunPod out this time.
      const runpodStock = () =>
        runpod
          .listAvailableDatacenters(RUNPOD_H200_GPU_ID)
          .catch((error: unknown) => {
            log({
              event: "runpod_stock_unavailable",
              error: (error as Error).message,
            });
            return [];
          });

      for (const us of [true, false]) {
        for (const region of settings.nebiusRegions) {
          if (region.startsWith("us-") !== us) continue;
          const rented = await attempt(`nebius:${region}`, () =>
            onNebius(region, request),
          );
          if (rented) return rented;
        }
        for (const region of await runpodStock()) {
          if (region.startsWith("US-") !== us) continue;
          const rented = await attempt(`runpod:${region}`, () =>
            onRunPod(region, request),
          );
          if (rented) return rented;
        }
      }
      return undefined;
    },

    remove: async (machine) => {
      if (!parseMachineName(machine.name))
        throw new Error(`${machine.name} is not this autoscaler's machine`);
      await (machine.provider === "nebius"
        ? nebius.deleteInstance(machine.id)
        : runpod.terminatePod(machine.id));
    },
  };
};
