import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { z } from "zod";

import { createBootstrapStore } from "./bootstrap.js";
import {
  createGradInternalClient,
  createPrometheusClient,
  createTailscaleClient,
} from "./clients.js";
import { createHfProxyHandler } from "./hf-proxy.js";
import { createMetrics } from "./metrics.js";
import {
  createNebiusClient,
  type BurstVm,
  type NebiusServiceAccountCredentials,
} from "./nebius.js";
import { createReconciler, type GpuPlatformTier } from "./reconcile.js";
import {
  createRunPodClient,
  RUNPOD_H100_GPU_ID,
  RUNPOD_H200_GPU_ID,
} from "./runpod.js";

const csv = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().min(1)).min(1));

const envSchema = z.object({
  PROMETHEUS_URL: z
    .string()
    .url()
    .default(
      "http://observability-kube-prometh-prometheus.observability.svc:9090",
    ),
  GRAD_INTERNAL_URL: z
    .string()
    .url()
    .default("http://grad-server-internal.training.svc:8788"),
  GRAD_SERVER_URL: z.string().url().default("http://grad.tail186117.ts.net"),
  AUTOSCALER_BOOTSTRAP_URL: z
    .string()
    .url()
    .default("http://training-autoscaler.tail186117.ts.net"),
  GRAD_ORCHESTRATOR_KEY_FILE: z.string().min(1),
  NEBIUS_CREDENTIALS_FILE: z.string().min(1),
  NEBIUS_PROJECTS_JSON: z.string().min(1),
  TAILSCALE_OAUTH_FILE: z.string().min(1),
  GRAD_TRAINER_IMAGE: z.string().min(1),
  GRAD_MODELS_MIRROR: z.string().optional(),
  HF_TOKEN_FILE: z.string().optional(),
  RUNPOD_API_KEY_FILE: z.string().optional(),
  RUNPOD_ALLOWED_DC_PREFIXES: csv("US-,EU-,EUR-"),
  RUNPOD_CONTAINER_DISK_GIB: z.coerce.number().int().min(50).default(300),
  STANDING_WORKERS: z.coerce.number().int().min(0).default(1),
  MAX_BURST_WORKERS: z.coerce.number().int().min(0).max(1000).default(512),
  MAX_LAUNCHES_PER_TICK: z.coerce.number().int().min(1).max(32).default(8),
  NEBIUS_REGIONS: csv("us-central1,eu-west1,eu-north1"),
  NEBIUS_PLATFORM: z.string().min(1).default("gpu-h200-sxm"),
  NEBIUS_PRESET: z.string().min(1).default("1gpu-16vcpu-200gb"),
  GPU_MEMORY_GB: z.coerce.number().int().min(16).default(141),
  NEBIUS_FALLBACK_PLATFORM: z.string().optional(),
  NEBIUS_FALLBACK_PRESET: z.string().min(1).default("1gpu-16vcpu-200gb"),
  FALLBACK_GPU_MEMORY_GB: z.coerce.number().int().min(16).default(80),
  DISK_GIB: z.coerce.number().int().min(100).default(500),
  NEBIUS_IMAGE_FAMILY: z.string().min(1).default("ubuntu24.04-cuda13.0"),
  NEBIUS_IMAGE_IDS_JSON: z.string().optional(),
  WORKER_KINDS: csv("train,trainer"),
  TAILSCALE_TAGS: csv("tag:grad-worker"),
  RECONCILE_SECONDS: z.coerce.number().int().min(5).default(30),
  IDLE_COOLDOWN_SECONDS: z.coerce.number().int().min(30).default(300),
  BOOT_TIMEOUT_SECONDS: z.coerce.number().int().min(60).default(900),
  MAX_VM_AGE_HOURS: z.coerce.number().int().min(1).max(120).default(24),
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(9090),
});

const config = envSchema.parse(process.env);

const log = (event: Record<string, unknown>) =>
  process.stdout.write(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      service: "training-autoscaler",
      ...event,
    }) + "\n",
  );

const projects: Record<string, string> = z
  .record(z.string(), z.string().min(1))
  .parse(JSON.parse(config.NEBIUS_PROJECTS_JSON));

const imageIds: Record<string, string> = config.NEBIUS_IMAGE_IDS_JSON
  ? z
      .record(z.string(), z.string().min(1))
      .parse(JSON.parse(config.NEBIUS_IMAGE_IDS_JSON))
  : {};

for (const region of config.NEBIUS_REGIONS) {
  if (!projects[region]) {
    throw new Error(
      `NEBIUS_REGIONS includes ${region}, which has no entry in NEBIUS_PROJECTS_JSON`,
    );
  }
}

const nebius = createNebiusClient({
  projects,
  credentials: async () => {
    const raw = (await readFile(config.NEBIUS_CREDENTIALS_FILE, "utf8")).trim();
    const decoded = raw.startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
    return JSON.parse(decoded) as NebiusServiceAccountCredentials;
  },
});

