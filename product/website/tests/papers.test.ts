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
import { papers } from "../src/papers";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  cliCommandForModel,
  computeLibraryStats,
  filterPapers,
  singleGpuModelsFor,
} from "../src/papers/helpers";

const dpoPaper = papers.find((p) => p.oneClick !== null)!;
const trainerPaper = papers.find(
  (p) =>
    p.oneClick === null && p.computeTier === "1× GPU · Interactive Trainer",
)!;
const referencePaper = papers.find(
  (p) => p.oneClick === null && p.computeTier === "Research reference",
)!;

describe("papers helpers", () => {
  it("builds a complete one-click Console URL only for managed one-click papers", () => {
    const url = buildOneClickConsoleUrl(
      dpoPaper,
      "qwen/qwen3-4b",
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
    expect(parsed.searchParams.get("model")).toBe("qwen/qwen3-4b");
    expect(parsed.searchParams.get("hf_dataset")).toBe(
      dpoPaper.oneClick!.hfDataset,
    );
    expect(parsed.searchParams.get("hf_split")).toBe(
      dpoPaper.oneClick!.hfSplit,
    );
    expect(parsed.searchParams.get("dataset_name")).toBe(
      dpoPaper.oneClick!.datasetName,
    );
    expect(parsed.searchParams.get("run_name")).toBe(
      dpoPaper.oneClick!.runName,
    );
    expect(parsed.searchParams.get("max_cost_usd")).toBe(
      String(dpoPaper.oneClick!.maxCostUsd),
    );
    expect(parsed.searchParams.get("gpu")).toBe(dpoPaper.oneClick!.gpuLabel);

    expect(buildOneClickConsoleUrl(trainerPaper)).toBeNull();
    expect(buildOneClickConsoleUrl(referencePaper)).toBeNull();
  });

  it("updates the CLI command when a different single-GPU model is chosen", () => {
    const updated = cliCommandForModel(dpoPaper, "qwen/qwen3-4b");
    expect(updated).toContain("--model qwen/qwen3-4b");
    expect(updated).not.toContain("--model qwen/qwen3-8b");
    expect(cliCommandForModel(trainerPaper)).toBe(trainerPaper.cliQuickstart);
  });

  it("generates honest coding-agent prompts referencing real grad commands", () => {
    const oneClickPrompt = buildAgentPrompt(dpoPaper, "qwen/qwen3-4b");
    expect(oneClickPrompt).toContain(dpoPaper.arxivId);
    expect(oneClickPrompt).toContain("grad datasets import hf");
    expect(oneClickPrompt).toContain("--model qwen/qwen3-4b");

    const customPrompt = buildAgentPrompt(trainerPaper);
    expect(customPrompt).toContain(trainerPaper.cliQuickstart);
    expect(customPrompt).toContain(trainerPaper.computeTier);
  });

  it("filters by search query, category, and one-click toggle", () => {
    expect(
      filterPapers(papers, { category: "All", oneClickOnly: true, query: "" }),
    ).toEqual([dpoPaper]);

    expect(
      filterPapers(papers, {
        category: "RL & Reasoning",
        oneClickOnly: false,
        query: "",
      }),
    ).toEqual([trainerPaper]);

    expect(
      filterPapers(papers, {
        category: "All",
        oneClickOnly: false,
        query: "2212.08073",
      }),
    ).toEqual([referencePaper]);
  });

  it("computes library stats and single-GPU model filters", () => {
    const stats = computeLibraryStats(papers);
    expect(stats.total).toBe(papers.length);
    expect(stats.oneClickCount).toBe(1);
    expect(stats.medianLoc).toBeGreaterThan(0);

    const singleGpu = singleGpuModelsFor(dpoPaper);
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
    // Multi-GPU model appears in the reference table, never as a select option.
    expect(html).toContain('value="qwen/qwen3-8b"');
    expect(html).toContain('value="qwen/qwen3-4b"');
    expect(html).not.toContain('value="qwen/qwen3-32b"');
  });

  it("never renders a one-click deploy button on non-one-click paper pages", () => {
    for (const paper of [trainerPaper, referencePaper]) {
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
      expect(html).toContain(paper.cliQuickstart);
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
});
