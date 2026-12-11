import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bundles, qwen35Bundles } from "./release.mjs";
import { bundlesToVerify, workflowRequiresVerification } from "./verify-inputs.mjs";

const every = Object.keys(bundles);

test("base and shared packaging changes verify every bundle", () => {
  for (const path of [
    "product/inference/images/gpu-base/Dockerfile",
    "product/inference/.dockerignore",
    "product/inference/bundles/package.sh",
    "product/inference/bundles/build.hcl",
    ".github/workflows/model-deployment.yml",
  ])
    assert.deepEqual(bundlesToVerify([path]), every, path);
});

test("trigger-only edits keep verification scoped to actual runtime inputs", () => {
  const before = readFileSync(".github/workflows/model-deployment.yml", "utf8");
  const after = before.replace("    paths:\n", "    paths:\n      - product/inference/new-runtime/**\n");
  assert.equal(workflowRequiresVerification(before, after), false);
  assert.deepEqual(bundlesToVerify([
    ".github/workflows/model-deployment.yml",
    "product/inference/runtimes/energy/middleware.py",
  ], { triggerOnly: true }), [
    "glm-5-3-flash-sglang", "kimi-k31-pro", "deepseek-v4-1-flash-sglang", "qwen3-8b-sglang", ...qwen35Bundles,
  ]);
  assert.deepEqual(bundlesToVerify([".github/workflows/model-deployment.yml"], { triggerOnly: true }), []);
});

test("job changes and unknown workflow layouts require full verification", () => {
  const before = readFileSync(".github/workflows/model-deployment.yml", "utf8");
  for (const after of [
    before.replace("timeout-minutes: 90", "timeout-minutes: 60"),
    before.replace("contents: read", "contents: write"),
    before.replace("node tools/models/verify-inputs.mjs", "node tools/models/other.mjs"),
    "on: [invalid",
  ]) assert.equal(workflowRequiresVerification(before, after), true);
  assert.equal(workflowRequiresVerification("", before), true);
});

test("trigger anchors that change job inputs still require verification", () => {
  const before = 'on:\n  push: &runner ubuntu-24.04\njobs:\n  checks:\n    runs-on: *runner\n';
  assert.equal(workflowRequiresVerification(before, before.replace('ubuntu-24.04', 'ubuntu-22.04')), true);
});

test("job value types and aliased trigger types are preserved", () => {
  for (const before of [
    'on: push\njobs:\n  checks:\n    strategy:\n      matrix:\n        flag: [false]\n',
    'on:\n  push: &flag false\njobs:\n  checks:\n    strategy:\n      matrix:\n        flag: [*flag]\n',
  ]) {
    assert.equal(workflowRequiresVerification(before, before.replace('false', '"false"')), true);
    assert.equal(workflowRequiresVerification(before, before.replace('false', '0')), true);
  }
});
test("a bundle's own inputs verify only that bundle", () => {
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/kev/adapter.py"]),
    ["decider-27b", "linden-1-sglang", "kev-9b", "router-1", "jevk5-sglang", "jeeves-sglang"],
  );
  assert.deepEqual(bundlesToVerify(["product/inference/lora/manager.py"]), [
    "glm-5-3-flash-sglang",
    "deepseek-v4-1-flash-sglang",
    "qwen3-8b-sglang",
    ...qwen35Bundles,
  ]);
});
test("router runtime changes verify only its bundle", () => {
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/router/service.py"]), ["router-1"]);
  assert.deepEqual(bundlesToVerify(["product/inference/lora/grants.py"]), [
    "glm-5-3-flash-sglang",
    "deepseek-v4-1-flash-sglang",
    "qwen3-8b-sglang",
    ...qwen35Bundles,
    "router-1",
  ]);
});
test("Decider runtime changes verify its isolated bundle", () => {
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/decider/service.py"]), ["decider-27b"]);
});
test("linden-1 runtime changes verify only its bundle", () => {
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/linden/service.py"]), ["linden-1-sglang"]);
});
test("PostHog decision runtimes verify their own bundles, and linden-1's lock verifies all three", () => {
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/jevk5/service.py"]), ["jevk5-sglang"]);
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/jeeves/jeeves_sglang/model.py"]), ["jeeves-sglang"]);
  assert.deepEqual(bundlesToVerify(["product/inference/runtimes/posthog/posthog_common.py"]), [
    "jevk5-sglang",
    "jeeves-sglang",
  ]);
  assert.deepEqual(bundlesToVerify(["product/inference/bundles/linden-1-sglang/requirements.txt"]), [
    "linden-1-sglang",
    "jevk5-sglang",
    "jeeves-sglang",
  ]);
});

