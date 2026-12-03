import { describe, expect, it } from "vitest";

import {
  decisionRequest,
  decisionSnippet,
  draftProblems,
  exampleDraft,
  hasProblems,
  newQuestion,
  parseState,
  pythonLiteral,
  rankedProbabilities,
  routerDraft,
  runStats,
  settledRuns,
  type DecisionDraft,
  type DecisionRun,
} from "@/lib/decision";

const draft = (patch: Partial<DecisionDraft> = {}): DecisionDraft => ({
  state: "I was charged twice.",
  questions: [
    newQuestion({
      name: "category",
      options: [
        { name: "billing", description: "" },
        { name: "other", description: "" },
      ],
    }),
  ],
  ...patch,
});

describe("parseState", () => {
  it("sends JSON objects and arrays as JSON and anything else as text", () => {
    expect(parseState('{"ticket": "hi"}')).toEqual({
      kind: "json",
      value: { ticket: "hi" },
    });
    expect(parseState("[1, 2]")).toEqual({ kind: "json", value: [1, 2] });
    expect(parseState("42")).toEqual({ kind: "text" });
    expect(parseState('"quoted"')).toEqual({ kind: "text" });
    expect(parseState("{not json")).toEqual({ kind: "text" });
  });
});

describe("decisionRequest", () => {
  it("builds the SystemOne request for every question type", () => {
    expect(decisionRequest("gradiated/linden-1", exampleDraft())).toEqual({
      model: "gradiated/linden-1",
      state: {
        ticket:
          "I was charged twice for my subscription. Please fix this today.",
        plan: "Team",
      },
      questions: {
        category: {
          type: "choice",
          instructions: "Choose the department for this ticket.",
          criteria: {
            billing: "Charges or payments",
            technical: "Something is broken",
            other: "Anything else",
          },
        },
        refund_requested: {
          type: "noul",
          instructions: "Is the customer asking for money back?",
        },
        urgency: {
          type: "score",
          instructions: "Rate how urgently this ticket needs attention.",
          criteria: [
            "Can wait",
            "Needs attention today",
            "Needs immediate attention",
          ],
        },
      },
    });
  });

  it("sends undescribed options as an ordered list and drops blanks", () => {
    const request = decisionRequest(
      "m",
      draft({
        state: "  text state ",
        questions: [
          newQuestion({
            name: " size ",
            options: [
              { name: "10", description: "" },
              { name: "2", description: "" },
              { name: " ", description: "ignored" },
            ],
          }),
          newQuestion({ name: "level", type: "score", levels: ["low", " "] }),
        ],
      }),
    );

    expect(request.state).toBe("text state");
    expect(request.questions).toEqual({
      size: { type: "choice", criteria: ["10", "2"] },
      level: { type: "score", criteria: ["low"] },
    });
  });

  it("keeps undescribed options as null next to described ones", () => {
    const request = decisionRequest(
      "m",
      draft({
        questions: [
          newQuestion({
            name: "category",
            options: [
              { name: "billing", description: "Payments" },
              { name: "other", description: "" },
            ],
          }),
        ],
      }),
    );

    expect(request.questions.category).toEqual({
      type: "choice",
      criteria: { billing: "Payments", other: null },
    });
  });

  it("asks a router one choice over its candidates about chat messages", () => {
    const request = decisionRequest(
      "acme/support-router",
      routerDraft(["a/one", "b/two"]),
    );

    expect(Array.isArray(request.state)).toBe(true);
    expect(request.questions).toEqual({
      model: { type: "choice", criteria: ["a/one", "b/two"] },
    });
  });
});

describe("draftProblems", () => {
  it("accepts the example and a router draft", () => {
    expect(hasProblems(draftProblems(exampleDraft()))).toBe(false);
    expect(
      hasProblems(draftProblems(routerDraft(["a", "b"]), { router: true })),
    ).toBe(false);
  });

  it("names each problem with the question it belongs to", () => {
    const first = newQuestion({ name: "same" });
    const second = newQuestion({ name: "same", type: "score", levels: [] });
    const unnamed = newQuestion({ type: "noul" });
    const options = newQuestion({
      name: "pick",
      options: [
        { name: "a", description: "" },
        { name: "a", description: "" },
      ],
    });
    const empty = newQuestion({ name: "none" });
    const problems = draftProblems({
      state: " ",
      questions: [first, second, unnamed, options, empty],
    });

    expect(problems.state).toBe("Enter the state to decide on.");
    expect(problems.questions).toEqual({
      [first.id]: "Give each question a different name.",
      [second.id]: "Give each question a different name.",
      [unnamed.id]: "Name the question.",
      [options.id]: "Give each option a different name.",
      [empty.id]: "Add at least one option.",
    });
  });

  it("requires questions, score levels and a message array for routers", () => {
    const score = newQuestion({ name: "s", type: "score", levels: [" "] });

    expect(draftProblems(draft({ questions: [] })).form).toBe(
      "Add a question.",
    );
    expect(draftProblems(draft({ questions: [score] })).questions).toEqual({
      [score.id]: "Add at least one level.",
    });
    expect(draftProblems(draft(), { router: true }).state).toMatch(
      /JSON array/,
    );
    expect(
      draftProblems(draft({ state: '{"role": "user"}' }), { router: true })
        .state,
    ).toMatch(/JSON array/);
  });
});

describe("decisionSnippet", () => {
  const request = decisionRequest("gradiated/linden-1", {
    state: '{"flag": true, "note": null, "text": "null, true"}',
    questions: [newQuestion({ name: "ok", type: "noul" })],
  });

  it("posts the exact request to /v1/systemone", () => {
    const curl = decisionSnippet("curl", request);

    expect(curl).toContain("https://api.gradiated.com/v1/systemone");
    expect(curl).toContain(JSON.stringify(request, null, 2));
    expect(decisionSnippet("typescript", request)).toContain(
      JSON.stringify(request, null, 2).replaceAll("\n", "\n  "),
    );
  });

  it("writes Python constants without touching strings", () => {
    const python = decisionSnippet("python", request);

    expect(python).toContain('"flag": True,');
    expect(python).toContain('"note": None,');
    expect(python).toContain('"text": "null, true",');
    expect(pythonLiteral([])).toBe("[]");
    expect(pythonLiteral({ a: [1, false] })).toBe(
      '{\n    "a": [\n        1,\n        False,\n    ],\n}',
    );
  });
});

describe("runs", () => {
  const run: DecisionRun = {
    id: "run",
    model: "m",
    draft: draft(),
    status: "running",
    startedAt: "2026-12-03T12:00:00.000Z",
  };

  it("ends a run saved while running as failed", () => {
    expect(settledRuns([run])[0]).toMatchObject({
      status: "failed",
      error: "The page closed before an answer.",
    });
  });

  it("summarises latency and tokens", () => {
    expect(
      runStats({
        ...run,
        totalMs: 183.6,
        usage: { input_tokens: 1200, cached_input_tokens: 0, output_tokens: 0 },
      }),
    ).toEqual(["184 ms", "1,200 input tokens"]);
    expect(rankedProbabilities({ a: 0.2, b: 0.7, c: 0.1 })).toEqual([
      ["b", 0.7],
      ["a", 0.2],
      ["c", 0.1],
    ]);
  });
});