const prometheus = createPrometheusClient({
  baseUrl: config.PROMETHEUS_URL,
  kindsRegex: config.WORKER_KINDS.join("|"),
});

const readOrchestratorKey = async () =>
  (await readFile(config.GRAD_ORCHESTRATOR_KEY_FILE, "utf8")).trim();

const readHfToken = async (): Promise<string | undefined> => {
  const path = config.HF_TOKEN_FILE?.trim();
  if (!path) return undefined;
  try {
    const token = (await readFile(path, "utf8")).trim();
    if (!token) {
      log({ level: "warn", event: "hf_token_file_empty", path });
      return undefined;
    }
    return token;
  } catch (error) {
    log({
      level: "warn",
      event: "hf_token_read_failed",
      path,
      error: String(error),
    });
    return undefined;
  }
};

const hfProxy = createHfProxyHandler({ hfToken: readHfToken });

const grad = createGradInternalClient({
  baseUrl: config.GRAD_INTERNAL_URL,
  orchestratorKey: readOrchestratorKey,
});

const tailscale = createTailscaleClient({
  oauthCredentials: async () => {
    const raw = JSON.parse(
      await readFile(config.TAILSCALE_OAUTH_FILE, "utf8"),
    ) as { client_id: string; client_secret: string };
    return { clientId: raw.client_id, clientSecret: raw.client_secret };
  },
});

const runpodKeyPath = config.RUNPOD_API_KEY_FILE?.trim();
const runpod = runpodKeyPath
  ? createRunPodClient({
      apiKey: async () => (await readFile(runpodKeyPath, "utf8")).trim(),
      allowedDcPrefixes: config.RUNPOD_ALLOWED_DC_PREFIXES,
    })
  : undefined;

const listAllBurstVms = async (): Promise<{
  vms: BurstVm[];
  failedRegions: string[];
}> => {
  const nebiusRes = await nebius.listBurstInstances(config.NEBIUS_REGIONS);
  const vms: BurstVm[] = [...nebiusRes.vms];
  const failedRegions = [...nebiusRes.failedRegions];
  if (runpod) {
    try {
      const rpPods = await runpod.listBurstPods();
      vms.push(...rpPods);
    } catch (error) {
      failedRegions.push("runpod");
      log({
        level: "warn",
        event: "runpod_list_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { vms, failedRegions };
};

const metrics = createMetrics();
const maxVmAgeMs = config.MAX_VM_AGE_HOURS * 60 * 60 * 1000;

const bootstrap = createBootstrapStore({
  grad,
  signingSecret: readOrchestratorKey,
  workerKinds: config.WORKER_KINDS,
  gpuMemoryGb: config.GPU_MEMORY_GB,
  maxVmAgeMs,
  verifyInstance: async (workerId, leaseId) => {
    const { vms } = await listAllBurstVms();
    const match = vms.find(
      (vm) =>
        vm.name === workerId &&
        vm.leaseId === leaseId &&
        vm.state.toUpperCase() !== "DELETING",
    );
    if (!match) return false;
    return { valid: true, gpuMemoryGb: match.gpuMemoryGb };
  },
});

const fallbackPlatform = config.NEBIUS_FALLBACK_PLATFORM?.trim();
// Ordered tiers: H200 first across Nebius -> RunPod, then H100 across Nebius -> RunPod.
const tiers: GpuPlatformTier[] = [
  {
    provider: "nebius",
    platform: config.NEBIUS_PLATFORM,
    preset: config.NEBIUS_PRESET,
    gpuMemoryGb: config.GPU_MEMORY_GB,
  },
  ...(runpod
    ? [
        {
          provider: "runpod" as const,
          platform: RUNPOD_H200_GPU_ID,
          preset: "1gpu",
          gpuMemoryGb: 141,
        },
      ]
    : []),
  ...(fallbackPlatform
    ? [
        {
          provider: "nebius" as const,
          platform: fallbackPlatform,
          preset: config.NEBIUS_FALLBACK_PRESET,
          gpuMemoryGb: config.FALLBACK_GPU_MEMORY_GB,
        },
      ]
    : []),
  ...(runpod
    ? [
        {
          provider: "runpod" as const,
          platform: RUNPOD_H100_GPU_ID,
          preset: "1gpu",
          gpuMemoryGb: 80,
        },
      ]
    : []),
];

const queryDemand = async () => {
  const [demand, activeIds] = await Promise.all([
    prometheus.queryDemand(),
    grad.listActiveWorkerIds?.().catch((error) => {
      log({
        level: "warn",
        event: "list_active_workers_failed",
        message: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }) ?? Promise.resolve(undefined),
  ]);
  return activeIds !== undefined
    ? { ...demand, activeWorkerIds: new Set(activeIds) }
    : demand;
};

const reconciler = createReconciler(
  {
    standingWorkers: config.STANDING_WORKERS,
    maxBurst: config.MAX_BURST_WORKERS,
    maxLaunchesPerTick: config.MAX_LAUNCHES_PER_TICK,
    regions: config.NEBIUS_REGIONS,
    idleCooldownMs: config.IDLE_COOLDOWN_SECONDS * 1000,
    bootTimeoutMs: config.BOOT_TIMEOUT_SECONDS * 1000,
    maxVmAgeMs,
    platform: config.NEBIUS_PLATFORM,
    preset: config.NEBIUS_PRESET,
    gpuMemoryGb: config.GPU_MEMORY_GB,
    tiers,
    diskGib: config.DISK_GIB,
    runpodContainerDiskGib: config.RUNPOD_CONTAINER_DISK_GIB,
    imageFamily: config.NEBIUS_IMAGE_FAMILY,
    imageIds,
    bootstrapUrl: config.AUTOSCALER_BOOTSTRAP_URL.replace(/\/$/, ""),
    gradServerUrl: config.GRAD_SERVER_URL,
    trainerImage: config.GRAD_TRAINER_IMAGE,
    workerKinds: config.WORKER_KINDS,
    tailscaleTags: config.TAILSCALE_TAGS,
    modelsMirror: config.GRAD_MODELS_MIRROR || undefined,
  },
  {
    nebius,
    runpod,
    grad,
    tailscale,
    bootstrap,
    queryDemand,
    log,
  },
);

const readBody = (req: import("node:http").IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      data += chunk;
      if (data.length > 16_384) {
        req.destroy();
        reject(new Error("request body too large"));
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });

const server = createServer(async (req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok\n");
    return;
  }
  if (req.url === "/metrics") {
    res.writeHead(200, { "Content-Type": metrics.registry.contentType });
    res.end(await metrics.registry.metrics());
    return;
  }
  if (req.url === "/hf" || req.url?.startsWith("/hf/")) {
    try {
      await hfProxy(req, res, "/hf");
    } catch (error) {
      log({ level: "warn", event: "hf_proxy_error", error: String(error) });
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "hf_proxy_failed" }));
      } else if (!res.destroyed) {
        res.destroy();
      }
    }
    return;
  }
  if (req.method === "POST" && req.url === "/v1/bootstrap") {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(await readBody(req));
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_request" }));
      return;
    }
    try {
      const parsed = z
        .object({
          worker_id: z.string().min(1),
          lease_id: z.string().min(1),
          expires_at_ms: z.number().int().positive(),
          signature: z.string().min(1),
        })
        .safeParse(rawJson);
      if (!parsed.success) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_request" }));
        return;
      }
      const redeemed = await bootstrap.redeem({
        workerId: parsed.data.worker_id,
        leaseId: parsed.data.lease_id,
        expiresAtMs: parsed.data.expires_at_ms,
        signature: parsed.data.signature,
      });
      if (!redeemed) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_or_expired_nonce" }));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ token: redeemed.token }));
    } catch (error) {
      metrics.recordError("bootstrap");
      log({
        level: "error",
        event: "bootstrap_failed",
        message: error instanceof Error ? error.message : String(error),
      });
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "bootstrap_failed" }));
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

