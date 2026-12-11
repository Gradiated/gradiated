import { expect, test } from "vitest";

import { renderCloudInit } from "../src/cloud-init.js";

test("renderCloudInit configures HF_XET_HIGH_PERFORMANCE and read-only HF_ENDPOINT proxy without any HF token on VM", () => {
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
  expect(userData).toMatch(/\/var\/lib\/grad\/hf-endpoint/);
  expect(userData).toMatch(/HF_ENDPOINT=\$\{HF_EP\}/);
  expect(userData).not.toMatch(/hf\.token/);
  expect(userData).not.toMatch(/HF_TOKEN_PATH/);
});

test("renderCloudInit persists Triton, vLLM, FlashInfer, and Inductor kernel caches on /var/cache/grad-models across GRAD_MAX_JOBS=1 restarts", () => {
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
    trainerImage: "docker.io/gradiated/grad-trainer:0.2.0-alpha.27-gpu",
    workerKinds: ["train", "trainer"],
    maxVmAgeSeconds: 86_400,
  });

  expect(userData).toMatch(/-e HF_HOME=\/var\/cache\/grad-models/);
  expect(userData).toMatch(
    /-e TRITON_CACHE_DIR=\/var\/cache\/grad-models\/triton/,
  );
  expect(userData).toMatch(
    /-e VLLM_CACHE_ROOT=\/var\/cache\/grad-models\/vllm/,
  );
  expect(userData).toMatch(
    /-e FLASHINFER_WORKSPACE_BASE=\/var\/cache\/grad-models\/flashinfer/,
  );
  expect(userData).toMatch(
    /-e TORCHINDUCTOR_CACHE_DIR=\/var\/cache\/grad-models\/inductor/,
  );
  expect(userData).toMatch(/chmod -R a\+rwX \/var\/cache\/grad-models/);
  expect(userData).not.toMatch(/\/var\/cache\/grad-models\/inductor \|\| true/);

  // Kernel cache subdirs must be created after the NVMe empty-dir mount check
  // so mounting NVMe onto /var/cache/grad-models is not skipped.
  const mountCheckIdx = userData.indexOf("ls -A /var/cache/grad-models");
  const subdirCreateIdx = userData.indexOf(
    "install -d -m 0755 /var/cache/grad-models/triton",
  );
  expect(mountCheckIdx).toBeGreaterThan(-1);
  expect(subdirCreateIdx).toBeGreaterThan(mountCheckIdx);
});
