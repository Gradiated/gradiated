import { describe, expect, it } from "vitest";

import { recordDetails, recordToTraceView } from "@/lib/grad/records";

describe("recordToTraceView", () => {
  it("marks messages with train: false as untrained", () => {
    const view = recordToTraceView({
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Draft", train: false },
        { role: "assistant", content: "Final" },
      ],
    });

    expect(view.kind).toBe("trace");
    if (view.kind !== "trace") return;
    expect(
      view.messages.filter((m) => view.untrained.has(m)).map((m) => m.content),
    ).toEqual(["Draft"]);
  });

  it("shows retrieval records as query, match and non-matches", () => {
    expect(
      recordToTraceView({
        query: "reset password",
        positive: "How to reset your password",
        negatives: ["Billing FAQ", "Change email"],
      }),
    ).toEqual({
      kind: "retrieval",
      query: "reset password",
      positive: "How to reset your password",
      negatives: ["Billing FAQ", "Change email"],
    });
  });
});

describe("recordDetails", () => {
  it("collects scores, metrics, the reference answer and tools", () => {
    expect(
      recordDetails({
        scores: { helpful: 0.9 },
        metrics: { latency_ms: 420 },
        expectedOutput: { answer: 42 },
        tools: [
          {
            type: "function",
            function: { name: "search", description: "Search docs" },
          },
        ],
        input: { tools: [{ name: "lookup" }] },
      }),
    ).toEqual({
      scores: [["helpful", 0.9]],
      metrics: [["latency_ms", 420]],
      expectedOutput: '{\n  "answer": 42\n}',
      tools: [
        { name: "search", description: "Search docs" },
        { name: "lookup", description: null },
      ],
    });
  });

  it("returns empty details for a plain record", () => {
    expect(recordDetails({ messages: [] })).toEqual({
      scores: [],
      metrics: [],
      expectedOutput: null,
      tools: [],
    });
  });
});
