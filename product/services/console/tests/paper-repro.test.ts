import { describe, expect, it } from "vitest";

import {
  findLatestPaperImport,
  findPaperDataset,
  hfImportCliCommand,
  initialRunFormFromSearch,
  paperReproFromSearch,
  parseNewRunSearch,
} from "@/lib/grad/paper-repro";
import { DEFAULT_MODEL, runFormSchema, runRequest } from "@/lib/grad/run-form";
import type { Dataset, ImportJob } from "@/lib/grad/types";

describe("paper reproduction search parsing and prefill", () => {
  it("parses valid one-click paper search params and ignores invalid values", () => {
    const parsed = parseNewRunSearch({
      paper: "direct-preference-optimization",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
      hf_config: "default",
      hf_split: "train_prefs",
      dataset_name: "ultrafeedback-dpo",
      run_name: "dpo-qwen3-8b",
      max_cost_usd: "18",
      gpu: "1× H100 80GB",
    });

    expect(parsed).toEqual({
      paper: "direct-preference-optimization",
      title: "Direct Preference Optimization (DPO)",
      arxiv: "2305.18290",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
      hf_config: "default",
      hf_split: "train_prefs",
      dataset_name: "ultrafeedback-dpo",
      run_name: "dpo-qwen3-8b",
      max_cost_usd: "18",
      gpu: "1× H100 80GB",
    });

    const sanitized = parseNewRunSearch({
      paper: "../bad/slug",
      arxiv: "https://evil.example/foo",
      recipe: "grpo",
      dataset_name: "Invalid Space Name",
      run_name: "Bad Name!",
      max_cost_usd: "-5",
    });

    expect(sanitized).toEqual({});
  });

  it("builds a paper reproduction context with safe arXiv and guide URLs", () => {
    expect(paperReproFromSearch({ dataset: "support" })).toBeNull();

    const context = paperReproFromSearch(
      parseNewRunSearch({
        paper: "direct-preference-optimization",
        title: "DPO",
        arxiv: "2305.18290",
        recipe: "dpo",
        model: "qwen/qwen3-8b",
        hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
        hf_split: "train_prefs",
        dataset_name: "ultrafeedback-dpo",
        run_name: "dpo-qwen3-8b",
        max_cost_usd: "18",
        gpu: "1× H100 80GB",
      }),
    );

    expect(context).toEqual({
      slug: "direct-preference-optimization",
      title: "DPO",
      arxiv: "2305.18290",
      arxivUrl: "https://arxiv.org/abs/2305.18290",
      guideUrl: "https://gradiated.com/papers/direct-preference-optimization/",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
      hfSplit: "train_prefs",
      datasetName: "ultrafeedback-dpo",
      runName: "dpo-qwen3-8b",
      maxCostUsd: "18",
      gpu: "1× H100 80GB",
    });
  });

  it("prefills RunForm and produces a valid PlanRunRequest", () => {
    const search = parseNewRunSearch({
      paper: "direct-preference-optimization",
      recipe: "dpo",
      model: "qwen/qwen3-8b",
      dataset_name: "ultrafeedback-dpo",
      run_name: "dpo-qwen3-8b",
      max_cost_usd: "18",
    });
    const form = initialRunFormFromSearch(search);

    expect(form).toMatchObject({
      dataset: "ultrafeedback-dpo",
      kind: "dpo",
      model: "qwen/qwen3-8b",
      name: "dpo-qwen3-8b",
      maxCostUsd: "18",
    });

    const parsed = runFormSchema.safeParse(form);
    expect(parsed.success).toBe(true);
    expect(runRequest(form)).toEqual({
      dataset: "ultrafeedback-dpo",
      name: "dpo-qwen3-8b",
      recipe: {
        kind: "dpo",
        model: "qwen/qwen3-8b",
      },
      maxCostUsd: 18,
    });

    expect(initialRunFormFromSearch({ dataset: "support" })).toMatchObject({
      dataset: "support",
      kind: "sft",
      model: DEFAULT_MODEL,
      name: "support-sft",
      maxCostUsd: "",
    });
  });

  it("formats a real grad CLI Hugging Face import command", () => {
    const context = paperReproFromSearch(
      parseNewRunSearch({
        paper: "direct-preference-optimization",
        hf_dataset: "HuggingFaceH4/ultrafeedback_binarized",
        hf_config: "main",
        hf_split: "train_prefs",
        dataset_name: "ultrafeedback-dpo",
      }),
    )!;

    expect(hfImportCliCommand(context)).toBe(
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --config main --split train_prefs --name ultrafeedback-dpo",
    );
  });

  it("matches existing workspace datasets and picks the latest import job", () => {
    const datasets: Dataset[] = [
      {
        id: "ds_1",
        workspaceId: "ws_1",
        name: "ultrafeedback-dpo",
        version: 2,
        recordCount: 61135,
        metadata: {},
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-02T00:00:00Z",
      },
    ];
    expect(findPaperDataset(datasets, "ultrafeedback-dpo")?.id).toBe("ds_1");
    expect(findPaperDataset(datasets, "other")).toBeUndefined();

    const imports: ImportJob[] = [
      {
        id: "imp_old",
        workspaceId: "ws_1",
        dataset: "ultrafeedback-dpo",
        status: "failed",
        source: { kind: "hf", repo: "HuggingFaceH4/ultrafeedback_binarized" },
        connector: "auto",
        attempt: 1,
        importedCount: 0,
        droppedCount: 0,
        detectedScores: [],
        dropReasons: [],
        datasetVersion: null,
        error: "timeout",
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-01T00:01:00Z",
      },
      {
        id: "imp_new",
        workspaceId: "ws_1",
        dataset: "ultrafeedback-dpo",
        status: "running",
        source: { kind: "hf", repo: "HuggingFaceH4/ultrafeedback_binarized" },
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
      },
    ];

    expect(findLatestPaperImport(imports, "ultrafeedback-dpo")?.id).toBe(
      "imp_new",
    );
  });
});
