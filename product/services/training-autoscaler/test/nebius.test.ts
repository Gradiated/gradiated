import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";

import { renderCloudInit } from "../src/cloud-init.js";
import {
  AUTOSCALE_PURPOSE_LABEL,
  createNebiusClient,
  NebiusCapacityError,
} from "../src/nebius.js";

const makeTestCredentials = () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return {
    "subject-credentials": {
      type: "JWT",
      alg: "RS256",
      "private-key": privateKey,
      kid: "key-test",
      iss: "sa-test",
      sub: "sa-test",
    },
  };
};

describe("Nebius REST client", () => {
  it("lists only grad-autoscale-worker VMs and ignores standing prod-training VMs", async () => {
    const creds = makeTestCredentials();
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/token/exchange")) {
        return new Response(
          JSON.stringify({ access_token: "tok-1", expires_in: 3600 }),
          { status: 200 },
        );
      }
      if (url.includes("/compute/v1/instances")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                metadata: {
                  id: "vm-standing",
                  name: "grad-worker-us-h200-1",
                  createdAt: "2026-11-30T17:46:08Z",
                  labels: { purpose: "prod-training", service: "grad-worker" },
                },
                status: { state: "RUNNING" },
              },
              {
                metadata: {
                  id: "vm-burst-1",
                  name: "grad-worker-h200-burst-abcd",
                  createdAt: "2026-12-10T12:00:00Z",
                  labels: {
                    purpose: AUTOSCALE_PURPOSE_LABEL,
                    "lease-id": "lease-1",
                  },
                },
                status: { state: "RUNNING" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const client = createNebiusClient({
      credentials: async () => creds,
      projects: { "us-central1": "proj-us" },
      fetchImpl: fetchMock,
    });

    const { vms, failedRegions } = await client.listBurstInstances([
      "us-central1",
    ]);
    expect(failedRegions).toEqual([]);
    expect(vms).toHaveLength(1);
    expect(vms[0]).toMatchObject({
      id: "vm-burst-1",
      name: "grad-worker-h200-burst-abcd",
      region: "us-central1",
      leaseId: "lease-1",
    });
  });

  it("throws NebiusCapacityError on quota or capacity exhaustion", async () => {
    const creds = makeTestCredentials();
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/token/exchange")) {
        return new Response(
          JSON.stringify({ access_token: "tok-1", expires_in: 3600 }),
          { status: 200 },
        );
      }
      if (url.includes("/vpc/v1/subnets")) {
        return new Response(
          JSON.stringify({ items: [{ metadata: { id: "subnet-1" } }] }),
          { status: 200 },
        );
      }
      if (url.includes("/compute/v1/instances")) {
        return new Response(
          JSON.stringify({
            message: "RESOURCE_EXHAUSTED: insufficient GPU capacity",
          }),
          { status: 400 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const client = createNebiusClient({
      credentials: async () => creds,
      projects: { "us-central1": "proj-us" },
      fetchImpl: fetchMock,
    });

    await expect(
      client.createBurstInstance({
        name: "grad-worker-h200-burst-1234",
        region: "us-central1",
        leaseId: "lease-1",
        platform: "gpu-h200-sxm",
        preset: "1gpu-16vcpu-200gb",
        diskGib: 500,
        imageFamily: "ubuntu24.04-cuda13.0",
        cloudInitUserData: "#!/bin/bash\n",
      }),
    ).rejects.toBeInstanceOf(NebiusCapacityError);
  });
});

describe("renderCloudInit", () => {
  it("renders valid docker run without embedding gradwt_ token or blank continuation lines", () => {
    const script = renderCloudInit({
      workerId: "grad-worker-h200-burst-1234",
      tailscaleAuthKey: "tskey-auth-1",
      bootstrapUrl: "http://training-autoscaler.tail186117.ts.net",
      bootstrapProof: {
        workerId: "grad-worker-h200-burst-1234",
        leaseId: "lease-1",
        expiresAtMs: 1_700_000_000_000,
        signature: "sig-test",
      },
      gradServerUrl: "http://grad.tail186117.ts.net",
      trainerImage: "docker.io/gradiated/grad-trainer:0.2.0-alpha.26-gpu",
      workerKinds: ["train", "trainer"],
      maxVmAgeSeconds: 86400,
    });
    expect(script.startsWith("#cloud-config\n")).toBe(true);
    expect(script).toContain("tailscale ip -4 'training-autoscaler'");
    expect(script).toContain("tailscale ip -4 'grad'");
    expect(script).toContain(
      "--auth-key=file:/run/gradiated/tailscale-auth-key",
    );
    expect(script).toContain("nvidia-ctk runtime configure --runtime=docker");
    expect(script).toContain("HF_HOME=/var/cache/grad-models");
    expect(script).toContain("TMPDIR=/var/tmp/grad-scratch");
    expect(script).toContain("GRAD_WORKDIR=/var/tmp/grad-scratch");
    expect(script).toContain("GRAD_MAX_JOBS=1");
    expect(script).toContain("RestartSec=1");
    expect(script).toContain("StartLimitIntervalSec=0");
    expect(script).toContain("chown 10001:10001 /var/lib/grad/worker.token");
    expect(script).toContain("169.254.169.254");
    expect(script).toContain("/v1/bootstrap");
    expect(script).toContain("claim-deadline");
    expect(script).not.toContain("gradwt_");
    expect(script).not.toContain("exec docker run");
    expect(script).not.toContain("GRAD_MODELS_MIRROR");
    expect(script).not.toContain("\\\n\n  -v /var/lib/grad/worker.token");
  });
});
