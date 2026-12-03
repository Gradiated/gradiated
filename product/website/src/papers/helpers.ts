import { CONSOLE_BASE_URL } from "../urls";
import { grpoFamily } from "./grpo-family";
import type {
  ManagedRecipeKind,
  PaperCategory,
  PaperGuide,
  PaperModelOption,
} from "./types";

export type PaperFilterState = {
  category: PaperCategory | "All";
  oneClickOnly?: boolean;
  query: string;
};

const LLM_SFT_DPO_REWARD_DISTILL = new Set<string>([
  "qwen/qwen3-0.6b",
  "qwen/qwen3-1.7b",
  "qwen/qwen3-4b",
  "qwen/qwen3-8b",
  "qwen/qwen3-14b",
  "qwen/qwen3.5-0.8b",
  "qwen/qwen3.5-2b",
  "qwen/qwen3.5-4b",
  "qwen/qwen3.5-9b",
  "qwen/qwen3.8-27b",
  "qwen/qwen3.6-35b-a3b",
  "google/gemma-4-e2b-it",
  "google/gemma-4-e4b-it",
  "google/gemma-4-12b-it",
  "google/gemma-4-26b-a4b-it",
]);

const RECIPE_COMPATIBLE_MODELS: Record<
  ManagedRecipeKind,
  ReadonlySet<string>
> = {
  sft: LLM_SFT_DPO_REWARD_DISTILL,
  dpo: LLM_SFT_DPO_REWARD_DISTILL,
  grpo: LLM_SFT_DPO_REWARD_DISTILL,
  reward: LLM_SFT_DPO_REWARD_DISTILL,
  distill: LLM_SFT_DPO_REWARD_DISTILL,
  router: new Set(["qwen/qwen3-0.6b", "qwen/qwen3-1.7b"]),
  decision: new Set([
    "gradiated/linden-1",
    "qwen/qwen3-0.6b",
    "qwen/qwen3-1.7b",
  ]),
  cartridge: new Set(["qwen/qwen3-4b", "qwen/qwen3-8b", "qwen/qwen3-14b"]),
  embedding: new Set([
    "baai/bge-small-en-v1.5",
    "baai/bge-base-en-v1.5",
    "baai/bge-large-en-v1.5",
    "baai/bge-m3",
    "nomic-ai/nomic-embed-text-v1.5",
    "qwen/qwen3-embedding-0.6b",
  ]),
};

export const isModelCompatibleWithRecipe = (
  modelId: string,
  recipe: ManagedRecipeKind,
): boolean => RECIPE_COMPATIBLE_MODELS[recipe].has(modelId);

export const singleGpuModelsFor = (paper: PaperGuide): PaperModelOption[] =>
  paper.models.filter(
    (model) =>
      model.singleGpu &&
      (!paper.oneClick ||
        isModelCompatibleWithRecipe(model.id, paper.oneClick.recipe)),
  );

const modelSlugSuffix = (modelId: string): string => {
  const leaf = modelId.includes("/")
    ? (modelId.split("/").pop() ?? modelId)
    : modelId;
  return leaf
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
};

export const runNameForModel = (
  paper: PaperGuide,
  selectedModel?: string,
): string | null => {
  const oc = paper.oneClick;
  if (!oc) return null;
  const targetModel = selectedModel || oc.model;
  if (targetModel === oc.model) return oc.runName;
  const suffix = modelSlugSuffix(targetModel);
  const candidate = suffix ? `${paper.slug}-${suffix}` : oc.runName;
  return candidate.slice(0, 64).replace(/-+$/, "");
};

export type PaperRunStep = {
  command: string;
  href?: string;
  linkLabel?: string;
  note?: string;
  title: string;
};

const INSTALL_CLI_CMD = "brew install gradiated/tap/grad";

const joinShellCommands = (script: string): string[] => {
  const blocks: string[] = [];
  let current: string[] = [];
  let continuing = false;

  const flush = (): void => {
    if (current.length > 0) {
      blocks.push(current.join("\n").trim());
      current = [];
    }
  };

  for (const rawLine of script.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (!continuing) flush();
      continue;
    }

    if (continuing) {
      current.push(rawLine);
      continuing = trimmed.endsWith("\\");
      continue;
    }

    if (trimmed.startsWith("#")) {
      const hasCommand = current.some((line) => !line.trim().startsWith("#"));
      if (hasCommand) flush();
      current.push(rawLine);
      continue;
    }

    current.push(rawLine);
    continuing = trimmed.endsWith("\\");
  }

  flush();
  return blocks.filter(Boolean);
};

