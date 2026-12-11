import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { createBootstrapStore } from "../src/bootstrap.js";
import {
  NebiusCapacityError,
  type BurstVm,
  type NebiusClient,
} from "../src/nebius.js";
import { createReconciler } from "../src/reconcile.js";
import {
  createRunPodClient,
  RUNPOD_H100_GPU_ID,
  RUNPOD_H200_GPU_ID,
  RunPodCapacityError,
  type RunPodClient,
} from "../src/runpod.js";
import {
  buildRunPodEnv,
  renderRunPodDockerArgs,
} from "../src/runpod-entrypoint.js";

describe("createRunPodClient", () => {
  it("lists only autoscaler-managed pods and filters out user pods", async () => {
    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            myself: {
              pods: [
                {
                  id: "pod-manual",
                  name: "efficient_moccasin_rattlesnake",
                  desiredStatus: "RUNNING",
                  env: ["FOO=bar"],
                  machine: { dataCenterId: "EUR-IS-1", gpuDisplayName: "B300" },
                },
                {
                  id: "pod-prefix-only",
                  name: "grad-worker-manual-test",
                  desiredStatus: "RUNNING",
                  env: [],
                  machine: {
                    dataCenterId: "US-TX-4",
                    gpuDisplayName: "H200 SXM",
                  },
                },
                {
                  id: "pod-h200",
                  name: "grad-worker-h200-runpod-burst-a1b2c3d4",
                  desiredStatus: "RUNNING",
                  env: [
                    "GRAD_AUTOSCALER_MANAGED=true",
                    "GRAD_LEASE_ID=lease-1",
                    "GRAD_GPU_MEMORY_GB=141",
                    "GRAD_PLATFORM=NVIDIA H200",
                    "GRAD_CREATED_AT_MS=1700000000000",
                  ],
                  machine: {
                    dataCenterId: "US-TX-4",
                    gpuDisplayName: "H200 SXM",
                  },
                },
                {
                  id: "pod-exited",
                  name: "grad-worker-h100-runpod-burst-deadbeef",
                  desiredStatus: "EXITED",
                  env: [
                    "GRAD_AUTOSCALER_MANAGED=true",
                    "GRAD_LEASE_ID=lease-2",
                    "GRAD_GPU_MEMORY_GB=80",
                    "GRAD_PLATFORM=NVIDIA H100 80GB HBM3",
                    "GRAD_CREATED_AT_MS=1700000001000",
                  ],
                  machine: {
                    dataCenterId: "EU-FR-1",
                    gpuDisplayName: "H100 SXM",
                  },
                },
              ],
            },
          },
        }),
        { status: 200 },
      );

    const client = createRunPodClient({
      apiKey: async () => "rp-test-key",
      allowedDcPrefixes: ["US-", "EU-", "EUR-"],
      fetchImpl: fetchMock,
    });

    const vms = await client.listBurstPods();
    expect(vms).toEqual([
      {
        id: "pod-h200",
        name: "grad-worker-h200-runpod-burst-a1b2c3d4",
        region: "runpod:US-TX-4",
        state: "RUNNING",
        createdAtMs: 1700000000000,
        provider: "runpod",
        leaseId: "lease-1",
        platform: "NVIDIA H200",
        gpuMemoryGb: 141,
      },
      {
        id: "pod-exited",
        name: "grad-worker-h100-runpod-burst-deadbeef",
        region: "runpod:EU-FR-1",
        state: "ERROR",
        createdAtMs: 1700000001000,
        provider: "runpod",
        leaseId: "lease-2",
        platform: "NVIDIA H100 80GB HBM3",
        gpuMemoryGb: 80,
      },
    ]);
  });

  it("filters available datacenters to US/EU prefixes and sorts by stock rank", async () => {
    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            dataCenters: [
              {
                id: "AP-JP-1",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "High",
                    available: true,
                  },
                ],
              },
              {
                id: "CA-MTL-3",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "High",
                    available: true,
                  },
                ],
              },
              {
                id: "US-TX-4",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "Low",
                    available: true,
                  },
                ],
              },
              {
                id: "EU-FR-1",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "High",
                    available: true,
                  },
                ],
              },
              {
                id: "EUR-IS-2",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "Medium",
                    available: true,
                  },
                ],
              },
              {
                id: "US-GA-2",
                gpuAvailability: [
                  {
                    gpuTypeId: RUNPOD_H200_GPU_ID,
                    stockStatus: "Low",
                    available: false,
                  },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      );

    const client = createRunPodClient({
      apiKey: async () => "rp-test-key",
      allowedDcPrefixes: ["US-", "EU-", "EUR-"],
      fetchImpl: fetchMock,
    });

    const dcs = await client.listAvailableDatacenters(RUNPOD_H200_GPU_ID);
    expect(dcs).toEqual(["EU-FR-1", "EUR-IS-2", "US-TX-4"]);
  });

  it("enforces SECURE cloud on create and classifies supply errors as RunPodCapacityError", async () => {
    let capturedBody: Record<string, unknown> | undefined;
    const fetchMock: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          errors: [{ message: "There are no available instances of this GPU" }],
        }),
        { status: 200 },
      );
    };

    const client = createRunPodClient({
      apiKey: async () => "rp-test-key",
      allowedDcPrefixes: ["US-", "EU-", "EUR-"],
      fetchImpl: fetchMock,
    });

    await expect(
      client.createBurstPod({
        name: "grad-worker-h200-runpod-burst-1234",
        dataCenterId: "US-TX-4",
        gpuTypeId: RUNPOD_H200_GPU_ID,
        gpuMemoryGb: 141,
        imageName: "docker.io/gradiated/grad-trainer:test",
        containerDiskGib: 300,
        dockerArgs: "bash -lc 'echo ok'",
        env: [],
      }),
    ).rejects.toBeInstanceOf(RunPodCapacityError);

    const vars = capturedBody?.variables as { input: Record<string, unknown> };
    expect(vars.input.cloudType).toBe("SECURE");
    expect(vars.input.gpuCount).toBe(1);
    expect(vars.input.volumeInGb).toBe(0);
    expect(vars.input.dataCenterId).toBe("US-TX-4");
  });
});

