import { DecisionQuestionSchema } from "@gradiated/contracts";
import { describe, expect, it } from "vitest";

import {
  canonicalJson,
  modelContract,
  safeContract,
} from "../src/routes/model-contracts.js";

const version = {
  id: "0198ae50-0000-7d4d-a8be-9f9b44b8c774",
  name: "v1",
  baseModelId: "qwen/qwen3-8b",
};
const artifact = {
  artifact_uri: "s3://b/k",
  sha256: "a".repeat(64),
  size_bytes: 1,
  source: {
    kind: "grad" as const,
    artifact_id: "t@v1",
    artifact_source: "run" as const,
    bundle: "grad.artifact/1" as const,
  },
  base_model_revision: "r",
  validated_base_model_revision: "r",
};

// Fingerprints from grad's tests/fixtures/contracts/fingerprints.json: the SDKs
// recompute them, so the server must agree byte for byte.
describe("modelContract", () => {
  it("fingerprints a decision model's questions as the SDKs do", () => {
    const contract = modelContract({
      ...version,
      adapter: {
        format: "decision_bundle",
        ...artifact,
        questions: {
          escalate: {
            type: "noul",
            options: ["true", "false"],
            instructions: "Escalate?",
            criteria: null,
          },
          category: {
            type: "choice",
            options: ["billing", "technical", "account"],
          },
          urgency: { type: "score", options: ["0", "1", "2", "3", "4"] },
        },
      },
    } as Parameters<typeof modelContract>[0]);
    expect(contract.kind).toBe("decision");
    expect(contract.input).toBe("state");
    expect(contract.fingerprint).toBe(
      "83f8d8d10b24b41f43773e84a1853c2836bfe98d0a60e94b481a356ef31a5beb",
    );
    expect(contract.decision?.questions["escalate"]).toMatchObject({
      instructions: "Escalate?",
    });
  });

  it("fingerprints a router's sorted candidates and fallback", () => {
    const contract = modelContract({
      ...version,
      adapter: {
        format: "router_bundle",
        ...artifact,
        candidates: ["strong/m", "cheap/m"],
        fallback_model: "strong/m",
      },
    } as Parameters<typeof modelContract>[0]);
    expect(contract.router).toEqual({
      candidates: ["strong/m", "cheap/m"],
      fallback: "strong/m",
    });
    expect(
      canonicalJson({
        candidates: ["cheap/m", "strong/m"],
        fallback: "strong/m",
      }),
    ).toBe('{"candidates":["cheap/m","strong/m"],"fallback":"strong/m"}');
    expect(contract.fingerprint).toBe(
      "62b6d01ad1b16c9679ae6949cb16d755d8fb5724ad9ab193bcc399f1132b9109",
    );
  });

  it("describes a chat fine-tune by its base model", () => {
    const contract = modelContract({
      ...version,
      adapter: { format: "peft_lora", ...artifact },
    } as unknown as Parameters<typeof modelContract>[0]);
    expect(contract).toMatchObject({
      kind: "chat",
      input: "messages",
      chat: { base_model: "qwen/qwen3-8b" },
      fingerprint:
        "d05daf0b24e41e585ee392e68b13899fd6911819119bad118d475f93c1cfa6c4",
    });
  });

  it("escapes and orders keys like JSON.stringify and Python's json.dumps", () => {
    expect(canonicalJson({ b: [1, 'é"\\\n\u0001'], a: null })).toBe(
      '{"a":null,"b":[1,"é\\"\\\\\\n\\u0001"]}',
    );
  });

  it("carries a score's levels without changing the fingerprint", () => {
    const question = (levels?: number[]) =>
      modelContract({
        ...version,
        adapter: {
          format: "decision_bundle",
          ...artifact,
          questions: {
            urgency: {
              type: "score",
              options: ["0", "1", "2"],
              instructions: "How urgent?",
              criteria: ["calm", "mild", "urgent"],
              ...(levels ? { levels } : {}),
            },
          },
        },
      } as Parameters<typeof modelContract>[0]);
    const withLevels = question([1, 2, 3]);
    expect(withLevels.decision?.questions["urgency"]).toMatchObject({
      levels: [1, 2, 3],
    });
    expect(withLevels.fingerprint).toBe(question().fingerprint);
  });

  it("accepts only trained wording SystemOne takes, naming the trained options", () => {
    const ok = (question: Record<string, unknown>) =>
      DecisionQuestionSchema.safeParse(question).success;
    // Valid: object or list choice criteria in any order, noul descriptions or null, a score rubric per level.
    expect(
      ok({
        type: "choice",
        options: ["a", "b"],
        criteria: { b: "B", a: null },
      }),
    ).toBe(true);
    expect(
      ok({ type: "choice", options: ["a", "b"], criteria: ["b", "a"] }),
    ).toBe(true);
    expect(
      ok({
        type: "noul",
        options: ["true", "false"],
        criteria: { true: "Yes" },
      }),
    ).toBe(true);
    expect(
      ok({ type: "noul", options: ["true", "false"], criteria: null }),
    ).toBe(true);
    expect(
      ok({ type: "score", options: ["0", "1"], criteria: ["low", "high"] }),
    ).toBe(true);
    expect(ok({ type: "score", options: ["0", "1"] })).toBe(true); // wording not kept (older versions)
    // Invalid: what SystemOne would refuse, or wording that names other options.
    expect(ok({ type: "noul", options: ["true", "false"], criteria: 5 })).toBe(
      false,
    );
    expect(
      ok({
        type: "noul",
        options: ["true", "false"],
        criteria: { maybe: "x" },
      }),
    ).toBe(false);
    expect(
      ok({
        type: "score",
        options: ["0", "1", "2"],
        criteria: ["low", "high"],
      }),
    ).toBe(false);
    expect(ok({ type: "score", options: ["0", "1"], criteria: "low" })).toBe(
      false,
    );
    expect(
      ok({
        type: "choice",
        options: ["a", "b"],
        criteria: { a: null, c: null },
      }),
    ).toBe(false);
    expect(ok({ type: "choice", options: ["a", "b"], criteria: ["a"] })).toBe(
      false,
    );
    expect(ok({ type: "choice", options: ["a", "b"], criteria: 3 })).toBe(
      false,
    );
  });

  it("rejects a score's levels that don't give one value per option", () => {
    const score = (levels: unknown) =>
      DecisionQuestionSchema.safeParse({
        type: "score",
        options: ["0", "1", "2"],
        criteria: ["calm", "mild", "urgent"],
        levels,
      }).success;
    expect(score([1, 2, 3])).toBe(true);
    expect(score([1, 2])).toBe(false);
    expect(score([1, 2, 3, 4])).toBe(false);
  });

  it("skips the contract of a row it can't derive one from", () => {
    expect(
      safeContract({
        ...version,
        adapter: { format: "decision_bundle", ...artifact },
      } as unknown as Parameters<typeof modelContract>[0]),
    ).toBeUndefined();
  });
});
