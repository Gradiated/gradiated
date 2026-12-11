import { randomUUID, sign } from "node:crypto";

export const AUTOSCALE_PURPOSE_LABEL = "grad-autoscale-worker";

const USER_AGENT = "gradiated-training-autoscaler/1.0";
// Nebius exposes HTTP/JSON REST gateways alongside gRPC for IAM token exchange,
// Compute v1, and VPC v1 (verified live against api.nebius.cloud).
const TOKEN_EXCHANGE_URL = "https://auth.eu.nebius.com/oauth2/token/exchange";
const API_BASE_URL = "https://api.nebius.cloud";

export type NebiusServiceAccountCredentials = {
  "subject-credentials": {
    type: string;
    alg: string;
    "private-key": string;
    kid: string;
    iss: string;
    sub: string;
  };
};

export type BurstVm = {
  id: string;
  name: string;
  region: string;
  state: string;
  createdAtMs: number;
  provider?: "nebius" | "runpod" | undefined;
  leaseId?: string | undefined;
  platform?: string | undefined;
  gpuMemoryGb?: number | undefined;
};

export type CreateBurstVmInput = {
  name: string;
  region: string;
  leaseId: string;
  platform: string;
  preset: string;
  gpuMemoryGb?: number | undefined;
  diskGib: number;
  imageFamily: string;
  imageId?: string | undefined;
  cloudInitUserData: string;
};

export class NebiusCapacityError extends Error {
  readonly region: string;
  readonly status: number;
  readonly instanceId?: string | undefined;

  constructor(
    region: string,
    status: number,
    detail: string,
    instanceId?: string,
  ) {
    super(`Nebius capacity unavailable in ${region} (${status}): ${detail}`);
    this.name = "NebiusCapacityError";
    this.region = region;
    this.status = status;
    this.instanceId = instanceId;
  }
}

export class NebiusCreateError extends Error {
  readonly region: string;
  readonly instanceId?: string | undefined;

  constructor(region: string, message: string, instanceId?: string) {
    super(message);
    this.name = "NebiusCreateError";
    this.region = region;
    this.instanceId = instanceId;
  }
}

export type ListBurstResult = {
  vms: BurstVm[];
  failedRegions: string[];
};

export interface NebiusClient {
  listBurstInstances(regions: readonly string[]): Promise<ListBurstResult>;
  createBurstInstance(input: CreateBurstVmInput): Promise<{ id: string }>;
  deleteInstance(id: string): Promise<void>;
}

const isCapacityMessage = (body: string): boolean => {
  const lower = body.toLowerCase();
  return (
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("capacity") ||
    lower.includes("insufficient") ||
    lower.includes("not enough") ||
    lower.includes("out of stock")
  );
};

const isCapacityError = (status: number, body: string): boolean => {
  if (status === 429 || status === 503) return true;
  return isCapacityMessage(body);
};

export const signServiceAccountJwt = (
  creds: NebiusServiceAccountCredentials["subject-credentials"],
  nowSeconds = Math.floor(Date.now() / 1000),
): string => {
  if (creds.alg && creds.alg !== "RS256") {
    throw new Error(
      `Unsupported Nebius JWT algorithm ${creds.alg}; expected RS256`,
    );
  }
  const b64u = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = { alg: "RS256", typ: "JWT", kid: creds.kid };
  const payload = {
    iss: creds.iss,
    sub: creds.sub,
    iat: nowSeconds,
    exp: nowSeconds + 300,
  };
  const signingInput = `${b64u(header)}.${b64u(payload)}`;
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(signingInput),
    creds["private-key"],
  ).toString("base64url");
  return `${signingInput}.${signature}`;
};

type NebiusApiInstance = {
  metadata?: {
    id?: string;
    name?: string;
    createdAt?: string;
    created_at?: string;
    labels?: Record<string, string>;
  };
  spec?: {
    resources?: {
      platform?: string;
    };
  };
  status?: {
    state?: string;
  };
};

