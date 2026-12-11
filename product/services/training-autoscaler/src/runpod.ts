import type { BurstVm } from "./nebius.js";

const RUNPOD_GRAPHQL_URL = "https://api.runpod.io/graphql";
const USER_AGENT = "gradiated-training-autoscaler/1.0";
const DC_CACHE_TTL_MS = 30_000;

export const RUNPOD_H200_GPU_ID = "NVIDIA H200";
export const RUNPOD_H100_GPU_ID = "NVIDIA H100 80GB HBM3";

export type CreateRunPodBurstInput = {
  name: string;
  dataCenterId: string;
  gpuTypeId: string;
  gpuMemoryGb: number;
  imageName: string;
  containerDiskGib: number;
  dockerArgs: string;
  env: readonly { key: string; value: string }[];
  allowedCudaVersions?: readonly string[] | undefined;
  minVcpuCount?: number | undefined;
  minMemoryInGb?: number | undefined;
};

// How a client recognizes the pods it created: a name prefix and an
// environment variable. It lists only pods with both.
export type RunPodOwner = {
  namePrefix: string;
  env: { name: string; value: string };
};

const TRAINING_OWNER: RunPodOwner = {
  namePrefix: "grad-worker-",
  env: { name: "GRAD_AUTOSCALER_MANAGED", value: "true" },
};

export class RunPodCapacityError extends Error {
  readonly region: string;

  constructor(region: string, detail: string) {
    super(`RunPod capacity unavailable in ${region}: ${detail}`);
    this.name = "RunPodCapacityError";
    this.region = region;
  }
}

export class RunPodCreateError extends Error {
  readonly region: string;

  constructor(region: string, message: string) {
    super(message);
    this.name = "RunPodCreateError";
    this.region = region;
  }
}

export interface RunPodClient {
  listBurstPods(): Promise<BurstVm[]>;
  listAvailableDatacenters(gpuTypeId: string): Promise<string[]>;
  createBurstPod(input: CreateRunPodBurstInput): Promise<{ id: string }>;
  terminatePod(id: string): Promise<void>;
}

const STOCK_RANK: Record<string, number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

const isCapacityMessage = (msg: string): boolean => {
  const lower = msg.toLowerCase();
  return (
    lower.includes("no available") ||
    lower.includes("not enough") ||
    lower.includes("supply") ||
    lower.includes("capacity") ||
    lower.includes("out of stock") ||
    lower.includes("insufficient") ||
    lower.includes("quota")
  );
};

const redactErrorText = (text: string): string =>
  text
    .replace(/tskey-[A-Za-z0-9_-]+/g, "[REDACTED_TS_KEY]")
    .replace(/"signature"\s*:\s*"[^"]+"/g, '"signature":"[REDACTED]"')
    .slice(0, 240);

class RunPodApiError extends Error {
  readonly definite: boolean;

  constructor(message: string, definite: boolean) {
    super(redactErrorText(message));
    this.name = "RunPodApiError";
    this.definite = definite;
  }
}

const parseEnvList = (
  env: readonly string[] | undefined,
): Map<string, string> => {
  const map = new Map<string, string>();
  for (const entry of env ?? []) {
    const idx = entry.indexOf("=");
    if (idx > 0) {
      map.set(entry.slice(0, idx), entry.slice(idx + 1));
    }
  }
  return map;
};

const LIST_PODS_QUERY = `query {
  myself {
    pods {
      id
      name
      desiredStatus
      env
      machine {
        dataCenterId
        gpuDisplayName
      }
    }
  }
}`;

const LIST_DATACENTERS_QUERY = `query {
  dataCenters {
    id
    gpuAvailability {
      gpuTypeId
      stockStatus
      available
    }
  }
}`;

const CREATE_POD_MUTATION = `mutation CreatePod($input: PodFindAndDeployOnDemandInput!) {
  podFindAndDeployOnDemand(input: $input) {
    id
    name
    desiredStatus
  }
}`;

const TERMINATE_POD_MUTATION = `mutation TerminatePod($input: PodTerminateInput!) {
  podTerminate(input: $input)
}`;

type GraphQlResponse<T> = {
  data?: T;
  errors?: Array<{ message?: string }>;
};

