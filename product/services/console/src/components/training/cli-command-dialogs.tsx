import { Check, Copy, Terminal } from "@/components/pixel-icons";
import { useState } from "react";

import { CodeSnippet } from "@/components/code-snippet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { cn } from "@/lib/utils";

type PushSnippetTab = "cli" | "python";
type RunSnippetTab = "cli" | "python-managed" | "python-interactive";

export const pushDatasetSnippet = (
  tab: PushSnippetTab,
  datasetName?: string,
): { code: string; language: "bash" | "python" } => {
  const name = datasetName?.trim() || "my-dataset";
  if (tab === "python") {
    return {
      language: "python",
      code: [
        "import grad",
        "",
        "with grad.Grad() as client:",
        `    client.datasets.push(${JSON.stringify(name)}, "./records.jsonl")`,
      ].join("\n"),
    };
  }
  return {
    language: "bash",
    code: [
      "# Push a local JSONL, JSON, or Parquet file (creates a new version)",
      `grad datasets push ${name} ./records.jsonl`,
      "",
      "# Or import a dataset from Hugging Face",
      `grad datasets import hf org/dataset-repo --name ${name}`,
    ].join("\n"),
  };
};

// The SDK's recipe class for a recipe kind, with the arguments a quick start
// needs (the recipes that pick their own model take none).
// A continued artifact (`name@version`) is passed as the SDK's Artifact, as
// the docs show; a catalog id is passed as is.
const pythonModel = (model: string) =>
  model.includes("@")
    ? `client.artifacts.get(${JSON.stringify(model)})`
    : JSON.stringify(model);

const pythonRecipe = (
  recipe: string,
  model: string,
): { name: string; args: string } => {
  const m = `model=${pythonModel(model)}`;
  switch (recipe) {
    case "dpo":
      return { name: "DPORecipe", args: m };
    case "reward":
      return { name: "RewardModelRecipe", args: m };
    case "router":
      return { name: "RouterRecipe", args: "" };
    case "decision":
      return { name: "DecisionModelRecipe", args: "" };
    case "embedding":
      return { name: "EmbeddingRecipe", args: "" };
    case "distill":
      return {
        name: "DistillRecipe",
        args: `${m}, teacher="TEACHER_MODEL_ID"`,
      };
    case "cartridge":
      return {
        name: "CartridgeRecipe",
        args: `${m}, context=Context.from_file("context.md")`,
      };
    default:
      return { name: "SFTRecipe", args: m };
  }
};

export const startRunSnippet = (
  tab: RunSnippetTab,
  options?: {
    dataset?: string | undefined;
    recipe?: string | undefined;
    model?: string | undefined;
  },
): { code: string; language: "bash" | "python" } => {
  const dataset = options?.dataset?.trim() || "support-traces";
  const recipe = options?.recipe?.trim() || "sft";
  const model = options?.model?.trim() || "qwen/qwen3.5-9b";
  // Run names are at most 64 characters; leave room for "-loop".
  const slug =
    dataset.replace(/[^a-z0-9-]+/gi, "-").replace(/^-|-$/g, "") || "my";
  const runName = `${slug.slice(0, 64 - 5 - recipe.length - 1).replace(/-$/, "")}-${recipe}`;

  if (tab === "python-managed") {
    const { name: recipeClass, args } = pythonRecipe(recipe, model);
    return {
      language: "python",
      code: [
        `from grad import ${recipeClass === "CartridgeRecipe" ? "Context, " : ""}Grad`,
        `from grad.recipes import ${recipeClass}`,
        "",
        "with Grad() as client:",
        "    run = client.runs.create(",
        `        dataset=client.datasets.get(${JSON.stringify(dataset)}),`,
        `        name=${JSON.stringify(runName)},`,
        `        recipe=${recipeClass}(${args}),`,
        "        max_cost_usd=20.0,",
        "    )",
        "    run.wait()",
      ].join("\n"),
    };
  }

  if (tab === "python-interactive") {
    return {
      language: "python",
      code: [
        "from grad import Grad, Record, optim",
        "",
        "# One training example; build batches from your own records.",
        "batch = [",
        "    Record(",
        "        messages=[",
        '            {"role": "user", "content": "Count users."},',
        '            {"role": "assistant", "content": "SELECT count(*) FROM users;"},',
        "        ]",
        "    )",
        "]",
        "",
        "with Grad() as client:",
        "    with client.trainers.create(",
        `        model=${pythonModel(model)},`,
        `        name=${JSON.stringify(`${runName}-loop`)},`,
        "        max_cost_usd=25.0,",
        "    ) as trainer:",
        "        trainer.forward_backward(batch)",
        "        trainer.optim_step(optim.AdamW(lr=5e-4))",
        "        checkpoint = trainer.save_state()",
      ].join("\n"),
    };
  }

  return {
    language: "bash",
    code: [
      `grad runs create \\`,
      `  --dataset ${dataset} \\`,
      `  --recipe ${recipe} \\`,
      `  --model ${model} \\`,
      `  --name ${runName} \\`,
      `  --max-cost-usd 20`,
    ].join("\n"),
  };
};

