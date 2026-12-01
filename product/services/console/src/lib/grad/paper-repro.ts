import {
  DEFAULT_MODEL,
  RECIPE_OPTIONS,
  defaultRunForm,
  type FormRecipeKind,
  type RunForm,
} from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";
import { DATASET_NAME_PATTERN } from "@/lib/grad/upload";

export type ThinkingMode = "auto" | "on" | "off";
export type EmbeddingPoolKind = "mean" | "cls";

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
  hf_revision?: string;
  hf_limit?: string;
  dataset_name?: string;
  run_name?: string;
  max_cost_usd?: string;
  gpu?: string;
  epochs?: string;
  thinking?: ThinkingMode;
  beta?: string;
  max_quality_drop?: string;
  pool?: EmbeddingPoolKind;
  temp?: string;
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
  hfRevision?: string;
  hfLimit?: number;
  datasetName?: string;
  runName?: string;
  maxCostUsd?: string;
  gpu?: string;
  epochs?: number;
  thinking?: ThinkingMode;
  beta?: number;
  maxQualityDrop?: number;
  pool?: EmbeddingPoolKind;
  temp?: number;
}

const VALID_RECIPES = new Set<string>(
  RECIPE_OPTIONS.map((option) => option.value),
);
const VALID_THINKING = new Set<ThinkingMode>(["auto", "on", "off"]);
const VALID_POOLS = new Set<EmbeddingPoolKind>(["mean", "cls"]);

const ARXIV_ID_PATTERN = /^[a-z0-9.-]+(?:\/[a-z0-9.-]+)?$/i;
const SLUG_PATTERN = /^[a-z0-9-]+$/i;
const REVISION_PATTERN = /^[a-z0-9._/-]+$/i;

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

const cleanPositiveInt = (
  value: unknown,
  max = 10_000_000,
): string | undefined => {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > max)
    return undefined;
  return String(parsed);
};

const cleanUnitInterval = (value: unknown): string | undefined => {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return undefined;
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
  const hfRevisionRaw = cleanString(search.hf_revision, 80);
  const hf_revision =
    hfRevisionRaw && REVISION_PATTERN.test(hfRevisionRaw)
      ? hfRevisionRaw
      : undefined;
  const hf_limit = cleanPositiveInt(search.hf_limit);
  const dataset_name = cleanDatasetOrRunName(search.dataset_name);
  const run_name = cleanDatasetOrRunName(search.run_name);
  const max_cost_usd = cleanPositiveAmount(search.max_cost_usd);
  const gpu = cleanString(search.gpu, 60);
  const epochs = cleanPositiveInt(search.epochs, 100);
  const thinkingRaw = cleanString(search.thinking, 16);
  const thinking =
    thinkingRaw && VALID_THINKING.has(thinkingRaw as ThinkingMode)
      ? (thinkingRaw as ThinkingMode)
      : undefined;
  const beta = cleanPositiveAmount(search.beta);
  const max_quality_drop = cleanUnitInterval(search.max_quality_drop);
  const poolRaw = cleanString(search.pool, 16);
  const pool =
    poolRaw && VALID_POOLS.has(poolRaw as EmbeddingPoolKind)
      ? (poolRaw as EmbeddingPoolKind)
      : undefined;
  const temp = cleanPositiveAmount(search.temp);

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
    ...(hf_revision ? { hf_revision } : {}),
    ...(hf_limit ? { hf_limit } : {}),
    ...(dataset_name ? { dataset_name } : {}),
    ...(run_name ? { run_name } : {}),
    ...(max_cost_usd ? { max_cost_usd } : {}),
    ...(gpu ? { gpu } : {}),
    ...(epochs ? { epochs } : {}),
    ...(thinking ? { thinking } : {}),
    ...(beta ? { beta } : {}),
    ...(max_quality_drop ? { max_quality_drop } : {}),
    ...(pool ? { pool } : {}),
    ...(temp ? { temp } : {}),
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
    ...(search.hf_revision ? { hfRevision: search.hf_revision } : {}),
    ...(search.hf_limit ? { hfLimit: Number(search.hf_limit) } : {}),
    ...(search.dataset_name ? { datasetName: search.dataset_name } : {}),
    ...(search.run_name ? { runName: search.run_name } : {}),
    ...(search.max_cost_usd ? { maxCostUsd: search.max_cost_usd } : {}),
    ...(search.gpu ? { gpu: search.gpu } : {}),
    ...(search.epochs ? { epochs: Number(search.epochs) } : {}),
    ...(search.thinking ? { thinking: search.thinking } : {}),
    ...(search.beta ? { beta: Number(search.beta) } : {}),
    ...(search.max_quality_drop
      ? { maxQualityDrop: Number(search.max_quality_drop) }
      : {}),
    ...(search.pool ? { pool: search.pool } : {}),
    ...(search.temp ? { temp: Number(search.temp) } : {}),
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
    epochs: search.epochs ?? "",
    thinking: search.thinking ?? "",
    beta: search.beta ?? "",
    maxQualityDrop: search.max_quality_drop ?? "",
    pool: search.pool ?? "",
    temp: search.temp ?? "",
  };
};

