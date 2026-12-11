import { createServer } from "node:http";
import { hostname } from "node:os";
import { ECRClient, GetAuthorizationTokenCommand } from "@aws-sdk/client-ecr";
import { bootstrapAuthKey, releaseInstanceName } from "@gradiated/gpu-hosts";
import {
  createNebiusClient,
  type NebiusServiceAccountCredentials,
} from "@gradiated/training-autoscaler/nebius";
import { createRunPodClient } from "@gradiated/training-autoscaler/runpod";
import { Counter, Gauge, Registry } from "prom-client";
import { z } from "zod";

import { createCluster } from "../cluster.js";
import { oauth, readSecret } from "../credentials.js";
import { inClusterKubernetes } from "../kubernetes.js";
import { createLease } from "../lease.js";
import { readPins } from "../pins.js";
import { createMachines, NEBIUS_LABELS, RUNPOD_OWNER } from "./machines.js";
import { createAutoscaler } from "./reconcile.js";

const json = <T extends z.ZodType>(schema: T) =>
  z
    .string()
    .transform((value) => JSON.parse(value) as unknown)
    .pipe(schema);
const csv = z
  .string()
  .transform((value) => value.split(",").map((item) => item.trim()))
  .pipe(z.array(z.string().min(1)).min(1));
const seconds = (fallback: number) =>
  z.coerce.number().int().min(5).default(fallback);

const config = z
  .object({
    // The kill switch: observe logs what it would do and changes nothing.
    MODE: z.enum(["observe", "act"]).default("observe"),
    PINS_FILE: z.string().min(1),
    // The Secrets Manager secret with the Nebius service account and the
    // RunPod key, which training's autoscaler uses too.
    PROVIDER_SECRET: z.string().min(1),
    NEBIUS_PROJECTS: json(z.record(z.string(), z.string().min(1))),
    // In the order they are tried.
    NEBIUS_REGIONS: csv,
    NEBIUS_IMAGE_FAMILY: z.string().min(1).default("ubuntu24.04-cuda13.0"),
    NEBIUS_IMAGE_IDS: json(z.record(z.string(), z.string().min(1))),
    NEBIUS_DISK_GIB: z.coerce.number().int().min(100).default(500),
    // What RunPod machines boot while the pinned image predates H200 hosts: a
    // tag, as RunPod pulls only by tag, of the build awsImage pins.
    RUNPOD_IMAGE: z
      .string()
      .regex(/:gpu-base-inputs-[0-9a-f]{64}(-[0-9a-f]{12})?$/)
      .optional(),
    RUNPOD_ACCOUNT_ID: z.string().min(1),
    RUNPOD_CUDA_VERSIONS: csv,
    RUNPOD_DISK_GIB: z.coerce.number().int().min(100).default(500),
    FLOOR: json(
      z.record(
        z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
        z.strictObject({
          machines: z.number().int().min(0).max(4),
          gpuSlots: z.number().int().min(1).max(8).optional(),
        }),
      ),
    ),
    OVERFLOW_RESERVATION: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    MAX_OVERFLOW: z.coerce.number().int().min(0).max(16),
    PENDING_SECONDS: seconds(60),
    IDLE_SECONDS: seconds(600),
    REGISTER_SECONDS: seconds(1200),
    RECONCILE_SECONDS: seconds(30),
    METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(9090),
  })
  .refine(
    ({ NEBIUS_PROJECTS, NEBIUS_REGIONS }) =>
      NEBIUS_REGIONS.every((region) => NEBIUS_PROJECTS[region]),
    "Each NEBIUS_REGIONS region needs a project",
  )
  .parse(process.env);

// A provider's error can quote the request, which carries the join key.
const log = (event: Record<string, unknown>) =>
  process.stdout.write(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      ...event,
    }).replace(/tskey-[\w-]+/g, "tskey-[redacted]") + "\n",
  );

const providerSecret = async () =>
  z
    .object({
      "subject-credentials": z.record(z.string(), z.string()),
      runpod_api_key: z.string().min(1),
    })
    .parse(JSON.parse((await readSecret(config.PROVIDER_SECRET)) ?? "null"));

const ecr = new ECRClient({ region: "us-east-1" });
const registryPassword = async () => {
  const { authorizationData } = await ecr.send(
    new GetAuthorizationTokenCommand({}),
  );
  const token = authorizationData?.[0]?.authorizationToken;
  if (!token) throw new Error("ECR returned no authorization token");

  return Buffer.from(token, "base64").toString("utf8").replace(/^AWS:/, "");
};

