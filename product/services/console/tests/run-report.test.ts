import { Grad } from "@gradiated/grad";
import { describe, expect, it } from "vitest";

import {
  decisionGo,
  decisionPydantic,
  decisionRust,
  decisionTypeScript,
  scoreScale,
  decisionReportOf,
  decisionZod,
  isMissingExamplesRoute,
  noExamples,
  pyField,
  yesNoAsConfidence,
  pyFields,
  decisionPython,
  formatPercent,
  formatPoints,
  modelShapeOf,
  normalize,
  questionCurves,
  questionResultsOf,
  routerCurves,
  routerHeadline,
  routerReportOf,
  routerPython,
  type RunExamplesPage,
} from "@/lib/grad/run-report";
import { isClientError } from "@/lib/errors";
import type { EvalReport, Run } from "@/lib/grad/types";
import { completedRun } from "@/stories/grad-fixtures";
import {
  decisionEvalReport,
  examplesPage,
  ROUTER_FALLBACK,
  routerEvalReport,
  routerExamples,
} from "@/stories/run-report-fixtures";

// The published SDK hands unknown eval_report keys through as wire JSON;
// newer ones camelCase them. Both must read the same.
const camelKeys = (value: unknown, keep = false): unknown => {
  if (Array.isArray(value)) return value.map((v) => camelKeys(v));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      keep ? k : k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
      camelKeys(
        v,
        [
          "skipped",
          "train",
          "report",
          "questions",
          "candidates",
          "scores",
          "probabilities",
          "answers",
        ].includes(k),
      ),
    ]),
  );
};

const routerRun = (report: Record<string, unknown>): Run => ({
  ...completedRun,
  recipeKind: "router",
  evalReport: {
    ...(report as unknown as EvalReport),
    fallbackModel: ROUTER_FALLBACK,
    routesAnyTraffic: true,
    paretoSummary: {
      targetMaxDrop: 0.02,
      routedQuality: 0.87,
      qualityDrop: 0.0135,
      qualityDropCi95: [0.004, 0.0198],
      offloadRate: 0.62,
      costSavingsPct: 0.41,
      ece: 0.03,
      threshold: null,
      temperature: 1,
    },
  },
});

