import { readFile } from "node:fs/promises";
import {
  createControlDatabase,
  createInstanceService,
  type ControlDatabaseClient,
} from "@gradiated/control";
import {
  awsAccountOf,
  bootstrapAuthKey,
  claimInstanceName,
  enrollmentPayload,
  instanceHasDevice,
  localStatus,
  releaseInstanceName,
  socksConnector,
  sshRunner,
  tailscaleAuthKey,
} from "@gradiated/gpu-hosts";
import { z } from "zod";

import { enrollmentConfig } from "../config.js";
import {
  PLATFORM,
  awsClients,
  bundleUrl,
  oauth,
  readSecret,
  runPodKey,
  storedManagementKey,
} from "../credentials.js";
import { readPins } from "../pins.js";
import { createAwsProvider } from "./ec2.js";
import {
  registerInstance,
  type RegistrationRequest,
  type RegistrationControl,
} from "./registration.js";
import { createRunPodProvider } from "./runpod.js";

// pg-pool removes broken idle clients and emits their errors on the pool.
// The checked-out advisory lock has its own disconnect handler below.
export const createRegistrationDatabase = (url: string) => {
  const client = createControlDatabase(url, 2);
  // The advisory lock session can sit idle throughout a host rebuild.
  client.pool.options.keepAlive = true;
  client.pool.options.keepAliveInitialDelayMillis = 30_000;

  client.pool.on("error", () => {
    process.stderr.write(
      '{"event":"instance_registration_idle_connection_lost"}\n',
    );
  });
  return client;
};

// Keep the lock on a dedicated session while the instance service uses the
// second connection. Closing the session drops the lock even on failure.
export const withRegistrationLock = async <T>(
  pool: ControlDatabaseClient["pool"],
  request: RegistrationRequest,
  work: () => Promise<T>,
  onDisconnect: () => void,
) => {
  const session = await pool.connect();
  session.on("error", onDisconnect);
  try {
    const { rows } = await session.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired",
      [`register-instance/${request.provider}/${request.providerInstanceId}`],
    );
    if (!rows[0]?.acquired) throw new Error("Registration already running");
    return await work();
  } finally {
    session.off("error", onDisconnect);
    session.release(true);
  }
};

export const registrationKey = async (id: string) => {
  const secretId = `${PLATFORM}/gpu-controller`;
  const inventory = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse((await readSecret(secretId)) ?? "null"));
  if (Object.hasOwn(inventory, id)) {
    return {
      key: z.string().min(32).parse(inventory[id]),
      secretId,
      property: id,
    };
  }
  const key = `${PLATFORM}/gpu-host/${z.uuid().parse(id)}`;
  return { key: await storedManagementKey(id, { key }), secretId: key };
};

export const productionRegistration = async (
  request: RegistrationRequest,
  control: RegistrationControl & { signal: AbortSignal; lockLost: () => void },
) => {
  const config = enrollmentConfig.parse(process.env);
  const pins = await readPins(config.PINS_FILE);
  const baseId = (
    await readFile(
      new URL("../../../../inference/images/gpu-base/base-id", import.meta.url),
      "utf8",
    )
  ).trim();
  if (pins.hostBundle.baseId !== baseId)
    throw new Error("Host bundle base mismatch");

  const enrollment = oauth("tailscale-gpu-enrollment");
  const bootstrap = oauth("tailscale-gpu-bootstrap");
  const { signal } = control;
  // Only interrupt preflight and provider work. Key creation must return a
  // revocation handle, and promotion and cleanup must survive cancellation.
  const interruptible: typeof fetch = (input, init) =>
    fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
  const providerOptions = {
    signal,
    tailnet: {
      signal,
      run: sshRunner(
        socksConnector("127.0.0.1", config.TAILSCALE_SOCKS5_PORT),
        signal,
      ),
      status: () => localStatus(config.TAILSCALE_LOCALAPI_SOCKET),
      releaseName: (id: string) =>
        releaseInstanceName(id, interruptible, enrollment),
      claimName: (id: string, since: Date) =>
        claimInstanceName(id, since, fetch, enrollment),
      hasDevice: (id: string) =>
        instanceHasDevice(id, interruptible, enrollment),
    },
    bootstrapKey: (id: string) => bootstrapAuthKey(id, fetch, bootstrap),
    // Only fixed event names reach stderr. Provider responses may contain credentials.
    audit: ({ event }: Record<string, unknown>) => {
      process.stderr.write(JSON.stringify({ event }) + "\n");
      if (
        event === "tailscale_bootstrap_key_revocation_failed" ||
        event === "aws_bootstrap_secret_deletion_failed"
      )
        process.exitCode = 1;
    },
  };
  const url = z
    .string()
    .min(1)
    .parse((await readFile(config.DATABASE_URL_FILE, "utf8")).trim());
  signal.throwIfAborted();
  control.progress?.("database_lock");
  const { database, pool } = createRegistrationDatabase(url);
  try {
    return await withRegistrationLock(
      pool,
      request,
      () =>
        registerInstance(
          {
            providers: {
              runpod: async () =>
                createRunPodProvider({
                  ...providerOptions,
                  // Once accepted, a reset or start can outlive an aborted
                  // fetch. Let RunPod respond within its own 30s timeout.
                  apiKey: z
                    .string()
                    .min(1)
                    .parse(await runPodKey()),
                }),
              aws: async () => {
                // gradctl selects one fleet role for the reviewed Job.
                const [role] = config.AWS_GPU_OPERATOR_ROLE_ARNS;
                if (!role || config.AWS_GPU_OPERATOR_ROLE_ARNS.length !== 1)
                  throw new Error(
                    "AWS registration requires one GPU operator role",
                  );
                const client = awsClients({
                  roleArns: [role],
                  region: config.AWS_GPU_REGION,
                  bootstrapInstanceProfile:
                    config.AWS_GPU_BOOTSTRAP_INSTANCE_PROFILE,
                  launchTemplateName: config.AWS_GPU_LAUNCH_TEMPLATE,
                  secretKmsKeyId: config.AWS_GPU_SECRET_KMS_KEY,
                })(awsAccountOf(role));
                if (!client) throw new Error("Missing AWS GPU operator client");
                return createAwsProvider({ ...providerOptions, client });
              },
            },
            accounts: config.FLEET_ACCOUNTS,
            instances: async () => createInstanceService(database),
            hostImage: pins.image,
            hostImages: { aws: pins.awsImage ?? pins.image },
            enrollmentPayload: async (instance, id, key, auth) =>
              enrollmentPayload(instance, {
                instance_id: id,
                management_token: key,
                auth_key: auth,
                api_endpoint: config.GPU_CONTROL_ENDPOINT,
                host_bundle: {
                  sha256: pins.hostBundle.sha256,
                  base_id: baseId,
                  url: await bundleUrl(async () => pins)(
                    pins.hostBundle.sha256,
                  ),
                },
              }),
            managementKey: registrationKey,
            tailscaleAuthKey: (id) => tailscaleAuthKey(id, fetch, enrollment),
          },
          request,
          control,
        ),
      control.lockLost,
    );
  } finally {
    await pool.end();
  }
};
