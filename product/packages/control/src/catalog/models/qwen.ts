import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import type { CatalogModelInput } from "../service.js";

// grad's training bases, served by our own pools (pool ID = model ID) at the
// revisions MODEL_CATALOG pins for training, so the LoRAs trained on them run
// here too and bill at their base's price.
const CONTEXT_TOKENS = 32_768;

type QwenModel = {
  id: string;
  description: string;
  released_at: string;
  /** Nano-USD per token, so 100 is $0.10 per million tokens. */
  price: { input: number; cachedInput: number; output: number };
  /** reasoning_effort levels the chat template takes; without them it is only on or off. */
  efforts?: { supported: string[]; default: string };
  defaults: { temperature: number; top_p: number; top_k?: number };
};

const qwenModel = ({
  id,
  description,
  released_at,
  price,
  efforts,
  defaults,
}: QwenModel) =>
  ({
    id,
    // The proxy knows hosted models by lowercase name, and grad names its bases
    // in lowercase.
    aliases: [id.toLowerCase()],
    name: modelDisplayName(id),
    status: "unavailable",
    type: "chat",
    openrouterModelId: null,
    properties: {
      description,
      released_at,
      hugging_face_id: id,
      quantization: "bf16",
      tokenizer: "Qwen3",
      input_modalities: [
        {
          type: "text",
          supported_inputs: {
            max_context_length: { value: CONTEXT_TOKENS, unit: "token" },
          },
          pricing: [
            { type: "prompt", unit: "token", cost: price.input },
            { type: "cached_prompt", unit: "token", cost: price.cachedInput },
          ],
        },
      ],
      output_modalities: [
        {
          type: "text",
          max_length: { value: CONTEXT_TOKENS, unit: "token" },
          default_length: { value: 4_096, unit: "token" },
          streaming: true,
          supported_parameters: {
            temperature: { type: "range", min: 0, max: 2 },
            top_p: { type: "range", min: 0, max: 1 },
            // -1 turns it off.
            // SGLang refuses 0; leaving top_k out turns the filter off.
            top_k: { type: "integer", min: 1, max: 100_000 },
            min_p: { type: "range", min: 0, max: 1 },
            seed: { type: "integer", min: 0, max: Number.MAX_SAFE_INTEGER },
            frequency_penalty: { type: "range", min: -2, max: 2 },
            presence_penalty: { type: "range", min: -2, max: 2 },
            repetition_penalty: { type: "range", min: 0, max: 2 },
            stop: { type: "unknown" },
            tools: { type: "unknown" },
            tool_choice: { type: "unknown" },
            parallel_tool_calls: { type: "boolean" },
            response_format: { type: "unknown" },
            reasoning: { type: "unknown" },
            // The template rejects any other level.
            ...(efforts && {
              reasoning_effort: { type: "enum", values: efforts.supported },
            }),
            // enable_thinking turns reasoning on or off.
            chat_template_kwargs: { type: "unknown" },
          },
          pricing: [
            { type: "completion", unit: "token", cost: price.output },
            { type: "internal_reasoning", unit: "token", cost: price.output },
          ],
        },
      ],
      default_parameters: {
        ...defaults,
        frequency_penalty: 0,
        presence_penalty: 0,
      },
      ...(efforts && {
        reasoning: {
          supported_efforts: efforts.supported,
          default_effort: efforts.default,
        },
      }),
    },
  }) satisfies CatalogModelInput;

// Qwen3.5 publishes no generation_config.json, so the runtime's sampling
// defaults apply.
const qwen35Model = (
  id: string,
  description: string,
  [input, output]: [input: number, output: number],
) =>
  qwenModel({
    id,
    description,
    released_at: "2026-03-02T00:00:00.000Z",
    price: { input, cachedInput: input, output },
    defaults: { temperature: 1, top_p: 1 },
  });

export const createQwenModelConfigurations = () => [
  qwen35Model(
    "Qwen/Qwen3.5-0.8B",
    "Qwen3.5 0.8B is Qwen's smallest chat and tool-use model; it answers without reasoning unless asked to reason.",
    [20, 30],
  ),
  qwen35Model(
    "Qwen/Qwen3.5-2B",
    "Qwen3.5 2B is a small chat and tool-use model from Qwen; it answers without reasoning unless asked to reason.",
    [30, 50],
  ),
  qwen35Model(
    "Qwen/Qwen3.5-4B",
    "Qwen3.5 4B is a small reasoning and tool-use model from Qwen.",
    [50, 80],
  ),
  qwen35Model(
    "Qwen/Qwen3.5-9B",
    "Qwen3.5 9B is a compact reasoning and tool-use model from Qwen.",
    [100, 150],
  ),
  qwenModel({
    id: "Qwen/Qwen3.8-27B",
    description:
      "Qwen3.8 27B is a dense reasoning and tool-use model from Qwen for coding and agents.",
    released_at: "2026-08-14T00:00:00.000Z",
    price: { input: 40, cachedInput: 20, output: 2_300 },
    efforts: {
      supported: ["none", "low", "medium", "xhigh"],
      default: "xhigh",
    },
    // generation_config.json.
    defaults: { temperature: 1, top_p: 0.95, top_k: 20 },
  }),
];
