import { describe, expect, it } from "vitest";
import {
  MODEL_CATALOG,
  EVALUATION_JUDGES,
  DEFAULT_EVALUATION_JUDGE,
} from "../src/model-catalog.js";
import { UpdateWorkspaceSchema } from "../src/workspaces.js";
import {
  CreateModelUploadSchema,
  EvaluationJudgeSchema,
  UpdateTaskSchema,
} from "../src/training.js";

describe("shared model catalog", () => {
  it("derives judge validation and options from supported uses", () => {
    const judgeIds = MODEL_CATALOG.filter((model) =>
      (model.supportedUses as readonly string[]).includes("judge"),
    ).map((model) => model.id);
    expect(EVALUATION_JUDGES).toEqual(judgeIds);
    expect(new Set(MODEL_CATALOG.map((model) => model.id)).size).toBe(
      MODEL_CATALOG.length,
    );
    for (const id of judgeIds) {
      expect(EvaluationJudgeSchema.parse(id)).toBe(id);
      expect(
        UpdateWorkspaceSchema.parse({ default_judge_model: id })
          .default_judge_model,
      ).toBe(id);
    }
    expect(
      EvaluationJudgeSchema.safeParse(DEFAULT_EVALUATION_JUDGE).success,
    ).toBe(true);
    expect(
      UpdateWorkspaceSchema.safeParse({ default_judge_model: "unknown/model" })
        .success,
    ).toBe(false);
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
])("allows %s as a comparison and a workspace judge", (id) => {
  expect(UpdateTaskSchema.parse({ comparison_model_id: id })).toEqual({
    comparison_model_id: id,
  });
  expect(
    UpdateTaskSchema.safeParse({ judge_model_id: id, training_schedule: null })
      .success,
  ).toBe(false);
  expect(
    UpdateWorkspaceSchema.parse({ default_judge_model: id })
      .default_judge_model,
  ).toBe(id);
});

describe("model upload file sizes", () => {
  const upload = {
    task: "support-triage",
    create_task: true,
    name: "triage-v1",
    base_model_id: "Qwen/Qwen3-0.6B",
    base_model_revision: "a".repeat(40),
    config_size: 1024,
    weights_size: 512 * 1024 * 1024,
  };

  it("accepts weights up to 512 MiB", () => {
    expect(CreateModelUploadSchema.safeParse(upload).success).toBe(true);
  });

  it("rejects weights exceeding 512 MiB", () => {
    expect(
      CreateModelUploadSchema.safeParse({
        ...upload,
        weights_size: upload.weights_size + 1,
      }).success,
    ).toBe(false);
  });
});
