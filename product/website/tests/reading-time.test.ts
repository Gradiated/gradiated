import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { estimateReadingMinutes } from "../src/reading-time";
import { buildArticleRegistry } from "../src/article-metadata";
import { ArticleOpening } from "../../../hardware/publishing/sand-to-thought/shared/ArticleOpening";
import { JourneyHero } from "../src/components/design/JourneyHero";
import { StoryCard, StoryList } from "../src/components/design/Story";

it("rounds up at 200 words per minute with a one minute minimum", () => {
  expect(estimateReadingMinutes("")).toBe(1);
  expect(estimateReadingMinutes("word ".repeat(200))).toBe(1);
  expect(estimateReadingMinutes("word ".repeat(201))).toBe(2);
  expect(estimateReadingMinutes("word ".repeat(1000))).toBe(5);
});

it("counts prose without frontmatter, imports, markup, URLs or code blocks", () => {
  const source = `---
title: ${"metadata ".repeat(300)}
---
import {
  Figure,
} from "${"module/".repeat(300)}";
<!-- ${"comment ".repeat(300)} -->
<Figure label="${"attribute ".repeat(300)}" />
[Read this](https://example.com/${"path/".repeat(300)})
\`\`\`js
${"code ".repeat(300)}
\`\`\`
${"prose ".repeat(198)}`;

  expect(estimateReadingMinutes(source)).toBe(1);
  expect(estimateReadingMinutes(`${source} more`)).toBe(2);
});

it("uses the supplied journey prose instead of its short MDX wrapper", () => {
  const source = `---
title: Journey
author: Ada Lovelace
path: /library/journey/
status: published
publishedAt: "2026-09-02"
---
<Journey />`;
  const [article] = buildArticleRegistry({ "journey.mdx": source }, false, {
    "/library/journey/": `<h1>Journey</h1><p>${"word ".repeat(400)}</p>`,
  });

  expect(article.readingMinutes).toBe(3);
});

it("shows the same estimate in card and list previews", () => {
  const story = {
    kind: "note" as const,
    title: "Detailed article",
    href: "/library/example/",
    date: "Dec 3, 2026",
    dateTime: "2026-12-03",
    readingMinutes: 42,
  };

  for (const preview of [
    createElement(StoryCard, { story }),
    createElement(StoryList, { stories: [story] }),
  ]) {
    expect(renderToStaticMarkup(preview)).toContain("42 min read");
  }
});

it("omits HTML code and scripts from journey prose", () => {
  expect(
    estimateReadingMinutes(
      `<h1>Title</h1><p>${"word ".repeat(199)}</p><pre>${"code ".repeat(300)}</pre><script>${"script ".repeat(300)}</script>`,
    ),
  ).toBe(1);
});

it("leaves a journey's title and byline to its hero", () => {
  const markup = renderToStaticMarkup(
    createElement(ArticleOpening, {
      html: "<header><h1>Journey</h1><p>Opening.</p></header>",
    }),
  );

  expect(markup).not.toContain("<h1>");
  expect(markup).toContain("<p>Opening.</p>");
});

it("shows the date, estimate and author in a journey's hero", () => {
  const markup = renderToStaticMarkup(
    createElement(JourneyHero, {
      author: "Aidan & colleagues",
      byline: "Dec 2, 2026",
      readingMinutes: 72,
      title: "Journey",
    }),
  );

  expect(markup).toContain("Dec 2, 2026 · 72 min read");
  expect(markup).toContain("Aidan &amp; colleagues");
  expect(markup).toContain('<hr class="gr-journey-rule"/>');
});
