import { describe, expect, it } from "vitest";

import {
  distinctReproDatasetName,
  doesImportMatchPaper,
  findLatestPaperImport,
  findPaperDataset,
  hfImportCliCommand,
  initialRunFormFromSearch,
  isImportActive,
  isPaperDatasetReady,
  isPaperLaunchBlocked,
  isPaperProvenanceReady,
  paperCliCommand,
  paperImportTargetName,
  paperReproFromSearch,
  parseNewRunSearch,
  resolvePaperDatasetTarget,
} from "@/lib/grad/paper-repro";
import { DEFAULT_MODEL, runFormSchema, runRequest } from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";

describe("paper reproduction search parsing and prefill", () => {
  it("resolves trusted catalog slugs and strips untrusted query overrides", () => {
    const parsed = parseNewRunSearch({
      paper: "dpo",
      title: "Spoofed Title",
      arxiv: "9999.99999",
      recipe: "sft",
      model: "qwen/qwen3-4b",
      hf_dataset: "evil/untrusted-dataset",
      hf_config: "evil",
      hf_split: "test",
      hf_revision: "deadbeef",
      hf_limit: "999999",
      dataset_name: "evil-dataset",
      run_name: "evil-run",
      max_cost_usd: "9999",
      gpu: "8× H100",
      beta: "9.9",
    });

    expect(parsed).toEqual({
      paper: "dpo",
      model: "qwen/qwen3-4b",
    });

    const sanitized = parseNewRunSearch({
      paper: "unknown-paper",
      model: "evil/model",
      dataset: "   ",
    });
    expect(sanitized).toEqual({});

    const fallbackModel = parseNewRunSearch({
      paper: "dpo",
      model: "evil/model",
    });
    expect(fallbackModel).toEqual({ paper: "dpo" });
  });

  it("builds a trusted paper reproduction context from the catalog and ignores spoofed fields", () => {
    expect(paperReproFromSearch({ dataset: "support" })).toBeNull();
    expect(paperReproFromSearch({ paper: "s1" })).toBeNull();

    const defaultContext = paperReproFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        hf_dataset: "evil/repo",
        hf_revision: "badsha",
        max_cost_usd: "500",
      }),
    );

    expect(defaultContext).toEqual({
      slug: "dpo",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      arxivUrl: "https://arxiv.org/abs/2305.18290",
      guideUrl: "https://gradiated.com/papers/dpo/",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      hfRevision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
      hfLimit: 4000,
      datasetName: "ultrafeedback-dpo",
      runName: "dpo-qwen3-8b",
      maxCostUsd: "5",
      gpu: "1× H100 80 GB",
      beta: 0.1,
    });

    const altModelContext = paperReproFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        model: "qwen/qwen3.5-9b",
      }),
    );
    expect(altModelContext?.model).toBe("qwen/qwen3.5-9b");
    expect(altModelContext?.runName).toBe("dpo-qwen3-5-9b");
  });

  it("carries trusted paper settings through RunForm into PlanRunRequest", () => {
    const dpoForm = initialRunFormFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        model: "qwen/qwen3-4b",
        recipe: "sft",
        dataset_name: "spoofed",
        max_cost_usd: "999",
      }),
    );
    expect(runFormSchema.safeParse(dpoForm).success).toBe(true);
    expect(runRequest(dpoForm)).toEqual({
      dataset: "ultrafeedback-dpo",
      name: "dpo-qwen3-4b",
      recipe: {
        kind: "dpo",
        model: "qwen/qwen3-4b",
        beta: 0.1,
      },
      maxCostUsd: 5,
    });

    expect(initialRunFormFromSearch({ dataset: "support" })).toMatchObject({
      dataset: "support",
      kind: "sft",
      model: DEFAULT_MODEL,
      name: "support-sft",
      maxCostUsd: "",
    });
  });

  it("formats real grad CLI import and full reproduction commands", () => {
    const context = paperReproFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        model: "qwen/qwen3-8b",
      }),
    )!;

    expect(hfImportCliCommand(context)).toBe(
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo",
    );
    expect(hfImportCliCommand(context, "ultrafeedback-dpo-repro")).toBe(
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo-repro",
    );
    expect(paperCliCommand(context)).toBe(
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo && grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --beta 0.1 --max-cost-usd 5 --wait",
    );
    expect(distinctReproDatasetName("ultrafeedback-dpo")).toBe(
      "ultrafeedback-dpo-repro",
    );
    expect(
      paperImportTargetName(
        "ultrafeedback-dpo",
        "ultrafeedback-dpo-repro",
        false,
      ),
    ).toBe("ultrafeedback-dpo");
    expect(
      paperImportTargetName(
        "ultrafeedback-dpo",
        "ultrafeedback-dpo-repro",
        true,
      ),
    ).toBe("ultrafeedback-dpo-repro");
    expect(
      paperImportTargetName(
        "ultrafeedback-dpo-repro",
        "ultrafeedback-dpo-repro",
        true,
      ),
    ).toBe("ultrafeedback-dpo-repro");
  });

  it("verifies import provenance, version alignment, and active import state before declaring ready", () => {
    const paper = paperReproFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        recipe: "dpo",
        hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
        hf_split: "train_prefs",
        hf_revision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
        hf_limit: "4000",
        dataset_name: "ultrafeedback-dpo",
      }),
    )!;
    expect(hfImportCliCommand(paper)).toContain(
      "--revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
    );

    const emptyDataset: Dataset = {
      id: "ds_empty",
      workspaceId: "ws_1",
      name: "ultrafeedback-dpo",
      version: 0,
      readyVersion: 0,
      recordCount: 0,
      metadata: {},
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T00:00:00Z",
    };
    const populatedDataset: Dataset = {
      ...emptyDataset,
      id: "ds_1",
      version: 1,
      recordCount: 4000,
    };

    const runningImport: ImportJob = {
      id: "imp_running",
      workspaceId: "ws_1",
      dataset: "ultrafeedback-dpo",
      status: "running",
      source: {
        kind: "hf",
        repo: "HuggingFaceH4/ultrafeedback_binarized",
        split: "train_prefs",
        revision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
        limit: 4000,
      },
      connector: "auto",
      attempt: 1,
      importedCount: 1200,
      droppedCount: 0,
      detectedScores: [],
      dropReasons: [],
      datasetVersion: null,
      error: null,
      createdAt: "2026-11-02T00:00:00Z",
      updatedAt: "2026-11-02T00:01:00Z",
    };
    const matchingCompletedImport: ImportJob = {
      ...runningImport,
      id: "imp_done",
      status: "completed",
      importedCount: 4000,
      datasetVersion: 1,
    };
    const wrongLimitImport: ImportJob = {
      ...matchingCompletedImport,
      id: "imp_wrong_limit",
      source: {
        kind: "hf",
        repo: "HuggingFaceH4/ultrafeedback_binarized",
        split: "train_prefs",
        limit: 100,
      },
    };
    const wrongRevisionImport: ImportJob = {
      ...matchingCompletedImport,
      id: "imp_wrong_revision",
      source: {
        kind: "hf",
        repo: "HuggingFaceH4/ultrafeedback_binarized",
        split: "train_prefs",
        limit: 4000,
      },
    };
    const wrongSourceImport: ImportJob = {
      ...matchingCompletedImport,
      id: "imp_upload",
      source: { kind: "upload", uploadId: "up_1" },
    };

    expect(findPaperDataset([populatedDataset], "ultrafeedback-dpo")?.id).toBe(
      "ds_1",
    );
    expect(findPaperDataset([populatedDataset], "other")).toBeUndefined();
    expect(
      findLatestPaperImport(
        [
          {
            ...runningImport,
            id: "imp_old",
            status: "failed",
            createdAt: "2026-11-01T00:00:00Z",
          },
          runningImport,
        ],
        "ultrafeedback-dpo",
      )?.id,
    ).toBe("imp_running");

    expect(isImportActive(runningImport)).toBe(true);
    expect(isImportActive(matchingCompletedImport)).toBe(false);
    expect(doesImportMatchPaper(matchingCompletedImport, paper)).toBe(true);
    expect(doesImportMatchPaper(wrongLimitImport, paper)).toBe(false);
    expect(doesImportMatchPaper(wrongRevisionImport, paper)).toBe(false);
    expect(doesImportMatchPaper(wrongSourceImport, paper)).toBe(false);

    const laterFailedImport: ImportJob = {
      ...matchingCompletedImport,
      id: "imp_failed_later",
      status: "failed",
      datasetVersion: null,
      createdAt: "2026-11-02T00:00:00Z",
      error: "network timeout",
    };

    expect(isPaperDatasetReady(emptyDataset, [runningImport], paper)).toBe(
      false,
    );
    expect(
      isPaperDatasetReady(
        populatedDataset,
        [matchingCompletedImport, runningImport],
        paper,
      ),
    ).toBe(false);
    expect(isPaperDatasetReady(populatedDataset, [], paper)).toBe(false);
    expect(
      isPaperDatasetReady(populatedDataset, [wrongLimitImport], paper),
    ).toBe(false);
    expect(
      isPaperDatasetReady(populatedDataset, [wrongSourceImport], paper),
    ).toBe(false);
    expect(
      isPaperDatasetReady(
        { ...populatedDataset, version: 2 },
        [matchingCompletedImport],
        paper,
      ),
    ).toBe(false);
    expect(
      isPaperDatasetReady(populatedDataset, [matchingCompletedImport], paper),
    ).toBe(true);
    expect(
      isPaperDatasetReady(
        populatedDataset,
        [matchingCompletedImport, laterFailedImport],
        paper,
      ),
    ).toBe(true);

    expect(
      isPaperLaunchBlocked(null, undefined, false, "any-workspace-dataset"),
    ).toBe(false);
    expect(
      isPaperLaunchBlocked(paper, populatedDataset, false, "ultrafeedback-dpo"),
    ).toBe(true);
    expect(
      isPaperLaunchBlocked(paper, populatedDataset, true, "ultrafeedback-dpo"),
    ).toBe(false);
    expect(
      isPaperLaunchBlocked(
        paper,
        populatedDataset,
        true,
        "unrelated-workspace-dataset",
      ),
    ).toBe(true);

    expect(isPaperProvenanceReady(null, false, false, false, null)).toBe(true);
    expect(isPaperProvenanceReady(paper, true, true, true, null)).toBe(true);
    expect(isPaperProvenanceReady(paper, false, true, true, null)).toBe(false);
    expect(isPaperProvenanceReady(paper, true, false, true, null)).toBe(false);
    expect(isPaperProvenanceReady(paper, true, true, false, null)).toBe(false);
    expect(
      isPaperProvenanceReady(paper, true, true, true, new Error("boom")),
    ).toBe(false);

    const fallbackDataset: Dataset = {
      ...populatedDataset,
      id: "ds_repro",
      name: "ultrafeedback-dpo-repro",
    };
    const fallbackImport: ImportJob = {
      ...matchingCompletedImport,
      id: "imp_repro_done",
      dataset: "ultrafeedback-dpo-repro",
    };
    expect(
      resolvePaperDatasetTarget(
        "ultrafeedback-dpo",
        populatedDataset,
        "ultrafeedback-dpo-repro",
        fallbackDataset,
        [wrongSourceImport, fallbackImport],
        paper,
      ),
    ).toEqual({
      datasetName: "ultrafeedback-dpo-repro",
      dataset: fallbackDataset,
    });
  });
});
