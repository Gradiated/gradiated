import {
  isLegacyModelId,
  modelDisplayName,
  RETIRED_TRAINING_ONLY_MODELS,
  TRAINING_ONLY_MODELS,
} from "@gradiated/contracts/model-catalog";
import type { CatalogModelInput } from "../service.js";

const SEQUENCE_LENGTH = 2048;

const trainingModel = (
  modelId: string,
  status: "unavailable" | "retired",
): CatalogModelInput => ({
  id: modelId,
  name: modelDisplayName(modelId),
  status,
  type: "chat",
  properties: {
    description:
      "Training base. Hosted inference and serving prices are not configured.",
    hugging_face_id: modelId,
    quantization: "bf16",
    tokenizer: "Qwen3",
    input_modalities: [
      {
        type: "text",
        supported_inputs: {
          max_context_length: {
            value: SEQUENCE_LENGTH,
            unit: "token",
          },
        },
        pricing: [{ type: "prompt", unit: "token", cost: 0 }],
      },
    ],
    output_modalities: [
      {
        type: "text",
        max_length: { value: SEQUENCE_LENGTH, unit: "token" },
        default_length: { value: 256, unit: "token" },
        streaming: false,
        supported_parameters: {},
        pricing: [{ type: "completion", unit: "token", cost: 0 }],
      },
    ],
  },
});

export const trainingOnlyModels = () =>
  TRAINING_ONLY_MODELS.map((model) => trainingModel(model.id, "unavailable"));

export const retiredTrainingOnlyModels = () =>
  RETIRED_TRAINING_ONLY_MODELS.filter((model) => isLegacyModelId(model.id)).map(
    (model) => trainingModel(model.id, "retired"),
  );
