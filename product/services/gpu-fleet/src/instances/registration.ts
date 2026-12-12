import type { InstanceService } from "@gradiated/control";

import type { EnrollmentPayload } from "@gradiated/gpu-hosts";
import {
  ResetRefusedError,
  type InstanceProvider,
  type ProviderInstance,
} from "./provider.js";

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
  | "reset_refused"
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
  try {
    await provider.checkTailscaleEnrollment(providerInstanceId, options);
  } catch (error) {
    if (error instanceof ResetRefusedError) enter("reset_refused");
    throw error;
  }

  enter("reset_preflight");
  if (
    !(await provider.isStopped(providerInstanceId)) &&
    !resetRunningPod &&
    !(await provider.supportsInPlace?.(providerInstanceId, image))
  ) {
    enter("reset_refused");
    throw new ResetRefusedError(
      "Refusing to reset a running host. Enroll it in place over the tailnet.",
    );
  }

  enter("inventory_registration");
  const { id } = await (await dependencies.instances()).register(instance);

  enter("enrollment_credentials");
  const management = await dependencies.managementKey(id);
  control?.signal?.throwIfAborted();
  const revoke = async (key: { revoke: () => Promise<void> }) => {
    try {
      await key.revoke();
    } catch {
      if (control) control.revocationFailed();
      else process.emitWarning("tailscale_auth_key_revocation_failed");
    }
  };
  const prepare = async () => {
    control?.signal?.throwIfAborted();
    const issued = Date.now();
    const key = await dependencies.tailscaleAuthKey(id);
    try {
      control?.signal?.throwIfAborted();
      const payload = await dependencies.enrollmentPayload(
        instance,
        id,
        management.key,
        key.key,
      );
      control?.signal?.throwIfAborted();
      return { issued, key, payload, submitted: false };
    } catch (error) {
      await revoke(key);
      throw error;
    }
  };

  // Every retry needs a full 30-minute install and three minutes to promote.
  // SSH setup can also take time, so enforce the cutoff again at stdin.
  const tooOld = (issued: number) => Date.now() - issued >= 27 * 60_000;
  const pendingRevocations: { revoke: () => Promise<void> }[] = [];
  let current = await prepare();
  try {
    const onSend = () => {
      control?.signal?.throwIfAborted();
      if (tooOld(current.issued))
        throw new Error("Enrollment credentials too old");
      current.submitted = true;
    };
    const forInstall = async () => {
      control?.signal?.throwIfAborted();
      if (Date.now() - current.issued < 25 * 60_000) return current.payload;

      const previous = current;
      try {
        current = await prepare();
      } catch (error) {
        control?.signal?.throwIfAborted();
        if (tooOld(previous.issued)) throw error;
        return previous.payload;
      }
      // A transport failure after stdin does not establish whether the host
      // is still promoting. Keep that key until bootstrap settles.
      if (previous.submitted) pendingRevocations.push(previous.key);
      else await revoke(previous.key);
      return current.payload;
    };

    enter("host_bootstrap");
    const inventory = await provider.bootstrap(
      instance,
      image,
      { instanceId: id, forInstall, onSend },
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
    await Promise.all([...pendingRevocations, current.key].map(revoke));
  }
};