const shellArg = (value: string): string =>
  /^[a-zA-Z0-9._/@:+-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;

export const hfImportCliCommand = (
  paper: PaperReproContext,
  datasetNameOverride?: string,
): string | null => {
  if (!paper.hfDataset) return null;

  const targetName = datasetNameOverride ?? paper.datasetName;
  const parts = ["grad datasets import hf", shellArg(paper.hfDataset)];
  if (paper.hfConfig) parts.push("--config", shellArg(paper.hfConfig));
  if (paper.hfSplit) parts.push("--split", shellArg(paper.hfSplit));
  if (paper.hfRevision) parts.push("--revision", shellArg(paper.hfRevision));
  if (paper.hfLimit !== undefined) parts.push("--limit", String(paper.hfLimit));
  if (targetName) parts.push("--name", shellArg(targetName));
  return parts.join(" ");
};

export const paperCliCommand = (paper: PaperReproContext): string | null => {
  const importCmd = hfImportCliCommand(paper);
  if (!importCmd || !paper.datasetName || !paper.recipe) return importCmd;

  const recipeFlag = paper.recipe === "reward" ? "reward-model" : paper.recipe;
  const trainParts = [
    "grad train",
    "--dataset",
    shellArg(paper.datasetName),
    "--name",
    shellArg(paper.runName ?? `${paper.datasetName}-${paper.recipe}`),
    "--recipe",
    shellArg(recipeFlag),
  ];
  if (paper.model) trainParts.push("--model", shellArg(paper.model));
  if (paper.epochs !== undefined)
    trainParts.push("--epochs", String(paper.epochs));
  if (paper.thinking) trainParts.push("--thinking", shellArg(paper.thinking));
  if (paper.beta !== undefined) trainParts.push("--beta", String(paper.beta));
  if (paper.maxQualityDrop !== undefined) {
    trainParts.push("--max-quality-drop", String(paper.maxQualityDrop));
  }
  if (paper.pool) trainParts.push("--pool", shellArg(paper.pool));
  if (paper.temp !== undefined) trainParts.push("--temp", String(paper.temp));
  if (paper.maxCostUsd) {
    trainParts.push("--max-cost-usd", shellArg(paper.maxCostUsd));
  }
  trainParts.push("--wait");
  return `${importCmd} && ${trainParts.join(" ")}`;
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

export const isImportActive = (job: ImportJob | undefined): boolean =>
  job?.status === "queued" || job?.status === "running";

export const findActivePaperImport = (
  imports: readonly ImportJob[],
  datasetName: string | undefined,
): ImportJob | undefined => {
  if (!datasetName) return undefined;
  return imports
    .filter((job) => job.dataset === datasetName && isImportActive(job))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
};

export const doesImportMatchPaper = (
  job: ImportJob | undefined,
  paper: PaperReproContext,
): boolean => {
  if (!job || job.status !== "completed" || !paper.hfDataset) return false;
  if (job.source.kind !== "hf") return false;
  return (
    job.source.repo === paper.hfDataset &&
    (job.source.config ?? undefined) === paper.hfConfig &&
    (job.source.split ?? undefined) === paper.hfSplit &&
    (job.source.revision ?? undefined) === paper.hfRevision &&
    (job.source.limit ?? undefined) === paper.hfLimit
  );
};

export const findVerifiedPaperImport = (
  imports: readonly ImportJob[],
  dataset: Dataset | undefined,
  paper: PaperReproContext | undefined,
): ImportJob | undefined => {
  if (!dataset || !paper?.hfDataset) return undefined;
  return imports
    .filter(
      (job) =>
        job.dataset === dataset.name &&
        job.datasetVersion === dataset.version &&
        doesImportMatchPaper(job, paper),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
};

export const isPaperDatasetReady = (
  dataset: Dataset | undefined,
  imports: readonly ImportJob[],
  paper?: PaperReproContext,
): boolean => {
  if (
    !dataset ||
    dataset.version <= 0 ||
    dataset.recordCount <= 0 ||
    findActivePaperImport(imports, dataset.name)
  ) {
    return false;
  }
  if (!paper?.hfDataset) return true;
  return Boolean(findVerifiedPaperImport(imports, dataset, paper));
};

export const isPaperLaunchBlocked = (
  paper: PaperReproContext | null,
  verifiedDataset: Dataset | undefined,
  datasetReady: boolean,
  selectedDatasetName: string | undefined,
): boolean => {
  if (!paper?.hfDataset) return false;
  if (!datasetReady || !verifiedDataset) return true;
  return selectedDatasetName !== verifiedDataset.name;
};

export const distinctReproDatasetName = (baseName: string): string => {
  const suffix = "-repro";
  const maxBase = Math.max(1, 64 - suffix.length);
  const trimmed = baseName.slice(0, maxBase).replace(/[-._]+$/, "") || "paper";
  return `${trimmed}${suffix}`;
};

export const paperImportTargetName = (
  targetDatasetName: string | undefined,
  fallbackDatasetName: string | undefined,
  provenanceMismatch: boolean,
): string | undefined =>
  provenanceMismatch && fallbackDatasetName
    ? fallbackDatasetName
    : targetDatasetName;

export const isPaperProvenanceReady = (
  paper: PaperReproContext | null,
  canonicalSuccess: boolean,
  fallbackSuccess: boolean,
  importsSuccess: boolean,
  provenanceError: unknown,
): boolean => {
  if (!paper?.hfDataset || !paper.datasetName) return true;
  return (
    canonicalSuccess && fallbackSuccess && importsSuccess && !provenanceError
  );
};

export const resolvePaperDatasetTarget = (
  canonicalName: string | undefined,
  canonicalDataset: Dataset | undefined,
  fallbackName: string | undefined,
  fallbackDataset: Dataset | undefined,
  imports: readonly ImportJob[],
  paper: PaperReproContext | undefined,
): { datasetName: string | undefined; dataset: Dataset | undefined } => {
  if (
    canonicalName &&
    (isPaperDatasetReady(canonicalDataset, imports, paper) ||
      findActivePaperImport(imports, canonicalName))
  ) {
    return { datasetName: canonicalName, dataset: canonicalDataset };
  }
  if (
    fallbackName &&
    (isPaperDatasetReady(fallbackDataset, imports, paper) ||
      findActivePaperImport(imports, fallbackName))
  ) {
    return { datasetName: fallbackName, dataset: fallbackDataset };
  }
  return { datasetName: canonicalName, dataset: canonicalDataset };
};
