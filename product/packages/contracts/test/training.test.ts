import { describe, expect, it } from "vitest";
import { MODEL_CATALOG } from "../src/model-catalog.js";
import { UpdateTaskSchema } from "../src/training.js";

describe("shared model catalog", () => {
  it("names each model once", () => {
    expect(new Set(MODEL_CATALOG.map((model) => model.id)).size).toBe(
      MODEL_CATALOG.length,
    );
  });
});

it("rejects URL dot-segment task names while accepting long captured labels", async () => {
  const { TaskNameSchema } = await import("../src/training.js");
  for (const name of [".", ".."])
    expect(TaskNameSchema.safeParse(name).success).toBe(false);
  for (const name of ["Billing Questions", "a".repeat(256), "a.b"])
    expect(TaskNameSchema.parse(name)).toBe(name);
});

it.each([
  "openai/gpt-4.1-mini",
  "anthropic/claude-haiku-4-5",
  "z-ai/glm-5.3-flash",
])("allows %s as a comparison model", (id) => {
  expect(UpdateTaskSchema.parse({ comparison_model_id: id })).toEqual({
    comparison_model_id: id,
  });
});
