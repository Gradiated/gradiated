import type { Meta, StoryObj } from "@storybook/react-vite";

import { DecisionRunCard } from "@/components/playground/decision-run";
import { exampleDraft, routerDraft, type DecisionRun } from "@/lib/decision";

const startedAt = "2026-10-02T11:58:00.000Z";
const CANDIDATES = [
  "openai/gpt-4.1-mini",
  "z-ai/glm-5.3-flash",
  "anthropic/claude-opus-4-7",
];

const complete: DecisionRun = {
  id: "complete",
  model: "gradiated/linden-1",
  draft: exampleDraft(),
  status: "complete",
  startedAt,
  totalMs: 184,
  usage: { input_tokens: 412, cached_input_tokens: 128, output_tokens: 0 },
  answers: {
    category: {
      type: "choice",
      choice: "billing",
      confidence: 0.94,
      probabilities: { billing: 0.94, technical: 0.04, other: 0.02 },
    },
    refund_requested: { type: "noul", noul: 0.64 },
    urgency: {
      type: "score",
      score: 1.71,
      confidence: 0.74,
      legend: {
        "0": "Can wait",
        "1": "Needs attention today",
        "2": "Needs immediate attention",
      },
      probabilities: { "0": 0.03, "1": 0.23, "2": 0.74 },
    },
  },
};

const routed: DecisionRun = {
  id: "routed",
  model: "example/support-router",
  draft: routerDraft(CANDIDATES),
  status: "complete",
  startedAt,
  totalMs: 38,
  usage: { input_tokens: 96, cached_input_tokens: 0, output_tokens: 0 },
  answers: {
    model: {
      type: "choice",
      choice: "z-ai/glm-5.3-flash",
      confidence: 0.89,
      probabilities: {
        "openai/gpt-4.1-mini": 0.71,
        "z-ai/glm-5.3-flash": 0.89,
        "anthropic/claude-opus-4-7": 0.93,
      },
    },
  },
};

const Runs = ({ runs, router }: { runs: DecisionRun[]; router?: boolean }) => (
  <div className="mx-auto max-w-xl space-y-4 p-8">
    {runs.map((run) => (
      <DecisionRunCard
        key={run.id}
        run={run}
        router={router ?? false}
        onReuse={() => undefined}
      />
    ))}
  </div>
);

const meta = {
  title: "Pages/Playground/Blocks/Decision run",
  component: Runs,
} satisfies Meta<typeof Runs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Answers: Story = { args: { runs: [complete] } };
export const Router: Story = { args: { runs: [routed], router: true } };
export const Running: Story = {
  args: {
    runs: [
      {
        id: "running",
        model: complete.model,
        draft: complete.draft,
        status: "running",
        startedAt,
      },
    ],
  },
};
export const Failed: Story = {
  args: {
    runs: [
      {
        id: "failed",
        model: complete.model,
        draft: complete.draft,
        status: "failed",
        startedAt,
        totalMs: 92,
        error:
          "The model or organization is at capacity. Try again in a moment.",
      },
    ],
  },
};
