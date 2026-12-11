import { expect, it } from "vitest";
import {
  DEFAULT_COMPARISON_MODEL,
  RETIRED_TRAINING_ONLY_MODELS,
  catalogModel,
  isLegacyModelId,
  modelDisplayName,
  modelProviderIcon,
  modelSupportedUses,
  TRAINING_BASE_MODELS,
} from "../src/model-catalog.js";

it("pins every selectable training model", () => {
  expect(TRAINING_BASE_MODELS.map((model) => model.id)).toEqual([
    "Qwen/Qwen3.5-0.8B",
    "Qwen/Qwen3.5-2B",
    "Qwen/Qwen3.5-4B",
    "Qwen/Qwen3.5-9B",
    "Qwen/Qwen3.8-27B",
  ]);
  for (const model of TRAINING_BASE_MODELS)
    expect(model.training.revision).toMatch(/^[0-9a-f]{40}$/);
  expect(modelProviderIcon("thinkingmachines/Inkling-2-Mini")).toBe(
    "/model-providers/thinkingmachines.svg",
  );
  expect(modelProviderIcon("thinkingmachines/inkling-2-mini")).toBe(
    "/model-providers/thinkingmachines.svg",
  );
});

it("compares against GPT-6.1 Sol by default", () => {
  expect(DEFAULT_COMPARISON_MODEL).toBe("openai/gpt-6.1-sol");
});

it("retires removed Qwen3 training bases without exposing them for serving", () => {
  expect(RETIRED_TRAINING_ONLY_MODELS.map((model) => model.id)).toEqual([
    "Qwen/Qwen3-0.6B",
    "Qwen/Qwen3-1.7B",
    "Qwen/Qwen3-4B",
    "Qwen/Qwen3-8B",
    "Qwen/Qwen3-14B",
    "Qwen/Qwen3-32B",
  ]);
  for (const model of RETIRED_TRAINING_ONLY_MODELS) {
    expect(isLegacyModelId(model.id)).toBe(model.id !== "Qwen/Qwen3-0.6B");
    expect(modelSupportedUses(model.id)).not.toContain("serving");
    expect(modelDisplayName(model.id)).not.toBe(model.id);
    expect(modelProviderIcon(model.id)).toBe("/model-providers/qwen.svg");
    expect(catalogModel(model.id)).toMatchObject({
      training: { revision: expect.stringMatching(/^[0-9a-f]{40}$/) },
    });
  }
});
