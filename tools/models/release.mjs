import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  createReadStream,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import { awsDigest, plan } from "../images/images.mjs";

export const shared = [
  ".github/workflows/model-deployment.yml",
  "product/inference/.dockerignore",
  "product/inference/bundles/build.hcl",
  "product/inference/bundles/package.sh",
  "product/inference/images/gpu-base/base-id",
  "tools/models/release.mjs",
];
// One Dockerfile builds every Qwen3.5 training base; the bundle's name picks the model.
export const qwen35Bundles = [
  "qwen35-08b-sglang",
  "qwen35-2b-sglang",
  "qwen35-4b-sglang",
  "qwen35-9b-sglang",
  "qwen38-27b-sglang",
];
const qwen35Inputs = [
  "product/inference/bundles/qwen35-sglang",
  "product/inference/runtimes/qwen35-sglang",
  "product/inference/runtimes/glm-sglang/launch.py",
  "product/inference/runtimes/glm-sglang/service.py",
  "product/inference/runtimes/glm/warmup-supervisor.py",
  "product/inference/runtimes/energy",
  "product/inference/bundles/glm-5-3-flash-sglang/requirements.txt",
  "product/inference/bundles/glm-5-3-flash-sglang/patches",
  "product/inference/bundles/glm-5-3-flash-sglang/patches.json",
  "product/inference/bundles/glm-5-3-flash-sglang/apply-patches.py",
  "product/inference/bundles/glm-5-3-flash-sglang/smg-build-requirements.txt",
  "product/inference/bundles/glm-5-3-flash-sglang/smg-patches.json",
  "product/inference/bundles/glm-5-3-flash-sglang/smg-lora",
  "product/inference/lora",
];
export const bundles = {
  host: [
    "product/inference/bundles/host",
    "product/inference/CMakeLists.txt",
    "product/inference/desmond",
    "product/inference/engine",
    "product/inference/gpu/host-agent.py",
    "product/inference/gpu/host_state.py",
    "product/inference/gpu/host_bundle.py",
    "product/inference/gpu/supervise.py",
    "product/inference/gpu/fetch-runtime.sh",
    "product/inference/gpu/download-runtime.py",
    "product/inference/runtime-launcher",
    "tools/virtual-kubelet/host_agent_test.py",
    "tools/virtual-kubelet/host_state_test.py",
  ],
  "glm-5-3-flash-sglang": [
    "product/inference/bundles/glm-5-3-flash-sglang",
    "product/inference/runtimes/glm-sglang",
    "product/inference/runtimes/glm/warmup-supervisor.py",
    "product/inference/runtimes/energy",
    "product/inference/lora",
  ],
  "kimi-k31-pro": [
    "product/inference/bundles/kimi-k31-pro",
    "product/inference/runtimes/kimi-k31",
    "product/inference/runtimes/glm/warmup-supervisor.py",
    "product/inference/runtimes/energy",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-build-requirements.txt",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-patches.json",
    "product/inference/bundles/glm-5-3-flash-sglang/apply-patches.py",
    "product/inference/bundles/glm-5-3-flash-sglang/patches/smg_refused_upload.patch",
    "product/inference/bundles/glm-5-3-flash-sglang/patches/smg_build_marker.patch",
  ],
  "deepseek-v4-1-flash-sglang": [
    "product/inference/bundles/deepseek-v4-1-flash-sglang",
    "product/inference/runtimes/deepseek-sglang",
    "product/inference/runtimes/glm-sglang/launch.py",
    "product/inference/runtimes/glm-sglang/service.py",
    "product/inference/runtimes/glm-sglang/artifact-cache.py",
    "product/inference/runtimes/glm-sglang/autotune-seed.py",
    "product/inference/runtimes/glm/warmup-supervisor.py",
    "product/inference/runtimes/energy",
    "product/inference/bundles/glm-5-3-flash-sglang/requirements.txt",
    "product/inference/bundles/glm-5-3-flash-sglang/patches",
    "product/inference/bundles/glm-5-3-flash-sglang/patches.json",
    "product/inference/bundles/glm-5-3-flash-sglang/apply-patches.py",
    "product/inference/bundles/glm-5-3-flash-sglang/artifacts.json",
    "product/inference/bundles/glm-5-3-flash-sglang/fetch-artifacts.py",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-build-requirements.txt",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-patches.json",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-lora",
    "product/inference/bundles/glm-5-3-flash-sglang/jit-cache-requirements.txt",
    "product/inference/lora",
  ],
  "qwen3-8b-sglang": [
    "product/inference/bundles/qwen3-8b-sglang",
    "product/inference/runtimes/qwen3-sglang",
    "product/inference/runtimes/glm-sglang/launch.py",
    "product/inference/runtimes/glm-sglang/service.py",
    "product/inference/runtimes/glm-sglang/artifact-cache.py",
    "product/inference/runtimes/glm/warmup-supervisor.py",
    "product/inference/runtimes/energy",
    "product/inference/bundles/glm-5-3-flash-sglang/requirements.txt",
    "product/inference/bundles/glm-5-3-flash-sglang/patches",
    "product/inference/bundles/glm-5-3-flash-sglang/patches.json",
    "product/inference/bundles/glm-5-3-flash-sglang/apply-patches.py",
    "product/inference/bundles/glm-5-3-flash-sglang/artifacts.json",
    "product/inference/bundles/glm-5-3-flash-sglang/fetch-artifacts.py",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-build-requirements.txt",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-patches.json",
    "product/inference/bundles/glm-5-3-flash-sglang/smg-lora",
    "product/inference/bundles/glm-5-3-flash-sglang/jit-cache-requirements.txt",
    "product/inference/lora",
  ],
  ...Object.fromEntries(qwen35Bundles.map((bundle) => [bundle, qwen35Inputs])),
  "decider-27b": [
    "product/inference/bundles/decider-27b",
    "product/inference/runtimes/decider",
    "product/inference/runtimes/kev/adapter.py",
  ],
  "linden-1-sglang": [
    "product/inference/bundles/linden-1-sglang",
    "product/inference/runtimes/linden",
    "product/inference/runtimes/kev/adapter.py",
    "product/inference/runtimes/glm-sglang/artifact-cache.py",
  ],
  "kev-9b": [
    "product/inference/bundles/kev-9b",
    "product/inference/runtimes/kev/adapter.py",
  ],
  "router-1": [
    "product/inference/bundles/router-1",
    "product/inference/runtimes/router",
    "product/inference/runtimes/kev/adapter.py",
    "product/inference/lora/artifacts.py",
    "product/inference/lora/grants.py",
  ],
  "jevk5-sglang": [
    "product/inference/bundles/jevk5-sglang",
    "product/inference/runtimes/jevk5",
    "product/inference/runtimes/posthog/posthog_common.py",
    "product/inference/runtimes/kev/adapter.py",
    "product/inference/bundles/linden-1-sglang/requirements.txt",
    "product/inference/bundles/linden-1-sglang/jit-cache-requirements.txt",
  ],
  "jeeves-sglang": [
    "product/inference/bundles/jeeves-sglang",
    "product/inference/runtimes/jeeves",
    "product/inference/runtimes/posthog/posthog_common.py",
    "product/inference/runtimes/kev/adapter.py",
    "product/inference/bundles/linden-1-sglang/requirements.txt",
    "product/inference/bundles/linden-1-sglang/jit-cache-requirements.txt",
  ],
};
export const inputDigest = (baseImage, tree) => {
  if (!/@sha256:[0-9a-f]{64}$/.test(baseImage))
    throw new Error("A pinned base image is required");
  return createHash("sha256")
    .update(JSON.stringify({ baseImage, tree }))
    .digest("hex");
};
export const manifest = ({
  source,
  baseImage,
  baseId,
  digest,
  bucket,
  bundle,
}) => {
  if (!/^[0-9a-f]{40}$/.test(source))
    throw new Error("Invalid source revision");
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid bundle digest");
  if (!/^[a-z0-9][a-z0-9.-]+$/.test(bucket))
    throw new Error("Invalid artifact bucket");
  inputDigest(baseImage, "");
  if (!/^[a-zA-Z0-9._-]+$/.test(baseId)) throw new Error("Invalid base ID");
  if (bundle !== undefined && !Object.hasOwn(bundles, bundle))
    throw new Error("Unknown bundle type");
  return {
    ...(bundle === undefined ? {} : { bundle }),
    ...(bundle === "host" ? { bootstrapVersion: 1 } : {}),
    ...(bundle === "glm-5-3-flash-sglang"
      ? { runtimeProfiles: ["b300-pcp2", "h200-tp2", "b200-pcp2"] }
      : {}),
    ...(bundle === "kimi-k31-pro" ? { runtimeProfiles: ["b300-tp8"] } : {}),
    ...(bundle === "deepseek-v4-1-flash-sglang"
      ? { runtimeProfiles: ["b300-tp4"] }
      : {}),
    ...(bundle === "qwen3-8b-sglang" ? { runtimeProfiles: ["b300-tp1"] } : {}),
    ...(qwen35Bundles.includes(bundle) ? { runtimeProfiles: ["h200-tp1"] } : {}),
    source,
    baseImage,
    baseId,
    sha256: digest,
    url: `s3::https://${bucket}.s3.us-east-1.amazonaws.com/bundles/sha256/${digest}.tar.gz`,
  };
};
const aws = (...args) => execFileSync("aws", args, { encoding: "utf8" });
const output = (key, value) =>
  appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
