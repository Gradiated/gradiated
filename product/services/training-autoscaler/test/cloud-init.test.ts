import { expect, test } from "vitest";

import { renderCloudInit } from "../src/cloud-init.js";

test("renderCloudInit enables fast parallel HF downloads and optional hf_token bootstrap", () => {
  const userData = renderCloudInit({
    workerId: "grad-worker-h200-burst-abc12345",
    tailscaleAuthKey: "tskey-auth-test",
    bootstrapUrl: "http://training-autoscaler.tail186117.ts.net",
    bootstrapProof: {
      workerId: "grad-worker-h200-burst-abc12345",
      leaseId: "lease-1",
      expiresAtMs: 1_800_000_000_000,
      signature: "sig-test",
    },
    gradServerUrl: "http://grad.tail186117.ts.net",
    trainerImage: "docker.io/gradiated/grad-trainer:0.2.0-alpha.26-gpu",
    workerKinds: ["train", "trainer"],
    maxVmAgeSeconds: 86_400,
  });

  expect(userData).toMatch(/HF_XET_HIGH_PERFORMANCE=1/);
  expect(userData).toMatch(/d\.get\("hf_token",""\)/);
  expect(userData).toMatch(/\/var\/lib\/grad\/hf\.token/);
  expect(userData).toMatch(/HF_TOKEN_PATH=\/var\/lib\/grad\/hf\.token/);
  expect(userData).toMatch(
    /umask 077 && printf '%s' "\$HF_TOK" > \/var\/lib\/grad\/hf\.token/,
  );
  expect(userData).toMatch(/chmod 0400 \/var\/lib\/grad\/hf\.token/);
  // Never embed any HF token value directly in cloud-init user-data
  expect(userData).not.toMatch(/hf_[A-Za-z0-9]{10,}/);
});