test("docs, tests, GLM and release tooling verify nothing", () => {
  assert.deepEqual(
    bundlesToVerify([
      "product/inference/images/gpu-base/README.md",
      "product/inference/runtimes/kev/test_http.py",
      "product/inference/bundles/kev-9b-extra/Dockerfile",
      "tools/models/release.mjs",
      "infra/bootstrap/github-oidc/main.tf",
    ]),
    [],
  );
});
test("every bundle has a verification target", () => {
  const build = readFileSync("product/inference/bundles/build.hcl", "utf8");
  for (const bundle of every)
    assert.match(build, new RegExp(`target "verify-${bundle}"`), bundle);
});

test("GPU launcher changes verify only the host bundle", () => {
  assert.deepEqual(
    bundlesToVerify(["product/inference/gpu/supervise.py"]).sort(),
    ["host"],
  );
});

test("host agent and staging changes verify only the host bundle", () => {
  for (const path of [
    "product/inference/gpu/host-agent.py",
    "product/inference/runtime-launcher/supervise.cpp",
    "product/inference/gpu/download-runtime.py",
  ])
    assert.deepEqual(bundlesToVerify([path]), ["host"]);
});

test("SGLang GLM bundle and helper changes verify only that runtime", () => {
  for (const input of [
    "product/inference/bundles/glm-5-3-flash-sglang/entrypoint",
    "product/inference/runtimes/glm-sglang/config.py",
  ]) {
    assert.deepEqual(bundlesToVerify([input]), ["glm-5-3-flash-sglang"]);
  }
});

test("shared SGLang build and service changes verify GLM, DeepSeek and Qwen3", () => {
  for (const input of [
    "product/inference/runtimes/glm-sglang/service.py",
    "product/inference/bundles/glm-5-3-flash-sglang/patches.json",
    "product/inference/lora/loader.py",
  ]) {
    assert.deepEqual(bundlesToVerify([input]).sort(), [
      "deepseek-v4-1-flash-sglang",
      "glm-5-3-flash-sglang",
      "qwen3-8b-sglang",
      ...qwen35Bundles,
    ]);
  }
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/deepseek-sglang/config.py"]),
    ["deepseek-v4-1-flash-sglang"],
  );
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/qwen3-sglang/config.py"]),
    ["qwen3-8b-sglang"],
  );
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/qwen35-sglang/config.py"]),
    qwen35Bundles,
  );
});

test("shared warmup changes verify GLM and Kimi runtimes", () => {
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/glm/warmup-supervisor.py"]),
    ["glm-5-3-flash-sglang", "kimi-k31-pro", "deepseek-v4-1-flash-sglang", "qwen3-8b-sglang", ...qwen35Bundles],
  );
});

test("Kimi changes verify its isolated runtime and shared SMG fixes verify both users", () => {
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/kimi-k31/config.py"]),
    ["kimi-k31-pro"],
  );
  assert.deepEqual(
    bundlesToVerify([
      "product/inference/bundles/glm-5-3-flash-sglang/smg-patches.json",
    ]),
    ["glm-5-3-flash-sglang", "kimi-k31-pro", "deepseek-v4-1-flash-sglang", "qwen3-8b-sglang", ...qwen35Bundles],
  );
});


test("shared energy attribution changes verify all SGLang bundles", () => {
  assert.deepEqual(
    bundlesToVerify(["product/inference/runtimes/energy/middleware.py"]),
    ["glm-5-3-flash-sglang", "kimi-k31-pro", "deepseek-v4-1-flash-sglang", "qwen3-8b-sglang", ...qwen35Bundles],
  );
});
