import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import rehypeKatex from "rehype-katex";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/articles", () => ({ articles: [], authorOf: () => undefined }));
vi.mock("../src/careers", () => ({ jobs: [] }));
vi.mock("../src/handbook", () => ({ handbookPages: [] }));
vi.mock("../src/models", () => ({ models: [] }));

import {
  parseRichMathSegments,
  RichMathText,
} from "../src/components/RichMathText";
import { remarkSafeMath } from "../src/lib/remark-safe-math";
import { PaperDetailPage } from "../src/pages/PapersPages";
import { paperBySlug, papers } from "../src/papers";

const require = createRequire(import.meta.url);
const mdxRequire = createRequire(require.resolve("@mdx-js/rollup"));
const { compile } = (await import(mdxRequire.resolve("@mdx-js/mdx"))) as {
  compile(
    source: string,
    options: {
      remarkPlugins?: unknown[];
      rehypePlugins?: unknown[];
    },
  ): Promise<{ value: string }>;
};

const websiteRoot = join(import.meta.dirname, "..");

const collectMdxFiles = (dir: string): string[] => {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectMdxFiles(full));
    } else if (full.endsWith(".mdx")) {
      results.push(full);
    }
  }
  return results.sort();
};

describe("RichMathText", () => {
  it("renders inline math, display math, inline code, and mixed prose cleanly", () => {
    const html = renderToString(
      createElement(RichMathText, {
        text: "Call `grad.with_advantages()` with $G=8$ and $$A_i = \\frac{r_i - \\mu}{\\sigma}$$ on 1× GPU.",
      }),
    );

    expect(html).toContain(
      '<code class="gr-code-inline">grad.with_advantages()</code>',
    );
    expect(html).toContain('class="gr-math-inline"');
    expect(html).toContain('class="gr-math-display"');
    expect(html).toContain('class="katex-display"');
    expect(html).not.toContain("katex-error");
  });

  it("forces display math inline when inline={true} for compact card previews", () => {
    const html = renderToString(
      createElement(RichMathText, {
        inline: true,
        text: "Objective $$A_i = r_i - \\mu$$ with `losses.PPO()`.",
      }),
    );

    expect(html).toContain('class="gr-math-inline"');
    expect(html).not.toContain("katex-display");
    expect(html).not.toContain("katex-error");
    expect(html).toContain('<code class="gr-code-inline">losses.PPO()</code>');
  });

  it("never misparses literal currency strings as math", () => {
    const currencyCases = [
      "costs $10 instead of $20 at $0/hr",
      "A set up like that costs around $76/hour or $55,480/month.",
      "Range $10–$20 or ($0.15/$0.60) per 1M tokens",
      "A tax bill of tens/hundreds of thousands of $$$ with no cash.",
      "Spend `$GRADIATED_API_KEY` and `--max-cost-usd $5` for $0 preview.",
    ];

    for (const sample of currencyCases) {
      const html = renderToString(
        createElement(RichMathText, { text: sample }),
      );
      expect(html, sample).not.toContain('class="katex"');
      expect(html, sample).not.toContain("katex-error");
    }

    expect(parseRichMathSegments("costs $10 instead of $20 at $0/hr")).toEqual([
      { type: "text", value: "costs $10 instead of $20 at $0/hr" },
    ]);
  });

  it("handles currency and genuine inline math in the same sentence", () => {
    const html = renderToString(
      createElement(RichMathText, {
        text: "Budget is ($5) or $500 while threshold satisfies ($x > 0$) and $\\beta = 0.1$.",
      }),
    );

    expect(html).toContain("($5)");
    expect(html).toContain("$500");
    expect((html.match(/class="gr-math-inline"/g) ?? []).length).toBe(2);
    expect(html).not.toContain("katex-error");
  });

  it("degrades gracefully on invalid LaTeX without crashing SSR", () => {
    const html = renderToString(
      createElement(RichMathText, {
        text: "Broken math $\\frac{1}{\\invalidcommand{}$ stays safe.",
      }),
    );

    expect(html).toContain("Broken math");
    expect(html).toContain("stays safe.");
  });
});

describe("Paper library KaTeX rendering", () => {
  it("renders all published papers with zero KaTeX error spans", () => {
    expect(papers.length).toBe(10);

    let totalKatexPapers = 0;
    for (const paper of papers) {
      const html = renderToString(
        createElement(
          StaticRouter,
          { location: `/papers/${paper.slug}/` },
          createElement(PaperDetailPage, { items: papers, paper }),
        ),
      );

      expect(html, `katex-error in paper ${paper.slug}`).not.toContain(
        "katex-error",
      );
      if (html.includes('class="katex"')) {
        totalKatexPapers++;
      }
    }

    expect(totalKatexPapers).toBeGreaterThanOrEqual(7);

    const grpoHtml = renderToString(
      createElement(
        StaticRouter,
        { location: "/papers/grpo/" },
        createElement(PaperDetailPage, {
          items: papers,
          paper: paperBySlug("grpo")!,
        }),
      ),
    );
    const gotchasHtml = grpoHtml.match(/id="gotchas"[\s\S]*?<\/section>/)?.[0];

    expect(grpoHtml).toContain('class="katex-display"');
    expect(gotchasHtml).toMatch(/<code class="gr-code-inline">[^<]+<\/code>/);
  });
});

describe("MDX remarkSafeMath + rehypeKatex across all site MDX files", () => {
  it("compiles every MDX file with zero KaTeX errors and zero currency collisions", async () => {
    const mdxFiles = [
      ...collectMdxFiles(join(websiteRoot, "src/docs")),
      ...collectMdxFiles(join(websiteRoot, "content/articles")),
      ...collectMdxFiles(join(websiteRoot, "src/handbook")),
    ];

    expect(mdxFiles.length).toBeGreaterThan(50);

    const currencyOnlyFiles = new Set([
      "content/articles/2026-11-finding-the-bottleneck.mdx",
      "content/articles/kimi-k31-pro.mdx",
      "content/articles/new-post.mdx",
      "content/articles/0-to-1-weeks-at-gradiated.mdx",
      "src/handbook/hiring.mdx",
      "src/handbook/share-options.mdx",
      "src/handbook/spending-company-money.mdx",
      "src/handbook/onboarding.mdx",
    ]);

    const expectedMathDocs = new Set([
      "src/docs/training/advanced-objectives.mdx",
      "src/docs/training/recipes/dpo.mdx",
      "src/docs/training/recipes/rl-agents.mdx",
      "src/docs/training/recipes/distillation.mdx",
      "src/docs/training/recipes/reward-models.mdx",
      "src/docs/training/recipes/embeddings.mdx",
      "src/docs/training/recipes/router.mdx",
    ]);

    for (const filePath of mdxFiles) {
      const rel = filePath.slice(websiteRoot.length + 1);
      const source = readFileSync(filePath, "utf8");
      const compiled = await compile(source, {
        remarkPlugins: [remarkFrontmatter, remarkGfm, remarkSafeMath],
        rehypePlugins: [[rehypeKatex, { strict: "ignore" }]],
      });

      const js = String(compiled.value);
      expect(js, `katex-error in ${rel}`).not.toContain("katex-error");

      if (currencyOnlyFiles.has(rel)) {
        expect(js, `unexpected katex in currency file ${rel}`).not.toContain(
          '"katex"',
        );
      }

      if (expectedMathDocs.has(rel)) {
        expect(js, `missing katex in ${rel}`).toContain('"katex"');
        expect(js, `missing katex-display in ${rel}`).toContain(
          '"katex-display"',
        );
      }
    }
  }, 30_000);
});
