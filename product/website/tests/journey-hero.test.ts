import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FpgaJourney } from "../../../hardware/publishing/sand-to-thought/articles/fpga/figures/FpgaJourney";
import { WhyHardwareJourney } from "../../../hardware/publishing/sand-to-thought/articles/why-hardware/WhyHardwareJourney";
import { buildArticleRegistry } from "../src/article-metadata";
import { FabricationJourney } from "../src/components/articles/fabrication/FabricationJourney";
import { SandJourney } from "../src/components/articles/sand/SandJourney";

/* Every journey opens with the article hero (poster, title and details, its
   intro, then a rule): the page renders it and hands it to the journey as
   `hero`, and the journey calls it first with its title-free intro, if it
   has one. A
   journey that leaves it out opens with no title at all. */

type Journey = ComponentType<{ hero?: (intro?: ReactNode) => ReactNode }>;

/* A new journey goes here too, so its opening is checked. */
const components: Record<string, Journey> = {
  "/library/sand-to-thought/fabricating-a-transistor/": FabricationJourney,
  "/library/sand-to-thought/fpga/": FpgaJourney,
  "/library/sand-to-thought/how-to-get-an-answer-out-of-sand/": SandJourney,
  "/library/sand-to-thought/why-hardware/": WhyHardwareJourney,
};

const articleDir = join(import.meta.dirname, "..", "content", "articles");
const sources = Object.fromEntries(
  readdirSync(articleDir)
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => [file, readFileSync(join(articleDir, file), "utf8")]),
);
const journeys = buildArticleRegistry(sources, true).filter(
  (article) => article.layout === "journey",
);

it("checks every journey", () => {
  expect(journeys.length).toBeGreaterThan(0);
  expect(journeys.map(({ path }) => path).sort()).toEqual(
    Object.keys(components).sort(),
  );
});

it.each(journeys.map(({ file, path }) => [file, path]))(
  "%s opens with the article hero and its intro",
  (file, path) => {
    expect(sources[file]).toMatch(/\bhero=\{props\.hero\}/);

    const intros: ReactNode[] = [];
    const markup = renderToStaticMarkup(
      createElement(components[path], {
        hero: (intro) => {
          intros.push(intro);
          return createElement("div", { "data-hero": "" }, intro);
        },
      }),
    );

    expect(intros).toHaveLength(1);
    // A journey with an intro before its first chapter gives it to the hero.
    if (intros[0] !== undefined) {
      const intro = renderToStaticMarkup(createElement("div", null, intros[0]));
      expect(intro.replace(/<[^>]+>/g, "").trim()).not.toBe("");
    }
    expect(markup).not.toMatch(/<h1[\s>]/);
  },
);
