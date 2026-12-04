import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import type { CatalogModelInput } from "../service.js";

// The router runtime's catalog model: the base every published router version attaches
// to (docs/ROUTER_SERVING.md). It answers only for router versions, never under this name,
// so it has no direct use in the contracts catalog and GET /api/v1/models never lists it.
export const router1ModelId = "gradiated/router-1";
// The name the runtime had until 2026-12-04, retired in its favor.
export const routerHeadsModelId = "gradiated/router-heads";

export const createRouter1ModelConfiguration = () =>
  ({
    id: router1ModelId,
    name: modelDisplayName(router1ModelId),
    // Unavailable until the router pool is qualified; then flip to available.
    status: "unavailable",
    type: "decision",
    openrouterModelId: null,
    properties: {
      description:
        "Serves routers trained with grad's router recipe: given chat messages, it picks which candidate model to call. Call your published router (your-org/router-name), not this model.",
      released_at: "2026-12-03T00:00:00.000Z",
      hugging_face_id: null,
      quantization: "bf16",
      tokenizer: "Qwen",
      input_modalities: [
        {
          type: "text",
          supported_inputs: {
            max_context_length: { value: 32_768, unit: "token" },
            max_prompt_length: { value: 32_768, unit: "token" },
          },
          // Placeholder: Decider's rate. Josh sets router pricing before availability.
          pricing: [
            { type: "prompt", unit: "token", cost: 20 },
            { type: "cached_prompt", unit: "token", cost: 20 },
          ],
        },
      ],
      output_modalities: [
        {
          type: "text",
          // Decisions generate no tokens; 1 is the smallest length the schema permits.
          max_length: { value: 1, unit: "token" },
          default_length: { value: 1, unit: "token" },
          streaming: false,
          supported_parameters: {},
          pricing: [{ type: "completion", unit: "token", cost: 0 }],
        },
      ],
      passthrough_parameters: {},
      deprecation_date: null,
    },
  }) satisfies CatalogModelInput;
