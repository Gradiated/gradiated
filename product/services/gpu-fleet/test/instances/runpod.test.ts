import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ResetRefusedError } from "../../src/instances/provider.js";
import { createRunPodProvider } from "../../src/instances/runpod.js";
import {
  ENROLL_COMMAND,
  EnrollmentRefusedError,
  type RunSsh,
} from "@gradiated/gpu-hosts";
import { fakeRunPod, rtxPod, v2Pod } from "../support/runpod.js";
const image = "registry.example/gpu-base:pinned";
const inventory = {
  tailscale_ip: "100.64.0.1",
  gpu_count: 2,
  gpu_product: "RTX-PRO-6000",
  cpu: 28,
  memory_gib: 112,
};
const credentials = {
  version: 1 as const,
  instance_id: "00000000-0000-4000-8000-000000000001",
  management_token: "private_management_" + "x".repeat(24),
  auth_key: "tskey-auth-inference",
  api_endpoint: "100.64.0.1",
  host_bundle: {
    sha256: "a".repeat(64),
    base_id: "ubuntu24-cuda13-amd64-v2",
    url: "https://artifacts.example/host.tar.gz?X-Amz-Signature=private",
  },
};
const payload = {
  instanceId: credentials.instance_id,
  forInstall: async () => credentials,
  onSend: vi.fn(),
};
// What gradiated-host enroll prints for the inventory above.
const enrolled = (promotion: boolean, address = "100.64.0.1") =>
  JSON.stringify({
    version: 1,
    tailscale_ip: address,
    gpu_count: 2,
    gpu_product: "RTX-PRO-6000",
    cpu: 28,
    memory_gib: 112,
    promotion,
  });
const running = {
  ...rtxPod,
  desiredStatus: "RUNNING",
  imageName: image,
};
const patchedId = (body: unknown) =>
  (body as { env: { GRADIATED_PROVIDER_INSTANCE_ID: string } }).env
    .GRADIATED_PROVIDER_INSTANCE_ID;