const fileDigest = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};

export const releaseKey = (bundle, source, baseImage, root = process.cwd()) => {
  if (!Object.hasOwn(bundles, bundle))
    throw new Error(`Unknown bundle ${bundle}`);
  if (!/^[0-9a-f]{40}$/.test(source))
    throw new Error("Invalid source revision");
  const tree = execFileSync(
    "git",
    ["ls-tree", "-r", source, "--", ...shared, ...bundles[bundle]],
    { encoding: "utf8", cwd: root },
  );
  return `releases/${bundle}/${inputDigest(baseImage, tree)}.json`;
};
const readRelease = (bucket, key) => {
  const result = spawnSync("aws", ["s3", "cp", `s3://${bucket}/${key}`, "-"], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status === 0) return result.stdout;
  if (/\(404\)|Not Found|does not exist/.test(result.stderr)) return null;
  throw new Error(`Release lookup failed: ${result.stderr}`);
};
const publishedBase = (source, account) => {
  if (!/^[0-9]{12}$/.test(account)) throw new Error("Invalid AWS account");
  const [{ repository, tag }] = plan(["gpu-base"], source).include;
  const digest = awsDigest(repository, tag);
  return (
    digest &&
    `${account}.dkr.ecr.us-east-1.amazonaws.com/${repository}@${digest}`
  );
};

