import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import {
  createCatalogService,
  createControlDatabase,
  syncFleetInstances,
} from "@gradiated/control";
import type { RunPodClient } from "@gradiated/gpu-hosts";

import { reloadingRunPod } from "./access.js";
import { fleetConfig } from "./config.js";
import { createCluster } from "./cluster.js";
import { productionEnrollment, productionRunPod } from "./credentials.js";
import { credentialedSync } from "./database.js";
import { createFleet } from "./fleet.js";
import { inClusterKubernetes } from "./kubernetes.js";
import { createLease } from "./lease.js";
import { createMetrics } from "./metrics.js";
import { pingHost } from "./observe.js";
import { readPins } from "./pins.js";
import type { Enrollment } from "./enroll.js";
import { createRollouts } from "./rollout.js";

const config = fleetConfig.parse(process.env);

const log = (event: Record<string, unknown>) =>
  process.stdout.write(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      ...event,
    }) + "\n",
  );

const credential = credentialedSync(
  () => {
    try {
      return readFileSync(config.DATABASE_URL_FILE, "utf8").trim() || undefined;
    } catch {
      return undefined;
    }
  },
  (url) => {
    const { database, pool } = createControlDatabase(url, 2);
    return { database, close: () => pool.end() };
  },
  (database) => (hosts, beforeCommit) =>
    syncFleetInstances(database, hosts, {
      accounts: config.FLEET_ACCOUNTS,
      beforeCommit,
    }),
);

const LEASE_SECONDS = 60;
// Writes stop this long before the lease could expire, leaving room for clock
// skew and a slow renewal.
const WRITE_MARGIN_MS = 20_000;
let leaseValidUntil = 0;
const leading = () => Date.now() < leaseValidUntil;

const api = inClusterKubernetes();
const metrics = createMetrics();
const pins = () => readPins(config.PINS_FILE);
const ping = (instanceId: string) =>
  pingHost(instanceId, config.HOST_KEYS_DIRECTORY);

// RunPod and Tailscale access is asked for again on every pass until it works,
// and again after RunPod rejects its key.
const runpodAccess = reloadingRunPod(productionRunPod);
let access: { runpod: RunPodClient; enrollment: Enrollment } | undefined;
const enrollment = async () => {
  const runpod = await runpodAccess();
  if (!runpod) return undefined;
  if (access?.runpod === runpod) return access.enrollment;

  const built = productionEnrollment(
    {
      hostKeysDirectory: config.HOST_KEYS_DIRECTORY,
      apiEndpoint: config.GPU_CONTROL_ENDPOINT,
      socksPort: config.TAILSCALE_SOCKS5_PORT,
      localApiSocket: config.TAILSCALE_LOCALAPI_SOCKET,
      aws: {
        roleArns: config.AWS_GPU_OPERATOR_ROLE_ARNS,
        region: config.AWS_GPU_REGION,
        bootstrapInstanceProfile: config.AWS_GPU_BOOTSTRAP_INSTANCE_PROFILE,
        launchTemplateName: config.AWS_GPU_LAUNCH_TEMPLATE,
        secretKmsKeyId: config.AWS_GPU_SECRET_KMS_KEY,
      },
    },
    runpod,
    pins,
  );
  access = { runpod, enrollment: built };
  return built;
};
const fleet = createFleet({
  api,
  metrics,
  ping,
  enrollmentAddress: async (host) => {
    const access = await enrollment();
    return (await access?.tailnetOf(host))?.address;
  },
  sync: credential.resolve,
  leading,
  log,
});
const rollouts = createRollouts({
  api,
  cluster: createCluster(api, log),
  ping,
  pins,
  enrollment,
  modelStatuses: async () => {
    const database = credential.database();
    if (!database)
      throw new Error("The model catalog credential is unavailable");

    // Organizations' own models run on fleet pools like any other.
    const models = await createCatalogService(database).listModels({
      includeOrganizationModels: true,
    });
    return new Map(models.map((model) => [model.id, model.status]));
  },
  mode: config.MODE,
  leading,
  identity: config.POD_NAME,
  log,
  metrics,
});
metrics.mode.set({ mode: config.MODE }, 1);
log({ event: "gpu_fleet_started", mode: config.MODE });

const rolloutPass = async () => {
  try {
    await rollouts.pass();
  } catch (error) {
    metrics.rolloutErrors.inc();
    log({ event: "gpu_rollout_pass_failed", error: (error as Error).message });
  }
};

// Not awaited: one host's enrollment may run for half an hour, and the next
// pass skips a host still being enrolled.
const elasticPass = async () => {
  void rollouts.elasticPass().catch((error: unknown) => {
    log({
      event: "gpu_elastic_pass_failed",
      error: (error as Error).message,
    });
  });
};

const lease = createLease({
  api,
  namespace: config.NAMESPACE,
  name: "gpu-fleet",
  identity: config.POD_NAME,
  durationSeconds: LEASE_SECONDS,
});

const server = createServer(async (request, response) => {
  if (request.url === "/healthz") return response.end("ok");
  if (request.url === "/metrics") {
    response.setHeader("content-type", metrics.registry.contentType);
    return response.end(await metrics.registry.metrics());
  }
  response.statusCode = 404;
  response.end();
});
server.listen(config.METRICS_PORT);

let stopping = false;
const stop = async () => {
  stopping = true;
  leaseValidUntil = 0;
  await lease.release().catch(() => undefined);
  await credential.close();
  server.close();
  process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Reconcile and sync run on their own timers, so a slow PostgreSQL query cannot
// hold up Service reconciliation.
const every = async (seconds: number, pass: () => Promise<void>) => {
  while (!stopping) {
    if (leading()) await pass();
    await sleep(seconds * 1000);
  }
};

const renew = async () => {
  let led = false;
  while (!stopping) {
    const started = Date.now();
    const acquired = await lease.acquire().catch((error: unknown) => {
      log({ event: "gpu_fleet_lease_failed", error: (error as Error).message });
      return false;
    });
    leaseValidUntil = acquired
      ? started + LEASE_SECONDS * 1000 - WRITE_MARGIN_MS
      : 0;
    metrics.leader.set(acquired ? 1 : 0);
    if (led && !acquired) fleet.standDown();
    led = acquired;
    await sleep(5_000);
  }
};

await Promise.all([
  renew(),
  every(config.RECONCILE_SECONDS, fleet.reconcile),
  every(config.ROLLOUT_SECONDS, rolloutPass),
  every(config.ROLLOUT_SECONDS, elasticPass),
  every(config.SYNC_SECONDS, fleet.syncDatabase),
]);
