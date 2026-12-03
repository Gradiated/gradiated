import type { Meta } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import type { Artifact, EvalReport, Run } from "@/lib/grad/types";
import { artifact, completedRun, runs } from "@/stories/grad-fixtures";
import { gradStoryHandlers } from "@/stories/grad-handlers";
import { settle } from "@/stories/grad-story";
import { Page, pageMeta, type PageStory } from "@/stories/page-story";
import {
  decisionEvalReport,
  decisionExamples,
  ROUTER_CANDIDATES,
  ROUTER_FALLBACK,
  routerEvalReport,
  routerExamples,
} from "@/stories/run-report-fixtures";

// Router and decision runs (recipe-aware run pages). Reports and examples are
// shaped to grad's run report contract v1 (docs/RUN_REPORTS.md).

const report = (wire: Record<string, unknown>) => wire as unknown as EvalReport;

const bundle = (kind: "router" | "decision"): Artifact => ({
  ...artifact,
  id:
    kind === "router"
      ? "chat-router@2026-12-03-1"
      : "support-triage@2026-12-03-1",
  name: kind === "router" ? "chat-router" : "support-triage",
  version: "2026-12-03-1",
  recipeKind: kind,
  baseModel: kind === "router" ? "qwen/qwen3.5-2b" : "gradiated/linden-1",
  format: kind === "router" ? "router_bundle" : "decision_bundle",
  sizeBytes: kind === "router" ? 2_150_400 : 44_236_800,
  evalReport: null,
});
const ROUTER_BUNDLE = bundle("router");
const DECISION_BUNDLE = bundle("decision");

const modelRun = (
  id: string,
  kind: "router" | "decision",
  status: Run["status"],
  extra: Partial<Run> = {},
): Run => ({
  ...completedRun,
  id,
  name: kind === "router" ? "chat-router" : "support-triage",
  datasetName: kind === "router" ? "chat-traces" : "support-tickets",
  recipeKind: kind,
  status,
  currentStep: status === "completed" ? 1 : 0,
  totalSteps: 1,
  phase:
    status === "running"
      ? "training"
      : status === "completed"
        ? "completing"
        : null,
  evalReport: null,
  artifactId:
    status === "completed"
      ? (kind === "router" ? ROUTER_BUNDLE : DECISION_BUNDLE).id
      : null,
  resolvedConfig: {
    ...completedRun.resolvedConfig,
    name: kind === "router" ? "chat-router" : "support-triage",
    recipeKind: kind,
    model: kind === "router" ? "qwen/qwen3.5-2b" : "gradiated/linden-1",
    adapter: { kind: "frozen_head" },
    recipeParams:
      kind === "router"
        ? {
            candidates: [...ROUTER_CANDIDATES],
            fallback: ROUTER_FALLBACK,
            pricing: { "claude-sonnet-5-5": 0.012, "claude-opus-5-5": 0.06 },
            rubric: "resolved",
          }
        : {},
  },
  ...extra,
});

const routerDone = modelRun("run_router_done", "router", "completed", {
  evalReport: report(routerEvalReport()),
});
const routerFew = modelRun("run_router_few", "router", "completed", {
  evalReport: report({
    ...routerEvalReport({ reportPrompts: 6 }),
    warnings: [
      "Small report fold (6 complete prompts < 30): held-out quality_drop and its 95% bootstrap CI have high variance and may look degenerate.",
    ],
  }),
});
const routerTraining = modelRun("run_router_training", "router", "running");
const routerFailed = modelRun("run_router_failed", "router", "failed", {
  error:
    "RouterRecipe needs scores for at least two candidate models; found ['claude-opus-5-5'].",
});
const routerOld = modelRun("run_router_old", "router", "completed", {
  evalReport: report(
    Object.fromEntries(
      Object.entries(routerEvalReport()).filter(
        ([k]) =>
          ![
            "router",
            "pareto_curve",
            "candidate_breakdown",
            "baselines",
          ].includes(k),
      ),
    ),
  ),
});
const decisionDone = modelRun("run_decision_done", "decision", "completed", {
  evalReport: report(decisionEvalReport()),
});
const decisionTraining = modelRun(
  "run_decision_training",
  "decision",
  "running",
);
const decisionFailed = modelRun("run_decision_failed", "decision", "failed", {
  error:
    "DecisionModelRecipe needs training records with expected_output answers.",
});

