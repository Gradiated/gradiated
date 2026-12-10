import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import type { CatalogModelInput } from "../service.js";

export const glm54ModelId = "z-ai/glm-5.4";

// Weights and tokenizer are unpublished: the gateway serves only through its
// fallback routes, and count-tokens answers model_unavailable rather than guess.
// Prices match GLM-5.3, at or above Baseten's GLM-5.4 rates.
export const createGlm54ModelConfiguration = () =>
  ({
    id: glm54ModelId,
    name: modelDisplayName(glm54ModelId),
    status: "available",
    type: "chat",
    // Checked 2026-12-10: OpenRouter lists this exact ID. No Hugging Face ID yet.
    openrouterModelId: "z-ai/glm-5.4",
    properties: {
      description:
        "GLM-5.4 is Z.AI's Loop Transformer flagship for coding, reasoning and tool use",
      released_at: "2026-12-02T00:00:00.000Z",
      hugging_face_id: null,
      quantization: null,
      tokenizer: "GLM",
      input_modalities: [
        {
          type: "text",
          supported_inputs: {
            // Baseten lists 1M context and 128K output (checked 2026-12-10).
            max_context_length: { value: 1_048_576, unit: "token" },
          },
          pricing: [
            { type: "prompt", unit: "token", cost: 1_400 },
            { type: "cached_prompt", unit: "token", cost: 260 },
          ],
        },
      ],
      output_modalities: [
        {
          type: "text",
          max_length: { value: 131_072, unit: "token" },
          default_length: { value: 4_096, unit: "token" },
          streaming: true,
          supported_parameters: {
            temperature: { type: "range", min: 0, max: 2 },
            top_p: { type: "range", min: 0, max: 1 },
            seed: { type: "integer", min: 0, max: Number.MAX_SAFE_INTEGER },
            frequency_penalty: { type: "range", min: -2, max: 2 },
            presence_penalty: { type: "range", min: -2, max: 2 },
            stop: { type: "unknown" },
            tools: { type: "unknown" },
            tool_choice: { type: "unknown" },
            parallel_tool_calls: { type: "boolean" },
            reasoning: { type: "unknown" },
            reasoning_effort: { type: "enum", values: ["low", "high", "max"] },
            response_format: { type: "unknown" },
          },
          pricing: [
            { type: "completion", unit: "token", cost: 4_400 },
            { type: "internal_reasoning", unit: "token", cost: 4_400 },
          ],
        },
      ],
      // GLM-5.3's defaults and efforts: GLM-5.4's generation config is unpublished.
      default_parameters: {
        temperature: 1,
        top_p: 0.95,
        frequency_penalty: 0,
        presence_penalty: 0,
      },
      reasoning: {
        supported_efforts: ["low", "high", "max"],
        default_effort: "max",
      },
    },
  }) satisfies CatalogModelInput;
