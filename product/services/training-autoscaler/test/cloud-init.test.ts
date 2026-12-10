import assert from "node:assert/strict";
import test from "node:test";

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

  assert.match(userData, /HF_XET_HIGH_PERFORMANCE=1/);
  assert.match(userData, /d\.get\("hf_token",""\)/);
  assert.match(userData, /\/var\/lib\/grad\/hf\.token/);
  assert.match(userData, /HF_TOKEN_PATH=\/var\/lib\/grad\/hf\.token/);
  assert.match(userData, /chmod 0400 \/var\/lib\/grad\/hf\.token/);
  // Never embed any HF token directly in cloud-init user-data
  assert.doesNotMatch(userData, /hf_/);
});
