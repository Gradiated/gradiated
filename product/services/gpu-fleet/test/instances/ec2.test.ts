import { describe, expect, it, vi } from "vitest";
import {
  ENROLL_COMMAND,
  EnrollmentRefusedError,
  type RunSsh,
} from "@gradiated/gpu-hosts";

import { createAwsProvider } from "../../src/instances/ec2.js";
import { ResetRefusedError } from "../../src/instances/provider.js";
import { registerInstance } from "../../src/instances/registration.js";
import { fakeEc2, INSTANCE } from "../support/aws.js";

const image =
  "873716897517.dkr.ecr.us-east-1.amazonaws.com/gradiated/prod/inference:gpu-base-inputs-" +
  "c".repeat(64);
const credentials = {
  version: 1 as const,
  instance_id: "00000000-0000-4000-8000-000000000001",
  management_token: "private_management_" + "x".repeat(24),
  auth_key: "tskey-auth-inference",
  api_endpoint: "100.64.0.1",
  host_bundle: {
    sha256: "a".repeat(64),
    base_id: "ubuntu24-cuda13-amd64-v3",
    url: "https://artifacts.example/host.tar.gz?X-Amz-Signature=private",
  },
};
const payload = {
  instanceId: credentials.instance_id,
  forInstall: async () => credentials,
  onSend: vi.fn(),
};
const inventory = {
  tailscale_ip: "100.64.0.9",
  gpu_count: 1,
  gpu_product: "L4",
  cpu: 3,
  memory_gib: 12,
};
const enrolled = JSON.stringify({ version: 1, ...inventory, promotion: false });

const setup = (
  ec2: ReturnType<typeof fakeEc2> = fakeEc2(),
  // UUIDs that already have a gpu-<id> device in the tailnet.
  promoted: string[] = [],
  signal?: AbortSignal,
) => {
  const run = vi.fn<RunSsh>(async () => enrolled);
  const revoke = vi.fn(async () => undefined);
  const bootstrapKey = vi.fn(async () => ({
    key: "tskey-auth-bootstrap-1",
    revoke,
  }));
  const audit = vi.fn();
  const provider = createAwsProvider({
    client: ec2.client,
    ...(signal && { signal }),
    bootstrapKey,
    audit,
    tailnet: {
      ...(signal && { signal }),
      run,
      status: ec2.status,
      releaseName: async () => 0,
      claimName: async () => "100.64.0.9",
      hasDevice: async (uuid) => promoted.includes(uuid),
    },
    pollMs: 1,
    freshJoinTimeoutMs: 200,
    reimageTimeoutMs: 1_000,
  });
  return { ...ec2, run, revoke, bootstrapKey, audit, provider };
};

const changes = (calls: string[]) =>
  calls
    .filter(
      (call) =>
        !call.startsWith("instance ") &&
        !call.startsWith("gpus ") &&
        !call.startsWith("bootstrapProfileAssociated ") &&
        !call.startsWith("replaceRootVolumeTask ") &&
        !call.startsWith("replaceRootVolumeTasks "),
    )
    .map((call) => call.split(" ")[0]);

