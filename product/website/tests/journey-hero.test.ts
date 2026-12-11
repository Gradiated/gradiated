import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/* Every journey opens with the article hero (poster, title and details, then
   a rule): the page renders it and hands it to the journey as `hero`. A
   journey that leaves it out would open with no title at all, as its intro
   gives the title up to the hero. */

const articleDir = join(import.meta.dirname, "..", "content", "articles");
const journeys = readdirSync(articleDir)
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => ({
    file,
    source: readFileSync(join(articleDir, file), "utf8"),
  }))
  .filter(({ source }) => /^layout:\s*journey\s*$/m.test(source));

it("finds the journeys", () => {
  expect(journeys.length).toBeGreaterThan(0);
});

it.each(journeys.map(({ file, source }) => [file, source]))(
  "%s opens with the article hero",
  (_file, source) => {
    expect(source).toMatch(/\bhero=\{props\.hero\}/);
  },
);
