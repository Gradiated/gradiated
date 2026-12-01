import { CONSOLE_BASE_URL } from "../urls";
import type { PaperCategory, PaperGuide, PaperModelOption } from "./types";

export type PaperFilterState = {
  category: PaperCategory | "All";
  oneClickOnly: boolean;
  query: string;
};

export const singleGpuModelsFor = (paper: PaperGuide): PaperModelOption[] =>
  paper.models.filter((model) => model.singleGpu);

/**
 * Replaces the model flag in a paper's one-click CLI command when the reader
 * picks a different single-GPU base model in the launch rail.
 */
export const cliCommandForModel = (
  paper: PaperGuide,
  selectedModel?: string,
): string => {
  if (!paper.oneClick) return paper.cliQuickstart;
  const targetModel = selectedModel || paper.oneClick.model;
  if (targetModel === paper.oneClick.model) return paper.oneClick.cliCommand;
  return paper.oneClick.cliCommand.replace(
    `--model ${paper.oneClick.model}`,
    `--model ${targetModel}`,
  );
};

/**
 * Builds the real Console One-Click URL for managed single-GPU papers.
 * Returns null for non-one-click papers so no broken deploy CTA can be rendered.
 */
export const buildOneClickConsoleUrl = (
  paper: PaperGuide,
  selectedModel?: string,
  consoleBaseUrl: string = CONSOLE_BASE_URL,
): string | null => {
  const oc = paper.oneClick;
  if (!oc) return null;

  const model = selectedModel || oc.model;
  const params = new URLSearchParams({
    paper: paper.slug,
    title: paper.shortTitle,
    arxiv: paper.arxivId,
    recipe: oc.recipe,
    model,
    hf_dataset: oc.hfDataset,
    dataset_name: oc.datasetName,
    run_name: oc.runName,
    max_cost_usd: String(oc.maxCostUsd),
    gpu: oc.gpuLabel,
  });

  if (oc.hfConfig) params.set("hf_config", oc.hfConfig);
  if (oc.hfSplit) params.set("hf_split", oc.hfSplit);
  if (oc.hfLimit !== undefined) params.set("hf_limit", String(oc.hfLimit));

  const rp = oc.recipeParams;
  if (rp?.epochs !== undefined) params.set("epochs", String(rp.epochs));
  if (rp?.thinking) params.set("thinking", rp.thinking);
  if (rp?.beta !== undefined) params.set("beta", String(rp.beta));
  if (rp?.maxQualityDrop !== undefined) {
    params.set("max_quality_drop", String(rp.maxQualityDrop));
  }
  if (rp?.pool) params.set("pool", rp.pool);
  if (rp?.temp !== undefined) params.set("temp", String(rp.temp));

  return `${consoleBaseUrl.replace(/\/+$/, "")}/training/runs/new?${params.toString()}`;
};

/**
 * Concise, realistic coding-agent prompt referencing only real `grad` CLI and
 * SDK commands so Claude Code or Codex can reproduce the paper cleanly.
 */
export const buildAgentPrompt = (
  paper: PaperGuide,
  selectedModel?: string,
): string => {
  const oc = paper.oneClick;
  if (oc) {
    const model = selectedModel || oc.model;
    const command = cliCommandForModel(paper, model);
    return [
      `Reproduce "${paper.shortTitle}" (${paper.authors}, ${paper.year}; arXiv:${paper.arxivId}) using grad.`,
      `Paper guide: https://gradiated.com/papers/${paper.slug}/`,
      "",
      "Steps:",
      `1. Verify grad CLI auth and target profile (\`grad config show\`).`,
      `2. Import the public dataset \`${oc.hfDataset}\` into \`${oc.datasetName}\`, then run a dry-run plan first (\`grad train --dataset ${oc.datasetName} --name ${oc.runName} --recipe ${oc.recipe} --model ${model} --dry-run --json\`) and fix any warnings.`,
      `3. Launch the single-GPU run with a $${oc.maxCostUsd} spend cap:`,
      "```bash",
      command,
      "```",
      `4. Inspect the held-out eval_report (\`grad runs get <run_id> --json\`) and download the artifact (\`grad artifacts download ${oc.runName}@latest\`).`,
    ].join("\n");
  }

  return [
    `Implement and reproduce "${paper.shortTitle}" (${paper.authors}, ${paper.year}; arXiv:${paper.arxivId}) with grad.`,
    `Paper guide: https://gradiated.com/papers/${paper.slug}/`,
    `Compute tier: ${paper.computeTier} (${paper.mode}, ${paper.entrypoint}).`,
    "",
    "Steps:",
    `1. Inspect the grad primitives referenced in the guide: ${paper.primitives.map((p) => p.label).join(", ")}.`,
    `2. Start from the guide's \`${paper.codeLabel}\` implementation (${paper.linesOfCode} lines of grad vs. ${paper.typicalBaselineLoc} baseline).`,
    "3. Run the verification / quickstart command:",
    "```bash",
    paper.cliQuickstart,
    "```",
    `4. Watch for these paper-specific gotchas: ${paper.gotchas.slice(0, 2).join(" ")}`,
  ].join("\n");
};

export const filterPapers = (
  list: readonly PaperGuide[],
  { category, oneClickOnly, query }: PaperFilterState,
): PaperGuide[] => {
  const needle = query.trim().toLowerCase();

  return list.filter((paper) => {
    if (category !== "All" && paper.category !== category) return false;
    if (oneClickOnly && paper.oneClick === null) return false;
    if (!needle) return true;

    const haystack = [
      paper.shortTitle,
      paper.title,
      paper.authors,
      paper.arxivId,
      String(paper.year),
      paper.category,
      paper.oneLiner,
      paper.computeTier,
      paper.oneClick?.recipe ?? "",
      paper.oneClick?.model ?? "",
      paper.oneClick?.hfDataset ?? "",
      ...paper.primitives.map((primitive) => primitive.label),
    ]
      .join(" ")
      .toLowerCase();

    return needle
      .split(/\s+/)
      .filter(Boolean)
      .every((term) => haystack.includes(term));
  });
};

export const computeLibraryStats = (
  list: readonly PaperGuide[],
): { total: number; oneClickCount: number; medianLoc: number } => {
  const total = list.length;
  const oneClickCount = list.filter((paper) => paper.oneClick !== null).length;
  if (total === 0) return { total: 0, oneClickCount: 0, medianLoc: 0 };

  const sortedLoc = [...list]
    .map((paper) => paper.linesOfCode)
    .sort((a, b) => a - b);
  const mid = Math.floor(sortedLoc.length / 2);
  const medianLoc =
    sortedLoc.length % 2 === 1
      ? sortedLoc[mid]
      : Math.round((sortedLoc[mid - 1] + sortedLoc[mid]) / 2);

  return { total, oneClickCount, medianLoc };
};
