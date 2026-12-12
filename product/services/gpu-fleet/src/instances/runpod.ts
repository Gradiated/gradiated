import { createHash, randomBytes } from "node:crypto";
import {
  createRunPodClient,
  EnrollmentRefusedError,
  type RunPod,
} from "@gradiated/gpu-hosts";

import {
  ResetRefusedError,
  type InstanceProvider,
  type ProviderInstance,
} from "./provider.js";
import { tailnetEnrollment, type TailnetAccess } from "./tailnet.js";

// The base image uses this override for the bootstrap hostname only. Keep
// the provider pod ID for inventory, account checks and the registration lock.
const bootPrefix = (id: string) =>
  createHash("sha256").update(id).digest("hex").slice(0, 16);

const bootstrapId = (pod: RunPod) => {
  const name = pod.env?.GRADIATED_PROVIDER_INSTANCE_ID;
  if (!name || name === pod.id) return pod.id;

  if (!/^[a-f0-9]{40}$/.test(name) || !name.startsWith(bootPrefix(pod.id)))
    throw new ResetRefusedError("Unexpected RunPod bootstrap identity");

  return name;
};

export interface RunPodOptions {
  readonly signal?: AbortSignal;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  // Mints the single-use tag:gpu-bootstrap key a reset or stopped pod joins
  // the tailnet with.
  readonly bootstrapKey?: (
    podId: string,
  ) => Promise<{ key: string; revoke: () => Promise<void> }>;
  readonly audit?: (event: Record<string, unknown>) => void;
  readonly tailnet: TailnetAccess;
}

