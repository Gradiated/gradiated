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
import { paperBySlug, papers } from "../src/papers";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  cliCommandForModel,
  computeLibraryStats,
  filterPapers,
  isModelCompatibleWithRecipe,
  singleGpuModelsFor,
} from "../src/papers/helpers";
import { paperMeta } from "../src/papers/meta";

const dpoPaper = paperBySlug("dpo")!;
const genrmPaper = paperBySlug("genrm")!;
const s1Paper = paperBySlug("s1")!;
const setfitPaper = paperBySlug("setfit")!;
const trainerPaper = paperBySlug("grpo")!;
const managedCliPaper = paperBySlug("cartridges")!;
const referencePaper = papers.find(
  (p) => p.oneClick === null && p.computeTier === "Research reference",
)!;

describe("papers catalog invariants", () => {
  it("contains all 50 unique papers with strictly honest 1-GPU one-click eligibility", () => {
    expect(papers.length).toBe(50);

    const slugs = new Set(papers.map((p) => p.slug));
    expect(slugs.size).toBe(50);

    const oneClickPapers = papers.filter((p) => p.oneClick !== null);
    expect(oneClickPapers.map((p) => p.slug)).toEqual(["dpo"]);

    for (const paper of papers) {
      expect(paper.cliQuickstart).not.toContain("grad run ");
      expect(paper.cliQuickstart).not.toContain("grad init ");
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

    expect(paperMeta).toEqual(
      papers.map((p) => ({
        slug: p.slug,
        shortTitle: p.shortTitle,
        year: p.year,
        oneLiner: p.oneLiner,
        linesOfCode: p.linesOfCode,
        computeTier: p.computeTier,
      })),
    );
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

    expect(buildOneClickConsoleUrl(genrmPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(s1Paper)).toBeNull();
    expect(buildOneClickConsoleUrl(setfitPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(managedCliPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(trainerPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(referencePaper)).toBeNull();
  });

  it("updates the CLI command when a different single-GPU model is chosen", () => {
    const updated = cliCommandForModel(dpoPaper, "qwen/qwen3-4b");
    expect(updated).toContain("--model qwen/qwen3-4b");
    expect(updated).not.toContain(`--model ${dpoPaper.oneClick!.model}`);
    expect(cliCommandForModel(trainerPaper)).toBe(trainerPaper.cliQuickstart);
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

  it("filters by search query, category, and one-click toggle", () => {
    const oneClickFiltered = filterPapers(papers, {
      category: "All",
      oneClickOnly: true,
      query: "",
    });
    expect(oneClickFiltered.length).toBe(1);
    expect(oneClickFiltered.every((p) => p.oneClick !== null)).toBe(true);

    const rlFiltered = filterPapers(papers, {
      category: "RL & Reasoning",
      oneClickOnly: false,
      query: "",
    });
    expect(rlFiltered.length).toBe(8);
    expect(rlFiltered.every((p) => p.category === "RL & Reasoning")).toBe(true);

    expect(
      filterPapers(papers, {
        category: "All",
        oneClickOnly: false,
        query: referencePaper.arxivId,
      }),
    ).toEqual([referencePaper]);
  });

  it("computes library stats and single-GPU model filters", () => {
    const stats = computeLibraryStats(papers);
    expect(stats.total).toBe(50);
    expect(stats.oneClickCount).toBe(1);
    expect(stats.medianLoc).toBeGreaterThan(0);

    const singleGpu = singleGpuModelsFor(dpoPaper);
    expect(singleGpu.length).toBeGreaterThan(0);
    expect(singleGpu.every((m) => m.singleGpu)).toBe(true);
    expect(singleGpu.some((m) => m.id === "qwen/qwen3-32b")).toBe(false);
  });
});

describe("papers pages SSR", () => {
  it("renders /papers/ with one h1 and launch links only on one-click entries", () => {
    const html = renderToString(
      createElement(
        StaticRouter,
        { location: "/papers/" },
        createElement(PapersIndexPage, { items: papers }),
      ),
    );

    expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
    expect(html).toContain("Paper library");
    expect(html).toContain(dpoPaper.shortTitle);
    expect(html).toContain(trainerPaper.shortTitle);
    expect(html).toContain(referencePaper.shortTitle);
    expect((html.match(/Launch 1× GPU/g) ?? []).length).toBe(1);
  });

  it("renders a one-click paper detail page with single-GPU selector and Console CTA", () => {
    const html = renderToString(
      createElement(
        StaticRouter,
        { location: `/papers/${dpoPaper.slug}/` },
        createElement(PaperDetailPage, { items: papers, paper: dpoPaper }),
      ),
    );

    expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
    expect(html).toContain("Reproduce in Console");
    expect(html).toContain("/training/runs/new?");
    expect(html).toContain("Copy agent prompt");
    expect(html).toContain("Paper-reported");
    expect(html).toContain("Template setup");
    for (const model of singleGpuModelsFor(dpoPaper)) {
      expect(html).toContain(`value="${model.id}"`);
    }
    expect(html).not.toContain('value="qwen/qwen3-32b"');
  });

  it("never renders a one-click deploy button on any of the 49 non-one-click paper pages", () => {
    const nonOneClick = papers.filter((p) => p.oneClick === null);
    expect(nonOneClick.length).toBe(49);

    for (const paper of nonOneClick) {
      const html = renderToString(
        createElement(
          StaticRouter,
          { location: `/papers/${paper.slug}/` },
          createElement(PaperDetailPage, { items: papers, paper }),
        ),
      );

      expect((html.match(/<h1(?:\s|>)/g) ?? []).length).toBe(1);
      expect(html).not.toContain("Reproduce in Console");
      expect(html).not.toContain("/training/runs/new?");
      expect(html).toContain("Copy script");
      expect(html).toContain("Copy agent prompt");
    }
  });

  it("provides indexable metadata and structured data for /papers/ routes", () => {
    const indexMeta = getPageMetadata("/papers/");
    expect(indexMeta.index).toBe(true);
    expect(indexMeta.title).toBe("Paper library");

    const detailMeta = getPageMetadata(`/papers/${dpoPaper.slug}/`);
    expect(detailMeta.index).toBe(true);
    expect(detailMeta.kind).toBe("documentation");
    expect(detailMeta.title).toContain(dpoPaper.shortTitle);

    const ld = getStructuredData(`/papers/${dpoPaper.slug}/`);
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
