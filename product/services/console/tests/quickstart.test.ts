import { describe, expect, it } from "vitest";

import {
  QUICKSTART_DATASET,
  QUICKSTART_DOWNLOAD_COMMAND,
  QUICKSTART_MODEL_NAME,
  QUICKSTART_STEPS,
  quickstartProgress,
  type QuickstartSignals,
} from "@/lib/quickstart";

const nothing: QuickstartSignals = {
  cliSignedIn: false,
  datasetImported: false,
  training: "none",
  deployed: false,
  downloaded: false,
};

describe("quickstartProgress", () => {
  it("starts at installing the CLI", () => {
    const progress = quickstartProgress(nothing);

    expect(progress.current).toBe("install");
    expect(progress.state("login")).toBe("upcoming");
    expect(progress.complete).toBe(false);
  });

  it("counts install as done once the CLI signs in", () => {
    const progress = quickstartProgress({ ...nothing, cliSignedIn: true });

    expect(progress.state("install")).toBe("done");
    expect(progress.current).toBe("import");
  });

  it("counts earlier steps as done when a later one is seen", () => {
    const progress = quickstartProgress({ ...nothing, training: "running" });

    expect(progress.state("login")).toBe("done");
    expect(progress.state("plan")).toBe("done");
    expect(progress.current).toBe("train");
  });

  it("stays on training when the run fails", () => {
    expect(quickstartProgress({ ...nothing, training: "failed" }).current).toBe(
      "train",
    );
  });

  it("finishes with a deploy or a download", () => {
    expect(quickstartProgress({ ...nothing, deployed: true }).complete).toBe(
      true,
    );
    expect(
      quickstartProgress({
        ...nothing,
        training: "completed",
        downloaded: true,
      }).complete,
    ).toBe(true);
  });
});

/* The page ticks steps off by what the real grad CLI leaves in the
   workspace: a dataset called QUICKSTART_DATASET, a run and then a model
   called QUICKSTART_MODEL_NAME. These pin the commands to those names, as
   grad names them (github.com/Gradiated/grad, README quickstart). Change a
   command and the page stops seeing its step; change it in both places. */
describe("quickstart commands and the names the page watches", () => {
  const command = (id: string) =>
    QUICKSTART_STEPS.find((step) => step.id === id)!.command;

  it("are the grad README's quickstart, word for word", () => {
    expect(QUICKSTART_STEPS.map((step) => step.command)).toEqual([
      "brew install gradiated/tap/grad",
      "grad login",
      `grad datasets import hf dvgodoy/yoda_sentences \\
  --split train \\
  --column prompt=sentence \\
  --column completion=translation_extra`,
      `grad train --plan \\
  --dataset yoda_sentences --name yoda --recipe sft \\
  --model qwen/qwen3-0.6b --batch-size 8 --epochs 3 --thinking off`,
      `grad train \\
  --dataset yoda_sentences --name yoda --recipe sft \\
  --model qwen/qwen3-0.6b --batch-size 8 --epochs 3 --thinking off \\
  --max-cost-usd 1 --wait`,
      "grad deploy yoda@latest",
    ]);
    expect(QUICKSTART_DOWNLOAD_COMMAND).toBe(
      "grad artifacts download yoda@latest --output ./yoda",
    );
  });

  it("import the dataset under the name the page looks for", () => {
    // Without --name, grad names an HF import after the repo.
    const repo = /import hf (\S+)/.exec(command("import"))![1]!;

    expect(command("import")).not.toContain("--name");
    expect(repo.split("/").at(-1)).toBe(QUICKSTART_DATASET);
  });

  it("train a run named as the model the page looks for", () => {
    for (const id of ["plan", "train"])
      expect(command(id)).toContain(
        `--dataset ${QUICKSTART_DATASET} --name ${QUICKSTART_MODEL_NAME}`,
      );
  });

  it("deploy and download that model", () => {
    // grad deploy publishes under the artifact's name, the run's --name.
    expect(command("finish")).toBe(
      `grad deploy ${QUICKSTART_MODEL_NAME}@latest`,
    );
    expect(QUICKSTART_DOWNLOAD_COMMAND).toContain(
      `${QUICKSTART_MODEL_NAME}@latest`,
    );
  });
});
