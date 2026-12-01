import type { Meta, StoryObj } from "@storybook/react-vite";

import { completedRun, evals, plan, records } from "@/stories/grad-fixtures";
import { Canvas } from "@/stories/states";
import { EvalReportCard } from "./eval-report-card";
import { EvalSummaryTable } from "./eval-summary-table";
import { PlanSummary } from "./plan-summary";
import { RecordsTable } from "./records-preview";

const meta = {
  title: "Components/Training/Reports",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const base = {
  selectedStep: 1200,
  bestStep: 1200,
  finalStep: 1500,
  trainRecords: 11_856,
  evalRecords: 624,
  warnings: [],
};

export const EvalReports: Story = {
  render: () => (
    <Canvas className="grid max-w-5xl gap-5 lg:grid-cols-2">
      <EvalReportCard
        kind="dpo"
        report={completedRun.evalReport}
        checkpointEvals={completedRun.checkpointEvals}
      />
      <EvalReportCard
        kind="sft"
        report={{
          ...base,
          metricName: "eval_loss",
          metricMode: "min",
          evalLoss: 0.6121,
          evalTokenAccuracy: 0.743,
          trainedTokenFraction: 0.41,
          trainExamples: 11_856,
          evalExamples: 624,
          truncated: 3,
        }}
        checkpointEvals={[]}
      />
      <EvalReportCard
        kind="router"
        report={{
          ...base,
          metricName: "eval_loss",
          evalLoss: 0.3012,
          selection_eval_loss: 0.289,
          heldout_eval_loss: 0.3012,
          candidates: ["qwen3-8b", "gpt-4.1-mini"],
          fallbackModel: "gpt-4.1-mini",
          fallbackQuality: 0.83,
          routesAnyTraffic: true,
          paretoSummary: {
            targetMaxDrop: 0.02,
            routedQuality: 0.818,
            qualityDrop: 0.012,
            qualityDropCi95: [0.004, 0.021],
            offloadRate: 0.64,
            costSavingsPct: 0.52,
            ece: 0.031,
            threshold: null,
            temperature: 1,
            policy: "utility",
            lambda: 18.5,
          },
          candidate_breakdown: {
            "qwen3-8b": {
              routed_share: 0.64,
              routed_count: 192,
              mean_quality: 0.79,
              routed_quality: 0.81,
              mean_cost_usd: 0.0004,
              ece: 0.024,
            },
            "gpt-4.1-mini": {
              routed_share: 0.36,
              routed_count: 108,
              mean_quality: 0.83,
              routed_quality: 0.833,
              mean_cost_usd: 0.002,
              ece: 0.019,
            },
          },
          baselines: {
            fallback: { quality: 0.83, mean_cost_usd: 0.002 },
            router: {
              quality: 0.818,
              mean_cost_usd: 0.00096,
              quality_drop: 0.012,
              offload_rate: 0.64,
              cost_savings_pct: 0.52,
            },
            oracle: {
              quality: 0.86,
              mean_cost_usd: 0.00072,
              quality_drop: -0.03,
              offload_rate: 0.78,
              cost_savings_pct: 0.64,
            },
          },
          pareto_curve: [
            {
              policy: "utility",
              lambda: 10,
              threshold: null,
              routed_quality: 0.825,
              quality_drop: 0.005,
              offload_rate: 0.42,
              cost_savings_pct: 0.34,
            },
            {
              policy: "utility",
              lambda: 18.5,
              threshold: null,
              routed_quality: 0.818,
              quality_drop: 0.012,
              offload_rate: 0.64,
              cost_savings_pct: 0.52,
            },
          ],
          truncation_stats: {
            max_seq_len: 2048,
            truncation_side: "left",
            total_prompts: 624,
            truncated_prompts: 18,
            truncated_pct: 0.0288,
            token_length_p50: 410,
            token_length_p95: 1620,
            token_length_max: 2490,
          },
        }}
        checkpointEvals={[]}
      />
      <EvalReportCard
        kind="embedding"
        report={{
          ...base,
          metricName: "recall_at_10",
          metricMode: "max",
          recallAt1: 0.61,
          recallAt5: 0.84,
          recallAt10: 0.91,
          mrr: 0.712,
          corpusSize: 8_400,
          baseline: {
            recallAt1: 0.44,
            recallAt5: 0.7,
            recallAt10: 0.79,
            mrr: 0.55,
          },
        }}
        checkpointEvals={[]}
      />
      <EvalReportCard kind="cartridge" report={null} checkpointEvals={[]} />
    </Canvas>
  ),
};

export const EvalSummary: Story = {
  render: () => (
    <Canvas>
      <EvalSummaryTable
        summaries={evals[0]?.summary ?? []}
        baseline={evals[0]?.baseline ?? null}
      />
    </Canvas>
  ),
};

export const RunPlan: Story = {
  render: () => (
    <Canvas className="max-w-4xl">
      <PlanSummary plan={plan} />
    </Canvas>
  ),
};

export const DatasetRecords: Story = {
  render: () => (
    <Canvas>
      <div className="overflow-hidden rounded-lg border bg-card">
        <RecordsTable records={records} loading={false} />
      </div>
    </Canvas>
  ),
};
