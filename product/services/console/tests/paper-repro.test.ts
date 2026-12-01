import { describe, expect, it } from "vitest";

import {
  findLatestPaperImport,
  findPaperDataset,
  hfImportCliCommand,
  initialRunFormFromSearch,
  isImportActive,
  isPaperDatasetReady,
  paperReproFromSearch,
  parseNewRunSearch,
} from "@/lib/grad/paper-repro";
import { DEFAULT_MODEL, runFormSchema, runRequest } from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";

describe("paper reproduction search parsing and prefill", () => {
  it("parses valid one-click paper search params including HF limit and recipe settings", () => {
    const parsed = parseNewRunSearch({
      paper: "dpo",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
      hf_config: "default",
      hf_split: "train_prefs",
      hf_limit: "4000",
      dataset_name: "ultrafeedback-dpo",
      run_name: "dpo-qwen3-8b",
      max_cost_usd: "5",
      gpu: "1× H100 80 GB",
      beta: "0.1",
    });

    expect(parsed).toEqual({
      paper: "dpo",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
      hf_config: "default",
      hf_split: "train_prefs",
      hf_limit: "4000",
      dataset_name: "ultrafeedback-dpo",
      run_name: "dpo-qwen3-8b",
      max_cost_usd: "5",
      gpu: "1× H100 80 GB",
      beta: "0.1",
    });

    const sanitized = parseNewRunSearch({
      paper: "../bad/slug",
      arxiv: "https://evil.example/foo",
      recipe: "grpo",
      dataset_name: "Invalid Space Name",
      run_name: "Bad Name!",
      max_cost_usd: "-5",
      hf_limit: "0",
      epochs: "1.5",
      thinking: "always",
      beta: "-0.1",
      max_quality_drop: "1.5",
      pool: "last_token",
      temp: "0",
    });

    expect(sanitized).toEqual({});
  });

  it("builds a paper reproduction context with safe arXiv, guide URLs, HF limit, and recipe params", () => {
    expect(paperReproFromSearch({ dataset: "support" })).toBeNull();

    const context = paperReproFromSearch(
      parseNewRunSearch({
        paper: "setfit",
        title: "SetFit",
        arxiv: "2209.11055",
        recipe: "embedding",
        model: "baai/bge-base-en-v1.5",
        hf_dataset: "sentence-transformers/all-nli",
        hf_config: "triplet",
        hf_split: "train",
        hf_limit: "5000",
        dataset_name: "setfit-contrastive-triplets",
        run_name: "setfit-bge-base",
        max_cost_usd: "3",
        gpu: "1× L4 / H100 (4 GB)",
        pool: "cls",
        temp: "0.05",
        epochs: "2",
      }),
    );

    expect(context).toEqual({
      slug: "setfit",
      title: "SetFit",
      arxiv: "2209.11055",
      arxivUrl: "https://arxiv.org/abs/2209.11055",
      guideUrl: "https://gradiated.com/papers/setfit/",
      recipe: "embedding",
      model: "baai/bge-base-en-v1.5",
      hfDataset: "sentence-transformers/all-nli",
      hfConfig: "triplet",
      hfSplit: "train",
      hfLimit: 5000,
      datasetName: "setfit-contrastive-triplets",
      runName: "setfit-bge-base",
      maxCostUsd: "3",
      gpu: "1× L4 / H100 (4 GB)",
      pool: "cls",
      temp: 0.05,
      epochs: 2,
    });
  });

  it("carries recipe-specific settings through RunForm into PlanRunRequest", () => {
    const dpoForm = initialRunFormFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        recipe: "dpo",
        model: "qwen/qwen3-8b",
        dataset_name: "ultrafeedback-dpo",
        run_name: "dpo-qwen3-8b",
        max_cost_usd: "5",
        beta: "0.1",
      }),
    );
    expect(runFormSchema.safeParse(dpoForm).success).toBe(true);
    expect(runRequest(dpoForm)).toEqual({
      dataset: "ultrafeedback-dpo",
      name: "dpo-qwen3-8b",
      recipe: {
        kind: "dpo",
        model: "qwen/qwen3-8b",
        beta: 0.1,
      },
      maxCostUsd: 5,
    });

    const s1Form = initialRunFormFromSearch(
      parseNewRunSearch({
        paper: "s1",
        recipe: "sft",
        model: "qwen/qwen3-8b",
        dataset_name: "s1k-1-1",
        run_name: "s1-reasoner-8b",
        max_cost_usd: "5",
        epochs: "5",
        thinking: "on",
      }),
    );
    expect(runFormSchema.safeParse(s1Form).success).toBe(true);
    expect(runRequest(s1Form)).toEqual({
      dataset: "s1k-1-1",
      name: "s1-reasoner-8b",
      recipe: {
        kind: "sft",
        model: "qwen/qwen3-8b",
        epochs: 5,
        thinking: "on",
      },
      maxCostUsd: 5,
    });

    const routerForm = initialRunFormFromSearch(
      parseNewRunSearch({
        paper: "routellm",
        recipe: "router",
        model: "qwen/qwen3-0.6b",
        dataset_name: "chatbot-arena-router",
        run_name: "routellm-arena",
        max_cost_usd: "5",
        max_quality_drop: "0.02",
      }),
    );
    expect(runFormSchema.safeParse(routerForm).success).toBe(true);
    expect(runRequest(routerForm)).toEqual({
      dataset: "chatbot-arena-router",
      name: "routellm-arena",
      recipe: {
        kind: "router",
        model: "qwen/qwen3-0.6b",
        maxQualityDrop: 0.02,
      },
      maxCostUsd: 5,
    });

    const setfitForm = initialRunFormFromSearch(
      parseNewRunSearch({
        paper: "setfit",
        recipe: "embedding",
        model: "baai/bge-base-en-v1.5",
        dataset_name: "setfit-contrastive-triplets",
        run_name: "setfit-bge-base",
        max_cost_usd: "3",
        pool: "cls",
        temp: "0.05",
        epochs: "2",
      }),
    );
    expect(runFormSchema.safeParse(setfitForm).success).toBe(true);
    expect(runRequest(setfitForm)).toEqual({
      dataset: "setfit-contrastive-triplets",
      name: "setfit-bge-base",
      recipe: {
        kind: "embedding",
        model: "baai/bge-base-en-v1.5",
        pool: { kind: "cls" },
        temp: 0.05,
        epochs: 2,
      },
      maxCostUsd: 3,
    });

    expect(initialRunFormFromSearch({ dataset: "support" })).toMatchObject({
      dataset: "support",
      kind: "sft",
      model: DEFAULT_MODEL,
      name: "support-sft",
      maxCostUsd: "",
    });
  });

  it("formats a real grad CLI Hugging Face import command including --limit", () => {
    const context = paperReproFromSearch(
      parseNewRunSearch({
        paper: "dpo",
        hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
        hf_config: "main",
        hf_split: "train_prefs",
        hf_limit: "4000",
        dataset_name: "ultrafeedback-dpo",
      }),
    )!;

    expect(hfImportCliCommand(context)).toBe(
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --config main --split train_prefs --limit 4000 --name ultrafeedback-dpo",
    );
  });

  it("does not declare a version-0 or actively importing dataset ready", () => {
    const emptyDataset: Dataset = {
      id: "ds_empty",
      workspaceId: "ws_1",
      name: "ultrafeedback-dpo",
      version: 0,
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
    const completedImport: ImportJob = {
      ...runningImport,
      id: "imp_done",
      status: "completed",
      importedCount: 4000,
      datasetVersion: 1,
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
    expect(isImportActive(completedImport)).toBe(false);

    // Empty v0 dataset (created before async import finishes) is NOT ready.
    expect(isPaperDatasetReady(emptyDataset, runningImport)).toBe(false);
    expect(isPaperDatasetReady(emptyDataset, undefined)).toBe(false);
    // Populated dataset while a new import is in flight is NOT ready yet.
    expect(isPaperDatasetReady(populatedDataset, runningImport)).toBe(false);
    // Populated dataset once import completes (or already existed with no active import) IS ready.
    expect(isPaperDatasetReady(populatedDataset, completedImport)).toBe(true);
    expect(isPaperDatasetReady(populatedDataset, undefined)).toBe(true);
  });
});