export const createNebiusClient = (options: {
  credentials: () => Promise<NebiusServiceAccountCredentials>;
  projects: Readonly<Record<string, string>>;
  // The labels this client puts on the VMs it creates. It lists only VMs with
  // its purpose, so another autoscaler's VMs in the same project are invisible.
  labels?: Readonly<{ purpose: string } & Record<string, string>>;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  tokenExchangeUrl?: string;
  operationPollIntervalMs?: number;
  operationTimeoutMs?: number;
}): NebiusClient => {
  const projects = options.projects;
  const ownLabels = options.labels ?? {
    purpose: AUTOSCALE_PURPOSE_LABEL,
    service: "grad-worker",
    "managed-by": "grad-training-autoscaler",
  };
  const fetchFn = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? API_BASE_URL).replace(/\/$/, "");
  const tokenUrl = options.tokenExchangeUrl ?? TOKEN_EXCHANGE_URL;
  const opPollMs = options.operationPollIntervalMs ?? 2_000;
  const opTimeoutMs = options.operationTimeoutMs ?? 45_000;

  let cachedToken: { value: string; expiresAtMs: number } | undefined;
  const subnetCache = new Map<string, string>();

  const projectFor = (region: string): string => {
    const id = projects[region];
    if (!id)
      throw new Error(`No Nebius project configured for region ${region}`);
    return id;
  };

  const accessToken = async (): Promise<string> => {
    const now = Date.now();
    if (cachedToken && now < cachedToken.expiresAtMs - 5 * 60 * 1000) {
      return cachedToken.value;
    }
    const creds = (await options.credentials())["subject-credentials"];
    const jwt = signServiceAccountJwt(creds, Math.floor(now / 1000));
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
      subject_token: jwt,
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    });
    const res = await fetchFn(tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Nebius token exchange failed (${res.status}): ${text.slice(0, 300)}`,
      );
    }
    const data = JSON.parse(text) as {
      access_token: string;
      expires_in?: number;
    };
    const ttlSeconds = data.expires_in ?? 3600;
    cachedToken = {
      value: data.access_token,
      expiresAtMs: now + ttlSeconds * 1000,
    };
    return cachedToken.value;
  };

  const request = async <T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; data: T | undefined; raw: string }> => {
    const token = await accessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      ...extraHeaders,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(30_000),
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${apiBase}${path}`, init);
    const raw = await res.text();
    let data: T | undefined;
    if (raw) {
      try {
        data = JSON.parse(raw) as T;
      } catch {
        data = undefined;
      }
    }
    return { status: res.status, data, raw };
  };

  const getSubnetId = async (region: string): Promise<string> => {
    const cached = subnetCache.get(region);
    if (cached) return cached;
    const parentId = projectFor(region);
    const res = await request<{
      items?: Array<{ metadata?: { id?: string } }>;
    }>("GET", `/vpc/v1/subnets?parent_id=${encodeURIComponent(parentId)}`);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        `Nebius list subnets failed in ${region} (${res.status}): ${res.raw.slice(0, 300)}`,
      );
    }
    const subnetId = res.data?.items?.[0]?.metadata?.id;
    if (!subnetId) {
      throw new Error(`No VPC subnet found in Nebius region ${region}`);
    }
    subnetCache.set(region, subnetId);
    return subnetId;
  };

  const listRegionInstances = async (region: string): Promise<BurstVm[]> => {
    const parentId = projectFor(region);
    const vms: BurstVm[] = [];
    let pageToken: string | undefined;

    for (;;) {
      const qs = new URLSearchParams({ parent_id: parentId });
      if (pageToken) qs.set("page_token", pageToken);
      const res = await request<{
        items?: NebiusApiInstance[];
        nextPageToken?: string;
        next_page_token?: string;
      }>("GET", `/compute/v1/instances?${qs.toString()}`);
      if (res.status < 200 || res.status >= 300) {
        throw new Error(
          `Nebius list instances failed in ${region} (${res.status}): ${res.raw.slice(0, 300)}`,
        );
      }
      for (const item of res.data?.items ?? []) {
        const labels = item.metadata?.labels ?? {};
        if (labels.purpose !== ownLabels.purpose) continue;
        const id = item.metadata?.id;
        const name = item.metadata?.name;
        if (!id || !name) continue;
        const createdRaw =
          item.metadata?.createdAt ?? item.metadata?.created_at;
        const parsedCreated = createdRaw ? Date.parse(createdRaw) : Number.NaN;
        const parsedGpuMem = labels["gpu-memory-gb"]
          ? Number.parseInt(labels["gpu-memory-gb"], 10)
          : Number.NaN;
        vms.push({
          id,
          name,
          region,
          state: item.status?.state ?? "UNKNOWN",
          createdAtMs: Number.isFinite(parsedCreated) ? parsedCreated : 0,
          leaseId: labels["lease-id"],
          platform: labels["gpu-platform"] ?? item.spec?.resources?.platform,
          gpuMemoryGb: Number.isFinite(parsedGpuMem) ? parsedGpuMem : undefined,
        });
      }
      pageToken = res.data?.nextPageToken ?? res.data?.next_page_token;
      if (!pageToken) break;
    }

    return vms;
  };

  return {
    async listBurstInstances(regions) {
      const settled = await Promise.allSettled(
        regions.map(async (region) => ({
          region,
          vms: await listRegionInstances(region),
        })),
      );
      const vms: BurstVm[] = [];
      const failedRegions: string[] = [];
      for (let i = 0; i < settled.length; i++) {
        const entry = settled[i]!;
        if (entry.status === "fulfilled") {
          vms.push(...entry.value.vms);
        } else {
          failedRegions.push(regions[i]!);
        }
      }
      if (failedRegions.length === regions.length && regions.length > 0) {
        const first = settled[0];
        throw first?.status === "rejected"
          ? first.reason
          : new Error("All Nebius region list calls failed");
      }
      return { vms, failedRegions };
    },

    async createBurstInstance(input) {
      const parentId = projectFor(input.region);
      const subnetId = await getSubnetId(input.region);
      const payload = {
        metadata: {
          parent_id: parentId,
          name: input.name,
          labels: {
            ...ownLabels,
            "lease-id": input.leaseId,
            "gpu-platform": input.platform,
            ...(input.gpuMemoryGb !== undefined
              ? { "gpu-memory-gb": String(input.gpuMemoryGb) }
              : {}),
          },
        },
        spec: {
          resources: {
            platform: input.platform,
            preset: input.preset,
          },
          network_interfaces: [
            {
              name: "eth0",
              subnet_id: subnetId,
              ip_address: {},
              public_ip_address: {},
            },
          ],
          boot_disk: {
            attach_mode: "READ_WRITE",
            managed_disk: {
              name: `${input.name}-boot`,
              spec: {
                size_bytes: String(input.diskGib * 1024 * 1024 * 1024),
                type: "NETWORK_SSD",
                ...(input.imageId
                  ? { source_image_id: input.imageId }
                  : {
                      source_image_family: { image_family: input.imageFamily },
                    }),
              },
            },
          },
          cloud_init_user_data: input.cloudInitUserData,
        },
      };

      const res = await request<{
        id?: string;
        resource_id?: string;
        resourceId?: string;
        metadata?: { id?: string };
        status?: { code?: number; message?: string };
        finishedAt?: string;
        finished_at?: string;
      }>("POST", "/compute/v1/instances", payload, {
        "X-Idempotency-Key": randomUUID(),
      });

      if (res.status < 200 || res.status >= 300) {
        if (isCapacityError(res.status, res.raw)) {
          throw new NebiusCapacityError(
            input.region,
            res.status,
            res.raw.slice(0, 300),
          );
        }
        throw new NebiusCreateError(
          input.region,
          `Nebius create instance failed in ${input.region} (${res.status}): ${res.raw.slice(0, 300)}`,
        );
      }

      const id =
        res.data?.resourceId ?? res.data?.resource_id ?? res.data?.metadata?.id;
      if (!id) {
        throw new NebiusCreateError(
          input.region,
          `Nebius create instance response missing instance id in ${input.region}`,
        );
      }

      // Poll the returned async operation briefly so post-accept capacity/quota
      // failures surface immediately and spill to the next region.
      const opId = res.data?.id;
      if (opId && !res.data?.finishedAt && !res.data?.finished_at) {
        const deadline = Date.now() + opTimeoutMs;
        while (Date.now() < deadline) {
          const op = await request<{
            finishedAt?: string;
            finished_at?: string;
            status?: { code?: number; message?: string };
          }>("GET", `/compute/v1/operations/${encodeURIComponent(opId)}`);
          if (op.status < 200 || op.status >= 300) break;
          const errCode = op.data?.status?.code;
          const errMsg = op.data?.status?.message ?? "";
          if (errCode && errCode !== 0) {
            if (isCapacityMessage(errMsg) || errCode === 8) {
              throw new NebiusCapacityError(input.region, 503, errMsg, id);
            }
            throw new NebiusCreateError(
              input.region,
              `Nebius create operation ${opId} failed in ${input.region} (code ${errCode}): ${errMsg}`,
              id,
            );
          }
          if (op.data?.finishedAt || op.data?.finished_at) break;
          await new Promise((resolve) => setTimeout(resolve, opPollMs));
        }
      }

      return { id };
    },

    // Nebius automatically cascades deletion of the instance's managed_disk
    // boot disk when the instance is deleted (verified live).
    async deleteInstance(id) {
      const res = await request<unknown>(
        "DELETE",
        `/compute/v1/instances/${encodeURIComponent(id)}`,
      );
      if (res.status === 404) return;
      if (res.status < 200 || res.status >= 300) {
        throw new Error(
          `Nebius delete instance ${id} failed (${res.status}): ${res.raw.slice(0, 300)}`,
        );
      }
    },
  };
};
