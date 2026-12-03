import { describe, expect, it } from "vitest";
import {
  DecisionBackbonesSchema,
  RouterBackbonesSchema,
} from "../src/training/publish.js";

const base = {
  model_id: "gradiated/router-heads",
  repository: "Qwen/Qwen3.5-2B",
  revision: "a".repeat(40),
};

describe("head-backbone variables", () => {
  it("require a router's cut layer", () => {
    expect(
      RouterBackbonesSchema.safeParse({
        "qwen/qwen3.5-2b": { ...base, layer: 12 },
      }).success,
    ).toBe(true);
    expect(
      RouterBackbonesSchema.safeParse({ "qwen/qwen3.5-2b": base }).success,
    ).toBe(false);
  });

  it("require a decision backbone's serving revision", () => {
    const linden = {
      ...base,
      model_id: "gradiated/linden-1",
      repository: "gradiated/linden-1",
    };
    expect(
      DecisionBackbonesSchema.safeParse({
        "gradiated/linden-1": { ...linden, serving_revision: "b".repeat(40) },
      }).success,
    ).toBe(true);
    expect(
      DecisionBackbonesSchema.safeParse({ "gradiated/linden-1": linden })
        .success,
    ).toBe(false);
  });
});