const main = async () => {
  const [command, bundle, source, ...rest] = process.argv.slice(2);
  if (command === "list") {
    console.log(JSON.stringify(Object.keys(bundles)));
  } else if (command === "resolve") {
    const [bucket, account] = rest;
    const baseImage = publishedBase(source, account);
    const release =
      baseImage && readRelease(bucket, releaseKey(bundle, source, baseImage));
    if (release) process.stdout.write(JSON.stringify(JSON.parse(release)));
  } else if (command === "lookup") {
    const [baseImage, bucket] = rest;
    const release = readRelease(bucket, releaseKey(bundle, source, baseImage));
    output("exists", String(release !== null));
    if (release) {
      mkdirSync("model-release", { recursive: true });
      writeFileSync("model-release/release.json", release);
    }
  } else if (command === "publish") {
    const [baseImage, bucket] = rest;
    const key = releaseKey(bundle, source, baseImage);
    const digest = await fileDigest("model-release/runtime.tar.gz");
    const release = manifest({
      bundle,
      source,
      baseImage,
      bucket,
      digest,
      baseId: readFileSync(
        "product/inference/images/gpu-base/base-id",
        "utf8",
      ).trim(),
    });
    writeFileSync(
      "model-release/release.json",
      JSON.stringify(release, null, 2) + "\n",
    );
    // Publish the archive first. A release record never points to a pending upload.
    aws(
      "s3",
      "cp",
      "model-release/runtime.tar.gz",
      `s3://${bucket}/bundles/sha256/${digest}.tar.gz`,
      "--only-show-errors",
    );
    aws(
      "s3",
      "cp",
      "model-release/release.json",
      `s3://${bucket}/${key}`,
      "--only-show-errors",
    );
  } else {
    throw new Error("Expected list, resolve, lookup or publish");
  }
};
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
