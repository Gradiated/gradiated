import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import {
  bootstrapPeer,
  EnrollmentRefusedError,
  discoverManagedInstance,
  prepareReplacement,
  removeBootstrapAccess,
  replacementProgress,
  replacementSettled,
  replaceWithTemplateImage,
  type AwsGpuClient,
  type Ec2Instance,
} from "@gradiated/gpu-hosts";

import {
  ResetRefusedError,
  type GpuInventory,
  type InstanceProvider,
  type PreparedEnrollment,
  type ProviderInstance,
} from "./provider.js";
import { tailnetEnrollment, type TailnetAccess } from "./tailnet.js";

export interface AwsOptions {
  readonly signal?: AbortSignal;
  readonly client: AwsGpuClient;
  // Mints the single-use tag:gpu-bootstrap key the instance joins the tailnet
  // with; it reaches the host only through its bootstrap secret.
  readonly bootstrapKey?: (
    instanceId: string,
  ) => Promise<{ key: string; revoke: () => Promise<void> }>;
  readonly audit?: (event: Record<string, unknown>) => void;
  readonly tailnet: TailnetAccess;
  readonly pollMs?: number;
  // How long a fresh instance waiting for its bootstrap secret gets to join.
  readonly freshJoinTimeoutMs?: number;
  // How long a re-imaged instance gets to boot, join and enroll.
  readonly reimageTimeoutMs?: number;
}

const MINUTE = 60_000;