const allRuns = [
  ...runs,
  routerDone,
  routerFew,
  routerTraining,
  routerFailed,
  routerOld,
  decisionDone,
  decisionTraining,
  decisionFailed,
];

const handlers = (
  examples: Record<string, Record<string, unknown>[] | null>,
  options: { noExamplesEndpoint?: boolean } = {},
) =>
  gradStoryHandlers({
    runs: allRuns,
    examples,
    artifacts: [ROUTER_BUNDLE, DECISION_BUNDLE],
    ...options,
  });

const meta = {
  ...pageMeta,
  title: "Pages/Training runs/Router and decision",
  parameters: {
    msw: handlers({
      [routerDone.id]: routerExamples(120),
      [routerFew.id]: routerExamples(6),
      [decisionDone.id]: decisionExamples(90),
    }),
  },
  play: async ({ canvasElement }) => settle(canvasElement),
} satisfies Meta<typeof Page>;

export default meta;

const runPath = (run: Run) => `/training/runs/${run.id}`;

export const RouterFinished: PageStory = {
  args: { path: runPath(routerDone) },
};

export const RouterManyExamples: PageStory = {
  args: { path: runPath(routerDone) },
  parameters: { msw: handlers({ [routerDone.id]: routerExamples(500) }) },
};

/** The console deploys before grad is upgraded: grad answers 404 route_not_found for the examples. */
export const RouterOnGradWithoutExamples: PageStory = {
  tags: ["request-failure"],
  args: { path: runPath(routerDone) },
  parameters: { msw: handlers({}, { noExamplesEndpoint: true }) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    await within(canvasElement).findByText(/This run recorded no examples\./);
  },
};

export const RouterFewExamples: PageStory = {
  args: { path: runPath(routerFew) },
};

export const RouterNoReportData: PageStory = {
  args: { path: runPath(routerOld) },
};

export const RouterTraining: PageStory = {
  args: { path: runPath(routerTraining) },
};

export const RouterFailed: PageStory = {
  args: { path: runPath(routerFailed) },
};

export const RouterExampleOpen: PageStory = {
  args: { path: runPath(routerDone) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const [first] = await within(canvasElement).findAllByRole(
      "button",
      {
        name: "Write a SQL query for monthly revenue by plan, excluding refunded invoices.",
      },
      { timeout: 5000 },
    );
    await userEvent.click(first!);
    await within(canvasElement.ownerDocument.body).findByText(
      "Predicted success",
    );
  },
};

export const DecisionFinished: PageStory = {
  args: { path: runPath(decisionDone) },
};

export const DecisionManyExamples: PageStory = {
  args: { path: runPath(decisionDone) },
  parameters: { msw: handlers({ [decisionDone.id]: decisionExamples(500) }) },
};

export const DecisionFewExamples: PageStory = {
  args: { path: runPath(decisionDone) },
  parameters: { msw: handlers({ [decisionDone.id]: decisionExamples(4) }) },
};

export const DecisionTraining: PageStory = {
  args: { path: runPath(decisionTraining) },
};

export const DecisionFailed: PageStory = {
  args: { path: runPath(decisionFailed) },
};

export const DecisionExampleOpen: PageStory = {
  args: { path: runPath(decisionDone) },
  play: async ({ canvasElement }) => {
    await settle(canvasElement);
    const [first] = await within(canvasElement).findAllByRole(
      "button",
      {
        name: "I was charged twice for the November invoice. Please refund the duplicate.",
      },
      { timeout: 5000 },
    );
    await userEvent.click(first!);
    await within(canvasElement.ownerDocument.body).findByText("Probabilities");
  },
};
