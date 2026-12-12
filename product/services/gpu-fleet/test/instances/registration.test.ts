import type { InstanceService } from "@gradiated/control";
import { EnrollmentRefusedError } from "@gradiated/gpu-hosts";
import { describe, expect, it, vi } from "vitest";
import {
  registerInstance,
  type RegistrationDependencies,
} from "../../src/instances/registration.js";
import {
  ResetRefusedError,
  type InstanceProvider,
} from "../../src/instances/provider.js";
const id = "019d5a4a-0000-7000-8000-000000000001";
const instance = {
  provider: "runpod",
  providerAccountId: "account",
  providerInstanceId: "pod",
  region: "US-TX-1",
  faultDomain: "host",
  sku: "8x NVIDIA B300",
};
const payload = {
  version: 1 as const,
  instance_id: id,
  management_token: "private-management-key".repeat(3),
  auth_key: "tskey-auth-scoped",
  api_endpoint: "100.64.0.1",
  host_bundle: {
    sha256: "a".repeat(64),
    base_id: "ubuntu24-cuda13-amd64-v2",
    url: "https://artifacts.example/host.tar.gz",
  },
};
const setup = (stopped = false, ssh = true) => {
  const provider: InstanceProvider = {
    describe: async () => instance,
    isStopped: async () => stopped,
    supportsInPlace: async () => ssh,
    checkTailscaleEnrollment: async () => {
      if (!ssh) throw new Error("Pinned SSH required");
    },
    bootstrap: vi.fn(async () => ({
      tailscale_ip: "100.64.0.1",
      gpu_count: 8,
      gpu_product: "B300" as const,
      cpu: 96,
      memory_gib: 1280,
    })),
  };
  const revoke = vi.fn(async () => {});
  const dependencies: RegistrationDependencies = {
    providers: { runpod: async () => provider },
    instances: async () =>
      ({
        register: async () => ({ ...instance, id }),
      }) as unknown as InstanceService,
    hostImage: "registry/gpu-base:pinned",
    managementKey: async () => ({
      key: "private-management-key".repeat(3),
      secretId: "management-secret",
    }),
    tailscaleAuthKey: async () => ({ key: "tskey-auth-scoped", revoke }),
    enrollmentPayload: async () => payload,
    accounts: ["runpod/account", "aws/account"],
  };
  return { provider, revoke, dependencies };
};
const request = {
  provider: "runpod",
  providerInstanceId: "pod",
  resetRunningPod: false,
} as const;
describe("Kubernetes GPU enrollment", () => {
  it("prepares a running host without provider reset and returns credential-free Git inputs", async () => {
    const s = setup();
    const ready = await registerInstance(s.dependencies, request);
    expect(ready.nodeName).toBe(`gpu-${id}`);
    expect(s.provider.bootstrap).toHaveBeenCalledWith(
      instance,
      "registry/gpu-base:pinned",
      {
        instanceId: id,
        forInstall: expect.any(Function),
        onSend: expect.any(Function),
      },
      { allowReset: false },
    );
    expect(ready.kubernetes?.inventoryEntry).toMatchObject({
      instance_id: id,
      gpu_count: 8,
      cpu: 96,
      memory_gib: 1280,
    });
    expect(ready.kubernetes?.inventoryEntry.management_secret).toEqual({
      key: "management-secret",
    });
    expect(ready.kubernetes?.provider).toEqual({
      name: "runpod",
      accountId: "account",
      podId: "pod",
    });
    expect(JSON.stringify(ready)).not.toMatch(
      /private-management|private-encoded|tskey-auth/,
    );
    expect(s.revoke).toHaveBeenCalledOnce();
  });
  it.each([0, 65])(
    "checks credentials before bootstrap and sends a fresh pair after %i minutes",
    async (minutes) => {
      const s = setup();
      const first = vi.fn(async () => {});
      const second = vi.fn(async () => {});
      const issue = vi
        .fn()
        .mockResolvedValueOnce({ key: "first", revoke: first })
        .mockResolvedValueOnce({ key: "second", revoke: second });
      const clock = vi.spyOn(Date, "now").mockReturnValue(0);
      const expected = minutes ? "second" : "first";
      vi.mocked(s.provider.bootstrap).mockImplementationOnce(
        async (_, __, prepared) => {
          expect(issue).toHaveBeenCalledOnce();
          if (minutes) {
            // SSH setup failed while the initial key was still fresh.
            clock.mockReturnValue(24 * 60_000);
            expect((await prepared.forInstall()).auth_key).toBe("first");
          }
          clock.mockReturnValue(minutes * 60_000);
          const sent = await prepared.forInstall();
          expect(sent.auth_key).toBe(expected);
          expect(sent.host_bundle.url).toBe("https://example.test/" + expected);
          expect(first).toHaveBeenCalledTimes(minutes ? 1 : 0);
          prepared.onSend();
          clock.mockReturnValue((minutes + 1) * 60_000);
          expect(await prepared.forInstall()).toBe(sent);
          return {
            tailscale_ip: "100.64.0.1",
            gpu_count: 1,
            gpu_product: "L4",
            cpu: 3,
            memory_gib: 12,
          };
        },
      );
      try {
        await registerInstance(
          {
            ...s.dependencies,
            tailscaleAuthKey: issue,
            enrollmentPayload: async (_, __, ___, key) => ({
              ...payload,
              auth_key: key,
              host_bundle: {
                ...payload.host_bundle,
                url: "https://example.test/" + key,
              },
            }),
          },
          request,
        );
      } finally {
        clock.mockRestore();
      }
      expect(first).toHaveBeenCalledOnce();
      expect(second).toHaveBeenCalledTimes(minutes ? 1 : 0);
      expect(issue).toHaveBeenCalledTimes(minutes ? 2 : 1);
    },
  );

  it("renews after a failed send and revokes each key 33 minutes after its own send", async () => {
    const s = setup();
    vi.useFakeTimers();
    const second = vi.fn(async () => {});
    const issue = vi
      .fn()
      .mockResolvedValueOnce({ key: "first", revoke: s.revoke })
      .mockResolvedValueOnce({ key: "second", revoke: second });
    vi.mocked(s.provider.bootstrap).mockImplementationOnce(
      async (_, __, prepared) => {
        await new Promise((resolve) => setTimeout(resolve, 16 * 60_000));
        expect((await prepared.forInstall()).auth_key).toBe("first");
        prepared.onSend();
        await new Promise((resolve) => setTimeout(resolve, 24 * 60_000));
        const retry = await prepared.forInstall();
        expect(retry.auth_key).toBe("second");
        expect(retry.host_bundle.url).toBe("https://example.test/second");
        expect(s.revoke).not.toHaveBeenCalled();
        prepared.onSend();
        throw new Error("retry failed");
      },
    );
    try {
      const result = expect(
        registerInstance(
          {
            ...s.dependencies,
            tailscaleAuthKey: issue,
            enrollmentPayload: async (_, __, ___, key) => ({
              ...payload,
              auth_key: key,
              host_bundle: {
                ...payload.host_bundle,
                url: "https://example.test/" + key,
              },
            }),
          },
          request,
        ),
      ).rejects.toThrow("retry failed");
      await vi.advanceTimersByTimeAsync(49 * 60_000 - 1);
      expect(s.revoke).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(s.revoke).toHaveBeenCalledOnce();
      expect(second).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(24 * 60_000);
      await result;
    } finally {
      vi.useRealTimers();
    }
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it("keeps a usable pair if renewal fails and refuses it after the safe window", async () => {
    const s = setup();
    vi.useFakeTimers();
    const unused = vi.fn(async () => {});
    const issue = vi
      .fn()
      .mockResolvedValueOnce({ key: "first", revoke: s.revoke })
      .mockResolvedValue({ key: "other", revoke: unused });
    vi.mocked(s.provider.bootstrap).mockImplementationOnce(
      async (_, __, prepared) => {
        prepared.onSend();
        await new Promise((resolve) => setTimeout(resolve, 26 * 60_000));
        expect(await prepared.forInstall()).toBe(payload);
        expect(unused).toHaveBeenCalledOnce();
        expect(s.revoke).not.toHaveBeenCalled();
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        expect(prepared.onSend).toThrow("credentials too old");
        await prepared.forInstall();
        throw new Error("unexpected SSH handoff");
      },
    );
    try {
      const result = expect(
        registerInstance(
          {
            ...s.dependencies,
            tailscaleAuthKey: issue,
            enrollmentPayload: async (_, __, ___, key) => {
              if (key !== "first") throw new Error("signing failed");
              return payload;
            },
          },
          request,
        ),
      ).rejects.toThrow("signing failed");
      await vi.advanceTimersByTimeAsync(33 * 60_000);
      await result;
    } finally {
      vi.useRealTimers();
    }
    expect(unused).toHaveBeenCalledTimes(2);
    expect(s.revoke).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    "releases a refused send without shortening an earlier ambiguous hold (prior send: %s)",
    async (prior) => {
      const s = setup();
      vi.mocked(s.provider.bootstrap).mockImplementationOnce(
        async (_, __, prepared) => {
          if (prior) {
            await prepared.forInstall();
            prepared.onSend();
            await new Promise((resolve) => setTimeout(resolve, 60_000));
          }
          await prepared.forInstall();
          prepared.onSend();
          throw new EnrollmentRefusedError();
        },
      );
      vi.useFakeTimers();
      try {
        const result = expect(
          registerInstance(s.dependencies, request),
        ).rejects.toBeInstanceOf(EnrollmentRefusedError);
        if (prior) {
          await vi.advanceTimersByTimeAsync(33 * 60_000 - 1);
          expect(s.revoke).not.toHaveBeenCalled();
        }
        await vi.advanceTimersByTimeAsync(prior ? 1 : 0);
        expect(s.revoke).toHaveBeenCalledOnce();
        await result;
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("keeps a submitted key valid through promotion after SSH loss and cancellation", async () => {
    const s = setup();
    const stop = new AbortController();
    vi.mocked(s.provider.bootstrap).mockImplementationOnce(
      async (_, __, prepared) => {
        await prepared.forInstall();
        prepared.onSend();
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        await prepared.forInstall();
        prepared.onSend();
        stop.abort();
        throw new Error("transport lost");
      },
    );
    vi.useFakeTimers();
    try {
      const result = expect(
        registerInstance(s.dependencies, request, {
          signal: stop.signal,
          revocationFailed: vi.fn(),
        }),
      ).rejects.toThrow("transport lost");
      // The retry reuses the same key and needs a fresh install window.
      await vi.advanceTimersByTimeAsync(34 * 60_000 - 1);
      expect(s.revoke).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await result;
      expect(s.revoke).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up both keys if termination interrupts renewal", async () => {
    const s = setup();
    const stop = new AbortController();
    const second = vi.fn(async () => {});
    const issue = vi
      .fn()
      .mockResolvedValueOnce({ key: "first", revoke: s.revoke })
      .mockImplementationOnce(async () => {
        stop.abort();
        return { key: "second", revoke: second };
      });
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    vi.mocked(s.provider.bootstrap).mockImplementationOnce(
      async (_, __, prepared) => {
        clock.mockReturnValue(65 * 60_000);
        await prepared.forInstall();
        throw new Error("unexpected SSH handoff");
      },
    );
    try {
      await expect(
        registerInstance(
          { ...s.dependencies, tailscaleAuthKey: issue },
          request,
          { signal: stop.signal, revocationFailed: vi.fn() },
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      clock.mockRestore();
    }
    expect(s.revoke).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it("revokes the one-time key when bootstrap fails", async () => {
    const s = setup();
    vi.mocked(s.provider.bootstrap).mockRejectedValueOnce(
      new Error("GPU host refused active workloads"),
    );
    await expect(registerInstance(s.dependencies, request)).rejects.toThrow(
      "GPU host refused",
    );
    expect(s.revoke).toHaveBeenCalledOnce();
  });
  it("refuses an unpinned host before creating registration state or credentials", async () => {
    const s = setup(false, false);
    await expect(registerInstance(s.dependencies, request)).rejects.toThrow(
      "Pinned SSH",
    );
    expect(s.revoke).not.toHaveBeenCalled();
    expect(s.provider.bootstrap).not.toHaveBeenCalled();
  });
  it("requires explicit reset authorization when in-place enrollment is unavailable", async () => {
    const s = setup();
    s.provider.supportsInPlace = async () => false;
    const progress = vi.fn();
    await expect(
      registerInstance(s.dependencies, request, {
        progress,
        revocationFailed: vi.fn(),
      }),
    ).rejects.toThrow("Enroll it in place over the tailnet");
    expect(progress).toHaveBeenLastCalledWith("reset_refused");
    expect(s.provider.bootstrap).not.toHaveBeenCalled();
  });
  it("passes an explicitly authorized reset through without changing the default", async () => {
    const s = setup();
    await registerInstance(s.dependencies, {
      ...request,
      resetRunningPod: true,
    });
    expect(s.provider.bootstrap).toHaveBeenCalledWith(
      instance,
      expect.any(String),
      expect.any(Object),
      { allowReset: true },
    );
  });
  it("gives a provider its own GPU base image and every other provider the shared one", async () => {
    const providerFor = (name: string) => {
      const described = {
        ...instance,
        provider: name,
        ...(name === "aws" && {
          region: "us-east-1",
          faultDomain: "aws:us-east-1b",
        }),
      };
      const inPlace = vi.fn(async () => true);
      const provider: InstanceProvider = {
        describe: async () => described,
        isStopped: async () => false,
        supportsInPlace: inPlace,
        checkTailscaleEnrollment: async () => undefined,
        bootstrap: vi.fn(async () => ({
          tailscale_ip: "100.64.0.1",
          gpu_count: 1,
          gpu_product: "L4" as const,
          cpu: 3,
          memory_gib: 14,
        })),
      };
      return { provider, inPlace, described };
    };
    const runpod = providerFor("runpod");
    const aws = providerFor("aws");
    const dependencies: RegistrationDependencies = {
      providers: {
        runpod: async () => runpod.provider,
        aws: async () => aws.provider,
      },
      instances: async () =>
        ({
          register: async () => ({ ...instance, id }),
        }) as unknown as InstanceService,
      hostImage: "registry/gpu-base:pinned",
      hostImages: { aws: "registry/gpu-base:aws" },
      managementKey: async () => ({
        key: "private-management-key".repeat(3),
        secretId: "management-secret",
      }),
      tailscaleAuthKey: async () => ({
        key: "tskey-auth-scoped",
        revoke: async () => {},
      }),
      enrollmentPayload: async () => payload,
      accounts: ["runpod/account", "aws/account", "aws/111122223333"],
    };
    for (const [name, host, image] of [
      ["runpod", runpod, "registry/gpu-base:pinned"],
      ["aws", aws, "registry/gpu-base:aws"],
    ] as const) {
      await registerInstance(dependencies, { ...request, provider: name });
      expect(host.inPlace).toHaveBeenCalledWith("pod", image);
      expect(host.provider.bootstrap).toHaveBeenCalledWith(
        host.described,
        image,
        {
          instanceId: id,
          forInstall: expect.any(Function),
          onSend: expect.any(Function),
        },
        { allowReset: false },
      );
    }
  });
  it("returns an EC2 host's account, region, zone and instance for its GpuHost", async () => {
    const described = {
      provider: "aws",
      providerAccountId: "111122223333",
      providerInstanceId: "i-0123456789abcdef0",
      region: "us-east-1",
      faultDomain: "aws:us-east-1b",
      sku: "1x NVIDIA L4",
    };
    const s = setup();
    const aws: InstanceProvider = {
      ...s.provider,
      describe: async () => described,
    };
    const dependencies: RegistrationDependencies = {
      providers: { aws: async () => aws },
      instances: async () =>
        ({
          register: async () => ({ ...described, id }),
        }) as unknown as InstanceService,
      hostImage: "registry/gpu-base:pinned",
      managementKey: async () => ({
        key: "private-management-key".repeat(3),
        secretId: "management-secret",
      }),
      tailscaleAuthKey: async () => ({
        key: "tskey-auth-scoped",
        revoke: async () => {},
      }),
      enrollmentPayload: async () => payload,
      accounts: ["runpod/account", "aws/account", "aws/111122223333"],
    };
    const ready = await registerInstance(dependencies, {
      ...request,
      provider: "aws",
      providerInstanceId: "i-0123456789abcdef0",
    });
    expect(ready.kubernetes.provider).toEqual({
      name: "aws",
      accountId: "111122223333",
      region: "us-east-1",
      availabilityZone: "us-east-1b",
      ec2InstanceId: "i-0123456789abcdef0",
    });
  });
  it("refuses an EC2 host without a zone before touching it", async () => {
    const s = setup();
    const aws: InstanceProvider = {
      ...s.provider,
      describe: async () => ({ ...instance, provider: "aws" }),
    };
    const dependencies: RegistrationDependencies = {
      providers: { aws: async () => aws },
      instances: async () => ({}) as unknown as InstanceService,
      hostImage: "registry/gpu-base:pinned",
      managementKey: async () => ({ key: "k", secretId: "s" }),
      tailscaleAuthKey: async () => ({ key: "k", revoke: async () => {} }),
      enrollmentPayload: async () => payload,
      accounts: ["runpod/account", "aws/account", "aws/111122223333"],
    };
    await expect(
      registerInstance(dependencies, { ...request, provider: "aws" }),
    ).rejects.toThrow("has no region or availability zone");
    expect(aws.bootstrap).not.toHaveBeenCalled();
  });
  it("refuses other providers, accounts and instance IDs before enrollment", async () => {
    for (const mismatch of [
      { provider: "aws" },
      { providerAccountId: "other" },
      { providerInstanceId: "other" },
    ]) {
      const s = setup();
      s.provider.describe = async () => ({ ...instance, ...mismatch });
      await expect(
        registerInstance(s.dependencies, { ...request, resetRunningPod: true }),
      ).rejects.toThrow("unexpected host");
      expect(s.provider.bootstrap).not.toHaveBeenCalled();
    }
  });
  it("preserves inventory and reports a separate cleanup failure", async () => {
    const s = setup();
    const revocationFailed = vi.fn();
    s.revoke.mockRejectedValueOnce(new Error("private provider response"));

    const result = await registerInstance(s.dependencies, request, {
      revocationFailed,
    });
    expect(result.kubernetes.inventoryEntry.instance_id).toBe(id);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(revocationFailed).toHaveBeenCalledWith();
  });

  it.each([
    "checkTailscaleEnrollment",
    "isStopped",
    "supportsInPlace",
  ] as const)(
    "reports a reset refusal from %s before inventory or enrollment",
    async (check) => {
      const s = setup();
      const progress = vi.fn();
      const failure = new ResetRefusedError("Reset requires authorization");
      s.provider[check] = async () => {
        throw failure;
      };
      const instances = vi.spyOn(s.dependencies, "instances");
      await expect(
        registerInstance(s.dependencies, request, {
          progress,
          revocationFailed: vi.fn(),
        }),
      ).rejects.toBe(failure);
      expect(progress).toHaveBeenLastCalledWith("reset_refused");
      expect(instances).not.toHaveBeenCalled();
      expect(s.provider.bootstrap).not.toHaveBeenCalled();
    },
  );

  it("distinguishes a tailnet preflight failure from an interrupted bootstrap", async () => {
    const revocationFailed = vi.fn();
    const progress = vi.fn();
    const control = { progress, revocationFailed };
    const refused = setup(false, false);
    await expect(
      registerInstance(refused.dependencies, request, control),
    ).rejects.toThrow("Pinned SSH");
    expect(progress).toHaveBeenLastCalledWith("tailnet_preflight");

    const s = setup();
    vi.mocked(s.provider.bootstrap).mockRejectedValueOnce(
      new Error("interrupted"),
    );
    s.revoke.mockRejectedValueOnce(new Error("private"));
    await expect(
      registerInstance(s.dependencies, request, control),
    ).rejects.toThrow("interrupted");
    expect(progress).toHaveBeenLastCalledWith("host_bootstrap");
    expect(revocationFailed).toHaveBeenCalledOnce();
  });

  it("revokes a minted key and skips bootstrap when termination is requested", async () => {
    const s = setup();
    const stop = new AbortController();
    await expect(
      registerInstance(
        {
          ...s.dependencies,
          enrollmentPayload: async () => {
            stop.abort();
            return payload;
          },
        },
        request,
        { signal: stop.signal, revocationFailed: vi.fn() },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(s.provider.bootstrap).not.toHaveBeenCalled();
    expect(s.revoke).toHaveBeenCalledOnce();
  });
});