export const PushDatasetDialog = ({
  open,
  onOpenChange,
  datasetName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  datasetName?: string | undefined;
}) => {
  const [tab, setTab] = useState<PushSnippetTab>("cli");
  const snippet = pushDatasetSnippet(tab, datasetName);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Terminal className="size-4 text-muted-foreground" />
            {datasetName ? `Push records to ${datasetName}` : "Push a dataset"}
          </DialogTitle>
          <DialogDescription>
            Upload a JSONL, JSON, or Parquet file with the{" "}
            <code className="font-mono text-xs">grad</code> CLI or Python SDK.
            Each push creates an immutable version.
          </DialogDescription>
        </DialogHeader>
        <CodeSnippet
          value={tab}
          onValueChange={setTab}
          options={[
            { value: "cli", label: "CLI" },
            { value: "python", label: "Python" },
          ]}
          code={snippet.code}
          language={snippet.language}
          copyText="Copy command"
        />
      </DialogContent>
    </Dialog>
  );
};

export const StartRunDialog = ({
  open,
  onOpenChange,
  dataset,
  recipe,
  model,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dataset?: string | undefined;
  recipe?: string | undefined;
  model?: string | undefined;
}) => {
  const [tab, setTab] = useState<RunSnippetTab>("cli");
  const snippet = startRunSnippet(tab, { dataset, recipe, model });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Terminal className="size-4 text-muted-foreground" />
            {dataset ? `Train on ${dataset}` : "Start a run"}
          </DialogTitle>
          <DialogDescription>
            Launch a managed recipe run from the CLI or Python SDK, or open an
            interactive trainer session for custom RL and post-training loops.
          </DialogDescription>
        </DialogHeader>
        <CodeSnippet
          value={tab}
          onValueChange={setTab}
          options={[
            { value: "cli", label: "CLI" },
            { value: "python-managed", label: "Python (Managed)" },
            { value: "python-interactive", label: "Python (Interactive)" },
          ]}
          code={snippet.code}
          language={snippet.language}
          copyText="Copy command"
        />
      </DialogContent>
    </Dialog>
  );
};

/** Compact monospace copyable ID badge for Run / Interactive Run detail headers. */
export const CopyIdChip = ({
  id,
  label = "Copy ID",
  className,
}: {
  id: string;
  label?: string;
  className?: string;
}) => {
  const { state, copy } = useCopyToClipboard();
  const copied = state === "copied";

  return (
    <button
      type="button"
      onClick={() => void copy(id)}
      title={copied ? "Copied" : `${label}: ${id}`}
      aria-label={copied ? "Copied ID" : `${label} ${id}`}
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <span className="truncate">{id}</span>
      {copied ? (
        <Check className="size-3 shrink-0 text-success" />
      ) : (
        <Copy className="size-3 shrink-0" />
      )}
    </button>
  );
};