export const createRunPodProvider = ({
  apiKey,
  fetch: request = fetch,
  bootstrapKey,
  signal,
  audit,
  tailnet,
}: RunPodOptions): InstanceProvider => {
  const retryDelay = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 10_000));
  const runpod = createRunPodClient({
    apiKey,
    fetch: request,
    userAgent: "gradiated-gpu-fleet",
  });
  const pod = async (id: string) => {
    const current = await runpod.pod(id);
    if (current.id !== id) throw new Error("RunPod returned another pod");
    return current;
  };
  const enrollment = tailnetEnrollment(tailnet, audit);
  const tailnetTarget = enrollment.target;

  const supportsInPlace = async (current: RunPod, image: string) => {
    if (!(await tailnetTarget(bootstrapId(current)))) return false;

    if (current.desiredStatus !== "RUNNING")
      throw new Error(
        "In-place enrollment requires a running pod; no provider changes were made",
      );
    if (current.imageName !== image)
      throw new Error(
        "Unenrolled GPU pod does not use the approved base image",
      );

    return true;
  };

  return {
    async checkTailscaleEnrollment(podId, options) {
      const current = await pod(podId);
      const resettable =
        current.desiredStatus === "EXITED" || options?.allowReset === true;
      const expected = resettable ? podId : bootstrapId(current);
      const message =
        `GPU registration requires gpu-bootstrap-${expected} online in the tailnet ` +
        "(v5 GPU base image with a bootstrap key), a stopped pod, or an authorized reset";

      if (!resettable) {
        if (await tailnetTarget(expected)) return;
        throw new ResetRefusedError(message);
      }

      // A replacement boot needs its own key, even if an old peer is online.
      if (!bootstrapKey && !current.env?.GRADIATED_TAILSCALE_BOOTSTRAP_KEY)
        throw new Error(message);
      await tailnet.status();
    },
    async describe(podId) {
      const [found, identity] = await Promise.all([
        pod(podId),
        runpod.identity(podId),
      ]);
      const sku =
        found.gpuCount > 0
          ? `${found.gpuCount}x ${found.machine.gpuTypeId ?? "unknown GPU"}`
          : `cpu-${found.vcpuCount}vcpu`;

      return {
        provider: "runpod",
        providerAccountId: identity.consumerUserId,
        providerInstanceId: found.id,
        region: found.machine.dataCenterId ?? null,
        faultDomain: `runpod:${identity.machineId}`,
        sku,
      } satisfies ProviderInstance;
    },

    async supportsInPlace(podId, image) {
      return supportsInPlace(await pod(podId), image);
    },

    async isStopped(podId) {
      return (await pod(podId)).desiredStatus === "EXITED";
    },

    async bootstrap(instance, image, payload, options) {
      const current = await pod(instance.providerInstanceId);
      if (
        !options?.allowReset &&
        current.desiredStatus !== "EXITED" &&
        (await supportsInPlace(current, image))
      ) {
        return enrollment.install(bootstrapId(current), payload);
      }
      if (current.desiredStatus !== "EXITED" && !options?.allowReset) {
        throw new Error(
          "Refusing to reset a RunPod pod that is running or has unknown status: " +
            "an image or environment update can stop it and release scarce GPU capacity. " +
            "Reset it only when that is explicitly authorized.",
        );
      }

      signal?.throwIfAborted();
      // Snapshot device identities even when old peers are offline or lack SSH keys.
      const previous = new Set(
        Object.keys((await tailnet.status()).Peer ?? {}),
      );

      // Each pod gets its own single-use key, revoked once enrollment ends.
      signal?.throwIfAborted();
      const joining = bootstrapKey && (await bootstrapKey(current.id));
      try {
        // Any PATCH resets the pod and wipes its container filesystem. The
        // image pulls through the account's ECR delegation, so no registry
        // login is set. v5 pods expose no ports: Tailscale SSH is the only
        // shell, so the public SSH key is dropped too.
        signal?.throwIfAborted();
        // An old container can finish its first login after PATCH. Only the
        // replacement gets this fresh name, also used to resume a cancelled Job.
        const replacement =
          bootPrefix(current.id) + randomBytes(12).toString("hex");

        // A stopped pod gets an explicit start after PATCH. A running pod can
        // fail before PATCH, leaving its old ERROR alongside the new environment.
        const terminal = (observed: RunPod) =>
          observed.desiredStatus === "TERMINATED" ||
          (observed.desiredStatus === "ERROR" &&
            observed.env?.GRADIATED_PROVIDER_INSTANCE_ID === replacement &&
            (current.desiredStatus === "EXITED" ||
              Date.parse(observed.lastStartedAt ?? "") >
                Date.parse(current.lastStartedAt ?? "")));

        const key =
          joining?.key ?? current.env?.GRADIATED_TAILSCALE_BOOTSTRAP_KEY;
        await runpod.update(current.id, {
          imageName: image,
          ports: [],
          env: {
            // A provider-supplied login server could receive the bootstrap key.
            ...Object.fromEntries(
              Object.entries(current.env ?? {}).filter(
                ([name]) =>
                  !name.startsWith("GRADIATED_TAILSCALE_") &&
                  name !== "GRADIATED_PROVIDER_INSTANCE_ID" &&
                  name !== "GRADIATED_GPU_BOOTSTRAP" &&
                  name !== "PUBLIC_KEY",
              ),
            ),
            GRADIATED_PROVIDER_INSTANCE_ID: replacement,
            ...(key && { GRADIATED_TAILSCALE_BOOTSTRAP_KEY: key }),
          },
        });
        // Updating a stopped pod only changes its configuration; it stays stopped.
        if (current.desiredStatus === "EXITED") {
          signal?.throwIfAborted();
          await runpod.start(current.id);
        }
        const deadline = Date.now() + 30 * 60 * 1000;
        let reportedError = false;
        let reportedReadFailure = false;
        while (Date.now() < deadline) {
          // Keep the key available while a submitted reset or start can still
          // boot. A transient lookup failure does not establish a terminal state.
          const cancelling = signal?.aborted;
          if (cancelling) {
            if (!joining) signal.throwIfAborted();

            const peer = await tailnetTarget(replacement, previous).catch(
              () => null,
            );
            if (peer) signal.throwIfAborted();
          }

          const ready = await pod(current.id).catch(() => {
            if (!reportedReadFailure) {
              reportedReadFailure = true;
              audit?.({ event: "runpod_bootstrap_status_unavailable" });
            }
            return null;
          });
          if (!cancelling && signal?.aborted) continue;

          if (ready && terminal(ready)) {
            signal?.throwIfAborted();
            throw new Error(
              `GPU bootstrap failed: pod is ${ready.desiredStatus}`,
            );
          }

          if (ready?.desiredStatus === "ERROR" && !reportedError) {
            reportedError = true;
            audit?.({ event: "runpod_bootstrap_error_unconfirmed" });
          }

          if (!signal?.aborted && ready?.desiredStatus === "RUNNING") {
            try {
              return await enrollment.install(replacement, payload, previous);
            } catch (error) {
              if (error instanceof EnrollmentRefusedError) throw error;
              /* The pod can still be joining the tailnet or preparing the host agent. */
            }
          }
          if (cancelling || !signal?.aborted) await retryDelay();
        }
        signal?.throwIfAborted();
        throw new Error(
          "GPU bootstrap did not become ready; provider capacity was left intact",
        );
      } finally {
        // An unused key stays valid until it expires, so a failed revocation
        // is recorded for cleanup.
        await joining?.revoke().catch(() =>
          audit?.({
            event: "tailscale_bootstrap_key_revocation_failed",
            provider_instance_id: current.id,
          }),
        );
      }
    },
  };
};
