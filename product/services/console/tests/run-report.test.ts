import { describe, expect, it } from "vitest";

import {
  decisionPydantic,
  decisionReportOf,
  decisionZod,
  EXAMPLES_PAGE_SHAPE,
  ExamplesError,
  examplesPath,
  formatPercent,
  formatPoints,
  modelShapeOf,
  normalize,
  questionCurves,
  questionResultsOf,
  readExamplesResponse,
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

  it("reads an examples page and builds its query", () => {
    const url = new URL(
      `https://x${examplesPath("run_1", { filter: "disagree", q: "sql", limit: 20 })}`,
    );
    expect(url.pathname).toBe("/v1/runs/run_1/examples");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: "20",
      filter: "disagree",
      q: "sql",
    });
    const page = normalize(
      examplesPage(
        "run_1",
        routerExamples(30),
        new URL(`https://x${examplesPath("run_1", { filter: "disagree" })}`),
        ROUTER_FALLBACK,
      ),
      EXAMPLES_PAGE_SHAPE,
    ) as RunExamplesPage;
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

  it("treats a grad server without the examples endpoint as no examples", () => {
    expect(
      readExamplesResponse("run_1", 404, {
        code: "route_not_found",
        detail: "No route for GET /v1/runs/run_1/examples",
      }),
    ).toEqual({
      runId: "run_1",
      available: false,
      total: 0,
      data: [],
      nextCursor: null,
    });
    expect(readExamplesResponse("run_1", 404, undefined).available).toBe(false);

    const missingRun = (() => {
      try {
        readExamplesResponse("run_1", 404, {
          code: "not_found",
          detail: "Run not found",
        });
      } catch (error) {
        return error;
      }
    })();
    expect(missingRun).toBeInstanceOf(ExamplesError);
    expect(missingRun).toMatchObject({ status: 404, message: "Run not found" });
    expect(isClientError(missingRun)).toBe(true);

    expect(() => readExamplesResponse("run_1", 503, {})).toThrow(
      "The examples could not be loaded (HTTP 503).",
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
});