describe("EC2 GPU hosts", () => {
  it("describes an instance by its account, region, zone and GPUs", async () => {
    const { provider } = setup();
    expect(await provider.describe(INSTANCE)).toEqual({
      provider: "aws",
      providerAccountId: "111122223333",
      providerInstanceId: INSTANCE,
      region: "us-east-1",
      faultDomain: "aws:us-east-1b",
      sku: "1x L4",
    });
  });

  it("refuses an instance the GPU fleet does not manage", async () => {
    const { provider, host } = setup(fakeEc2({ tags: {} }));
    await expect(provider.describe(INSTANCE)).rejects.toThrow(
      "is not tagged gradiated:managed=gpu-fleet",
    );
    await expect(
      provider.bootstrap(
        {
          provider: "aws",
          providerAccountId: "111122223333",
          providerInstanceId: INSTANCE,
          region: "us-east-1",
          faultDomain: "aws:us-east-1b",
          sku: "1x L4",
        },
        image,
        payload,
        { allowReset: true },
      ),
    ).rejects.toThrow("is not tagged");
    expect(changes(host.calls)).toEqual([]);
  });

  it("verifies an omitted profile ARN through EC2 associations before in-place enrollment", async () => {
    const s = setup(fakeEc2({ launched: true, instanceProfileArn: null }));
    s.host.joined = true;
    const instance = await s.provider.describe(INSTANCE);
    expect(changes(s.host.calls)).toEqual([]);
    await s.provider.checkTailscaleEnrollment(INSTANCE);
    expect(await s.provider.supportsInPlace!(INSTANCE, image)).toBe(true);
    s.host.profile = false;
    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).rejects.toThrow("unidentified instance profile");
    expect(s.audit).toHaveBeenCalledWith({
      event: "aws_instance_profile_unidentified",
    });
    expect(s.run).not.toHaveBeenCalled();
    expect(changes(s.host.calls)).toEqual([]);

    s.host.profile = true;
    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).resolves.toEqual(inventory);
    expect(s.run).toHaveBeenCalledOnce();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.host.profile).toBe(false);
  });

  it.each(["stopped", "running"] as const)(
    "refuses to re-image a %s instance with no profile ARN even with a bootstrap association",
    async (state) => {
      const s = setup(fakeEc2({ state, instanceProfileArn: null }));
      const instance = await s.provider.describe(INSTANCE);
      const options = { allowReset: state === "running" };
      await expect(
        s.provider.checkTailscaleEnrollment(INSTANCE, options),
      ).rejects.toThrow("unidentified instance profile");
      await expect(
        s.provider.bootstrap(instance, image, payload, options),
      ).rejects.toThrow("unidentified instance profile");
      expect(changes(s.host.calls)).toEqual([]);
      expect(s.bootstrapKey).not.toHaveBeenCalled();
      expect(s.run).not.toHaveBeenCalled();
    },
  );

  it("enrolls a host already online as gpu-bootstrap-<id> in place, then removes its AWS access", async () => {
    const ec2 = fakeEc2({ launched: true });
    ec2.host.joined = true;
    const s = setup(ec2);
    const instance = await s.provider.describe(INSTANCE);
    expect(await s.provider.supportsInPlace!(INSTANCE, image)).toBe(true);

    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).resolves.toEqual(inventory);
    expect(s.run).toHaveBeenCalledWith(
      { host: "100.64.0.9", port: 22, hostKeySha256: [expect.any(String)] },
      ENROLL_COMMAND,
      JSON.stringify(credentials),
      30 * 60 * 1000,
      payload.onSend,
    );
    // No key, no secret write, no re-image: only the cleanup.
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(changes(s.host.calls)).toEqual([
      "deleteBootstrapSecret",
      "disassociateBootstrapProfile",
    ]);
    expect(s.host.profile).toBe(false);
  });

  it.each(["failed", "pending"])(
    "enrolls the retained root only after a %s replacement has failed",
    async (state) => {
      const ec2 = fakeEc2({ launched: true, profile: false });
      ec2.host.joined = true;
      const task = {
        id: "replacevol-9",
        state,
        imageId: ec2.host.templateImage,
        ends: "failed" as const,
      };
      ec2.host.replacements.push(task);
      const s = setup(ec2);
      s.run.mockImplementationOnce(async () => {
        expect(task.state).toBe("failed");
        return enrolled;
      });

      await expect(
        s.provider.bootstrap(
          await s.provider.describe(INSTANCE),
          image,
          payload,
        ),
      ).resolves.toEqual(inventory);
      expect(s.run).toHaveBeenCalledOnce();
      expect(s.bootstrapKey).not.toHaveBeenCalled();
      expect(s.host.secrets).toEqual([]);
      expect(s.host.root).toBe(0);
    },
  );

  it("refuses a detached root even if the old peer is still visible", async () => {
    const s = setup(fakeEc2({ launched: true }));
    s.host.joined = true;
    s.host.replacements.push({
      id: "replacevol-9",
      state: "failed-detached",
      imageId: s.host.templateImage,
      ends: "failed",
    });

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow("failed-detached");
    expect(s.audit).toHaveBeenCalledWith({ event: "aws_root_volume_detached" });
    expect(changes(s.host.calls)).toEqual([]);
    expect(s.run).not.toHaveBeenCalled();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
  });

  it("removes a stale fresh-launch secret before a failed replacement check", async () => {
    const s = setup(fakeEc2({ launched: true }));
    s.host.secret = { image, tailscaleAuthKey: "previous-attempt" };
    vi.spyOn(s.client, "replaceRootVolumeTasks").mockImplementationOnce(
      async () => {
        expect(s.host.secret).toBeUndefined();
        throw new Error("replacement status unavailable");
      },
    );

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow("replacement status unavailable");
    expect(s.host.secret).toBeUndefined();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("waits for a stale deletion read to clear before minting a new key", async () => {
    const s = setup();
    const readable = vi
      .spyOn(s.client, "bootstrapSecretReadable")
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockImplementationOnce(async () => {
        expect(s.bootstrapKey).not.toHaveBeenCalled();
        return false;
      });

    await s.provider.bootstrap(
      await s.provider.describe(INSTANCE),
      image,
      payload,
    );
    expect(readable).toHaveBeenCalledTimes(3);
    expect(s.bootstrapKey).toHaveBeenCalledTimes(1);
    expect(s.host.consumed).toHaveLength(1);
  });

  it("stops before minting a new key if the previous secret remains readable", async () => {
    const s = setup(fakeEc2({ launched: true }));
    s.host.secret = { image, tailscaleAuthKey: "previous-attempt" };
    vi.spyOn(s.client, "deleteBootstrapSecret").mockResolvedValueOnce(true);

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow("Timed out waiting for the previous bootstrap secret");
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("does not report a possible attach for a profile preflight refusal", async () => {
    const ec2 = fakeEc2({ launched: true, profile: false });
    vi.spyOn(ec2.client, "associateBootstrapProfile").mockRejectedValueOnce(
      new Error("still detaching"),
    );
    const s = setup(ec2);
    await expect(
      s.provider.bootstrap(
        await s.provider.describe(INSTANCE),
        image,
        payload,
        { allowReset: true },
      ),
    ).rejects.toThrow("still detaching");
    expect(s.audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "aws_bootstrap_profile_unverified" }),
    );
    expect(s.bootstrapKey).not.toHaveBeenCalled();
  });

  it("flags an unconfirmed attach without minting credentials or detaching an unknown association", async () => {
    const ec2 = fakeEc2({ launched: true, profile: false });
    const attach = ec2.client.associateBootstrapProfile;
    vi.spyOn(ec2.client, "associateBootstrapProfile").mockImplementation(
      async (id, _signal, unverified) => {
        await attach(id);
        unverified?.();
        throw new Error("Missing EC2 profile association ID");
      },
    );
    const s = setup(ec2);

    await expect(
      s.provider.bootstrap(
        await s.provider.describe(INSTANCE),
        image,
        payload,
        { allowReset: true },
      ),
    ).rejects.toThrow("Missing EC2 profile association ID");
    expect(s.audit).toHaveBeenCalledWith({
      event: "aws_bootstrap_profile_unverified",
      provider_instance_id: INSTANCE,
    });
    expect(changes(s.host.calls).slice(-1)).toEqual([
      "associateBootstrapProfile",
    ]);
    expect(s.host.profile).toBe(true);
    expect(s.host.secret).toBeUndefined();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("removes a newly attached profile if interrupted before delivering a key", async () => {
    const stop = new AbortController();
    const ec2 = fakeEc2({ launched: true, profile: false });
    const attach = ec2.client.associateBootstrapProfile;
    vi.spyOn(ec2.client, "associateBootstrapProfile").mockImplementation(
      async (id) => {
        const attached = await attach(id);
        stop.abort();
        return attached;
      },
    );
    const s = setup(ec2, [], stop.signal);
    const instance = await s.provider.describe(INSTANCE);
    await expect(
      s.provider.bootstrap(instance, image, payload, { allowReset: true }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(s.host.profile).toBe(false);
    expect(s.host.secret).toBeUndefined();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("does not submit a reset when cancelled during the AMI lookup", async () => {
    const stop = new AbortController();
    const ec2 = fakeEc2({ launched: true, profile: false });
    const replace = vi.spyOn(ec2.client, "replaceRootVolume");
    vi.spyOn(ec2.client, "launchTemplateImage").mockImplementation(async () => {
      stop.abort();
      return "ami-0fedcba9876543210";
    });
    const s = setup(ec2, [], stop.signal);
    const instance = await s.provider.describe(INSTANCE);

    await expect(
      s.provider.bootstrap(instance, image, payload, { allowReset: true }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(replace).not.toHaveBeenCalled();
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.host.profile).toBe(false);
  });

  it("refuses a concurrent profile after replacement without disturbing its credentials", async () => {
    const ec2 = fakeEc2({ launched: true, profile: false });
    const attach = ec2.client.associateBootstrapProfile;
    vi.spyOn(ec2.client, "associateBootstrapProfile").mockImplementation(
      async (id) => {
        ec2.host.profile = true;
        ec2.host.secret = { image, tailscaleAuthKey: "other-attempt" };
        return attach(id);
      },
    );
    const s = setup(ec2);
    const instance = await s.provider.describe(INSTANCE);

    await expect(
      s.provider.bootstrap(instance, image, payload, { allowReset: true }),
    ).rejects.toThrow("unexpected bootstrap profile");
    expect(s.audit).toHaveBeenCalledWith({
      event: "aws_bootstrap_profile_unexpected",
    });
    expect(s.host.profile).toBe(true);
    expect(s.host.secret?.tailscaleAuthKey).toBe("other-attempt");
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("allows an offline peer to reconnect on the same root after interrupted enrollment", async () => {
    const ec2 = fakeEc2({ launched: true });
    ec2.host.joined = true;
    const { Peer } = await ec2.status();
    vi.spyOn(ec2, "status").mockResolvedValueOnce({
      Peer: { node: { ...Peer!.node!, Online: false } },
    });
    const s = setup(ec2);

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).resolves.toEqual(inventory);
    expect(s.host.tasks).toBe(0);
    expect(s.host.consumed).toEqual([]);
    expect(s.run).toHaveBeenCalledOnce();
    expect(s.host.secret).toBeUndefined();
    expect(s.host.profile).toBe(false);
  });

  it("retries a failed sidecar snapshot after replacement before delivering a key", async () => {
    const ec2 = fakeEc2();
    const status = vi
      .spyOn(ec2, "status")
      .mockResolvedValueOnce({ Peer: {} })
      .mockRejectedValueOnce(new Error("sidecar busy"));
    const s = setup(ec2);
    await expect(
      s.provider.bootstrap(
        await s.provider.describe(INSTANCE),
        image,
        payload,
        { allowReset: true },
      ),
    ).resolves.toEqual(inventory);
    expect(status.mock.invocationCallOrder[2]).toBeLessThan(
      s.bootstrapKey.mock.invocationCallOrder[0]!,
    );
    expect(s.host.tasks).toBe(1);
    expect(s.host.consumed).toHaveLength(1);
    expect(s.host.profile).toBe(false);
  });

  it("cleans up without delivering a key if the replacement snapshot stays unavailable", async () => {
    const ec2 = fakeEc2();
    vi.spyOn(ec2, "status")
      .mockResolvedValueOnce({ Peer: {} })
      .mockRejectedValue(new Error("sidecar unavailable"));
    const s = setup(ec2);

    await expect(
      s.provider.bootstrap(
        await s.provider.describe(INSTANCE),
        image,
        payload,
        { allowReset: true },
      ),
    ).rejects.toThrow("Timed out waiting for the Tailscale peer snapshot");
    expect(s.host.tasks).toBe(1);
    expect(s.host.profile).toBe(false);
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("stops the join loop and cleans up on an explicit host refusal", async () => {
    const ec2 = fakeEc2();
    vi.spyOn(ec2, "status").mockResolvedValueOnce({ Peer: {} });
    const s = setup(ec2);
    s.run.mockRejectedValueOnce(new EnrollmentRefusedError());
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toBeInstanceOf(EnrollmentRefusedError);
    expect(s.run).toHaveBeenCalledOnce();
    expect(s.revoke).toHaveBeenCalledOnce();
  });

  it("keeps polling for SSH host keys after the bootstrap device appears", async () => {
    const ec2 = fakeEc2();
    vi.spyOn(ec2, "status")
      .mockResolvedValueOnce({ Peer: {} })
      .mockResolvedValueOnce({
        Peer: {
          node: {
            HostName: `gpu-bootstrap-${INSTANCE}`,
            Tags: ["tag:gpu-bootstrap"],
            Online: true,
            TailscaleIPs: ["100.64.0.9"],
          },
        },
      });
    const s = setup(ec2);
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).resolves.toEqual(inventory);
    expect(s.run).toHaveBeenCalledOnce();
    expect(s.bootstrapKey).toHaveBeenCalledOnce();
    expect(s.audit).toHaveBeenCalledWith({
      event: "aws_bootstrap_status_unavailable",
    });
  });

  it.each([
    { allowReset: true, cancel: false },
    { allowReset: true, cancel: true },
    { allowReset: false, cancel: false },
  ])(
    "ignores an old peer on a new join with %o",
    async ({ allowReset, cancel }) => {
      const stop = new AbortController();
      const ec2 = fakeEc2();
      if (!allowReset)
        await ec2.client.replaceRootVolume(
          INSTANCE,
          "earlier",
          ec2.host.templateImage,
        );

      const status = ec2.status;
      const old = {
        HostName: `gpu-bootstrap-${INSTANCE}`,
        TailscaleIPs: ["100.64.0.8"],
        Tags: ["tag:gpu-bootstrap"],
        Online: true,
        sshHostKeys: ["ssh-ed25519 c3RhbGU="],
      };
      let polls = 0;
      ec2.status = async () => {
        if (!ec2.host.secret)
          return ec2.host.root === 0
            ? { Peer: { old: { ...old, Online: allowReset } } }
            : { Peer: {} };

        if (++polls === 1) {
          if (cancel) stop.abort();
          return { Peer: { old } };
        }

        return { Peer: { old, ...(await status()).Peer } };
      };
      const s = setup(ec2, [], stop.signal);
      const instance = await s.provider.describe(INSTANCE);
      const result = s.provider.bootstrap(instance, image, payload, {
        allowReset,
      });

      if (cancel) {
        await expect(result).rejects.toMatchObject({ name: "AbortError" });
        expect(s.run).not.toHaveBeenCalled();
        expect(polls).toBe(2);
      } else {
        await expect(result).resolves.toEqual(inventory);
        expect(s.run).toHaveBeenCalledOnce();
        expect(s.run.mock.calls[0]![0].host).toBe("100.64.0.9");
      }

      expect(s.revoke).toHaveBeenCalledOnce();
      expect(s.host.secret).toBeUndefined();
    },
  );

  it("lets a delivered key join on termination, then permits in-place enrollment", async () => {
    const stop = new AbortController();
    const ec2 = fakeEc2();
    const write = ec2.client.writeBootstrapSecret;
    vi.spyOn(ec2.client, "writeBootstrapSecret").mockImplementation(
      async (id, value) => {
        await write(id, value);
        stop.abort();
      },
    );
    const s = setup(ec2, [], stop.signal);
    const instance = await s.provider.describe(INSTANCE);
    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(s.host.joined).toBe(true);
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(s.host.secret).toBeUndefined();
    expect(s.run).not.toHaveBeenCalled();

    const retry = setup(ec2);
    await expect(
      retry.provider.bootstrap(instance, image, payload),
    ).resolves.toEqual(inventory);
    expect(retry.bootstrapKey).not.toHaveBeenCalled();
    expect(s.host.tasks).toBe(0);
  });

  it("holds the key across interrupted join polling and transient status errors", async () => {
    const stop = new AbortController();
    const ec2 = fakeEc2();
    const status = ec2.status;
    const observe = vi
      .spyOn(ec2, "status")
      .mockImplementationOnce(status)
      .mockImplementationOnce(async () => {
        stop.abort();
        return { Peer: {} };
      })
      .mockRejectedValueOnce(new Error("sidecar busy"));
    const s = setup(ec2, [], stop.signal);
    const instance = await s.provider.describe(INSTANCE);

    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(observe).toHaveBeenCalledTimes(4);
    expect(observe.mock.invocationCallOrder[3]).toBeLessThan(
      s.revoke.mock.invocationCallOrder[0]!,
    );
    expect(s.host.secret).toBeUndefined();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("cleans up an interrupted delivery when the join deadline expires", async () => {
    const stop = new AbortController();
    const ec2 = fakeEc2({ launched: true });
    const write = ec2.client.writeBootstrapSecret;
    vi.spyOn(ec2.client, "writeBootstrapSecret").mockImplementation(
      async (id, value) => {
        await write(id, value);
        stop.abort();
      },
    );
    const s = setup(ec2, [], stop.signal);

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(s.host.joined).toBe(false);
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(s.host.secret).toBeUndefined();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("gives a fresh instance its key through its bootstrap secret without resetting it", async () => {
    const s = setup();
    const instance = await s.provider.describe(INSTANCE);
    await s.provider.checkTailscaleEnrollment(INSTANCE);
    expect(await s.provider.isStopped(INSTANCE)).toBe(false);
    expect(await s.provider.supportsInPlace!(INSTANCE, image)).toBe(true);

    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).resolves.toEqual(inventory);
    expect(s.bootstrapKey).toHaveBeenCalledWith(INSTANCE);
    expect(s.host.secrets).toEqual([
      { image, tailscaleAuthKey: "tskey-auth-bootstrap-1" },
    ]);
    expect(changes(s.host.calls)).toEqual([
      "writeBootstrapSecret",
      "deleteBootstrapSecret",
      "disassociateBootstrapProfile",
      "deleteBootstrapSecret",
    ]);
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(s.host.secret).toBeUndefined();
    expect(s.host.profile).toBe(false);
    // With no replacement on record, the key goes out after one look.
    expect(
      s.host.calls.filter((call) => call.startsWith("replaceRootVolumeTasks ")),
    ).toEqual([`replaceRootVolumeTasks ${INSTANCE}`]);
    expect(s.host.consumed).toEqual([
      { root: 0, key: "tskey-auth-bootstrap-1" },
    ]);
  });

  it("waits out a root replacement an earlier attempt left in flight before writing the key", async () => {
    // the registration job exited after starting the replacement: the instance still runs
    // on its old root, with the bootstrap profile attached and its launcher
    // waiting for a secret.
    const ec2 = fakeEc2();
    await ec2.client.replaceRootVolume(
      INSTANCE,
      "earlier",
      ec2.host.templateImage,
    );
    ec2.host.calls.length = 0;
    const s = setup(ec2);

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).resolves.toEqual(inventory);
    // The key was written once, after the task ended, and only the new root
    // read it.
    expect(s.host.replacements.map((task) => task.state)).toEqual([
      "succeeded",
    ]);
    const settled = s.host.calls.lastIndexOf(
      `replaceRootVolumeTasks ${INSTANCE}`,
    );
    expect(
      s.host.calls.indexOf(`writeBootstrapSecret ${INSTANCE}`),
    ).toBeGreaterThan(settled);
    expect(s.host.secrets).toEqual([
      { image, tailscaleAuthKey: "tskey-auth-bootstrap-1" },
    ]);
    expect(s.host.consumed).toEqual([
      { root: 1, key: "tskey-auth-bootstrap-1" },
    ]);
    expect(s.bootstrapKey).toHaveBeenCalledOnce();
    expect(s.host.tasks).toBe(1);
    expect(s.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "aws_root_volume_replacement_in_flight",
        task_ids: ["replacevol-1"],
      }),
    );
  });

  it("writes no key when a root replacement an earlier attempt left in flight fails", async () => {
    const ec2 = fakeEc2();
    ec2.host.replacements.push({
      id: "replacevol-9",
      state: "pending",
      imageId: ec2.host.templateImage,
      ends: "failed",
    });
    const s = setup(ec2);

    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow(
      `Replacing the root volume of ${INSTANCE} failed (task replacevol-9)`,
    );
    expect(s.host.replacements[0]!.state).toBe("failed");
    expect(s.host.secrets).toEqual([]);
    expect(s.host.consumed).toEqual([]);
    expect(s.bootstrapKey).not.toHaveBeenCalled();
    expect(changes(s.host.calls)).toEqual([]);
  });

  it("never resets a running instance whose launcher already ran without authorization", async () => {
    const s = setup(fakeEc2({ launched: true }));
    const instance = await s.provider.describe(INSTANCE);

    await expect(
      s.provider.bootstrap(instance, image, payload),
    ).rejects.toThrow("the instance was not changed");
    expect(changes(s.host.calls)).toEqual([
      "writeBootstrapSecret",
      "deleteBootstrapSecret",
    ]);
    expect(s.host.tasks).toBe(0);
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(s.host.secret).toBeUndefined();
    // Its profile stays until a host enrolls.
    expect(s.host.profile).toBe(true);
  });

  it("re-images an authorized running instance by replacing its root volume, in the contract's order", async () => {
    const s = setup(fakeEc2({ launched: true, profile: false }));
    const instance = await s.provider.describe(INSTANCE);

    await expect(
      s.provider.bootstrap(instance, image, payload, { allowReset: true }),
    ).resolves.toEqual(inventory);
    // Nothing the old root could read is left before it is replaced, and the
    // profile and key arrive only on the new root.
    expect(changes(s.host.calls)).toEqual([
      "deleteBootstrapSecret",
      "disassociateBootstrapProfile",
      "launchTemplateImage",
      "replaceRootVolume",
      "associateBootstrapProfile",
      "writeBootstrapSecret",
      "deleteBootstrapSecret",
      "disassociateBootstrapProfile",
      "deleteBootstrapSecret",
    ]);
    expect(s.host.tasks).toBe(1);
    // Onto the AMI the launch template's default version pins, not the
    // instance's original launch AMI.
    expect(s.host.calls).toContain(
      `replaceRootVolume ${INSTANCE} ami-0fedcba9876543210`,
    );
    expect(s.host.instance.imageId).toBe("ami-0fedcba9876543210");
    // The secret is written only after the task succeeded on the new root.
    const succeeded = s.host.calls.lastIndexOf(
      `replaceRootVolumeTask ${INSTANCE} replacevol-1`,
    );
    const associated = s.host.calls.indexOf(
      `associateBootstrapProfile ${INSTANCE}`,
    );
    expect(associated).toBeGreaterThan(succeeded);
    expect(
      s.host.calls.indexOf(`writeBootstrapSecret ${INSTANCE}`),
    ).toBeGreaterThan(associated);
    expect(s.host.secrets).toEqual([
      { image, tailscaleAuthKey: "tskey-auth-bootstrap-1" },
    ]);
    expect(s.host.consumed).toEqual([
      { root: 1, key: "tskey-auth-bootstrap-1" },
    ]);
    expect(s.host.profile).toBe(false);
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(s.audit).toHaveBeenCalledWith(
      expect.objectContaining({ event: "aws_root_volume_replacement_started" }),
    );
  });

  it.each([true, false])(
    "starts a stopped instance and replaces its root volume before writing its key (launcher ran: %s)",
    async (launched) => {
      // An old root that never got its secret still has a launcher waiting.
      const s = setup(fakeEc2({ state: "stopped", launched }));
      const instance = await s.provider.describe(INSTANCE);
      expect(await s.provider.isStopped(INSTANCE)).toBe(true);
      await s.provider.checkTailscaleEnrollment(INSTANCE);

      await expect(
        s.provider.bootstrap(instance, image, payload),
      ).resolves.toEqual(inventory);
      // The launch template's bootstrap profile is removed before the old root
      // runs again, and attached once the new root is in place.
      expect(changes(s.host.calls)).toEqual([
        "deleteBootstrapSecret",
        "disassociateBootstrapProfile",
        "start",
        "launchTemplateImage",
        "replaceRootVolume",
        "associateBootstrapProfile",
        "writeBootstrapSecret",
        "deleteBootstrapSecret",
        "disassociateBootstrapProfile",
        "deleteBootstrapSecret",
      ]);
      // Only the new root volume ever read the single-use key.
      expect(s.host.consumed).toEqual([
        { root: 1, key: "tskey-auth-bootstrap-1" },
      ]);
    },
  );

  it.each(["failed", "failed-detached"])(
    "waits for a failing replacement to settle as %s without granting access",
    async (state) => {
      const s = setup(fakeEc2({ state: "stopped" }));
      const poll = vi
        .spyOn(s.client, "replaceRootVolumeTask")
        .mockResolvedValueOnce({ id: "replacevol-1", state: "failing" })
        .mockResolvedValueOnce({ id: "replacevol-1", state });
      await expect(
        s.provider.bootstrap(
          await s.provider.describe(INSTANCE),
          image,
          payload,
        ),
      ).rejects.toThrow(state);
      expect(poll).toHaveBeenCalledTimes(2);
      const detached = s.audit.mock.calls.filter(
        ([entry]) => entry.event === "aws_root_volume_detached",
      );
      expect(detached).toHaveLength(state === "failed-detached" ? 1 : 0);
      expect(s.host.secrets).toEqual([]);
      expect(s.host.profile).toBe(false);
      expect(s.bootstrapKey).not.toHaveBeenCalled();
      expect(s.run).not.toHaveBeenCalled();
    },
  );

  it.each(["running", "stopped"])(
    "refuses to reset a %s instance with another instance profile before replacing its root",
    async (state) => {
      const ec2 = fakeEc2({
        state,
        launched: true,
        profile: false,
        instanceProfileArn: "arn:aws:iam::111122223333:instance-profile/other",
      });
      const s = setup(ec2);
      await expect(
        s.provider.bootstrap(
          await s.provider.describe(INSTANCE),
          image,
          payload,
          { allowReset: true },
        ),
      ).rejects.toThrow("instance-profile/other");
      expect(changes(s.host.calls)).toEqual([
        "deleteBootstrapSecret",
        "disassociateBootstrapProfile",
      ]);
      expect(s.host.tasks).toBe(0);
      expect(s.host.root).toBe(0);
      expect(s.bootstrapKey).not.toHaveBeenCalled();
    },
  );

  it("refuses a running instance that lost its bootstrap profile instead of waiting on a launcher that will not run", async () => {
    // As after enrollment removed the profile and the registration job restarted.
    const s = setup(fakeEc2({ launched: true, profile: false }));
    const preflight = s.provider.checkTailscaleEnrollment(INSTANCE);
    await expect(preflight).rejects.toBeInstanceOf(ResetRefusedError);
    await expect(preflight).rejects.toThrow(
      `requires gpu-bootstrap-${INSTANCE} online in the tailnet, a stopped instance, or an authorized reset`,
    );
    expect(await s.provider.supportsInPlace!(INSTANCE, image)).toBe(false);
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow("no longer has its bootstrap instance profile");
    // An authorized reset still may re-image it.
    await expect(
      s.provider.checkTailscaleEnrollment(INSTANCE, { allowReset: true }),
    ).resolves.toBeUndefined();
    expect(changes(s.host.calls)).toEqual([]);
    expect(s.bootstrapKey).not.toHaveBeenCalled();
  });

  it("keeps bootstrap configuration errors distinct from refused resets", async () => {
    const ec2 = fakeEc2({ launched: true, profile: false });
    const provider = createAwsProvider({
      client: ec2.client,
      tailnet: { run: vi.fn(), status: ec2.status },
    });
    const preflight = provider.checkTailscaleEnrollment(INSTANCE);
    await expect(preflight).rejects.toThrow(
      "bootstrap key minting is not configured",
    );
    await expect(preflight).rejects.not.toBeInstanceOf(ResetRefusedError);
    expect(changes(ec2.host.calls)).toEqual([]);
  });

  it("refuses a running instance already promoted to gpu-<UUID> instead of writing a secret it will never read", async () => {
    // Promoted, but the registration job restarted before its credentials were removed.
    const s = setup(fakeEc2({ launched: true }), [credentials.instance_id]);
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow(
      `requires gpu-bootstrap-${INSTANCE} online in the tailnet, a stopped instance, or an authorized reset: ` +
        `gpu-${credentials.instance_id} already exists`,
    );
    expect(changes(s.host.calls)).toEqual([]);
    expect(s.host.secrets).toEqual([]);
    expect(s.bootstrapKey).not.toHaveBeenCalled();
  });

  it.each(["pending", "stopping", "shutting-down", "terminated"])(
    "changes nothing on a %s instance",
    async (state) => {
      const s = setup(fakeEc2({ state }));
      const instance = await s.provider.describe(INSTANCE);
      await expect(
        s.provider.checkTailscaleEnrollment(INSTANCE),
      ).rejects.toThrow(`gpu-bootstrap-${INSTANCE} online`);
      for (const allowReset of [false, true])
        await expect(
          s.provider.bootstrap(instance, image, payload, { allowReset }),
        ).rejects.toThrow("Refusing");
      expect(changes(s.host.calls)).toEqual([]);
      expect(s.bootstrapKey).not.toHaveBeenCalled();
    },
  );

  it("fails an enrollment whose AWS access could not be removed", async () => {
    const ec2 = fakeEc2({ launched: true });
    ec2.host.joined = true;
    ec2.client.disassociateBootstrapProfile = async () => {
      throw new Error("AccessDenied");
    };
    const s = setup(ec2);
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow("its instance profile could not be removed");
    expect(s.audit).toHaveBeenCalledWith(
      expect.objectContaining({ event: "aws_bootstrap_credentials_left" }),
    );
  });

  it("fails an enrollment whose instance holds another instance profile, leaving it alone", async () => {
    const ec2 = fakeEc2({ launched: true });
    ec2.host.joined = true;
    const other = "arn:aws:iam::111122223333:instance-profile/other";
    ec2.client.disassociateBootstrapProfile = async () => {
      ec2.host.profile = false;
      return { removed: 1, kept: [other] };
    };
    const s = setup(ec2);
    await expect(
      s.provider.bootstrap(await s.provider.describe(INSTANCE), image, payload),
    ).rejects.toThrow(
      `it has instance profile ${other}, not the bootstrap profile`,
    );
    expect(s.audit).toHaveBeenCalledWith(
      expect.objectContaining({ event: "aws_instance_profile_left" }),
    );
  });

  it("registers a fresh instance through the shared registration flow", async () => {
    const s = setup();
    const register = vi.fn(async () => ({
      id: credentials.instance_id,
      provider: "aws",
      providerAccountId: "111122223333",
      providerInstanceId: INSTANCE,
      region: "us-east-1",
      faultDomain: "aws:us-east-1b",
      sku: "1x L4",
      createdAt: new Date(),
      updatedAt: new Date(),
      retiredAt: null,
    }));
    const ready = await registerInstance(
      {
        providers: { aws: async () => s.provider },
        instances: async () => ({ register, retire: vi.fn() }),
        hostImage: image,
        enrollmentPayload: async () => credentials,
        managementKey: async () => ({
          key: credentials.management_token,
          secretId: `gradiated/prod/platform/gpu-host/${credentials.instance_id}`,
        }),
        tailscaleAuthKey: async () => ({
          key: "tskey-auth-inference",
          revoke: async () => undefined,
        }),
        accounts: ["aws/111122223333"],
      },
      {
        provider: "aws",
        providerInstanceId: INSTANCE,
        resetRunningPod: false,
      },
    );
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "aws",
        faultDomain: "aws:us-east-1b",
      }),
    );
    expect(ready.kubernetes.inventoryEntry).toMatchObject({
      gpu_product: "L4",
      gpu_count: 1,
    });
    expect(s.host.tasks).toBe(0);
  });
});