describe("run report", () => {
  it("detects router and decision runs only", () => {
    expect(modelShapeOf("router")).toBe("router");
    expect(modelShapeOf("decision")).toBe("decision");
    expect(modelShapeOf("sft")).toBeNull();
  });

  it("reads the router section from wire JSON and from decoded keys alike", () => {
    const wire = routerEvalReport() as unknown as EvalReport;
    const decoded = {
      ...wire,
      router: camelKeys(wire.router as unknown),
    } as unknown as EvalReport;
    const a = routerReportOf(wire)!;
    const b = routerReportOf(decoded)!;
    expect(a).toEqual(b);
    expect(a.data.skipped).toEqual({
      no_prompt: 0,
      unscored: 18,
      not_a_candidate: 4,
    });
    expect(a.data.maskedPairs).toBe(141);
    expect(a.calibration?.candidates["claude-sonnet-5-5"]).toHaveLength(10);
    const curves = routerCurves(a);
    expect(curves.bestEpoch).toBe(14);
    expect(curves.series[0]).toMatchObject({ kept: true, split: "train" });
    expect(curves.bestValue).not.toBeNull();
  });

  it("keeps question and option names while reading the decision section", () => {
    const report = decisionEvalReport() as unknown as EvalReport;
    const d = decisionReportOf(report)!;
    expect(Object.keys(d.questions)).toEqual([
      "escalate",
      "category",
      "urgency",
    ]);
    expect(d.questions.category!.optionText).toEqual({
      billing: "Charges, refunds, invoices",
      technical: "Something is broken",
      account: "Login, access, settings",
    });
    expect(questionCurves(d.questions.escalate!)!.series).toHaveLength(8);
    expect(questionResultsOf(report).escalate?.zeroShot?.accuracy).toBe(0.81);
    expect(decisionPydantic("support-triage", d.questions)).toContain(
      'category: Literal["billing", "technical", "account"]',
    );
    expect(decisionZod("support-triage", d.questions)).toContain(
      "escalate: z.boolean()",
    );
  });

  it("words the router's result", () => {
    expect(
      routerHeadline(routerRun(routerEvalReport()), {
        "claude-sonnet-5-5": 0.62,
        "claude-opus-5-5": 0.38,
      }),
    ).toBe(
      "Sends 62% of traffic to claude-sonnet-5-5, saving ~41% of cost for ≤2 points of quality.",
    );
    expect(routerPython("chat-router", ["a", "b"])).toContain(
      'Models = Literal["a", "b"]',
    );
  });

  it("reads examples through the SDK's listRunExamples, keeping model and question names", async () => {
    const seen: URL[] = [];
    const grad = new Grad({
      baseURL: "https://grad.test",
      apiKey: "",
      fetch: (async (input: RequestInfo | URL) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
        );
        seen.push(url);
        return new Response(
          JSON.stringify(
            examplesPage("run_1", routerExamples(30), url, ROUTER_FALLBACK),
          ),
          { headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    const page = await grad.api.listRunExamples("run_1", {
      limit: 20,
      filter: "disagree",
    });
    expect(seen[0]!.pathname).toBe("/v1/runs/run_1/examples");
    expect(Object.fromEntries(seen[0]!.searchParams)).toEqual({
      limit: "20",
      filter: "disagree",
    });
    expect(page.available).toBe(true);
    expect(page.data.length).toBeGreaterThan(0);
    expect(page.data.every((e) => e.router!.pick !== e.router!.oracle)).toBe(
      true,
    );
    expect(page.data[0]!.router!.probabilities).toHaveProperty(
      "claude-opus-5-5",
    );
    expect(page.data[0]!.recordId).toMatch(/^rec_/);
  });

  it("treats a grad server without the examples route as no examples", () => {
    const sdkError = (status: number, code: string) =>
      Object.assign(new Error(code), { status, code });
    expect(isMissingExamplesRoute(sdkError(404, "route_not_found"))).toBe(true);
    expect(isMissingExamplesRoute(sdkError(404, "http_404"))).toBe(true);
    expect(
      isMissingExamplesRoute(sdkError(404, "cloud_training_unavailable")),
    ).toBe(true);
    expect(isMissingExamplesRoute(sdkError(404, "not_found"))).toBe(false);
    expect(isMissingExamplesRoute(sdkError(503, "unavailable"))).toBe(false);
    expect(isClientError(sdkError(404, "not_found"))).toBe(true);
    expect(noExamples("run_1")).toEqual({
      runId: "run_1",
      available: false,
      total: 0,
      data: [],
      nextCursor: null,
    });
  });

  it("aliases question names that aren't Python identifiers", () => {
    expect(pyField("escalate")).toEqual({ attr: "escalate", alias: null });
    expect(pyField("needs-escalation")).toEqual({
      attr: "needs_escalation",
      alias: "needs-escalation",
    });
    expect(pyField("class")).toEqual({ attr: "class_", alias: "class" });
    const d = decisionReportOf(decisionEvalReport() as unknown as EvalReport)!;
    const renamed = { "needs-escalation": d.questions.escalate! };
    expect(decisionPydantic("triage", renamed)).toContain(
      'needs_escalation: bool = Field(alias="needs-escalation", description="Does this ticket need a human right now?")',
    );
    expect(decisionPython("triage", renamed)).toContain(
      'r.answers["needs-escalation"].confidence',
    );
  });

  it("says when routing couldn't be measured and uses grad's units", () => {
    const wire = routerEvalReport() as Record<string, unknown>;
    const run = routerRun(wire);
    const unmeasured: Run = {
      ...run,
      evalReport: {
        ...run.evalReport!,
        paretoSummary: { ...run.evalReport!.paretoSummary!, offloadRate: null },
      },
    };
    expect(routerHeadline(unmeasured, {})).toBe(
      "Not enough fully scored held-out prompts to measure routing.",
    );
    expect(formatPoints(0.0135)).toBe("1.4 pts");
    expect(formatPoints(0.0198)).toBe("2 pts");
    expect(formatPercent(0.62)).toBe("62%");
    expect(formatPercent(null)).toBe("—");
  });

  it("gives score fields the trained scale and every field a description", () => {
    const q = (options: string[], extra: Record<string, unknown> = {}) =>
      ({
        type: "score",
        text: "How urgent?",
        options,
        examples: { train: 1, selection: 0, report: 0 },
        labels: { train: {}, report: {} },
        training: null,
        calibration: null,
        ...extra,
      }) as never;
    expect(scoreScale(q(["1", "2", "3"], { levels: [1, 2, 3] }))).toEqual({
      kind: "range",
      lo: 1,
      hi: 3,
    });
    expect(scoreScale(q(["1", "2", "3"], { levels: [1, 3, 5] }))).toEqual({
      kind: "ints",
      values: [1, 3, 5],
    });
    expect(scoreScale(q(["low", "mid", "high"]))).toEqual({
      kind: "ordinal",
      names: ["low", "mid", "high"],
    });
    expect(
      scoreScale(
        q(["1", "2"], {
          optionText: {
            "1": "1 - calm, nothing is on fire",
            "2": "2 - urgent, a customer is blocked right now",
          },
        }),
      ),
    ).toEqual({ kind: "range", lo: 1, hi: 2 });
    const ordinal = {
      level: q(["low", "mid", "high"], { levels: ["low", "mid", "high"] }),
    };
    expect(decisionPydantic("t", ordinal)).toContain(
      'level: Annotated[Literal["low", "mid", "high"], grad.ordinal] = Field(description="How urgent?")',
    );
    expect(decisionPython("t", ordinal).match(/^import grad$/gm)).toHaveLength(
      1,
    );
    expect(decisionTypeScript("t", ordinal)).toContain(
      'import { Grad, grad } from "@gradiated/grad";',
    );
    expect(decisionTypeScript("t", ordinal)).toContain(
      'const decision = client.decision("t", { schema: T });',
    );
    expect(
      decisionPydantic("t", { calm: q(["low", "high"], { text: null }) }),
    ).toContain('description="calm"');
  });

  it("keeps Python attributes unique and class names valid", () => {
    expect([
      ...pyFields(["needs-escalation", "needs_escalation", "class"]),
    ]).toEqual([
      [
        "needs-escalation",
        { attr: "needs_escalation", alias: "needs-escalation" },
      ],
      [
        "needs_escalation",
        { attr: "needs_escalation_2", alias: "needs_escalation" },
      ],
      ["class", { attr: "class_", alias: "class" }],
    ]);
    const q = {
      type: "noul",
      text: "Escalate?",
      options: ["true", "false"],
      examples: { train: 1, selection: 0, report: 0 },
      labels: { train: {}, report: {} },
      training: null,
      calibration: null,
    } as never;
    const py = decisionPydantic("123-triage", {
      "needs-escalation": q,
      needs_escalation: q,
    });
    expect(py).toContain("class Model123Triage(BaseModel):");
    expect(py).toContain(
      'needs_escalation_2: bool = Field(alias="needs_escalation", description="Escalate?")',
    );
    expect(decisionTypeScript("123-triage", { escalate: q })).toContain(
      "const Model123Triage = z.object({",
    );
    expect(decisionPydantic("none", { escalate: q })).toContain(
      "class ModelNone(BaseModel):",
    );
    expect(pyField("_hidden")).toEqual({ attr: "hidden", alias: "_hidden" });
    expect(pyField("_class")).toEqual({ attr: "class_", alias: "_class" });
    expect(pyField("model_config")).toEqual({
      attr: "q_model_config",
      alias: "model_config",
    });
    expect(decisionTypeScript("grad", { escalate: q })).toContain(
      "const ModelGrad = z.object({",
    );
    expect(pyField("2fa")).toEqual({ attr: "q_2fa", alias: "2fa" });
    expect(
      decisionZod(
        "t",
        JSON.parse(
          '{"__proto__": {"type": "noul", "text": "x", "options": ["true", "false"]}}',
        ),
      ),
    ).toContain('["__proto__"]: z.boolean()');
    expect(
      scoreScale({
        type: "score",
        text: "Rate",
        options: ["1", "3", "5"],
        examples: { train: 1, selection: 0, report: 0 },
        labels: { train: {}, report: {} },
        training: null,
        calibration: null,
      } as never),
    ).toEqual({ kind: "ints", values: [1, 3, 5] });
  });
});

describe("yesNoAsConfidence", () => {
  const bin = (lo: number, count: number, p: number, y: number) => ({
    lo,
    hi: lo + 0.1,
    count,
    meanPredicted: p,
    meanObserved: y,
  });

  it("folds each P(yes) bin below 0.5 onto its mirror, weighted by count", () => {
    const folded = yesNoAsConfidence([
      bin(0, 10, 0.05, 0.1),
      bin(0.3, 0, 0.35, 0.4),
      bin(0.6, 20, 0.65, 0.6),
      bin(0.9, 30, 0.95, 0.9),
    ] as never);

    expect(folded.map((b) => [b.lo, b.count])).toEqual([
      [0.6, 20],
      [0.9, 40],
    ]);
    expect(folded[1]!.meanPredicted).toBeCloseTo(0.95);
    expect(folded[1]!.meanObserved).toBeCloseTo(0.9);
  });
});

describe("Go and Rust decision snippets", () => {
  const yesNo = (text: string) =>
    ({
      type: "noul",
      text,
      options: ["true", "false"],
      examples: { train: 1, selection: 0, report: 0 },
      labels: { train: {}, report: {} },
      training: null,
      calibration: null,
    }) as never;

  it("never repeats a field name, even after numbering", () => {
    const fields = decisionRust("m", {
      foo: yesNo("a"),
      foo2: yesNo("b"),
      "foo!": yesNo("c"),
    })
      .split("\n")
      .flatMap((l) => /^ {4}(\w+): bool,$/.exec(l)?.[1] ?? []);

    expect(fields).toEqual(["foo", "foo2", "foo3"]);
  });

  it("never names a Rust enum after the schema struct", () => {
    const choice = {
      type: "choice",
      text: "Which?",
      options: ["a", "b"],
      examples: { train: 1, selection: 0, report: 0 },
      labels: { train: {}, report: {} },
      training: null,
      calibration: null,
    } as never;

    const code = decisionRust("category", { category: choice });

    expect(code).toContain("struct Category {");
    expect(code).toContain("enum Category2 {");
  });

  it("writes Rust string literals Rust accepts", () => {
    const choice = {
      type: "choice",
      text: "Which?",
      options: ["a\bb", 'say "hi"\\', "x\u0000"],
      examples: { train: 1, selection: 0, report: 0 },
      labels: { train: {}, report: {} },
      training: null,
      calibration: null,
    } as never;

    const code = decisionRust("m", { pick: choice });

    expect(code).toContain('#[serde(rename = "a\\u{8}b")]');
    expect(code).toContain('#[serde(rename = "say \\"hi\\"\\\\")]');
    expect(code).toContain('#[serde(rename = "x\\u{0}")]');
  });

  it("renames Rust keywords and keeps the trained name", () => {
    const code = decisionRust("m", { type: yesNo("Kind?") });

    expect(code).toContain('#[serde(rename = "type")]');
    expect(code).toContain("    type_: bool,");
  });

  it("keeps backslashes and backticks in Go tags", () => {
    const code = decisionGo("m", { "path\\name": yesNo("Use `x`?") });

    expect(code).toContain('json:\\"path\\\\\\\\name\\"');
    expect(code).not.toContain("'x'");
  });
});