const newBoot = (id: string | undefined) => ({
  Peer: {
    replacement: {
      ...bootstrapStatus(`gpu-bootstrap-${id}`).Peer.node,
      Created: new Date().toISOString(),
    },
  },
});
const setup = (pod = running) => {
  const runpod = fakeRunPod(pod);
  const run = vi.fn<RunSsh>(async () => enrolled(false));
  const provider = createRunPodProvider({
    apiKey: "private-api-key",
    fetch: runpod.fetch,
    tailnet: { run, status: async () => bootstrapStatus() },
  });
  return { runpod, run, provider };
};
describe("RunPod Kubernetes enrollment", () => {
  it("refuses a different pod ID even when a reset was confirmed", async () => {
    const s = setup();
    const instance = await s.provider.describe("pod1");
    await expect(
      s.provider.bootstrap(
        { ...instance, providerInstanceId: "pod2" },
        image,
        payload,
        { allowReset: true },
      ),
    ).rejects.toThrow("another pod");
    expect(s.runpod.calls.some((call) => call.method === "PATCH")).toBe(false);
  });
  it.each(["RUNNING", "CREATED", "UNKNOWN"])(
    "refuses %s provider reset without explicit authorization",
    async (status) => {
      const s = fakeRunPod({ ...running, desiredStatus: status });
      const provider = createRunPodProvider({
        apiKey: "key",
        fetch: s.fetch,
        tailnet: { run: vi.fn<RunSsh>(), status: async () => ({ Peer: {} }) },
      });
      await expect(
        provider.bootstrap(await provider.describe("pod1"), image, payload),
      ).rejects.toThrow("Refusing to reset");
      expect(
        s.calls.every((c) => c.method === "GET" || c.url.endsWith("/graphql")),
      ).toBe(true);
    },
  );
  it("revokes the bootstrap key without a provider update if interrupted after minting", async () => {
    const stop = new AbortController();
    const base = fakeRunPod(running);
    const revoke = vi.fn(async () => {});
    const provider = createRunPodProvider({
      apiKey: "test",
      fetch: base.fetch,
      signal: stop.signal,
      bootstrapKey: async () => {
        stop.abort();
        return { key: "test", revoke };
      },
      tailnet: { run: vi.fn(), status: async () => bootstrapStatus() },
    });
    const instance = await provider.describe("pod1");
    await expect(
      provider.bootstrap(instance, image, payload, { allowReset: true }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(revoke).toHaveBeenCalledOnce();
    expect(base.calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  const failed = {
    ...running,
    desiredStatus: "ERROR",
    lastStartedAt: "2026-03-19T12:00:00Z",
  };
  it.each([
    ["PATCH", running],
    ["start", rtxPod],
    ["reset from ERROR", failed],
    ["reset with stale ERROR on the new environment", failed],
    [
      "reset with stale ERROR after the running snapshot",
      { ...running, lastStartedAt: failed.lastStartedAt },
    ],
    [
      "reset with stale ERROR and missing start time",
      { ...failed, lastStartedAt: null },
    ],
  ] as const)(
    "lets a submitted %s finish and waits for bootstrap before revocation on cancellation",
    async (step, initial) => {
      vi.useFakeTimers();
      try {
        const stop = new AbortController();
        const base = fakeRunPod(initial);
        const revoke = vi.fn(async () => {});
        const run = vi.fn<RunSsh>();
        const old = bootstrapStatus();
        old.Peer.node.TailscaleIPs = ["100.64.0.8"];
        const status = vi
          .fn()
          .mockResolvedValueOnce({
            Peer: { prior: { ...old.Peer.node, Online: false } },
          })
          .mockResolvedValueOnce(newBoot("pod1"))
          .mockImplementation(async () =>
            bootstrapStatus(
              "gpu-bootstrap-" +
                patchedId(base.calls.find((c) => c.method === "PATCH")!.body),
            ),
          );
        const provider = createRunPodProvider({
          apiKey: "test",
          fetch: async (input, init) => {
            if (
              step !== "start"
                ? init?.method === "PATCH"
                : String(input).endsWith("/action")
            ) {
              stop.abort();
              expect(init?.signal?.aborted).toBe(false);
            }
            if (
              stop.signal.aborted &&
              init?.method === "GET" &&
              step.startsWith("reset with stale ERROR")
            ) {
              const replacement = patchedId(
                base.calls.find((c) => c.method === "PATCH")!.body,
              );
              return Response.json(
                v2Pod({
                  ...failed,
                  env: { GRADIATED_PROVIDER_INSTANCE_ID: replacement },
                }),
              );
            }
            return base.fetch(input, init);
          },
          signal: stop.signal,
          bootstrapKey: async () => ({ key: "test", revoke }),
          tailnet: { signal: stop.signal, run, status },
        });
        const instance = await provider.describe("pod1");
        const result = expect(
          provider.bootstrap(instance, image, payload, { allowReset: true }),
        ).rejects.toMatchObject({ name: "AbortError" });
        await vi.advanceTimersByTimeAsync(5000);
        expect(revoke).not.toHaveBeenCalled();
        expect(status).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(5000);
        await result;
        expect(revoke).toHaveBeenCalledOnce();
        expect(run).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([running, rtxPod])(
    "keeps the key when cancellation interrupts a status GET after replacing a $desiredStatus pod",
    async (initial) => {
      vi.useFakeTimers();
      try {
        const base = fakeRunPod(initial);
        const stop = new AbortController();
        const revoke = vi.fn(async () => {});
        const run = vi.fn<RunSsh>();
        const audit = vi.fn();
        const provider = createRunPodProvider({
          apiKey: "test",
          audit,
          signal: stop.signal,
          bootstrapKey: async () => ({ key: "test", revoke }),
          fetch: async (input, init) => {
            if (
              init?.method === "GET" &&
              base.calls.some((c) => c.method === "PATCH")
            ) {
              stop.abort();
              throw new Error("status request failed");
            }
            return base.fetch(input, init);
          },
          tailnet: {
            run,
            status: vi
              .fn()
              .mockResolvedValueOnce({ Peer: {} })
              .mockResolvedValueOnce({ Peer: {} })
              .mockImplementation(async () =>
                newBoot(
                  patchedId(base.calls.find((c) => c.method === "PATCH")!.body),
                ),
              ),
          },
        });
        const result = provider
          .bootstrap(await provider.describe("pod1"), image, payload, {
            allowReset: true,
          })
          .catch((error: unknown) => error);

        await vi.advanceTimersByTimeAsync(5000);
        expect(revoke).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(5000);
        expect(await result).toMatchObject({ name: "AbortError" });
        expect(revoke).toHaveBeenCalledOnce();
        expect(run).not.toHaveBeenCalled();
        expect(audit).toHaveBeenCalledExactlyOnceWith({
          event: "runpod_bootstrap_status_unavailable",
        });
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("reports an ambiguous ERROR once while preserving the bounded join window", async () => {
    vi.useFakeTimers();
    try {
      const revoke = vi.fn(async () => {});
      const audit = vi.fn();
      const provider = createRunPodProvider({
        apiKey: "test",
        fetch: fakeRunPod(failed).fetch,
        audit,
        bootstrapKey: async () => ({ key: "test", revoke }),
        tailnet: { run: vi.fn(), status: async () => ({ Peer: {} }) },
      });
      const result = expect(
        provider.bootstrap(await provider.describe("pod1"), image, payload, {
          allowReset: true,
        }),
      ).rejects.toThrow("GPU bootstrap did not become ready");

      await vi.advanceTimersByTimeAsync(30 * 60 * 1000 - 1000);
      expect(audit).toHaveBeenCalledExactlyOnceWith({
        event: "runpod_bootstrap_error_unconfirmed",
      });
      expect(revoke).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      await result;
      expect(revoke).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    "drops provider Tailscale overrides when resetting (mint key: %s)",
    async (mint) => {
      const base = fakeRunPod({
        ...running,
        env: {
          GRADIATED_TAILSCALE_LOGIN_SERVER: "https://example.invalid",
          GRADIATED_TAILSCALE_OTHER: "override",
          GRADIATED_TAILSCALE_BOOTSTRAP_KEY: "configured",
          GRADIATED_PROVIDER_INSTANCE_ID: "stale",
          GRADIATED_GPU_BOOTSTRAP: "obsolete",
          PUBLIC_KEY: "obsolete",
          SUPPORTED: "kept",
        },
      });
      const provider = createRunPodProvider({
        apiKey: "test",
        fetch: async (input, init) => {
          const response = await base.fetch(input, init);
          if (init?.method === "PATCH") throw new Error("synthetic stop");
          return response;
        },
        ...(mint && {
          bootstrapKey: async () => ({ key: "fresh", revoke: async () => {} }),
        }),
        tailnet: { run: vi.fn(), status: async () => ({ Peer: {} }) },
      });

      await expect(
        provider.bootstrap(await provider.describe("pod1"), image, payload, {
          allowReset: true,
        }),
      ).rejects.toThrow("synthetic stop");
      expect(base.calls.find((c) => c.method === "PATCH")?.body).toEqual({
        image,
        ports: [],
        env: {
          GRADIATED_PROVIDER_INSTANCE_ID:
            expect.stringMatching(/^[a-f0-9]{40}$/),
          GRADIATED_TAILSCALE_BOOTSTRAP_KEY: mint ? "fresh" : "configured",
          SUPPORTED: "kept",
        },
      });
    },
  );

  it("keeps a running pod's key through a stale error until its replacement joins", async () => {
    vi.useFakeTimers();
    try {
      const base = fakeRunPod({
        ...running,
        lastStartedAt: failed.lastStartedAt,
      });
      const revoke = vi.fn(async () => {});
      const run = vi.fn<RunSsh>(async () => enrolled(false));
      const audit = vi.fn();
      let reads = 0;
      const patch = () => base.calls.find((c) => c.method === "PATCH");
      const provider = createRunPodProvider({
        apiKey: "test",
        audit,
        bootstrapKey: async () => ({ key: "test", revoke }),
        fetch: async (input, init) => {
          if (init?.method === "GET" && patch() && ++reads <= 3)
            return Response.json(
              failedBoot(
                patchedId(patch()!.body),
                "ERROR",
                failed.lastStartedAt,
              ),
            );
          return base.fetch(input, init);
        },
        tailnet: {
          run,
          status: async () =>
            patch() ? newBoot(patchedId(patch()!.body)) : { Peer: {} },
          releaseName: async () => 0,
          claimName: async () => "100.64.1.2",
        },
      });
      const result = provider
        .bootstrap(await provider.describe("pod1"), image, payload, {
          allowReset: true,
        })
        .catch((error: unknown) => error);

      await vi.advanceTimersByTimeAsync(29_000);
      expect(revoke).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledExactlyOnceWith({
        event: "runpod_bootstrap_error_unconfirmed",
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await result).toEqual(inventory);
      expect(run).toHaveBeenCalledOnce();
      expect(revoke).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    "waits for the replacement peer and stops on a definitive response (refused: %s)",
    async (refused) => {
      vi.useFakeTimers();
      try {
        const base = fakeRunPod(running);
        const old = bootstrapStatus();
        old.Peer.node.TailscaleIPs = ["100.64.0.8"];
        const status = vi
          .fn()
          .mockResolvedValueOnce({ Peer: {} })
          .mockResolvedValueOnce({
            Peer: {
              node: {
                ...old.Peer.node,
                Created: new Date(Date.now() - 60000).toISOString(),
              },
            },
          })
          .mockResolvedValueOnce(old)
          .mockResolvedValueOnce({
            Peer: { node: { ...old.Peer.node, Created: "invalid" } },
          })
          .mockImplementationOnce(async () => newBoot("pod1"))
          .mockImplementation(async () => {
            const peer = newBoot(
              patchedId(base.calls.find((c) => c.method === "PATCH")!.body),
            );
            peer.Peer.replacement.Created = new Date(
              Date.now() - 120000,
            ).toISOString();
            return peer;
          });
        const run = vi.fn<RunSsh>(async () => enrolled(false));
        const revoke = vi.fn(async () => {});
        const provider = createRunPodProvider({
          apiKey: "test",
          fetch: base.fetch,
          signal: new AbortController().signal,
          bootstrapKey: async () => ({ key: "test", revoke }),
          tailnet: {
            run,
            status,
            releaseName: async () => 0,
            claimName: async () => "100.64.1.2",
          },
        });
        if (refused) run.mockRejectedValueOnce(new EnrollmentRefusedError());
        const result = provider.bootstrap(
          await provider.describe("pod1"),
          image,
          payload,
          {
            allowReset: true,
          },
        );
        const outcome = refused
          ? expect(result).rejects.toBeInstanceOf(EnrollmentRefusedError)
          : expect(result).resolves.toEqual(inventory);
        await vi.advanceTimersByTimeAsync(35000);
        expect(run).not.toHaveBeenCalled();
        expect(revoke).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(5000);
        await outcome;
        expect(run).toHaveBeenCalledOnce();
        expect(run.mock.calls[0]![0].host).toBe("100.64.0.9");
        expect(revoke).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([false, true])(
    "starts a stopped pod without public SSH (stale peer: %s)",
    async (stale) => {
      const old = bootstrapStatus();
      old.Peer.node.TailscaleIPs = ["100.64.0.8"];
      const s = setup();
      let started = false;
      let bootId: string | undefined;
      let firstPoll = true;
      const fetch = vi.fn(
        async (input: string | URL | Request, init?: RequestInit) => {
          const method = init?.method ?? "GET";
          if (String(input).endsWith("/graphql"))
            return Response.json({
              data: {
                pod: { consumerUserId: "user_1", machineId: "machine1" },
              },
            });
          if (method === "PATCH")
            bootId = patchedId(JSON.parse(String(init?.body)));
          if (String(input).endsWith("/action")) started = true;
          return new Response(
            JSON.stringify(
              method === "GET"
                ? v2Pod({
                    ...running,
                    desiredStatus: started ? "RUNNING" : "EXITED",
                  })
                : {},
            ),
          );
        },
      );
      const revoke = vi.fn(async () => {});
      const bootstrapKey = vi.fn(async () => ({
        key: "tskey-auth-bootstrap",
        revoke,
      }));
      const provider = createRunPodProvider({
        apiKey: "key",
        fetch,
        bootstrapKey,
        tailnet: {
          run: s.run,
          status: async () => {
            if (!started)
              return stale
                ? {
                    Peer: {
                      node: { ...old.Peer.node, sshHostKeys: [] },
                      stale: old.Peer.node,
                    },
                  }
                : { Peer: {} };
            if (firstPoll && stale) {
              firstPoll = false;
              return {
                Peer: {
                  node: {
                    ...old.Peer.node,
                    HostName: "gpu-bootstrap-" + bootId,
                    Created: new Date().toISOString(),
                  },
                },
              };
            }
            return newBoot(bootId);
          },
          releaseName: async () => 0,
          claimName: async () => "100.64.1.2",
        },
      });
      vi.useFakeTimers();
      try {
        await provider.checkTailscaleEnrollment("pod1");
        const result = provider.bootstrap(
          await provider.describe("pod1"),
          image,
          payload,
        );
        await vi.advanceTimersByTimeAsync(5000);
        if (stale) {
          expect(s.run).not.toHaveBeenCalled();
          expect(revoke).not.toHaveBeenCalled();
        }
        await vi.advanceTimersByTimeAsync(5000);
        await result;
      } finally {
        vi.useRealTimers();
      }
      expect(s.run).toHaveBeenCalledOnce();
      expect(s.run.mock.calls[0]![0].host).toBe("100.64.0.9");
      const patch = fetch.mock.calls.find(
        ([, init]) => init?.method === "PATCH",
      )![1]!;
      expect(bootstrapKey).toHaveBeenCalledWith("pod1");
      expect(JSON.parse(String(patch.body))).toEqual({
        image: image,
        ports: [],
        env: {
          GRADIATED_TAILSCALE_BOOTSTRAP_KEY: "tskey-auth-bootstrap",
          GRADIATED_PROVIDER_INSTANCE_ID:
            expect.stringMatching(/^[a-z0-9]{40}$/),
        },
      });
      expect(
        fetch.mock.calls.some(([url]) => String(url).endsWith("/action")),
      ).toBe(true);
      expect(revoke).toHaveBeenCalledOnce();
    },
  );

  const failedBoot = (
    replacement: string,
    status: string,
    lastStartedAt: string | null = "2026-03-19T13:00:00Z",
  ) =>
    v2Pod({
      ...running,
      desiredStatus: status,
      lastStartedAt,
      env: { GRADIATED_PROVIDER_INSTANCE_ID: replacement },
    });

  it.each(["ERROR", "TERMINATED"])(
    "ends cancellation observation when a reset reaches %s",
    async (status) => {
      vi.useFakeTimers();
      try {
        const stop = new AbortController();
        const base = fakeRunPod({
          ...running,
          lastStartedAt: failed.lastStartedAt,
        });
        const revoke = vi.fn(async () => {});
        const run = vi.fn<RunSsh>();
        const provider = createRunPodProvider({
          apiKey: "test",
          signal: stop.signal,
          bootstrapKey: async () => ({ key: "test", revoke }),
          tailnet: { run, status: async () => ({ Peer: {} }) },
          fetch: async (input, init) => {
            if (init?.method === "PATCH") stop.abort();
            else if (stop.signal.aborted)
              return Response.json(
                failedBoot(
                  patchedId(base.calls.find((c) => c.method === "PATCH")!.body),
                  status,
                ),
              );
            return base.fetch(input, init);
          },
        });
        const result = expect(
          provider.bootstrap(await provider.describe("pod1"), image, payload, {
            allowReset: true,
          }),
        ).rejects.toMatchObject({ name: "AbortError" });
        await vi.advanceTimersByTimeAsync(1000);
        expect(revoke).toHaveBeenCalledOnce();
        expect(run).not.toHaveBeenCalled();
        await result;
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    ["ERROR", "ERROR", "2026-03-19T13:00:00Z"],
    ["TERMINATED", "RUNNING", null],
    ["ERROR", "EXITED", null],
    ["ERROR", "RUNNING", "2026-03-19T13:00:00Z"],
  ] as const)(
    "stops bootstrap polling on %s after replacing %s with start time %s",
    async (status, initial, lastStartedAt) => {
      const base = fakeRunPod({
        ...running,
        desiredStatus: initial,
        lastStartedAt: initial === "EXITED" ? null : failed.lastStartedAt,
      });
      const revoke = vi.fn(async () => {});
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const patch = base.calls.find((c) => c.method === "PATCH");
        if ((init?.method ?? "GET") === "GET" && patch)
          return Response.json(
            failedBoot(patchedId(patch.body), status, lastStartedAt),
          );
        return base.fetch(input, init);
      };
      const provider = createRunPodProvider({
        apiKey: "key",
        fetch,
        bootstrapKey: async () => ({ key: "test", revoke }),
        tailnet: { run: vi.fn<RunSsh>(), status: async () => ({ Peer: {} }) },
      });

      vi.useFakeTimers();
      try {
        const result = provider
          .bootstrap(await provider.describe("pod1"), image, payload, {
            allowReset: true,
          })
          .catch((error: unknown) => error);

        await vi.advanceTimersByTimeAsync(1000);
        expect(revoke).toHaveBeenCalledOnce();
        expect(await result).toEqual(
          new Error(`GPU bootstrap failed: pod is ${status}`),
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("revokes the bootstrap key when the reset fails, and records a failed revocation", async () => {
    const s = setup();
    const revoke = vi.fn(async () => {
      throw new Error("Tailscale key revocation returned 500");
    });
    const audit = vi.fn();
    const provider = createRunPodProvider({
      apiKey: "key",
      fetch: (async (input, init) =>
        init?.method === "PATCH"
          ? new Response("", { status: 500 })
          : s.runpod.fetch(input, init)) as typeof globalThis.fetch,
      bootstrapKey: async () => ({ key: "tskey-auth-bootstrap", revoke }),
      audit,
      tailnet: { run: s.run, status: async () => ({ Peer: {} }) },
    });
    await expect(
      provider.bootstrap(await provider.describe("pod1"), image, payload, {
        allowReset: true,
      }),
    ).rejects.toThrow("RunPod PATCH /pods/pod1 failed: 500");
    expect(revoke).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith({
      event: "tailscale_bootstrap_key_revocation_failed",
      provider_instance_id: "pod1",
    });
  });
  it("redacts provider failure bodies that could echo bootstrap credentials", async () => {
    const s = setup();
    const fetch = (async (input, init) =>
      init?.method === "PATCH"
        ? new Response("private-bootstrap-material", { status: 500 })
        : s.runpod.fetch(input, init)) as typeof globalThis.fetch;
    const provider = createRunPodProvider({
      apiKey: "key",
      fetch,
      tailnet: { run: s.run, status: async () => bootstrapStatus() },
    });
    await expect(
      provider.bootstrap(await provider.describe("pod1"), image, payload, {
        allowReset: true,
      }),
    ).rejects.toThrow("RunPod PATCH /pods/pod1 failed: 500");
    await expect(
      provider.bootstrap(await provider.describe("pod1"), image, payload, {
        allowReset: true,
      }),
    ).rejects.not.toThrow("private-bootstrap-material");
  });
});

const bootstrapStatus = (hostName = "gpu-bootstrap-pod1") => ({
  Peer: {
    node: {
      HostName: hostName,
      TailscaleIPs: ["100.64.0.9", "fd7a::9"],
      Tags: ["tag:gpu-bootstrap"],
      Online: true,
      sshHostKeys: ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHN5bnRoZXRpYw=="],
    },
  },
});

describe("RunPod tailnet enrollment", () => {
  const v5 = running;
  const tailnetSetup = (statuses: unknown[], signal?: AbortSignal) => {
    const runpod = fakeRunPod(v5);
    const status = vi.fn(
      async () =>
        (statuses.length > 1 ? statuses.shift() : statuses[0]) as never,
    );
    const run = vi.fn<RunSsh>(async () => enrolled(true, "100.64.0.9"));
    const releaseName = vi.fn(async () => 1);
    const claimName = vi.fn(async () => "100.64.1.2");
    const provider = createRunPodProvider({
      apiKey: "private-api-key",
      fetch: runpod.fetch,
      ...(signal && { signal }),
      tailnet: {
        ...(signal && { signal }),
        run,
        status,
        releaseName,
        claimName,
        promotionTimeoutMs: 300,
        promotionPollMs: 10,
      },
    });
    return { runpod, run, status, releaseName, claimName, provider };
  };

  it("resumes the replacement in place without targeting the original pod name", async () => {
    const prefix = createHash("sha256")
      .update("pod1")
      .digest("hex")
      .slice(0, 16);
    const id = prefix + "a".repeat(24);
    const runpod = fakeRunPod({
      ...running,
      env: { GRADIATED_PROVIDER_INSTANCE_ID: id },
    });
    const run = vi.fn<RunSsh>(async () => enrolled(false));
    const status = vi
      .fn()
      .mockResolvedValueOnce(bootstrapStatus())
      .mockImplementation(async () => newBoot(id));
    const provider = createRunPodProvider({
      apiKey: "test",
      fetch: runpod.fetch,
      tailnet: {
        run,
        status,
        releaseName: async () => 0,
        claimName: async () => "100.64.1.2",
      },
    });

    await expect(provider.checkTailscaleEnrollment("pod1")).rejects.toThrow(
      ResetRefusedError,
    );
    await provider.checkTailscaleEnrollment("pod1");
    const instance = await provider.describe("pod1");
    expect(instance.providerInstanceId).toBe("pod1");
    await provider.bootstrap(instance, image, payload);
    expect(run).toHaveBeenCalledOnce();
    expect(
      runpod.calls.some(
        (c) => c.method === "PATCH" || c.url.endsWith("/action"),
      ),
    ).toBe(false);
  });

  it("rejects a bootstrap name copied from another pod", async () => {
    const other =
      createHash("sha256").update("pod2").digest("hex").slice(0, 16) +
      "b".repeat(24);
    const provider = createRunPodProvider({
      apiKey: "test",
      fetch: fakeRunPod({
        ...running,
        env: { GRADIATED_PROVIDER_INSTANCE_ID: other },
      }).fetch,
      tailnet: { run: vi.fn(), status: async () => newBoot(other) },
    });
    await expect(provider.checkTailscaleEnrollment("pod1")).rejects.toThrow(
      "Unexpected RunPod bootstrap identity",
    );
  });

  it("finishes promotion if interrupted as enrollment succeeds", async () => {
    const stop = new AbortController();
    const s = tailnetSetup(
      [bootstrapStatus(), bootstrapStatus(), { Peer: {} }],
      stop.signal,
    );
    s.run.mockImplementationOnce(async () => {
      stop.abort();
      return enrolled(true, "100.64.0.9");
    });
    await expect(
      s.provider.bootstrap(await s.provider.describe("pod1"), image, payload),
    ).resolves.toEqual({ ...inventory, tailscale_ip: "100.64.1.2" });
    expect(s.claimName).toHaveBeenCalledOnce();
  });

  it("enrolls a bootstrap pod over Tailscale SSH without public SSH or provider changes", async () => {
    const s = tailnetSetup([
      bootstrapStatus(),
      bootstrapStatus(),
      bootstrapStatus(),
      bootstrapStatus(),
      bootstrapStatus(),
      { Peer: {} },
    ]);
    await expect(
      s.provider.checkTailscaleEnrollment("pod1"),
    ).resolves.toBeUndefined();
    const instanceId = credentials.instance_id;
    await expect(
      s.provider.bootstrap(await s.provider.describe("pod1"), image, payload),
    ).resolves.toEqual({ ...inventory, tailscale_ip: "100.64.1.2" });
    expect(s.releaseName).toHaveBeenCalledWith(instanceId);
    expect(s.releaseName.mock.invocationCallOrder[0]).toBeLessThan(
      s.run.mock.invocationCallOrder.at(-1)!,
    );
    expect(s.claimName).toHaveBeenCalledWith(instanceId, expect.any(Date));
    expect(
      s.runpod.calls.every(
        (c) => c.method === "GET" || c.url.endsWith("/graphql"),
      ),
    ).toBe(true);
    const [target, command, input] = s.run.mock.calls.at(-1)!;
    expect(target.host).toBe("100.64.0.9");
    expect(target.port).toBe(22);
    expect([target.hostKeySha256].flat()).toHaveLength(1);
    expect(command).toBe(ENROLL_COMMAND);
    expect(JSON.parse(input!)).toEqual(credentials);
  });

  it("keeps looking up the promoted address until the new device is listed", async () => {
    const s = tailnetSetup([
      bootstrapStatus(),
      bootstrapStatus(),
      bootstrapStatus(),
      bootstrapStatus(),
      { Peer: {} },
    ]);
    s.claimName
      .mockRejectedValueOnce(new Error("no new tag:gpu-inference device"))
      .mockResolvedValueOnce("100.64.1.3");
    await expect(
      s.provider.bootstrap(await s.provider.describe("pod1"), image, payload),
    ).resolves.toEqual({ ...inventory, tailscale_ip: "100.64.1.3" });
    expect(s.claimName).toHaveBeenCalledTimes(2);
  });

  it("fails if the pod does not re-authenticate as an inference host", async () => {
    const s = tailnetSetup([bootstrapStatus()]);
    await expect(
      s.provider.bootstrap(await s.provider.describe("pod1"), image, payload),
    ).rejects.toThrow("did not re-authenticate");
  });

  it("requires the pod in the tailnet when no legacy public SSH is configured", async () => {
    const s = tailnetSetup([{ Peer: {} }]);
    await expect(
      s.provider.checkTailscaleEnrollment("pod1"),
    ).rejects.toBeInstanceOf(ResetRefusedError);
    await expect(s.provider.checkTailscaleEnrollment("pod1")).rejects.toThrow(
      "gpu-bootstrap-pod1 online in the tailnet",
    );
    await expect(s.provider.supportsInPlace!("pod1", image)).resolves.toBe(
      false,
    );
  });

  it("lets an authorized reset re-image a pod that is not in the tailnet", async () => {
    const provider = (minting: boolean) =>
      createRunPodProvider({
        apiKey: "key",
        fetch: fakeRunPod(v5).fetch,
        ...(minting && {
          bootstrapKey: async () => ({
            key: "tskey-auth-bootstrap",
            revoke: async () => {},
          }),
        }),
        tailnet: { run: vi.fn<RunSsh>(), status: async () => ({ Peer: {} }) },
      });
    await expect(
      provider(true).checkTailscaleEnrollment("pod1", { allowReset: true }),
    ).resolves.toBeUndefined();
    await expect(
      provider(true).checkTailscaleEnrollment("pod1"),
    ).rejects.toThrow("authorized reset");
    await expect(
      provider(false).checkTailscaleEnrollment("pod1", { allowReset: true }),
    ).rejects.toThrow("authorized reset");
  });

  it("lets a stopped v5 pod start before it joins the tailnet", async () => {
    const stopped = (env: Record<string, string>) =>
      createRunPodProvider({
        apiKey: "key",
        fetch: fakeRunPod({ ...v5, desiredStatus: "EXITED", env }).fetch,
        tailnet: { run: vi.fn<RunSsh>(), status: async () => ({ Peer: {} }) },
      });
    await expect(
      stopped({
        GRADIATED_TAILSCALE_BOOTSTRAP_KEY:
          "{{ RUNPOD_SECRET_gradiated_tailscale_bootstrap }}",
      }).checkTailscaleEnrollment("pod1"),
    ).resolves.toBeUndefined();
    await expect(
      stopped({ PUBLIC_KEY: "ssh-ed25519 debug" }).checkTailscaleEnrollment(
        "pod1",
      ),
    ).rejects.toThrow("online in the tailnet");
  });

  it("refuses an unenrolled pod on another image", async () => {
    const runpod = fakeRunPod({
      ...v5,
      imageName: "registry.example/other:tag",
    });
    const provider = createRunPodProvider({
      apiKey: "key",
      fetch: runpod.fetch,
      tailnet: { run: vi.fn<RunSsh>(), status: async () => bootstrapStatus() },
    });
    await expect(provider.supportsInPlace!("pod1", image)).rejects.toThrow(
      "approved base image",
    );
  });
});
