import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MAX_UPLOADED_ADAPTER_RANK } from "@gradiated/contracts";
import { adapterProjectionShapes } from "@gradiated/contracts/adapter-shapes";

// SGLang preallocates bf16 A and B buffers for every GPU slot at the maximum
// rank, sharded across tensor-parallel ranks; CPU slots hold the same tensors.
const GPU_BUDGET_BYTES = 2 * 1024 ** 3;
const CPU_BUDGET_FRACTION = 0.1;

type Runtime = {
  model_id: string;
  adapters?: boolean;
  memory: string;
  release: { lora_enabled?: boolean };
  environment: Record<string, string>;
};

const runtimes = Object.values(
  JSON.parse(
    readFileSync(
      new URL("../../../inference/gpu/runtimes.json", import.meta.url),
      "utf8",
    ),
  ) as Record<string, Runtime>,
).filter((runtime) => runtime.release.lora_enabled);
// Trimmed from each pool model's pinned Hugging Face config.json.
const configs = JSON.parse(
  readFileSync(
    new URL("fixtures/lora-pool-configs.json", import.meta.url),
    "utf8",
  ),
) as Record<string, unknown>;

const gibibytes = (value: string) => {
  const match = /^(\d+)Gi$/.exec(value);
  if (!match) throw new Error(`Unexpected memory size ${value}`);

  return Number(match[1]) * 1024 ** 3;
};

// Under tensor parallelism, column-parallel projections replicate A and shard B;
// row-parallel projections shard A and replicate B. Unlisted projections (such as
// replicated MLA latent projections) are conservatively counted as unsharded.
const COLUMN_PARALLEL = new Set([
  "q_proj",
  "k_proj",
  "v_proj",
  "gate_proj",
  "up_proj",
  "q_b_proj",
  "kv_b_proj",
  "wq_b",
  "w1",
  "w3",
  "lm_head",
]);
const ROW_PARALLEL = new Set(["o_proj", "down_proj", "wo_b", "w2"]);

const adapterBytes = (config: unknown, rank: number, parallel = 1) => {
  const shapes = adapterProjectionShapes(config);
  if (!shapes) throw new Error("No adapter layout for this architecture.");

  let elements = 0;
  for (const [name, [output, input]] of Object.entries(shapes)) {
    const module = name.split(".").at(-1)!.split("/").at(-1)!;
    if (parallel > 1 && COLUMN_PARALLEL.has(module))
      elements += rank * (input + output / parallel);
    else if (parallel > 1 && ROW_PARALLEL.has(module))
      elements += rank * (input / parallel + output);
    else elements += rank * (output + input);
  }

  return elements * 2;
};

it("finds the LoRA pools it checks", () => {
  expect(runtimes.length).toBeGreaterThan(0);
});

it.each(runtimes.map((runtime) => [runtime.model_id, runtime] as const))(
  "%s serves the upload rank cap within its adapter memory",
  (modelId, runtime) => {
    const rank = Number(runtime.environment.LORA_MAX_RANK);
    const gpuSlots = Number(runtime.environment.LORA_GPU_SLOTS);
    const cpuSlots = Number(runtime.environment.LORA_CPU_SLOTS);
    const parallel = Number(runtime.environment.TENSOR_PARALLEL_SIZE ?? 1);
    const config = configs[runtime.environment.MODEL_ID ?? modelId];
    expect(config, `pinned config for ${modelId}`).toBeDefined();

    expect(rank).toBeGreaterThanOrEqual(MAX_UPLOADED_ADAPTER_RANK);
    expect(adapterBytes(config, rank, parallel) * gpuSlots).toBeLessThanOrEqual(
      GPU_BUDGET_BYTES,
    );
    expect(adapterBytes(config, rank) * cpuSlots).toBeLessThanOrEqual(
      gibibytes(runtime.memory) * CPU_BUDGET_FRACTION,
    );
  },
);
