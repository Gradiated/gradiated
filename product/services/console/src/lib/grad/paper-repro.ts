import {
  DEFAULT_MODEL,
  RECIPE_OPTIONS,
  defaultRunForm,
  type FormRecipeKind,
  type RunForm,
} from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";
import { DATASET_NAME_PATTERN } from "@/lib/grad/upload";

export interface NewRunSearch {
  dataset?: string;
  paper?: string;
  title?: string;
  arxiv?: string;
  recipe?: FormRecipeKind;
  model?: string;
  hf_dataset?: string;
  hf_config?: string;
  hf_split?: string;
  dataset_name?: string;
  run_name?: string;
  max_cost_usd?: string;
  gpu?: string;
}

export interface PaperReproContext {
  slug: string;
  title: string;
  arxiv?: string;
  arxivUrl?: string;
  guideUrl: string;
  recipe?: FormRecipeKind;
  model?: string;
  hfDataset?: string;
  hfConfig?: string;
  hfSplit?: string;
  datasetName?: string;
  runName?: string;
  maxCostUsd?: string;
  gpu?: string;
}

const VALID_RECIPES = new Set<string>(
  RECIPE_OPTIONS.map((option) => option.value),
);

const ARXIV_ID_PATTERN = /^[a-z0-9.-]+(?:\/[a-z0-9.-]+)?$/i;
const SLUG_PATTERN = /^[a-z0-9-]+$/i;

const cleanString = (value: unknown, maxLength = 200): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  return trimmed;
};

const cleanPositiveAmount = (value: unknown): string | undefined => {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return String(parsed);
};

const cleanDatasetOrRunName = (value: unknown): string | undefined => {
  const candidate = cleanString(value, 64);
  if (!candidate) return undefined;
  return DATASET_NAME_PATTERN.test(candidate) ? candidate : undefined;
};

export const parseNewRunSearch = (
  search: Record<string, unknown>,
): NewRunSearch => {
  const dataset = cleanString(search.dataset, 64);
  const paper = cleanString(search.paper, 120);
  const title = cleanString(search.title, 180);
  const arxivRaw = cleanString(search.arxiv, 40);
  const arxiv =
    arxivRaw && ARXIV_ID_PATTERN.test(arxivRaw) ? arxivRaw : undefined;
  const recipeRaw = cleanString(search.recipe, 32);
  const recipe =
    recipeRaw && VALID_RECIPES.has(recipeRaw)
      ? (recipeRaw as FormRecipeKind)
      : undefined;
  const model = cleanString(search.model, 160);
  const hf_dataset = cleanString(search.hf_dataset, 160);
  const hf_config = cleanString(search.hf_config, 120);
  const hf_split = cleanString(search.hf_split, 80);
  const dataset_name = cleanDatasetOrRunName(search.dataset_name);
  const run_name = cleanDatasetOrRunName(search.run_name);
  const max_cost_usd = cleanPositiveAmount(search.max_cost_usd);
  const gpu = cleanString(search.gpu, 60);

  return {
    ...(dataset ? { dataset } : {}),
    ...(paper && SLUG_PATTERN.test(paper) ? { paper } : {}),
    ...(title ? { title } : {}),
    ...(arxiv ? { arxiv } : {}),
    ...(recipe ? { recipe } : {}),
    ...(model ? { model } : {}),
    ...(hf_dataset ? { hf_dataset } : {}),
    ...(hf_config ? { hf_config } : {}),
    ...(hf_split ? { hf_split } : {}),
    ...(dataset_name ? { dataset_name } : {}),
    ...(run_name ? { run_name } : {}),
    ...(max_cost_usd ? { max_cost_usd } : {}),
    ...(gpu ? { gpu } : {}),
  };
};

export const paperReproFromSearch = (
  search: NewRunSearch,
): PaperReproContext | null => {
  if (!search.paper) return null;

  return {
    slug: search.paper,
    title: search.title ?? search.paper,
    guideUrl: `https://gradiated.com/papers/${search.paper}/`,
    ...(search.arxiv
      ? {
          arxiv: search.arxiv,
          arxivUrl: `https://arxiv.org/abs/${encodeURIComponent(search.arxiv)}`,
        }
      : {}),
    ...(search.recipe ? { recipe: search.recipe } : {}),
    ...(search.model ? { model: search.model } : {}),
    ...(search.hf_dataset ? { hfDataset: search.hf_dataset } : {}),
    ...(search.hf_config ? { hfConfig: search.hf_config } : {}),
    ...(search.hf_split ? { hfSplit: search.hf_split } : {}),
    ...(search.dataset_name ? { datasetName: search.dataset_name } : {}),
    ...(search.run_name ? { runName: search.run_name } : {}),
    ...(search.max_cost_usd ? { maxCostUsd: search.max_cost_usd } : {}),
    ...(search.gpu ? { gpu: search.gpu } : {}),
  };
};

export const initialRunFormFromSearch = (search: NewRunSearch): RunForm => {
  const dataset = search.dataset ?? search.dataset_name ?? "";
  const kind = search.recipe ?? "sft";
  const base = defaultRunForm(dataset);
  const fallbackName = dataset ? `${dataset}-${kind}` : "";

  return {
    ...base,
    dataset,
    kind,
    model: search.model ?? DEFAULT_MODEL,
    name: search.run_name ?? fallbackName,
    maxCostUsd: search.max_cost_usd ?? "",
  };
};

const shellArg = (value: string): string =>
  /^[a-zA-Z0-9._/@:+-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;

export const hfImportCliCommand = (paper: PaperReproContext): string | null => {
  if (!paper.hfDataset) return null;

  const parts = ["grad datasets import hf", shellArg(paper.hfDataset)];
  if (paper.hfConfig) parts.push("--config", shellArg(paper.hfConfig));
  if (paper.hfSplit) parts.push("--split", shellArg(paper.hfSplit));
  if (paper.datasetName) parts.push("--name", shellArg(paper.datasetName));
  return parts.join(" ");
};

export const findPaperDataset = (
  datasets: readonly Dataset[],
  datasetName: string | undefined,
): Dataset | undefined =>
  datasetName
    ? datasets.find((dataset) => dataset.name === datasetName)
    : undefined;

export const findLatestPaperImport = (
  imports: readonly ImportJob[],
  datasetName: string | undefined,
): ImportJob | undefined => {
  if (!datasetName) return undefined;
  return imports
    .filter((job) => job.dataset === datasetName)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
};