// AWS GPU hosts are EC2 instances in the GPU account, running the GPU base
// image under a host launcher from the launch template. The launcher waits on
// a fresh root volume for the instance's bootstrap secret, then starts the
// container, which joins the tailnet as gpu-bootstrap-<instance ID>. From
// there enrollment is the same as on RunPod. Once enrolled, the secret is
// deleted and the instance profile removed, so the host holds no AWS
// credentials. A re-image replaces the root volume with the AMI the launch
// template's default version pins: the instance, its ID and its capacity
// stay. The single-use key is written only once the new root volume is in
// place, so an old root's launcher can never consume it. Nothing here stops or
// terminates an instance.
export const createAwsProvider = ({
  client,
  bootstrapKey,
  signal,
  audit,
  tailnet,
  pollMs = 10_000,
  freshJoinTimeoutMs = 10 * MINUTE,
  reimageTimeoutMs = 30 * MINUTE,
}: AwsOptions): InstanceProvider => {
  const enrollment = tailnetEnrollment(tailnet, audit);
  const sleep = () => delay(pollMs, undefined, { signal });

  // The host enrolled: it keeps no way to read AWS. A failure here fails the
  // registration, so the host is not committed while it still has credentials.
  const removeCredentials = async (
    instanceId: string,
    inventory: GpuInventory,
    associationId?: string,
  ) => {
    const { left, kept } = await removeBootstrapAccess(
      client,
      instanceId,
      associationId,
    );
    if (kept.length) {
      audit?.({
        event: "aws_instance_profile_left",
        provider_instance_id: instanceId,
        kept,
      });
      throw new Error(
        `EC2 instance ${instanceId} enrolled, but it has instance profile ${kept.join(", ")}, not the bootstrap profile; remove it before committing its GpuHost`,
      );
    }
    if (left.length) {
      audit?.({
        event: "aws_bootstrap_credentials_left",
        provider_instance_id: instanceId,
        left,
      });
      throw new Error(
        `EC2 instance ${instanceId} enrolled, but ${left.join(" and ")} could not be removed; remove them before committing its GpuHost`,
      );
    }
    audit?.({
      event: "aws_bootstrap_credentials_removed",
      provider_instance_id: instanceId,
    });
    return inventory;
  };

  // Each instance gets its own single-use key, minted as it is delivered in
  // its bootstrap secret; both are gone once enrollment ends either way.
  const withBootstrapKey = async <T>(
    instanceId: string,
    image: string,
    work: (deliver: () => Promise<boolean>) => Promise<T>,
  ): Promise<T> => {
    const mint = bootstrapKey;
    if (!mint) throw new Error("GPU bootstrap key minting is not configured");
    let joining: Awaited<ReturnType<typeof mint>> | undefined;
    let writeAttempted = false;
    try {
      return await work(async () => {
        const waitedForReplacement = await replacementsSettled(
          instanceId,
          "deliver",
        );
        signal?.throwIfAborted();
        joining ??= await mint(instanceId);
        signal?.throwIfAborted();
        writeAttempted = true;
        await client.writeBootstrapSecret(
          instanceId,
          {
            image,
            tailscaleAuthKey: joining.key,
          },
          signal,
        );
        return waitedForReplacement;
      });
    } finally {
      // An unused key stays valid until it expires, so a failed revocation
      // is recorded for cleanup.
      await joining?.revoke().catch(() =>
        audit?.({
          event: "tailscale_bootstrap_key_revocation_failed",
          provider_instance_id: instanceId,
        }),
      );
      if (writeAttempted)
        await client.deleteBootstrapSecret(instanceId).catch(() =>
          audit?.({
            event: "aws_bootstrap_secret_deletion_failed",
            provider_instance_id: instanceId,
          }),
        );
    }
  };

  // Waits for gpu-bootstrap-<id> and enrolls it; the host can still be
  // booting, pulling the image or preparing the host agent.
  const enrollWhenJoined = async (
    instanceId: string,
    payload: PreparedEnrollment,
    previous: ReadonlySet<string> | undefined,
    timeoutMs: number,
    late: string,
  ) => {
    const deadline = Date.now() + timeoutMs;
    let reportedReadFailure = false;
    const unavailable = () => {
      if (!reportedReadFailure) {
        reportedReadFailure = true;
        audit?.({ event: "aws_bootstrap_status_unavailable" });
      }
      return null;
    };

    // The launcher reads its key once. After delivery, let it join even
    // during cancellation so a retry can enroll in place.
    while (Date.now() < deadline) {
      const state = (await client.instance(instanceId).catch(unavailable))
        ?.state;
      if (state === "shutting-down" || state === "terminated")
        throw new Error(`GPU bootstrap failed: the instance is ${state}`);

      if (
        (state === "running" || signal?.aborted) &&
        (await enrollment.target(instanceId, previous).catch(unavailable))
      ) {
        signal?.throwIfAborted();
        try {
          return await enrollment.install(instanceId, payload, previous);
        } catch (error) {
          if (error instanceof EnrollmentRefusedError) throw error;
          signal?.throwIfAborted();
        }
      }

      await delay(pollMs);
    }

    signal?.throwIfAborted();
    throw new Error(late);
  };

  const waitFor = async (
    what: string,
    timeoutMs: number,
    check: () => Promise<boolean>,
  ) => {
    const deadline = Date.now() + timeoutMs;
    while (!(await check())) {
      if (Date.now() >= deadline)
        throw new Error(`Timed out waiting for ${what}`);
      await sleep();
    }
  };

  const running = (instanceId: string, what: string, timeoutMs: number) =>
    waitFor(what, timeoutMs, async () => {
      signal?.throwIfAborted();
      const { state } = await client.instance(instanceId);
      if (state === "shutting-down" || state === "terminated")
        throw new Error(`EC2 instance ${instanceId} is ${state}`);
      return state === "running";
    });

  const requireAttachedRoot = (instanceId: string, state?: string) => {
    // A visible peer does not prove a root is attached after "failed-detached".
    if (state === "failed-detached") {
      audit?.({ event: "aws_root_volume_detached" });
      throw new Error(
        `Replacing the root volume of ${instanceId} failed-detached. Verify the root attachment before retrying enrollment.`,
      );
    }
  };

  // An unfinished task can swap the root under an SSH session or consume
  // the single-use key on the old volume just before it is wiped.
  const replacementsSettled = async (
    instanceId: string,
    purpose: "enroll" | "deliver",
  ) => {
    let { inFlight, last } = await replacementProgress(client, instanceId);
    const waited = inFlight.length > 0;
    if (waited) {
      audit?.({
        event: "aws_root_volume_replacement_in_flight",
        provider_instance_id: instanceId,
        task_ids: inFlight.map((task) => task.id),
      });
      await waitFor(
        `replace-root-volume task ${inFlight.map((task) => task.id).join(", ")} of ${instanceId} to end`,
        reimageTimeoutMs,
        async () => {
          ({ inFlight, last } = await replacementProgress(client, instanceId));
          return !inFlight.length;
        },
      );
    }
    requireAttachedRoot(instanceId, last?.state);
    // EC2 retains the original root on "failed". A reachable peer there
    // can enroll in place without receiving a new bootstrap key.
    const retained = purpose === "enroll" && last?.state === "failed";
    if (last?.state.startsWith("fail") && !retained)
      throw new Error(
        `Replacing the root volume of ${instanceId} ${last.state} (task ${last.id}), ` +
          "so no bootstrap key was written; re-image it only when that reset is explicitly authorized",
      );
    if (waited)
      await running(
        instanceId,
        `EC2 instance ${instanceId} to run after root volume replacement`,
        10 * MINUTE,
      );
    return waited && !retained;
  };

  // The order matters: the profile and the key reach only the new root
  // volume. A stopped instance's old root can still hold a launcher waiting
  // for its secret, and anything on a running one could copy the profile's
  // credentials, so neither is there until that root is gone.
  const reimage = async (current: Ec2Instance) => {
    const { id: instanceId, state } = current;
    signal?.throwIfAborted();
    if (await prepareReplacement(client, current, signal))
      audit?.({
        event: "aws_bootstrap_profile_removed",
        provider_instance_id: instanceId,
      });
    // Replacing a root volume needs a running instance.
    if (state === "stopped") {
      signal?.throwIfAborted();
      await client.start(instanceId);
      await running(
        instanceId,
        `EC2 instance ${instanceId} to start`,
        10 * MINUTE,
      );
    }
    signal?.throwIfAborted();
    const { imageId, task } = await replaceWithTemplateImage(
      client,
      instanceId,
      randomUUID(),
      signal,
    );
    audit?.({
      event: "aws_root_volume_replacement_started",
      provider_instance_id: instanceId,
      task_id: task.id,
      image_id: imageId,
    });
    await waitFor(
      `replace-root-volume task ${task.id}`,
      reimageTimeoutMs,
      async () => {
        const currentTask = await client.replaceRootVolumeTask(
          instanceId,
          task.id,
        );
        if (!replacementSettled(currentTask)) return false;
        requireAttachedRoot(instanceId, currentTask.state);
        if (currentTask.state !== "succeeded")
          throw new Error(
            `Replacing the root volume of ${instanceId} ${currentTask.state}`,
          );
        return true;
      },
    );
    await running(
      instanceId,
      `EC2 instance ${instanceId} to run on its new root volume`,
      10 * MINUTE,
    );
    signal?.throwIfAborted();
    const associationId = await client.associateBootstrapProfile(
      instanceId,
      signal,
      () =>
        audit?.({
          event: "aws_bootstrap_profile_unverified",
          provider_instance_id: instanceId,
        }),
    );
    // Without a returned ID we cannot claim the association or detach it.
    if (!associationId) {
      audit?.({ event: "aws_bootstrap_profile_unexpected" });
      throw new Error(
        `EC2 instance ${instanceId} has an unexpected bootstrap profile after replacement`,
      );
    }

    audit?.({
      event: "aws_bootstrap_profile_associated",
      provider_instance_id: instanceId,
    });
    return associationId;
  };

  const refusalMessage = (instanceId: string, reason: string) =>
    `GPU registration requires gpu-bootstrap-${instanceId} online in the tailnet, ` +
    `a stopped instance, or an authorized reset: ${reason}`;

  const NOT_FRESH =
    "the instance no longer has its bootstrap instance profile, so it is not a fresh instance waiting for its secret";

  // A running instance with no bootstrap peer is fresh, its launcher waiting
  // for the secret, only while it still has the bootstrap profile its launch
  // template gave it; enrollment removes that profile.
  const freshProfile = (instanceId: string) =>
    client.bootstrapProfileAssociated(instanceId);

  // DescribeInstances can omit the ARN of an attached profile. Only an
  // authoritative bootstrap association permits enrollment on that root.
  const enrollmentInstance = async (instanceId: string, allowReset = false) => {
    const current = await discoverManagedInstance(client, instanceId);
    if (
      current.instanceProfileArn === null &&
      (allowReset ||
        current.state !== "running" ||
        !(await freshProfile(instanceId)))
    ) {
      audit?.({ event: "aws_instance_profile_unidentified" });
      throw new Error(
        `EC2 instance ${instanceId} has an unidentified instance profile`,
      );
    }
    return current;
  };

  // A host already promoted to gpu-<id> started its container: its one-shot
  // launcher will not read another secret.
  const neverPromoted = async (instanceId: string, uuid: string) => {
    if (!tailnet.hasDevice)
      throw new Error("GPU tailnet device lookup is not configured");
    if (await tailnet.hasDevice(uuid))
      throw new ResetRefusedError(
        refusalMessage(
          instanceId,
          `gpu-${uuid} already exists in the tailnet, so its launcher already ran`,
        ),
      );
  };

  return {
    async describe(instanceId) {
      const found = await discoverManagedInstance(client, instanceId);
      const gpus = await client.gpus(found.instanceType);
      return {
        provider: "aws",
        providerAccountId: found.accountId,
        providerInstanceId: found.id,
        region: client.region,
        faultDomain: `aws:${found.availabilityZone}`,
        sku: `${gpus.count}x ${gpus.name}`,
      } satisfies ProviderInstance;
    },

    async checkTailscaleEnrollment(instanceId, options) {
      const { state } = await enrollmentInstance(
        instanceId,
        options?.allowReset,
      );
      if (await enrollment.target(instanceId)) return;

      // A running instance may be a fresh one whose launcher waits for its
      // bootstrap secret. Only an authorized reset re-images a running
      // instance that is not, and a stopped one is re-imaged as it starts.
      if ((state !== "running" && state !== "stopped") || !bootstrapKey)
        throw new Error(
          refusalMessage(
            instanceId,
            bootstrapKey
              ? `the instance is ${state}`
              : "bootstrap key minting is not configured",
          ),
        );
      if (
        state === "running" &&
        options?.allowReset !== true &&
        !(await freshProfile(instanceId))
      )
        throw new ResetRefusedError(refusalMessage(instanceId, NOT_FRESH));
    },

    async isStopped(instanceId) {
      return (await client.instance(instanceId)).state === "stopped";
    },

    // The container image is not visible through EC2: it is the image named
    // in the bootstrap secret the registration job writes, and enrollment checks the host
    // bundle against the image's base ID.
    async supportsInPlace(instanceId) {
      const { state } = await enrollmentInstance(instanceId);
      if (await enrollment.target(instanceId)) {
        if (state !== "running")
          throw new Error(
            "In-place enrollment requires a running instance; no provider changes were made",
          );
        return true;
      }
      return state === "running" && (await freshProfile(instanceId));
    },

    async bootstrap(instance, image, payload, options) {
      const instanceId = instance.providerInstanceId;
      const current = await enrollmentInstance(instanceId, options?.allowReset);
      signal?.throwIfAborted();
      const reset = options?.allowReset === true || current.state === "stopped";

      if (!reset) {
        if (current.state !== "running")
          throw new Error(
            `Refusing to change EC2 instance ${instanceId} while it is ${current.state}`,
          );
        const status = await tailnet.status();
        const peer = bootstrapPeer(status, instanceId);
        const replacing =
          peer && (await replacementsSettled(instanceId, "enroll"));
        if (peer && !replacing)
          return removeCredentials(
            instanceId,
            await enrollment.install(instanceId, payload),
          );
        // A fresh instance waits for its key; nothing else on it changes.
        // Any other instance would never read the secret, and the wait could
        // only time out.
        if (!(await freshProfile(instanceId)))
          throw new ResetRefusedError(refusalMessage(instanceId, NOT_FRESH));
        await neverPromoted(instanceId, payload.instanceId);
        // A killed registration can leave its key readable on a fresh host.
        // Clear it before waiting on EC2 or minting a replacement.
        if (await client.bootstrapSecretReadable(instanceId)) {
          signal?.throwIfAborted();
          await client.deleteBootstrapSecret(instanceId);
          await waitFor(
            "the previous bootstrap secret to become unreadable",
            Math.min(MINUTE, freshJoinTimeoutMs),
            async () => {
              signal?.throwIfAborted();
              return !(await client.bootstrapSecretReadable(instanceId));
            },
          );
        }

        return withBootstrapKey(instanceId, image, async (deliver) => {
          const waitedForReplacement = await deliver();
          // On an unchanged root the one-shot launcher can only reconnect as
          // the original device. Exclude old peers only across a replacement.
          const previous =
            replacing || waitedForReplacement
              ? new Set(Object.keys(status.Peer ?? {}))
              : undefined;
          return removeCredentials(
            instanceId,
            await enrollWhenJoined(
              instanceId,
              payload,
              previous,
              freshJoinTimeoutMs,
              `gpu-bootstrap-${instanceId} did not join the tailnet after its bootstrap secret was written, ` +
                "and the instance was not changed. Its launcher runs only on a fresh root volume; " +
                "re-image it only when that reset is explicitly authorized.",
            ),
          );
        });
      }

      if (current.state !== "running" && current.state !== "stopped")
        throw new Error(
          `Refusing to re-image EC2 instance ${instanceId} while it is ${current.state}`,
        );
      return withBootstrapKey(instanceId, image, async (deliver) => {
        // EC2 keeps the bootstrap hostname across root changes. An old peer
        // may vanish during the reset and later appear online again.
        const previous = new Set(
          Object.keys((await tailnet.status()).Peer ?? {}),
        );
        const associationId = await reimage(current);
        let inventory: GpuInventory;
        try {
          await waitFor(
            "the Tailscale peer snapshot after root replacement",
            Math.min(MINUTE, reimageTimeoutMs),
            async () => {
              signal?.throwIfAborted();
              const status = await tailnet.status().catch(() => null);
              if (!status) return false;

              for (const id of Object.keys(status.Peer ?? {})) previous.add(id);
              return true;
            },
          );

          await deliver();
          inventory = await enrollWhenJoined(
            instanceId,
            payload,
            previous,
            reimageTimeoutMs,
            "GPU bootstrap did not become ready; the instance and its capacity were left intact",
          );
        } catch (error) {
          // Undo only the profile that this attempt attached. Cleanup must
          // run even if a cancellation interrupted the join.
          await client
            .disassociateBootstrapProfile(instanceId, undefined, associationId)
            .catch(() =>
              audit?.({
                event: "aws_bootstrap_profile_removal_failed",
                provider_instance_id: instanceId,
              }),
            );
          throw error;
        }
        return removeCredentials(instanceId, inventory, associationId);
      });
    },
  };
};
