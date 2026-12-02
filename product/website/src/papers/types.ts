export type PaperCategory =
  | "RL & Reasoning"
  | "Preference Alignment"
  | "Distillation & Compression"
  | "Reward Models & Verifiers"
  | "Agents & Tool Use"
  | "Routing, Inference & Steering"
  | "PEFT, Merging & Safety"
  | "Embeddings, Calibration & Multimodal";

export type ManagedRecipeKind =
  | "sft"
  | "dpo"
  | "grpo"
  | "distill"
  | "reward"
  | "embedding"
  | "cartridge"
  | "router"
  | "decision";

export type PaperRecipeParams = {
  epochs?: number;
  thinking?: "auto" | "on" | "off";
  beta?: number;
  maxQualityDrop?: number;
  pool?: "mean" | "cls";
  temp?: number;
};

export type PaperOneClickConfig = {
  recipe: ManagedRecipeKind;
  model: string;
  gpuLabel: string;
  minGpuMemoryGb: number;
  hfDataset: string;
  hfConfig?: string;
  hfSplit?: string;
  hfRevision?: string;
  hfLimit?: number;
  datasetName: string;
  runName: string;
  maxCostUsd: number;
  estMinutes: number;
  estUsd: number;
  cliCommand: string;
  recipeParams?: PaperRecipeParams;
  recipeNote?: string;
};

export type PaperComputeTier =
  | "One-click 1× GPU"
  | "1× GPU · Managed CLI"
  | "1× GPU · Interactive Trainer"
  | "1× GPU · Sandbox + Trainer"
  | "Research reference";

export type PaperModelOption = {
  id: string;
  label: string;
  compute: string;
  minGpuMemoryGb?: number;
  duration: string;
  estCost: string;
  singleGpu: boolean;
};

export type PaperDatasetOption = {
  id: string;
  label: string;
  source: string;
  sourceUrl: string;
  sourceLabel?: string;
  examples: string;
};

export type PaperMetricRow = {
  benchmark: string;
  paperReported: string;
  templateSetup: string;
};

export type PaperBenchmarkChart = {
  metric: string;
  context: string;
  unit: string;
  higherIsBetter?: boolean;
  maxValue?: number;
  baselineLabel: string;
  baselineValue: number;
  methodLabel: string;
  methodValue: number;
  deltaLabel: string;
};

export type PaperRelatedPaper = {
  slug: string;
  note: string;
};

export type PaperWalkthroughStep = {
  title: string;
  explanation: string;
  gradCall: string;
};

export type PaperSmoothness = {
  rating: "Effortless" | "Clean" | "Custom head / loop";
  verdict: string;
};

export type PaperGuide = {
  slug: string;
  shortTitle: string;
  title: string;
  authors: string;
  year: number;
  arxivId: string;
  arxivUrl: string;
  category: PaperCategory;
  oneLiner: string;
  story: string;
  insight: string;
  whyGrad: string;
  whenToUse: string;
  relatedPapers: PaperRelatedPaper[];
  smoothness: PaperSmoothness;
  computeTier: PaperComputeTier;
  oneClick: PaperOneClickConfig | null;
  walkthrough: PaperWalkthroughStep[];
  gotchas: string[];
  linesOfCode: number;
  typicalBaselineLoc: string;
  mode: "Managed recipe" | "Custom loop";
  entrypoint: "train.py" | "cli";
  models: PaperModelOption[];
  datasets: PaperDatasetOption[];
  primitives: Array<{ label: string; href: string }>;
  codeLabel: string;
  codeLanguage: "python" | "bash";
  code: string;
  tsCode?: string;
  cliQuickstart: string;
  dryRunOutput: string;
  benchmarks: PaperMetricRow[];
  benchmarkCharts: PaperBenchmarkChart[];
  bibtex: string;
};

export const paperCategories: PaperCategory[] = [
  "RL & Reasoning",
  "Preference Alignment",
  "Distillation & Compression",
  "Reward Models & Verifiers",
  "Agents & Tool Use",
  "Routing, Inference & Steering",
  "PEFT, Merging & Safety",
  "Embeddings, Calibration & Multimodal",
];