describe("renderRunPodDockerArgs", () => {
  it("uses non-login bash -c, resolves *.ts.net via tailscale ip -4, routes http:// via HTTP_PROXY, and keeps HF_TOKEN absent", () => {
    const args = renderRunPodDockerArgs({
      workerId: "grad-worker-h200-runpod-burst-abcd",
      bootstrapUrl: "http://training-autoscaler.tail186117.ts.net",
      gradServerUrl: "http://grad.tail186117.ts.net",
      workerKinds: ["train", "trainer"],
      maxVmAgeSeconds: 3600,
    });
    expect(args.startsWith("bash -c ")).toBe(true);
    expect(args).toContain("command -v grad-trainer");
    expect(args).toContain("--tun=userspace-networking");
    expect(args).toContain("--outbound-http-proxy-listen=127.0.0.1:1055");
    expect(args).toContain("ip -4");
    expect(args).toContain("HTTP_PROXY=http://127.0.0.1:1055");
    expect(args).toContain("unset HTTPS_PROXY https_proxy");
    expect(args).toContain("HF_XET_HIGH_PERFORMANCE=1");
    expect(args).toContain('HF_ENDPOINT="${BOOTSTRAP_URL}/hf"');
    expect(args).not.toContain("HF_TOKEN");
    // Verify the outer bash command and inner script both parse cleanly.
    execFileSync("bash", ["-n", "-c", args]);

    const env = buildRunPodEnv({
      leaseId: "lease-xyz",
      gpuMemoryGb: 141,
      platform: RUNPOD_H200_GPU_ID,
      createdAtMs: 1700000000000,
      tailscaleAuthKey: "tskey-auth-test",
      bootstrapProof: {
        workerId: "grad-worker-h200-runpod-burst-abcd",
        leaseId: "lease-xyz",
        expiresAtMs: 1700001800000,
        signature: "sig",
      },
    });
    const proofEntry = env.find((e) => e.key === "GRAD_BOOTSTRAP_PROOF");
    expect(JSON.parse(proofEntry!.value)).toEqual({
      worker_id: "grad-worker-h200-runpod-burst-abcd",
      lease_id: "lease-xyz",
      expires_at_ms: 1700001800000,
      signature: "sig",
    });
  });
});

