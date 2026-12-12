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
) => {
  const { provider: name, providerInstanceId, resetRunningPod } = request;
  const createProvider = dependencies.providers[name];
  if (!createProvider) throw new Error("Provider is not configured");
  const provider = await createProvider();
  const instance = await provider.describe(providerInstanceId);
  if (
    instance.provider !== name ||
    instance.providerInstanceId !== providerInstanceId ||
    !dependencies.accounts.includes(`${name}/${instance.providerAccountId}`)
  )
    throw new Error("The provider returned an unexpected host or account");
  const spec = gpuHostProvider(instance);
  const image = dependencies.hostImages?.[name] ?? dependencies.hostImage;
  const options = { allowReset: resetRunningPod };
  await provider.checkTailscaleEnrollment(providerInstanceId, options);
  if (
    !(await provider.isStopped(providerInstanceId)) &&
    !resetRunningPod &&
    !(await provider.supportsInPlace?.(providerInstanceId, image))
  )
    throw new Error(
      "Refusing to reset a running host. Enroll it in place over the tailnet.",
    );

  const { id } = await (await dependencies.instances()).register(instance);
  const management = await dependencies.managementKey(id);
  const enrollment = await dependencies.tailscaleAuthKey(id);
  try {
    const payload = await dependencies.enrollmentPayload(
      instance,
      id,
      management.key,
      enrollment.key,
    );
    const inventory = await provider.bootstrap(
      instance,
      image,
      payload,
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
    await enrollment.revoke();
  }
};
