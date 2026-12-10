import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { z } from "zod";

import {
  createGradInternalClient,
  createPrometheusClient,
  createTailscaleClient,
} from "./clients.js";
import { createMetrics } from "./metrics.js";
import {
  createNebiusClient,
  DEFAULT_NEBIUS_PROJECTS,
  type NebiusServiceAccountCredentials,
} from "./nebius.js";
import { createReconciler } from "./reconcile.js";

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
  GRAD_ORCHESTRATOR_KEY_FILE: z.string().min(1),
  NEBIUS_CREDENTIALS_FILE: z.string().min(1),
  NEBIUS_PROJECTS_JSON: z.string().optional(),
  TAILSCALE_OAUTH_FILE: z.string().min(1),
  GRAD_TRAINER_IMAGE: z.string().min(1),
  GRAD_MODELS_MIRROR: z.string().optional(),
  STANDING_WORKERS: z.coerce.number().int().min(0).default(1),
  MAX_BURST_WORKERS: z.coerce.number().int().min(0).max(200).default(100),
  MAX_LAUNCHES_PER_TICK: z.coerce.number().int().min(1).max(32).default(8),
  NEBIUS_REGIONS: csv("us-central1,eu-west1,eu-north1"),
  NEBIUS_PLATFORM: z.string().min(1).default("gpu-h200-sxm"),
  NEBIUS_PRESET: z.string().min(1).default("1gpu-16vcpu-200gb"),
  GPU_MEMORY_GB: z.coerce.number().int().min(16).default(141),
  DISK_GIB: z.coerce.number().int().min(100).default(500),
  NEBIUS_IMAGE_FAMILY: z.string().min(1).default("ubuntu24.04-cuda13.0"),
  WORKER_KINDS: csv("train,trainer"),
  TAILSCALE_TAGS: csv("tag:grad-worker"),
  RECONCILE_SECONDS: z.coerce.number().int().min(5).default(30),
  IDLE_COOLDOWN_SECONDS: z.coerce.number().int().min(30).default(300),
  BOOT_TIMEOUT_SECONDS: z.coerce.number().int().min(60).default(900),
  MAX_VM_AGE_HOURS: z.coerce.number().int().min(1).default(24),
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

const projects: Record<string, string> = config.NEBIUS_PROJECTS_JSON
  ? z
      .record(z.string(), z.string().min(1))
      .parse(JSON.parse(config.NEBIUS_PROJECTS_JSON))
  : { ...DEFAULT_NEBIUS_PROJECTS };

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

const grad = createGradInternalClient({
  baseUrl: config.GRAD_INTERNAL_URL,
  orchestratorKey: async () =>
    (await readFile(config.GRAD_ORCHESTRATOR_KEY_FILE, "utf8")).trim(),
});

const tailscale = createTailscaleClient({
  oauthCredentials: async () => {
    const raw = JSON.parse(
      await readFile(config.TAILSCALE_OAUTH_FILE, "utf8"),
    ) as { client_id: string; client_secret: string };
    return { clientId: raw.client_id, clientSecret: raw.client_secret };
  },
});

const metrics = createMetrics();

const reconciler = createReconciler(
  {
    standingWorkers: config.STANDING_WORKERS,
    maxBurst: config.MAX_BURST_WORKERS,
    maxLaunchesPerTick: config.MAX_LAUNCHES_PER_TICK,
    regions: config.NEBIUS_REGIONS,
    idleCooldownMs: config.IDLE_COOLDOWN_SECONDS * 1000,
    bootTimeoutMs: config.BOOT_TIMEOUT_SECONDS * 1000,
    maxVmAgeMs: config.MAX_VM_AGE_HOURS * 60 * 60 * 1000,
    platform: config.NEBIUS_PLATFORM,
    preset: config.NEBIUS_PRESET,
    gpuMemoryGb: config.GPU_MEMORY_GB,
    diskGib: config.DISK_GIB,
    imageFamily: config.NEBIUS_IMAGE_FAMILY,
    gradServerUrl: config.GRAD_SERVER_URL,
    trainerImage: config.GRAD_TRAINER_IMAGE,
    workerKinds: config.WORKER_KINDS,
    tailscaleTags: config.TAILSCALE_TAGS,
    modelsMirror: config.GRAD_MODELS_MIRROR || undefined,
  },
  { nebius, grad, tailscale, log },
);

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
  res.writeHead(404);
  res.end();
});

let stopping = false;
let timer: NodeJS.Timeout | undefined;

const tick = async () => {
  if (stopping) return;
  try {
    const demand = await prometheus.queryDemand();
    const vms = await nebius.listBurstInstances(config.NEBIUS_REGIONS);
    const result = await reconciler.reconcile(demand, vms);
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
  } finally {
    if (!stopping) {
      timer = setTimeout(tick, config.RECONCILE_SECONDS * 1000);
    }
  }
};

const shutdown = (signal: string) => {
  stopping = true;
  if (timer) clearTimeout(timer);
  log({ event: "shutting_down", signal });
  server.close(() => process.exit(0));
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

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
