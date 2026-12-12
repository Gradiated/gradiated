import type { InstanceService } from "@gradiated/control";

import type { EnrollmentPayload } from "@gradiated/gpu-hosts";
import type { InstanceProvider, ProviderInstance } from "./provider.js";

export type GpuHostProvider =
  | {
      name: "runpod";
      accountId: string;
      podId: string;
      machineId?: string;
    }
  | {
      name: "aws";
      accountId: string;
      region: string;
      availabilityZone: string;
      ec2InstanceId: string;
    };

// Providers record a host's fault domain as <provider>:<machine or zone>.
const faultDomainOf = (instance: ProviderInstance) => {
  const prefix = `${instance.provider}:`;
  return instance.faultDomain?.startsWith(prefix)
    ? instance.faultDomain.slice(prefix.length)
    : undefined;
};

export const gpuHostProvider = (
  instance: ProviderInstance,
): GpuHostProvider => {
  const domain = faultDomainOf(instance);
  if (instance.provider === "aws") {
    if (!instance.region || !domain)
      throw new Error(
        `EC2 instance ${instance.providerInstanceId} has no region or availability zone`,
      );
    return {
      name: "aws",
      accountId: instance.providerAccountId,
      region: instance.region,
      availabilityZone: domain,
      ec2InstanceId: instance.providerInstanceId,
    };
  }
  if (instance.provider === "runpod")
    return {
      name: "runpod",
      accountId: instance.providerAccountId,
      podId: instance.providerInstanceId,
      ...(domain ? { machineId: domain } : {}),
    };
  throw new Error(`GpuHost has no provider ${instance.provider}`);
};

export type RegistrationRequest = {
  readonly provider: "aws" | "runpod";
  readonly providerInstanceId: string;
  readonly resetRunningPod: boolean;
};

export type RegistrationStage =
  | "database_lock"
  | "provider_lookup"
  | "account_check"
  | "tailnet_preflight"
  | "reset_preflight"
  | "inventory_registration"
  | "enrollment_credentials"
  | "host_bootstrap";

export type RegistrationControl = {
  signal?: AbortSignal;
  progress?: (stage: RegistrationStage) => void;
  revocationFailed: () => void;
};

export type RegistrationDependencies = {
  readonly providers: Readonly<Record<string, () => Promise<InstanceProvider>>>;
  readonly instances: () => Promise<InstanceService>;
  // The GPU base image every provider runs, unless hostImages names another.
  readonly hostImage: string;
  readonly hostImages?: Readonly<Record<string, string>>;
  readonly enrollmentPayload: (
    instance: ProviderInstance,
    instanceId: string,
    key: string,
    authKey: string,
  ) => Promise<EnrollmentPayload>;
  readonly managementKey: (
    instanceId: string,
  ) => Promise<{ key: string; secretId: string; property?: string }>;
  readonly tailscaleAuthKey: (instanceId: string) => Promise<{
    key: string;
    revoke: () => Promise<void>;
  }>;
  readonly accounts: readonly string[];
};

export const registerInstance = async (
  dependencies: RegistrationDependencies,
  request: RegistrationRequest,
  control?: RegistrationControl,
) => {
  const enter = (stage: RegistrationStage) => {
    control?.signal?.throwIfAborted();
    control?.progress?.(stage);
  };

  enter("provider_lookup");
  const { provider: name, providerInstanceId, resetRunningPod } = request;
  const createProvider = dependencies.providers[name];
  if (!createProvider) throw new Error("Provider is not configured");
  const provider = await createProvider();
  const instance = await provider.describe(providerInstanceId);

  enter("account_check");
  if (
    instance.provider !== name ||
    instance.providerInstanceId !== providerInstanceId ||
    !dependencies.accounts.includes(`${name}/${instance.providerAccountId}`)
  )
    throw new Error("The provider returned an unexpected host or account");
  const spec = gpuHostProvider(instance);
  const image = dependencies.hostImages?.[name] ?? dependencies.hostImage;
  const options = { allowReset: resetRunningPod };

  enter("tailnet_preflight");
  await provider.checkTailscaleEnrollment(providerInstanceId, options);

  enter("reset_preflight");
  if (
    !(await provider.isStopped(providerInstanceId)) &&
    !resetRunningPod &&
    !(await provider.supportsInPlace?.(providerInstanceId, image))
  )
    throw new Error(
      "Refusing to reset a running host. Enroll it in place over the tailnet.",
    );

  enter("inventory_registration");
  const { id } = await (await dependencies.instances()).register(instance);

  enter("enrollment_credentials");
  const management = await dependencies.managementKey(id);
  control?.signal?.throwIfAborted();
  let enrollment:
    | Awaited<ReturnType<RegistrationDependencies["tailscaleAuthKey"]>>
    | undefined;
  const revoke = async () => {
    const current = enrollment;
    enrollment = undefined;
    try {
      await current?.revoke();
    } catch {
      if (control) control.revocationFailed();
      else process.emitWarning("tailscale_auth_key_revocation_failed");
    }
  };
  const prepare = async () => {
    control?.signal?.throwIfAborted();
    enrollment = await dependencies.tailscaleAuthKey(id);
    control?.signal?.throwIfAborted();
    return dependencies.enrollmentPayload(
      instance,
      id,
      management.key,
      enrollment.key,
    );
  };

  try {
    // Check credentials before any reset. A slow re-image can outlast the
    // one-hour key and URL. Leave room for a full 30-minute SSH command.
    const refreshAt = Date.now() + 25 * 60_000;
    const initial = await prepare();
    let submitted: EnrollmentPayload | undefined;
    const forInstall = async () => {
      // Retry with the same single-use key after an uncertain SSH response.
      if (submitted) return submitted;
      if (Date.now() >= refreshAt) {
        await revoke();
        submitted = await prepare();
      } else {
        submitted = initial;
      }
      return submitted;
    };

    enter("host_bootstrap");
    const inventory = await provider.bootstrap(
      instance,
      image,
      { instanceId: id, forInstall },
      options,
    );
    return {
      instanceId: id,
      nodeName: `gpu-${id}`,
      tailscaleIp: inventory.tailscale_ip,
      kubernetes: {
        provider: spec,
        inventory,
        inventoryEntry: {
          instance_id: id,
          gpu_count: inventory.gpu_count,
          cpu: inventory.cpu,
          memory_gib: inventory.memory_gib,
          gpu_product: inventory.gpu_product,
          management_secret: {
            key: management.secretId,
            ...(management.property ? { property: management.property } : {}),
          },
        },
      },
    };
  } finally {
    await revoke();
  }
};
