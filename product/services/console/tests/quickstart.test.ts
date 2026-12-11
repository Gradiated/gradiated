import { TRAINING_BASE_MODELS } from "@gradiated/contracts/model-catalog";
import { describe, expect, it } from "vitest";

import {
  QUICKSTART_DATASET,
  QUICKSTART_DOWNLOAD_COMMAND,
  QUICKSTART_MODEL_NAME,
  QUICKSTART_STEPS,
  completedQuickstartSteps,
  isQuickstartCompleted,
} from "@/lib/quickstart";

describe("quickstart commands", () => {
  const command = (id: string) =>
    QUICKSTART_STEPS.find((step) => step.id === id)!.command;

  it("match the grad README quickstart", () => {
    expect(QUICKSTART_STEPS.map((step) => step.command)).toEqual([
      "brew install gradiated/tap/grad",
      "grad login",
      `grad datasets import hf dvgodoy/yoda_sentences \\
  --split train \\
  --column prompt=sentence \\
  --column completion=translation_extra`,
      `grad train --plan \\
  --dataset yoda_sentences --name yoda --recipe sft \\
  --model qwen/qwen3.5-0.8b --batch-size 8 --epochs 3 --thinking off`,
      `grad train \\
  --dataset yoda_sentences --name yoda --recipe sft \\
  --model qwen/qwen3.5-0.8b --batch-size 8 --epochs 3 --thinking off \\
  --max-cost-usd 1 --wait`,
      "grad deploy yoda@latest",
    ]);
    expect(QUICKSTART_DOWNLOAD_COMMAND).toBe(
      "grad artifacts download yoda@latest --output ./yoda",
    );
  });

  it("import the dataset under QUICKSTART_DATASET", () => {
    // Without --name, grad names an HF import after the repo.
    const repo = /import hf (\S+)/.exec(command("import"))![1]!;

    expect(command("import")).not.toContain("--name");
    expect(repo.split("/").at(-1)).toBe(QUICKSTART_DATASET);
  });

  it("train a run named QUICKSTART_MODEL_NAME on an active training base", () => {
    const eligible = new Set(
      TRAINING_BASE_MODELS.map((model) => model.id.toLowerCase()),
    );
    for (const id of ["plan", "train"]) {
      expect(command(id)).toContain(
        `--dataset ${QUICKSTART_DATASET} --name ${QUICKSTART_MODEL_NAME}`,
      );
      const model = /--model (\S+)/.exec(command(id))?.[1];
      expect(model).toBeDefined();
      expect(eligible.has(model!.toLowerCase())).toBe(true);
    }
  });

  it("deploy and download QUICKSTART_MODEL_NAME", () => {
    // grad deploy publishes under the artifact's name, the run's --name.
    expect(command("finish")).toBe(
      `grad deploy ${QUICKSTART_MODEL_NAME}@latest`,
    );
    expect(QUICKSTART_DOWNLOAD_COMMAND).toContain(
      `${QUICKSTART_MODEL_NAME}@latest`,
    );
  });
});

describe("quickstart progress", () => {
  const ts = "2026-09-01T12:00:00.000Z";

  it("treats deploy or artifact download as completing the quickstart", () => {
    expect(isQuickstartCompleted(undefined)).toBe(false);
    expect(isQuickstartCompleted({})).toBe(false);
    expect(isQuickstartCompleted({ cli_login: ts, cli_train: ts })).toBe(false);
    expect(isQuickstartCompleted({ cli_deploy: ts })).toBe(true);
    expect(isQuickstartCompleted({ cli_artifacts_download: ts })).toBe(true);
  });

  it("infers earlier prerequisite steps from recorded actions and workspace state", () => {
    expect([...completedQuickstartSteps({})]).toEqual([]);

    expect([
      ...completedQuickstartSteps({ completedActions: { cli_login: ts } }),
    ]).toEqual(["install", "login"]);

    expect([
      ...completedQuickstartSteps({
        completedActions: { cli_datasets_import: ts },
      }),
    ]).toEqual(["install", "login", "import"]);

    expect([
      ...completedQuickstartSteps({
        completedActions: { cli_train: ts },
      }),
    ]).toEqual(["install", "login", "import", "plan", "train"]);

    expect([
      ...completedQuickstartSteps({
        completedActions: { cli_deploy: ts },
      }),
    ]).toEqual(["install", "login", "import", "plan", "train", "finish"]);

    expect([
      ...completedQuickstartSteps({ hasDatasets: true, hasRuns: false }),
    ]).toEqual(["install", "login", "import"]);

    expect([...completedQuickstartSteps({ hasDeployedModels: true })]).toEqual([
      "install",
      "login",
      "import",
      "plan",
      "train",
      "finish",
    ]);
  });
});