let stopping = false;
let timer: NodeJS.Timeout | undefined;
let inFlightTick: Promise<void> | undefined;

const runTick = async () => {
  try {
    const demand = await queryDemand();
    const { vms, failedRegions } = await listAllBurstVms();
    if (failedRegions.length > 0) {
      metrics.recordError("list_partial");
      log({
        level: "warn",
        event: "list_partial_failure",
        failed_regions: failedRegions,
      });
    }
    const result = await reconciler.reconcile(demand, vms, {
      skipScaleUp: failedRegions.length > 0,
    });
    metrics.recordSnapshot(vms, result);
    if (result.launched.length > 0 || result.deleted.length > 0) {
      log({
        event: "reconcile_completed",
        queued: result.demand.queued,
        open: result.demand.open,
        burst_count: result.burstCount,
        launched: result.launched.length,
        deleted: result.deleted.length,
      });
    }
  } catch (error) {
    metrics.recordError("reconcile");
    log({
      level: "error",
      event: "reconcile_failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

const tick = () => {
  if (stopping) return;
  inFlightTick = runTick().finally(() => {
    inFlightTick = undefined;
    if (!stopping) {
      timer = setTimeout(tick, config.RECONCILE_SECONDS * 1000);
    }
  });
};

const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  log({ event: "shutting_down", signal });
  if (inFlightTick) {
    await Promise.race([
      inFlightTick,
      new Promise((resolve) => setTimeout(resolve, 25_000)),
    ]);
  }
  server.close(() => process.exit(0));
};

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

server.listen(config.METRICS_PORT, () => {
  log({
    event: "started",
    metrics_port: config.METRICS_PORT,
    regions: config.NEBIUS_REGIONS,
    standing_workers: config.STANDING_WORKERS,
    max_burst: config.MAX_BURST_WORKERS,
    idle_cooldown_seconds: config.IDLE_COOLDOWN_SECONDS,
  });
  void tick();
});
