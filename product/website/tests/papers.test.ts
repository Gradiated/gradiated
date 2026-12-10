import { existsSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/articles", () => ({ articles: [], authorOf: () => undefined }));
vi.mock("../src/careers", () => ({ jobs: [] }));
vi.mock("../src/handbook", () => ({ handbookPages: [] }));
vi.mock("../src/models", () => ({ models: [] }));

import { getPageMetadata, getStructuredData } from "../src/metadata";
import { PaperDetailPage, PapersIndexPage } from "../src/pages/PapersPages";
import { paperBySlug, papers, type PaperGuide } from "../src/papers";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  buildPaperRunSteps,
  cliCommandForModel,
  computeLibraryStats,
  isModelCompatibleWithRecipe,
  singleGpuModelsFor,
} from "../src/papers/helpers";
import { paperMeta } from "../src/papers/meta";
import { paperComparison } from "../src/papers/paper-comparison";
import {
  paperModelDisplayName,
  paperModelIcon,
  paperModelNote,
  paperModelSelectLabel,
} from "../src/papers/model-display";

const websitePublicDir = join(import.meta.dirname, "..", "public");

const grpoPaper = paperBySlug("grpo")!;
const dpoPaper: PaperGuide = {
  ...grpoPaper,
  slug: "dpo",
  shortTitle: "DPO",
  arxivId: "2305.18290",
  computeTier: "One-click 1× GPU",
  oneClick: {
    recipe: "dpo",
    model: "qwen/qwen3-8b",
    gpuLabel: "1× H100 80 GB",
    minGpuMemoryGb: 36,
    hfDataset: "HuggingFaceH4/ultrafeedback_binarized",
    hfSplit: "train_prefs",
    hfRevision: "3949bf5f8c17c394422ccfab0c31ea9c20bdeb85",
    hfLimit: 4000,
    datasetName: "ultrafeedback-dpo",
    runName: "dpo-qwen3-8b",
    maxCostUsd: 5.0,
    estMinutes: 12,
    estUsd: 1.2,
    cliCommand:
      "grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo && grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --beta 0.1 --max-cost-usd 5 --wait",
    recipeParams: {
      beta: 0.1,
    },
    recipeNote:
      "Managed DPORecipe keeps chosen/rejected pairs atomic across train/eval splits and anchors KL automatically to the starting checkpoint (or SFT artifact passed via model=).",
  },
  cliQuickstart: `grad login
grad datasets import hf HuggingFaceH4/ultrafeedback_binarized --split train_prefs --revision 3949bf5f8c17c394422ccfab0c31ea9c20bdeb85 --limit 4000 --name ultrafeedback-dpo
grad train --dataset ultrafeedback-dpo --name dpo-qwen3-8b --recipe dpo --model qwen/qwen3-8b --beta 0.1 --max-cost-usd 5 --wait
grad artifacts download dpo-qwen3-8b@latest --output ./dpo-qwen3-8b`,
};
const gkdPaper = paperBySlug("gkd")!;
const trainerPaper = paperBySlug("cispo")!;

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");