const stripStepNumberComment = (line: string): string =>
  line.replace(/^(\s*#\s*)\d+\.\s+/, "$1");

const isSetupOnlyCommand = (line: string): boolean => {
  const trimmed = line.trim();
  return (
    /^pip\s+install\b/.test(trimmed) ||
    /^grad\s+login\b/.test(trimmed) ||
    /^brew\s+install\b/.test(trimmed)
  );
};

const isWatchCommand = (line: string): boolean =>
  /^grad\s+(?:trainers|runs)\s+watch\b/.test(line.trim());

export const buildPaperRunSteps = (
  paper: PaperGuide,
  selectedModel?: string,
): PaperRunStep[] => {
  if (paper.oneClick) {
    return [
      { title: "Install grad", command: INSTALL_CLI_CMD },
      { title: "Log in", command: "grad login" },
      { title: "Run", command: cliCommandForModel(paper, selectedModel) },
    ];
  }

  const needsPython = /^\s*python\b/m.test(paper.cliQuickstart);
  const needsTorch =
    needsPython &&
    (/grad-sdk\[torch\]/.test(paper.cliQuickstart) ||
      /^\s*(?:import|from)\s+torch\b/m.test(paper.code));

  const installCommand = needsPython
    ? `${INSTALL_CLI_CMD}\n${needsTorch ? "pip install 'grad-sdk[torch]'" : "pip install grad-sdk"}`
    : INSTALL_CLI_CMD;

  const runBlocks: string[] = [];
  const watchCommands: string[] = [];

  for (const block of joinShellCommands(paper.cliQuickstart)) {
    const lines = block.split("\n");
    const kept: string[] = [];
    let pendingComments: string[] = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith("#")) {
        pendingComments.push(stripStepNumberComment(line));
        continue;
      }

      const cmdLines = [line];
      while (
        cmdLines[cmdLines.length - 1].trim().endsWith("\\") &&
        i + 1 < lines.length
      ) {
        i += 1;
        cmdLines.push(lines[i]);
      }

      if (isSetupOnlyCommand(line)) {
        pendingComments = [];
        continue;
      }

      if (isWatchCommand(line)) {
        watchCommands.push(cmdLines.join("\n").trim());
        pendingComments = [];
        continue;
      }

      kept.push(...pendingComments, ...cmdLines);
      pendingComments = [];
    }

    const cleaned = kept.join("\n").trim();
    if (cleaned) runBlocks.push(cleaned);
  }

  const runCommand =
    runBlocks.join("\n\n").trim() ||
    (needsPython ? `python ${paper.codeLabel}` : paper.cliQuickstart.trim());

  const steps: PaperRunStep[] = [
    { title: "Install grad", command: installCommand },
    { title: "Log in", command: "grad login" },
    needsPython
      ? {
          title: "Run",
          note: "Save",
          linkLabel: paper.codeLabel,
          href: "#implementation",
          command: runCommand,
        }
      : { title: "Run", command: runCommand },
  ];

  if (watchCommands.length > 0) {
    steps.push({
      title: "Watch live",
      command: watchCommands.join("\n"),
    });
  }

  return steps;
};

export const cliCommandForModel = (
  paper: PaperGuide,
  selectedModel?: string,
): string => {
  if (!paper.oneClick) return paper.cliQuickstart;
  const targetModel = selectedModel || paper.oneClick.model;
  if (targetModel === paper.oneClick.model) return paper.oneClick.cliCommand;
  const targetRunName =
    runNameForModel(paper, targetModel) ?? paper.oneClick.runName;
  return paper.oneClick.cliCommand
    .replace(`--model ${paper.oneClick.model}`, `--model ${targetModel}`)
    .replace(`--name ${paper.oneClick.runName}`, `--name ${targetRunName}`);
};

export const buildOneClickConsoleUrl = (
  paper: PaperGuide,
  selectedModel?: string,
  consoleBaseUrl: string = CONSOLE_BASE_URL,
): string | null => {
  const oc = paper.oneClick;
  if (!oc) return null;

  const model = selectedModel || oc.model;
  const runName = runNameForModel(paper, model) ?? oc.runName;
  const params = new URLSearchParams({
    paper: paper.slug,
    title: paper.shortTitle,
    arxiv: paper.arxivId,
    recipe: oc.recipe,
    model,
    hf_dataset: oc.hfDataset,
    dataset_name: oc.datasetName,
    run_name: runName,
    max_cost_usd: String(oc.maxCostUsd),
    gpu: oc.gpuLabel,
  });

  if (oc.hfConfig) params.set("hf_config", oc.hfConfig);
  if (oc.hfSplit) params.set("hf_split", oc.hfSplit);
  if (oc.hfRevision) params.set("hf_revision", oc.hfRevision);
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

export const buildAgentPrompt = (
  paper: PaperGuide,
  selectedModel?: string,
): string => {
  const oc = paper.oneClick;
  if (oc) {
    const model = selectedModel || oc.model;
    const runName = runNameForModel(paper, model) ?? oc.runName;
    const segments = cliCommandForModel(paper, model)
      .split("&&")
      .map((part) => part.trim())
      .filter(Boolean);
    const importSegment = segments.find((part) =>
      part.startsWith("grad datasets import "),
    );
    const trainSegment =
      segments.find((part) => part.startsWith("grad train ")) ??
      `grad train --dataset ${oc.datasetName} --name ${runName} --recipe ${oc.recipe} --model ${model}`;
    const dryRunCommand = `${trainSegment
      .replace(/\s+--wait\b/g, "")
      .replace(/\s+--max-cost-usd\s+\S+/g, "")} --dry-run --json`;
    const importStep = importSegment
      ? `2. Import the public dataset once (\`${importSegment}\`), then run a dry-run plan first (\`${dryRunCommand}\`) and fix any warnings.`
      : `2. Import the public dataset \`${oc.hfDataset}\` into \`${oc.datasetName}\`, then run a dry-run plan first (\`${dryRunCommand}\`) and fix any warnings.`;
    return [
      `Reproduce "${paper.shortTitle}" (${paper.authors}, ${paper.year}; arXiv:${paper.arxivId}) using grad.`,
      `Paper guide: https://gradiated.com/papers/${paper.slug}/`,
      "",
      "Steps:",
      `1. Verify grad CLI auth and target profile (\`grad config show\`).`,
      importStep,
      `3. Launch the single-GPU run with a $${oc.maxCostUsd} spend cap:`,
      "```bash",
      trainSegment,
      "```",
      `4. Inspect the held-out eval_report (\`grad runs get <run_id> --json\`) and download the artifact (\`grad artifacts download ${runName}@latest\`).`,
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
  { category, oneClickOnly = false, query }: PaperFilterState,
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
      grpoFamily.has(paper.slug) ? "GRPO Family" : "",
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