describe("reconciler multi-provider spillover (Nebius H200 -> RunPod H200 -> Nebius H100 -> RunPod H100)", () => {
  it("spills across providers in H200-first order and terminates RunPod pods via runpod.terminatePod", async () => {
    const attempts: string[] = [];
    const nebiusDeleted: string[] = [];
    const runpodTerminated: string[] = [];

    const nebius: NebiusClient = {
      async listBurstInstances() {
        return { vms: [], failedRegions: [] };
      },
      async createBurstInstance(input) {
        attempts.push(`nebius:${input.region}:${input.platform}`);
        throw new NebiusCapacityError(input.region, 503, "out of stock");
      },
      async deleteInstance(id) {
        nebiusDeleted.push(id);
      },
    };

    const runpod: RunPodClient = {
      async listBurstPods() {
        return [];
      },
      async listAvailableDatacenters(gpuTypeId) {
        return gpuTypeId === RUNPOD_H200_GPU_ID ? ["US-TX-4"] : ["EU-FR-1"];
      },
      async createBurstPod(input) {
        attempts.push(`runpod:${input.dataCenterId}:${input.gpuTypeId}`);
        if (input.gpuTypeId === RUNPOD_H200_GPU_ID) {
          throw new RunPodCapacityError(
            `runpod:${input.dataCenterId}`,
            "no supply",
          );
        }
        return { id: "rp-pod-1" };
      },
      async terminatePod(id) {
        runpodTerminated.push(id);
      },
    };

    const grad = {
      async mintWorkerToken() {
        return { token: "tok", expiresAt: "2026-12-12T00:00:00Z" };
      },
      async revokeWorkerToken() {},
    };
    const tailscale = {
      async mintEphemeralAuthKey() {
        return "tskey-auth-ephemeral";
      },
    };
    let now = 10_000_000;
    const bootstrap = createBootstrapStore({
      grad,
      signingSecret: async () => "test-secret",
      workerKinds: ["train"],
      gpuMemoryGb: 141,
      maxVmAgeMs: 24 * 60 * 60 * 1000,
      now: () => now,
    });

    const reconciler = createReconciler(
      {
        standingWorkers: 1,
        maxBurst: 10,
        maxLaunchesPerTick: 1,
        regions: ["us-central1"],
        idleCooldownMs: 60_000,
        bootTimeoutMs: 600_000,
        maxVmAgeMs: 24 * 60 * 60 * 1000,
        platform: "gpu-h200-sxm",
        preset: "1gpu-16vcpu-200gb",
        gpuMemoryGb: 141,
        tiers: [
          {
            provider: "nebius",
            platform: "gpu-h200-sxm",
            preset: "1gpu-16vcpu-200gb",
            gpuMemoryGb: 141,
          },
          {
            provider: "runpod",
            platform: RUNPOD_H200_GPU_ID,
            preset: "1gpu",
            gpuMemoryGb: 141,
          },
          {
            provider: "nebius",
            platform: "gpu-h100-sxm",
            preset: "1gpu-16vcpu-200gb",
            gpuMemoryGb: 80,
          },
          {
            provider: "runpod",
            platform: RUNPOD_H100_GPU_ID,
            preset: "1gpu",
            gpuMemoryGb: 80,
          },
        ],
        diskGib: 1000,
        runpodContainerDiskGib: 300,
        imageFamily: "ubuntu24.04-cuda13.0",
        bootstrapUrl: "http://training-autoscaler.tail186117.ts.net",
        gradServerUrl: "http://grad.tail186117.ts.net",
        trainerImage: "docker.io/gradiated/grad-trainer:test",
        workerKinds: ["train"],
        tailscaleTags: ["tag:grad-worker"],
        postRevokeConfirmMs: 0,
      },
      { nebius, runpod, grad, tailscale, bootstrap, now: () => now },
    );

    const res = await reconciler.reconcile(
      {
        queued: 1,
        open: 2,
        workerPhases: new Map([["grad-worker-us-h200-1", "running"]]),
      },
      [],
    );

    expect(attempts).toEqual([
      "nebius:us-central1:gpu-h200-sxm",
      `runpod:US-TX-4:${RUNPOD_H200_GPU_ID}`,
      "nebius:us-central1:gpu-h100-sxm",
      `runpod:EU-FR-1:${RUNPOD_H100_GPU_ID}`,
    ]);
    expect(res.launched).toHaveLength(1);
    expect(res.launched[0]?.region).toBe("runpod:EU-FR-1");

    // Now verify idle teardown terminates via runpod.terminatePod, not nebius.deleteInstance.
    const rpVm: BurstVm = {
      id: "rp-pod-1",
      name: res.launched[0]!.name,
      region: "runpod:EU-FR-1",
      state: "RUNNING",
      createdAtMs: now,
      provider: "runpod",
      leaseId: "lease-rp-1",
      gpuMemoryGb: 80,
    };
    const idleDemand = {
      queued: 0,
      open: 0,
      workerPhases: new Map([[`${rpVm.name}-abc123`, "idle"]]),
    };
    await reconciler.reconcile(idleDemand, [rpVm]);
    now += 61_000;
    const teardown = await reconciler.reconcile(idleDemand, [rpVm]);
    expect(teardown.deleted).toHaveLength(1);
    expect(runpodTerminated).toEqual(["rp-pod-1"]);
    expect(nebiusDeleted).toEqual([]);
  });
});