describe("papers catalog invariants", () => {
  it("contains the curated papers with strictly honest 1-GPU one-click eligibility", () => {
    expect(papers.length).toBe(10);

    const slugs = new Set(papers.map((p) => p.slug));
    expect([...slugs]).toEqual([
      "grpo",
      "dapo",
      "dr-grpo",
      "gspo",
      "cispo",
      "rloo",
      "vapo",
      "gkd",
      "minillm",
      "sdft",
    ]);

    const oneClickPapers = papers.filter((p) => p.oneClick !== null);
    expect(oneClickPapers.map((p) => p.slug)).toEqual([]);

    for (const paper of papers) {
      expect(paper.cliQuickstart).not.toContain("grad run ");
      expect(paper.cliQuickstart).not.toContain("grad init ");
      expect(paper.cliQuickstart).not.toContain("grad trainers");
      expect(paper.whyGrad).not.toContain("grad trainers");
      for (const step of paper.walkthrough) {
        expect(step.explanation).not.toContain("grad trainers");
      }
      for (const gotcha of paper.gotchas) {
        expect(gotcha).not.toContain("grad trainers");
      }

      expect(paper.models.length).toBeGreaterThan(0);

      if (paper.oneClick) {
        expect(paper.computeTier).toBe("One-click 1× GPU");
        expect(paper.oneClick.minGpuMemoryGb).toBeLessThanOrEqual(80);
        expect(paper.oneClick.maxCostUsd).toBeGreaterThan(0);

        const selectable = singleGpuModelsFor(paper);
        expect(selectable.length).toBeGreaterThan(0);
        expect(selectable.some((m) => m.id === paper.oneClick!.model)).toBe(
          true,
        );
        expect(
          selectable.every((m) =>
            isModelCompatibleWithRecipe(m.id, paper.oneClick!.recipe),
          ),
        ).toBe(true);

        const limitMatch = paper.oneClick.cliCommand.match(/--limit\s+(\d+)/);
        if (limitMatch) {
          expect(paper.oneClick.hfLimit).toBe(Number(limitMatch[1]));
        }
        expect(paper.oneClick.hfRevision).toMatch(/^[0-9a-f]{40}$/);
        expect(paper.oneClick.cliCommand).toContain(
          `--revision ${paper.oneClick.hfRevision}`,
        );
      } else {
        expect(paper.computeTier).not.toBe("One-click 1× GPU");
      }
    }

    expect(isModelCompatibleWithRecipe("gradiated/linden-1", "embedding")).toBe(
      false,
    );
    expect(isModelCompatibleWithRecipe("gradiated/linden-1", "decision")).toBe(
      true,
    );

    // expandedName lives only in the index; everything else mirrors a guide.
    expect(
      paperMeta.map(({ expandedName: _expandedName, ...meta }) => meta),
    ).toEqual(
      papers.map((p) => ({
        slug: p.slug,
        shortTitle: p.shortTitle,
        category: p.category,
        year: p.year,
        oneLiner: p.oneLiner,
        linesOfCode: p.linesOfCode,
        computeTier: p.computeTier,
      })),
    );
  });

  it("provides valid whenToUse, relatedPapers, dataset URLs, provider icons, and numeric benchmark charts for all papers", () => {
    const slugs = new Set(papers.map((p) => p.slug));

    for (const paper of papers) {
      expect(
        paper.whenToUse.trim().length,
        `${paper.slug}.whenToUse`,
      ).toBeGreaterThanOrEqual(40);

      expect(
        paper.relatedPapers.length,
        `${paper.slug}.relatedPapers count`,
      ).toBeGreaterThanOrEqual(2);
      expect(
        paper.relatedPapers.length,
        `${paper.slug}.relatedPapers max`,
      ).toBeLessThanOrEqual(4);

      const seenRelated = new Set<string>();
      for (const rel of paper.relatedPapers) {
        expect(rel.slug, `${paper.slug} self-ref`).not.toBe(paper.slug);
        expect(
          slugs.has(rel.slug),
          `${paper.slug} references missing slug ${rel.slug}`,
        ).toBe(true);
        expect(
          seenRelated.has(rel.slug),
          `${paper.slug} duplicate related slug ${rel.slug}`,
        ).toBe(false);
        seenRelated.add(rel.slug);
        expect(
          rel.note.trim().length,
          `${paper.slug} -> ${rel.slug} note`,
        ).toBeGreaterThanOrEqual(15);
      }

      expect(paper.datasets.length, `${paper.slug}.datasets`).toBeGreaterThan(
        0,
      );
      for (const ds of paper.datasets) {
        expect(ds.sourceUrl, `${paper.slug} dataset ${ds.id}`).toMatch(
          /^https:\/\/(?:huggingface\.co\/datasets\/|github\.com\/)/,
        );
      }

      expect(
        paper.benchmarkCharts.length,
        `${paper.slug}.benchmarkCharts`,
      ).toBeGreaterThanOrEqual(1);
      for (const chart of paper.benchmarkCharts) {
        expect(chart.metric.trim().length).toBeGreaterThan(0);
        expect(chart.context.trim().length).toBeGreaterThan(0);
        expect(chart.baselineLabel.trim().length).toBeGreaterThan(0);
        expect(chart.methodLabel.trim().length).toBeGreaterThan(0);
        expect(chart.deltaLabel.trim().length).toBeGreaterThan(0);
        expect(Number.isFinite(chart.baselineValue)).toBe(true);
        expect(Number.isFinite(chart.methodValue)).toBe(true);
        expect(chart.baselineValue).toBeGreaterThanOrEqual(0);
        expect(chart.methodValue).toBeGreaterThan(0);
      }

      for (const model of paper.models) {
        const icon = paperModelIcon(model.id);
        expect(icon, `${paper.slug} model icon for ${model.id}`).not.toBeNull();
        expect(
          existsSync(join(websitePublicDir, icon!.replace(/^\//, ""))),
          `missing asset ${icon}`,
        ).toBe(true);
      }
    }
  });
});

describe("paper model display formatting", () => {
  it("formats provider icons, clean display names, and de-duplicated notes", () => {
    expect(paperModelIcon("qwen/qwen3-8b")).toBe("/model-providers/qwen.svg");
    expect(paperModelIcon("google/gemma-4-12b-it")).toBe(
      "/model-providers/gemma.svg",
    );
    expect(paperModelIcon("gradiated/linden-1")).toBe(
      "/model-providers/gradiated.svg",
    );
    expect(paperModelIcon("baai/bge-m3")).toBe("/model-providers/baai.svg");
    expect(paperModelIcon("nomic-ai/nomic-embed-text-v1.5")).toBe(
      "/model-providers/nomic.svg",
    );
    expect(paperModelIcon("meta-llama/llama-3.3-70b")).toBe(
      "/model-providers/meta.svg",
    );
    expect(paperModelIcon("deepseek/deepseek-v4.1-flash")).toBe(
      "/model-providers/deepseek.svg",
    );
    expect(paperModelIcon("z-ai/glm-5.3-flash")).toBe(
      "/model-providers/zai.svg",
    );
    expect(paperModelIcon("thinkingmachines/inkling-2-mini")).toBe(
      "/model-providers/thinkingmachines.svg",
    );
    expect(
      existsSync(
        join(websitePublicDir, "model-providers/thinkingmachines.svg"),
      ),
    ).toBe(true);

    expect(paperModelDisplayName("thinkingmachines/inkling-2-mini")).toBe(
      "Inkling 2 Mini",
    );
    expect(paperModelDisplayName("qwen/qwen3-8b")).toBe("Qwen3 8B");
    expect(
      paperModelNote("qwen/qwen3-8b", "qwen/qwen3-8b (recommended · 36 GB)"),
    ).toBe("recommended");
    expect(paperModelNote("qwen/qwen3-8b", "qwen/qwen3-8b (36 GB)")).toBeNull();
    expect(
      paperModelSelectLabel(
        "qwen/qwen3-8b",
        "qwen/qwen3-8b (recommended · 36 GB)",
      ),
    ).toBe("Qwen3 8B (recommended)");
  });
});

describe("papers helpers", () => {
  it("builds a complete one-click Console URL carrying HF limit and recipe settings", () => {
    const altModel =
      singleGpuModelsFor(dpoPaper).find(
        (m) => m.id !== dpoPaper.oneClick!.model,
      )?.id ?? dpoPaper.oneClick!.model;
    const url = buildOneClickConsoleUrl(
      dpoPaper,
      altModel,
      "https://console.gradiated.com",
    );
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe("https://console.gradiated.com");
    expect(parsed.pathname).toBe("/training/runs/new");
    expect(parsed.searchParams.get("paper")).toBe(dpoPaper.slug);
    expect(parsed.searchParams.get("title")).toBe(dpoPaper.shortTitle);
    expect(parsed.searchParams.get("arxiv")).toBe(dpoPaper.arxivId);
    expect(parsed.searchParams.get("recipe")).toBe(dpoPaper.oneClick!.recipe);
    expect(parsed.searchParams.get("model")).toBe(altModel);
    expect(parsed.searchParams.get("hf_dataset")).toBe(
      dpoPaper.oneClick!.hfDataset,
    );
    expect(parsed.searchParams.get("hf_split")).toBe(
      dpoPaper.oneClick!.hfSplit,
    );
    expect(parsed.searchParams.get("hf_revision")).toBe(
      dpoPaper.oneClick!.hfRevision,
    );
    expect(parsed.searchParams.get("hf_limit")).toBe("4000");
    expect(parsed.searchParams.get("beta")).toBe("0.1");
    expect(parsed.searchParams.get("dataset_name")).toBe(
      dpoPaper.oneClick!.datasetName,
    );
    expect(parsed.searchParams.get("run_name")).toBe("dpo-qwen3-4b");
    expect(parsed.searchParams.get("max_cost_usd")).toBe(
      String(dpoPaper.oneClick!.maxCostUsd),
    );
    expect(parsed.searchParams.get("gpu")).toBe(dpoPaper.oneClick!.gpuLabel);

    const defaultUrl = new URL(
      buildOneClickConsoleUrl(
        dpoPaper,
        undefined,
        "https://console.gradiated.com",
      )!,
    );
    expect(defaultUrl.searchParams.get("recipe")).toBe("dpo");
    expect(defaultUrl.searchParams.get("run_name")).toBe(
      dpoPaper.oneClick!.runName,
    );
    expect(defaultUrl.searchParams.get("hf_limit")).toBe("4000");

    expect(buildOneClickConsoleUrl(gkdPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(trainerPaper)).toBeNull();
  });

  it("updates the CLI command when a different single-GPU model is chosen", () => {
    const updated = cliCommandForModel(dpoPaper, "qwen/qwen3-4b");
    expect(updated).toContain("--model qwen/qwen3-4b");
    expect(updated).not.toContain(`--model ${dpoPaper.oneClick!.model}`);
    expect(cliCommandForModel(trainerPaper)).toBe(trainerPaper.cliQuickstart);
  });

  it("builds clear install, login, and run steps for every paper without duplicate setup commands", () => {
    const dpoSteps = buildPaperRunSteps(dpoPaper, "qwen/qwen3-4b");
    expect(dpoSteps.map((step) => step.title)).toEqual([
      "Install grad",
      "Log in",
      "Run",
    ]);
    expect(dpoSteps[0].command).toBe("brew install gradiated/tap/grad");
    expect(dpoSteps[1].command).toBe("grad login");
    expect(dpoSteps[2].command).toContain("--model qwen/qwen3-4b");
    expect(dpoSteps[2].note).toBeUndefined();

    const grpoSteps = buildPaperRunSteps(grpoPaper);
    expect(grpoSteps.map((step) => step.title)).toEqual([
      "Install grad",
      "Log in",
      "Run",
      "Watch live",
    ]);
    expect(grpoSteps[0].command).toBe("brew install gradiated/tap/grad");
    expect(grpoSteps[2].command).toContain("--recipe grpo");
    expect(grpoSteps[3].command).toBe("grad runs watch grpo-gsm8k");

    const cispoSteps = buildPaperRunSteps(trainerPaper);
    expect(cispoSteps.map((step) => step.title)).toEqual([
      "Install grad",
      "Log in",
      "Run",
      "Watch live",
    ]);
    expect(cispoSteps[0].command).toBe(
      "brew install gradiated/tap/grad\npip install grad-sdk",
    );
    expect(cispoSteps[1].command).toBe("grad login");
    expect(cispoSteps[2].command).toBe("python train.py");
    expect(cispoSteps[2].href).toBe("#implementation");
    expect(cispoSteps[3].command).toBe("grad runs watch cispo-async");

    for (const paper of papers) {
      const steps = buildPaperRunSteps(paper);
      expect(steps.length, `${paper.slug} steps`).toBeGreaterThanOrEqual(3);
      expect(steps[0].title).toBe("Install grad");
      expect(steps[0].command).toContain("brew install gradiated/tap/grad");
      expect(steps[1].title).toBe("Log in");
      expect(steps[1].command).toBe("grad login");
      expect(steps[2].title).toBe("Run");
      expect(
        steps[2].command.trim().length,
        `${paper.slug} run cmd`,
      ).toBeGreaterThan(0);
      expect(steps[2].command, `${paper.slug} no login in run`).not.toMatch(
        /^\s*grad login\b/m,
      );
      expect(steps[2].command, `${paper.slug} no pip in run`).not.toMatch(
        /^\s*pip install\b/m,
      );
      expect(steps[2].command, `${paper.slug} no watch in run`).not.toMatch(
        /^\s*grad (?:trainers|runs) watch\b/m,
      );
    }
  });

  it("generates honest coding-agent prompts referencing real grad commands", () => {
    const oneClickPrompt = buildAgentPrompt(dpoPaper, "qwen/qwen3-4b");
    expect(oneClickPrompt).toContain(dpoPaper.arxivId);
    expect(oneClickPrompt).toContain("grad datasets import hf");
    expect(oneClickPrompt).toContain("grad runs get");
    expect(oneClickPrompt).toContain("--model qwen/qwen3-4b");
    expect(oneClickPrompt).toContain("--beta 0.1 --dry-run --json");

    const customPrompt = buildAgentPrompt(trainerPaper);
    expect(customPrompt).toContain(trainerPaper.cliQuickstart);
    expect(customPrompt).toContain(trainerPaper.computeTier);
  });

  it("computes library stats and single-GPU model filters", () => {
    const stats = computeLibraryStats(papers);
    expect(stats.total).toBe(10);
    expect(stats.oneClickCount).toBe(0);
    expect(stats.medianLoc).toBeGreaterThan(0);

    const singleGpu = singleGpuModelsFor(dpoPaper);
    expect(singleGpu.length).toBeGreaterThan(0);
    expect(singleGpu.every((m) => m.singleGpu)).toBe(true);
    expect(singleGpu.some((m) => m.id === "qwen/qwen3-32b")).toBe(false);
  });
});

describe("papers pages SSR", () => {
  const expectSummary = (
    html: string,
    paper: PaperGuide,
    className: string,
  ) => {
    const phrase = paperComparison.get(paper.slug)!.summaryEmphasis;
    const parts = paper.oneLiner.split(phrase);
    expect(parts).toHaveLength(2);
    expect(phrase).not.toBe(paper.oneLiner);
    expect(html).toContain(
      renderToString(
        createElement(
          "p",
          { className },
          parts[0],
          createElement("strong", null, phrase),
          parts[1],
        ),
      ),
    );
  };

  const renderCatalog = (items: readonly PaperGuide[] = papers) =>
    renderToString(
      createElement(
        StaticRouter,
        { location: "/papers/" },
        createElement(PapersIndexPage, { items }),
      ),
    );

  it("opens on cards for all ten papers with All selected", () => {
    const html = renderCatalog();

    expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
    expect(html).toContain("Paper library");
    expect(html).toContain(
      "Post-training papers, explained and implemented with",
    );
    expect(html).not.toMatch(/<h2\b/);
    expect(html).toMatch(
      /<button\b[^>]*aria-pressed="true"[^>]*>(?:<span[^>]*>)?All</,
    );
    for (const label of ["Reinforcement Learning", "Distillation"]) {
      expect(html).toMatch(
        new RegExp(
          `<button\\b[^>]*aria-pressed="false"[^>]*>(?:<span[^>]*>)?${label}`,
        ),
      );
    }
    expect(html).toContain("Use this method when");
    expect(html).not.toContain("When to use it");
    expect(html).not.toContain("Why it helps");
    expect(html).not.toContain('aria-label="Catalogue layout"');
    expect((html.match(/class="gr-papers-card"/g) ?? []).length).toBe(10);
    expect(html).not.toContain(">Category<");
    expect(html).not.toContain("Search papers");
    expect(html).not.toContain("GRPO Family");
    expect(html).not.toContain("Other RL methods");
    expect(html).not.toContain("data-parent-paper=");
    expect(html).not.toContain("Inference-time reasoning");
    expect(html).not.toContain('href="/papers/s1/"');

    for (const paper of papers) {
      expect(html).toContain(`href="/papers/${paper.slug}/"`);
    }
    expect((html.match(/gr-papers-stretched-link/g) ?? []).length).toBe(10);
    expect(html).not.toContain("arXiv");
    expect(html).not.toContain(grpoPaper.arxivUrl);

    expect(html).not.toContain(">Launch<svg");
    expect(html).not.toContain("Launch 1× GPU");
    expect(html).not.toContain("One-click 1× GPU");
    expect(html).not.toContain("Median grad LoC");
    expect(html).not.toContain("Compute tier");
    expect(html).not.toContain("Effortless");
  });

  it("shows cards for GKD, MiniLLM, and SDFT", () => {
    const html = renderCatalog(
      papers.filter((paper) => paper.category === "Distillation"),
    );

    expect(html).toContain("Use this method when");
    expect(html).not.toContain("When to use it");
    expect(html).not.toContain("Why it helps");
    for (const slug of ["gkd", "minillm", "sdft"]) {
      expect(html).toContain(`href="/papers/${slug}/"`);
    }
    expect((html.match(/gr-papers-stretched-link/g) ?? []).length).toBe(3);
  });

  it("shows year and organization on the cards, without authors", () => {
    const html = renderCatalog(papers);

    expect((html.match(/class="gr-papers-launch-link"/g) ?? []).length).toBe(0);
    expect(html).toContain(`${grpoPaper.year} / ${grpoPaper.organization}`);
    for (const paper of papers) {
      expect(html).not.toContain(paper.authors);
    }
    expect(html).not.toContain("GRPO Family");
    expect(html).not.toContain("Other RL methods");
    expect(html).not.toContain("Launch 1× GPU");
    expect(html).not.toContain("Effortless");
    expect(html).not.toContain("LoC");
  });

  it("shows a plain summary and the first when-to-use point as one sentence", () => {
    for (const paper of papers) {
      const guidance = paperComparison.get(paper.slug)!;
      expect(guidance.useWhen).toHaveLength(2);

      const [first, second] = guidance.useWhen;
      const html = renderCatalog([paper]);

      const sentence = `${first.before}${first.emphasis}${first.after}`;
      const useText = html
        .match(/<p class="gr-papers-card-use">([\s\S]*?)<\/p>/)?.[1]
        .replace(/<!-- -->|<[^>]+>/g, "");
      expect(useText).toBe(
        `Use this method when ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`,
      );
      expect(html).toContain(`<strong>`);
      expect(html).not.toContain(second.emphasis);
      for (const reason of guidance.reason) {
        expect(html).not.toContain(reason.emphasis);
      }
      expect(html).toContain(
        renderToString(
          createElement(
            "p",
            { className: "gr-papers-oneliner" },
            paper.oneLiner,
          ),
        ),
      );
    }
  });

  it("renders a gotcha’s bold lead and keeps inline code in both parts", () => {
    const paper = {
      ...grpoPaper,
      gotchas: [
        "**Check `clip_fraction`.** Compare with `clip_high`.",
        "Check `max_tokens`.",
      ],
    };
    const html = renderToString(
      createElement(
        StaticRouter,
        { location: "/papers/grpo/" },
        createElement(PaperDetailPage, { items: papers, paper }),
      ),
    );

    expect(html).toContain(
      '<li><strong>Check <code class="gr-code-inline">clip_fraction</code>.</strong> Compare with <code class="gr-code-inline">clip_high</code>.</li>',
    );
    expect(html).toContain(
      '<li>Check <code class="gr-code-inline">max_tokens</code>.</li>',
    );
  });

  it("omits the library comparison from the GRPO guide", () => {
    const html = renderToString(
      createElement(
        StaticRouter,
        { location: "/papers/grpo/" },
        createElement(PaperDetailPage, { items: papers, paper: grpoPaper }),
      ),
    );

    expect(html).not.toContain('id="paper-grpo-comparison"');
    expect(html).not.toContain("GRPO variants and alternatives");
    expect(html).not.toContain('class="gr-paper-related-list"');
    expect(html).not.toContain(">Related papers</h2>");
  });

  it("renders a one-click paper detail page with Launch CTA, Languages + CLI tabs, visual benchmarks, and model icons", () => {
    const html = renderToString(
      createElement(
        StaticRouter,
        { location: `/papers/${dpoPaper.slug}/` },
        createElement(PaperDetailPage, { items: papers, paper: dpoPaper }),
      ),
    );

    expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
    expect(html).toContain("When to use");
    expect(html).toContain("Related papers");
    expect(html).not.toContain('id="paper-grpo-comparison"');
    expect(html).toMatch(
      // Sign-in carries on to the paper's run form, recipe and model kept.
      /gr-paper-rail-cta" href="[^"]+\/login\?from=website&amp;next=%2Ftraining%2Fruns%2Fnew%3F[^"]*recipe%3D[^"]*model%3D/,
    );
    expect(html).toContain(">Start Research<svg");
    expect(html).toContain("Copy agent prompt");

    expect(html).not.toContain("Lines of grad");
    expect(html).not.toContain("Execution mode");
    expect(html).not.toContain("Compute tier");
    expect(html).not.toContain("Implementation fit");
    expect(html).not.toContain("Effortless");
    expect(html).not.toContain("Walkthrough step selector");
    expect(html).not.toContain(">Dry-run plan</button>");
    expect(html).not.toContain(">BibTeX</button>");
    expect(html).not.toContain("<th>Compute</th>");

    expect(html).toContain(">Python</button>");
    expect(html).toContain(">TypeScript</button>");
    expect(html).toContain(">CLI</button>");

    expect(html).toContain("gr-paper-bench-svg");
    expect(html).toContain('role="img"');

    expect(html).toContain('src="/model-providers/qwen.svg"');
    expect(html).toContain("Qwen3 8B");
    expect(html).toContain(`href="${dpoPaper.datasets[0].sourceUrl}"`);
    expect(html).not.toContain("qwen/qwen3-8b (recommended · 36 GB)");

    for (const model of singleGpuModelsFor(dpoPaper)) {
      expect(html).toContain(`value="${model.id}"`);
    }
    expect(html).not.toContain('value="qwen/qwen3-32b"');
  });

  it("renders all published paper pages with a paper details sidebar, no Launch CTA, and zero KaTeX errors", () => {
    const nonOneClick = papers.filter((p) => p.oneClick === null);
    expect(nonOneClick.length).toBe(10);

    for (const paper of nonOneClick) {
      const html = renderToString(
        createElement(
          StaticRouter,
          { location: `/papers/${paper.slug}/` },
          createElement(PaperDetailPage, { items: papers, paper }),
        ),
      );

      expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
      expectSummary(html, paper, "gr-job-summary");
      expect(html, `katex-error in ${paper.slug}`).not.toContain("katex-error");
      expect(html).toContain('id="why-it-helps"');
      for (const { before, emphasis, after } of paperComparison.get(paper.slug)
        ?.reason ?? []) {
        expect(html).toContain(
          `<li>${escapeHtml(before)}<strong>${escapeHtml(emphasis)}</strong>${escapeHtml(after)}</li>`,
        );
      }
      expect(html).not.toContain("gr-paper-rail-cta");
      expect(html).not.toContain("no managed one-click recipe");
      expect(html).not.toContain("grad primitives used");
      expect(html).not.toContain("gr-paper-related-link");
      expect(html).not.toContain(">Dry-run plan</button>");
      expect(html).not.toContain(">BibTeX</button>");
      expect(html).not.toContain("<th>Compute</th>");
      expect(html).not.toContain("Run with grad");
      expect(html).not.toContain("brew install gradiated/tap/grad");
      expect(html).toContain(">Authors</dt>");
      expect(html).toContain("Read the paper");
      expect(html).toContain(paper.arxivUrl);
      expect(html).toContain("When to use");
      if (paper.slug !== "grpo") {
        expect(html).toContain("Related papers");
      }
      expect(html).toContain("gr-paper-bench-svg");
      expect(html).not.toContain("Copy script");
      expect(html).toContain("Copy agent prompt");
      expect(html).not.toContain("grad trainers");
    }
  });

  it("provides indexable metadata and structured data for /papers/ routes", () => {
    const indexMeta = getPageMetadata("/papers/");
    expect(indexMeta.index).toBe(true);
    expect(indexMeta.title).toBe("Paper library");

    const detailMeta = getPageMetadata(`/papers/${grpoPaper.slug}/`);
    expect(detailMeta.index).toBe(true);
    expect(detailMeta.kind).toBe("documentation");
    expect(detailMeta.title).toContain(grpoPaper.shortTitle);

    const ld = getStructuredData(`/papers/${grpoPaper.slug}/`);
    expect(ld.length).toBeGreaterThanOrEqual(3);
  });

  it("derives distinct run names in both CLI commands and Console URLs when switching models", () => {
    const altModel = "qwen/qwen3-4b";
    const altUrl = buildOneClickConsoleUrl(dpoPaper, altModel);
    expect(altUrl).toBeTruthy();
    const params = new URL(altUrl!).searchParams;
    expect(params.get("model")).toBe(altModel);
    expect(params.get("run_name")).toBe("dpo-qwen3-4b");

    const altCli = cliCommandForModel(dpoPaper, altModel);
    expect(altCli).toContain(`--model ${altModel}`);
    expect(altCli).toContain("--name dpo-qwen3-4b");
    expect(altCli).not.toContain("--name dpo-qwen3-8b");

    const altPrompt = buildAgentPrompt(dpoPaper, altModel);
    expect(altPrompt).toContain("grad datasets import hf");
    expect(altPrompt).toContain("grad artifacts download dpo-qwen3-4b@latest");
    const launchBlock = altPrompt.match(/```bash\n([\s\S]*?)\n```/)?.[1] ?? "";
    expect(launchBlock).toMatch(/^grad train /);
    expect(launchBlock).not.toContain("grad datasets import hf");
  });
});
