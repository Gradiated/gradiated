import { distillationPapers } from "./distillation";
import { rlReasoningPapers } from "./rl-reasoning";
import { inferenceTimePapers } from "./inference-time";
import type { PaperGuide } from "./types";

export type {
  ManagedRecipeKind,
  PaperBenchmarkChart,
  PaperCategory,
  PaperComputeTier,
  PaperDatasetOption,
  PaperGuide,
  PaperMetricRow,
  PaperModelOption,
  PaperOneClickConfig,
  PaperRecipeParams,
  PaperRelatedPaper,
  PaperSmoothness,
  PaperWalkthroughStep,
} from "./types";
export { paperCategories } from "./types";

export const papers: PaperGuide[] = [
  ...rlReasoningPapers,
  ...distillationPapers,
  ...inferenceTimePapers,
];

export const paperBySlug = (slug: string): PaperGuide | undefined =>
  papers.find((paper) => paper.slug === slug);
