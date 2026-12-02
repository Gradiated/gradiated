import {
  DEFAULT_MODEL,
  defaultRunForm,
  type FormRecipeKind,
  type RunForm,
} from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";

export type ThinkingMode = "auto" | "on" | "off";
export type EmbeddingPoolKind = "mean" | "cls";

export interface NewRunSearch {
  dataset?: string;
  paper?: string;
  model?: string;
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

interface TrustedPaperSpec {
  slug: string;
  title: string;
  arxiv: string;
  recipe: FormRecipeKind;
  defaultModel: string;
  modelRunNames: Readonly<Record<string, string>>;
  hfDataset: string;
  hfConfig?: string;
  hfSplit?: string;
  hfRevision: string;
  hfLimit?: number;
  datasetName: string;
  maxCostUsd: string;
  gpu: string;
  epochs?: number;
  thinking?: ThinkingMode;
  beta?: number;
  maxQualityDrop?: number;
  pool?: EmbeddingPoolKind;
  temp?: number;
}

export const TRUSTED_PAPER_CATALOG: Readonly<Record<string, TrustedPaperSpec>> =
  {
    dpo: {
      slug: "dpo",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      recipe: "dpo",
      defaultModel: "qwen/qwen3-8b",
      modelRunNames: {
        "qwen/qwen3-8b": "dpo-qwen3-8b",
        "qwen/qwen3-4b": "dpo-qwen3-4b",
        "qwen/qwen3.5-9b": "dpo-qwen3-5-9b",
      },
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      hfRevision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
      hfLimit: 4000,
      datasetName: "ultrafeedback-dpo",
      maxCostUsd: "5",
      gpu: "1× H100 80 GB",
      beta: 0.1,
    },
  };

const ARTIFACT_ID_PATTERN =
  /^[a-z0-9][a-z0-9._-]{0,63}@[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const cleanString = (value: unknown, maxLength = 200): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  return trimmed;
};

export const parseNewRunSearch = (
  search: Record<string, unknown>,
): NewRunSearch => {
  const dataset = cleanString(search.dataset, 64);
  const paperRaw = cleanString(search.paper, 120);
  const paper =
    paperRaw && Object.hasOwn(TRUSTED_PAPER_CATALOG, paperRaw)
      ? paperRaw
      : undefined;
  const modelRaw = cleanString(search.model, 160);
  const spec = paper ? TRUSTED_PAPER_CATALOG[paper] : undefined;
  const model =
    spec && modelRaw && Object.hasOwn(spec.modelRunNames, modelRaw)
      ? modelRaw
      : !spec && modelRaw && ARTIFACT_ID_PATTERN.test(modelRaw)
        ? modelRaw
        : undefined;

  return {
    ...(dataset ? { dataset } : {}),
    ...(paper ? { paper } : {}),
    ...(model ? { model } : {}),
  };
};

export const paperReproFromSearch = (
  search: NewRunSearch,
): PaperReproContext | null => {
  if (!search.paper || !Object.hasOwn(TRUSTED_PAPER_CATALOG, search.paper)) {
    return null;
  }
  const spec = TRUSTED_PAPER_CATALOG[search.paper];
  if (!spec) return null;
  const model =
    search.model && Object.hasOwn(spec.modelRunNames, search.model)
      ? search.model
      : spec.defaultModel;
  const runName =
    spec.modelRunNames[model] ?? spec.modelRunNames[spec.defaultModel];

  return {
    slug: spec.slug,
    title: spec.title,
    arxiv: spec.arxiv,
    arxivUrl: `https://arxiv.org/abs/${encodeURIComponent(spec.arxiv)}`,
    guideUrl: `https://gradiated.com/papers/${spec.slug}/`,
    recipe: spec.recipe,
    model,
    hfDataset: spec.hfDataset,
    ...(spec.hfConfig ? { hfConfig: spec.hfConfig } : {}),
    ...(spec.hfSplit ? { hfSplit: spec.hfSplit } : {}),
    hfRevision: spec.hfRevision,
    ...(spec.hfLimit !== undefined ? { hfLimit: spec.hfLimit } : {}),
    datasetName: spec.datasetName,
    ...(runName ? { runName } : {}),
    maxCostUsd: spec.maxCostUsd,
    gpu: spec.gpu,
    ...(spec.epochs !== undefined ? { epochs: spec.epochs } : {}),
    ...(spec.thinking ? { thinking: spec.thinking } : {}),
    ...(spec.beta !== undefined ? { beta: spec.beta } : {}),
    ...(spec.maxQualityDrop !== undefined
      ? { maxQualityDrop: spec.maxQualityDrop }
      : {}),
    ...(spec.pool ? { pool: spec.pool } : {}),
    ...(spec.temp !== undefined ? { temp: spec.temp } : {}),
  };
};

export const initialRunFormFromSearch = (search: NewRunSearch): RunForm => {
  const paper = paperReproFromSearch(search);
  if (paper) {
    const dataset = paper.datasetName ?? "";
    const kind = paper.recipe ?? "sft";
    const base = defaultRunForm(dataset);
    const fallbackName = dataset ? `${dataset}-${kind}` : "";

    return {
      ...base,
      dataset,
      kind,
      model: paper.model ?? DEFAULT_MODEL,
      name: paper.runName ?? fallbackName,
      maxCostUsd: paper.maxCostUsd ?? "",
      epochs: paper.epochs !== undefined ? String(paper.epochs) : "",
      thinking: paper.thinking ?? "",
      beta: paper.beta !== undefined ? String(paper.beta) : "",
      maxQualityDrop:
        paper.maxQualityDrop !== undefined ? String(paper.maxQualityDrop) : "",
      pool: paper.pool ?? "",
      temp: paper.temp !== undefined ? String(paper.temp) : "",
    };
  }

  const dataset = search.dataset ?? "";
  const kind = "sft";
  const base = defaultRunForm(dataset);
  const fallbackName = dataset ? `${dataset}-${kind}` : "";

  return {
    ...base,
    dataset,
    kind,
    model: DEFAULT_MODEL,
    name: fallbackName,
    maxCostUsd: "",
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