export const createRunPodClient = (options: {
  apiKey: () => Promise<string>;
  allowedDcPrefixes: readonly string[];
  owner?: RunPodOwner;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): RunPodClient => {
  const fetchFn = options.fetchImpl ?? fetch;
  const nowFn = options.now ?? Date.now;
  const owner = options.owner ?? TRAINING_OWNER;
  const dcCache = new Map<string, { fetchedAt: number; dcs: string[] }>();

  const graphql = async <T>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<T> => {
    const key = await options.apiKey();
    const res = await fetchFn(RUNPOD_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify(variables ? { query, variables } : { query }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) {
      // 4xx is a definite rejection; 5xx is ambiguous (RunPod may have accepted).
      const definite = res.status >= 400 && res.status < 500;
      throw new RunPodApiError(
        `RunPod GraphQL HTTP ${res.status}: ${text}`,
        definite,
      );
    }
    const parsed = JSON.parse(text) as GraphQlResponse<T>;
    if (parsed.errors && parsed.errors.length > 0) {
      const msg = parsed.errors
        .map((e) => e.message ?? "unknown error")
        .join("; ");
      throw new RunPodApiError(msg, true);
    }
    if (!parsed.data) {
      throw new RunPodApiError("RunPod GraphQL returned empty data", false);
    }
    return parsed.data;
  };

  return {
    async listBurstPods(): Promise<BurstVm[]> {
      const data = await graphql<{
        myself?: {
          pods?: Array<{
            id: string;
            name?: string;
            desiredStatus?: string;
            env?: string[];
            machine?: { dataCenterId?: string; gpuDisplayName?: string } | null;
          }>;
        };
      }>(LIST_PODS_QUERY);

      const vms: BurstVm[] = [];
      for (const pod of data.myself?.pods ?? []) {
        const name = pod.name ?? "";
        if (!name.startsWith(owner.namePrefix)) continue;
        const env = parseEnvList(pod.env);
        if (env.get(owner.env.name) !== owner.env.value) continue;

        const createdRaw = env.get("GRAD_CREATED_AT_MS");
        const createdAtMs =
          createdRaw && /^\d+$/.test(createdRaw) ? Number(createdRaw) : 0;
        const gpuMemRaw = env.get("GRAD_GPU_MEMORY_GB");
        const gpuMemoryGb =
          gpuMemRaw && /^\d+$/.test(gpuMemRaw) ? Number(gpuMemRaw) : undefined;
        const rawStatus = (pod.desiredStatus ?? "UNKNOWN").toUpperCase();
        const state =
          rawStatus === "TERMINATED"
            ? "DELETING"
            : rawStatus === "EXITED" ||
                rawStatus === "DEAD" ||
                rawStatus === "PAUSED" ||
                rawStatus === "STOPPED"
              ? "ERROR"
              : rawStatus;
        const dc = pod.machine?.dataCenterId ?? "unknown";

        vms.push({
          id: pod.id,
          name,
          region: `runpod:${dc}`,
          state,
          createdAtMs,
          provider: "runpod",
          leaseId: env.get("GRAD_LEASE_ID"),
          platform: env.get("GRAD_PLATFORM") ?? pod.machine?.gpuDisplayName,
          gpuMemoryGb,
        });
      }
      return vms;
    },

    async listAvailableDatacenters(gpuTypeId: string): Promise<string[]> {
      const now = nowFn();
      const cached = dcCache.get(gpuTypeId);
      if (cached && now - cached.fetchedAt < DC_CACHE_TTL_MS) {
        return cached.dcs;
      }
      const data = await graphql<{
        dataCenters?: Array<{
          id: string;
          gpuAvailability?: Array<{
            gpuTypeId?: string;
            stockStatus?: string | null;
            available?: boolean;
          }>;
        }>;
      }>(LIST_DATACENTERS_QUERY);

      const matches: Array<{ id: string; rank: number }> = [];
      for (const dc of data.dataCenters ?? []) {
        if (
          !options.allowedDcPrefixes.some((prefix) => dc.id.startsWith(prefix))
        ) {
          continue;
        }
        const avail = (dc.gpuAvailability ?? []).find(
          (g) =>
            g.gpuTypeId === gpuTypeId &&
            g.available !== false &&
            Boolean(g.stockStatus) &&
            g.stockStatus !== "None",
        );
        if (!avail) continue;
        matches.push({
          id: dc.id,
          rank: STOCK_RANK[avail.stockStatus ?? ""] ?? 0,
        });
      }
      matches.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
      const dcs = matches.map((m) => m.id);
      dcCache.set(gpuTypeId, { fetchedAt: now, dcs });
      return dcs;
    },

    async createBurstPod(
      input: CreateRunPodBurstInput,
    ): Promise<{ id: string }> {
      const region = `runpod:${input.dataCenterId}`;
      try {
        const data = await graphql<{
          podFindAndDeployOnDemand?: { id?: string } | null;
        }>(CREATE_POD_MUTATION, {
          input: {
            cloudType: "SECURE",
            gpuCount: 1,
            gpuTypeId: input.gpuTypeId,
            name: input.name,
            imageName: input.imageName,
            containerDiskInGb: input.containerDiskGib,
            volumeInGb: 0,
            startSsh: false,
            dataCenterId: input.dataCenterId,
            dockerArgs: input.dockerArgs,
            env: input.env,
            ...(input.allowedCudaVersions && {
              allowedCudaVersions: input.allowedCudaVersions,
            }),
            ...(input.minVcpuCount && { minVcpuCount: input.minVcpuCount }),
            ...(input.minMemoryInGb && { minMemoryInGb: input.minMemoryInGb }),
          },
        });
        const id = data.podFindAndDeployOnDemand?.id;
        if (!id) {
          throw new RunPodCapacityError(region, "empty pod id returned");
        }
        return { id };
      } catch (error) {
        if (
          error instanceof RunPodCapacityError ||
          error instanceof RunPodCreateError
        ) {
          throw error;
        }
        if (error instanceof RunPodApiError && error.definite) {
          if (isCapacityMessage(error.message)) {
            throw new RunPodCapacityError(region, error.message);
          }
          throw new RunPodCreateError(region, error.message);
        }
        // Ambiguous transport/timeout/5xx error: rethrow raw so reconciler
        // keeps pendingLaunches and does not double-provision.
        throw error;
      }
    },

    async terminatePod(id: string): Promise<void> {
      try {
        await graphql<unknown>(TERMINATE_POD_MUTATION, {
          input: { podId: id },
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.toLowerCase().includes("not found")) return;
        throw error;
      }
    },
  };
};