const api = inClusterKubernetes();
const bootstrapClient = oauth("tailscale-gpu-bootstrap");
const deviceClient = oauth("tailscale-gpu-enrollment");
const autoscaler = createAutoscaler({
  api,
  machines: createMachines({
    nebius: createNebiusClient({
      projects: config.NEBIUS_PROJECTS,
      labels: NEBIUS_LABELS,
      credentials: async () =>
        (await providerSecret()) as unknown as NebiusServiceAccountCredentials,
    }),
    runpod: createRunPodClient({
      apiKey: async () => (await providerSecret()).runpod_api_key,
      allowedDcPrefixes: ["US-", "EU-", "EUR-"],
      owner: RUNPOD_OWNER,
    }),
    nebiusProjects: config.NEBIUS_PROJECTS,
    nebiusRegions: config.NEBIUS_REGIONS,
    nebiusImageFamily: config.NEBIUS_IMAGE_FAMILY,
    nebiusImageIds: config.NEBIUS_IMAGE_IDS,
    nebiusDiskGib: config.NEBIUS_DISK_GIB,
    runpodAccountId: config.RUNPOD_ACCOUNT_ID,
    runpodCudaVersions: config.RUNPOD_CUDA_VERSIONS,
    runpodDiskGib: config.RUNPOD_DISK_GIB,
    registryPassword,
    log,
  }),
  node: createCluster(api, log).node,
  images: async () => {
    const { image, awsImage } = await readPins(config.PINS_FILE);
    return {
      runpod: config.RUNPOD_IMAGE ?? image,
      nebius: awsImage ?? image,
    };
  },
  bootstrapKey: (id) => bootstrapAuthKey(id, fetch, bootstrapClient, true),
  removeDevice: (instanceId) =>
    releaseInstanceName(instanceId, fetch, deviceClient),
  config: {
    mode: config.MODE,
    floor: Object.fromEntries(
      Object.entries(config.FLOOR).map(([name, { machines, gpuSlots }]) => [
        name,
        { machines, ...(gpuSlots && { gpuSlots }) },
      ]),
    ),
    overflow: config.OVERFLOW_RESERVATION,
    maxOverflow: config.MAX_OVERFLOW,
    pendingMs: config.PENDING_SECONDS * 1000,
    idleMs: config.IDLE_SECONDS * 1000,
    registerMs: config.REGISTER_SECONDS * 1000,
  },
  log,
});

const registry = new Registry();
const metrics = {
  machines: new Gauge({
    name: "gradiated_serving_autoscaler_machines",
    help: "Rented machines, by reservation",
    labelNames: ["reservation"],
    registers: [registry],
  }),
  unmet: new Gauge({
    name: "gradiated_serving_autoscaler_unmet_pods",
    help: "Pods waiting for a GPU that no machine on its way will take",
    registers: [registry],
  }),
  reconciled: new Gauge({
    name: "gradiated_serving_autoscaler_last_reconcile_timestamp_seconds",
    help: "When a reconcile last finished",
    registers: [registry],
  }),
  errors: new Counter({
    name: "gradiated_serving_autoscaler_reconcile_errors_total",
    help: "Reconciles that failed",
    registers: [registry],
  }),
};

const server = createServer(async (request, response) => {
  if (request.url === "/healthz") return response.end("ok");
  if (request.url === "/metrics") {
    response.setHeader("content-type", registry.contentType);
    return response.end(await registry.metrics());
  }
  response.statusCode = 404;
  response.end();
});
server.listen(config.METRICS_PORT);

// A signal lets the pass in hand finish, so a machine being rented gets its
// GpuHost; one cut off all the same is deleted by the next pass to run.
let stopping = false;
let wake = () => {};
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    stopping = true;
    wake();
  });

// A replaced pod may run beside its successor for a while, and two passes at
// once would both rent for the same pods. The lease outlasts any one pass, so a
// pod that died without releasing it delays the next one by that long.
const lease = createLease({
  api,
  namespace: "gpu-inference",
  name: "serving-autoscaler",
  identity: hostname(),
  durationSeconds: 15 * 60,
});

log({ event: "autoscaler_started", mode: config.MODE });
while (!stopping) {
  try {
    if (!(await lease.acquire()))
      throw new Error("Another pod holds the lease");
    const { machines, unmet } = await autoscaler.reconcile();
    metrics.machines.reset();
    for (const [reservation, count] of Object.entries(machines))
      metrics.machines.set({ reservation }, count);
    metrics.unmet.set(unmet);
    metrics.reconciled.set(Date.now() / 1000);
  } catch (error) {
    metrics.errors.inc();
    log({
      event: "autoscaler_reconcile_failed",
      level: "error",
      error: (error as Error).message,
    });
  }
  if (!stopping)
    await new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, config.RECONCILE_SECONDS * 1000);
    });
}
await lease.release().catch(() => undefined);
process.exit(0);
